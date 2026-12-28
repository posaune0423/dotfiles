# Execute the current README line in Windows PowerShell 5.1. Use a local HTTP
# response for the unpublished asset and intercept the final process and fetches.
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -ne 5 -or $PSVersionTable.PSVersion.Minor -ne 1) {
    throw 'Run this fixture in Windows PowerShell 5.1.'
}
$root = Split-Path -Parent $PSScriptRoot
$readme = Get-Content -Raw -LiteralPath (Join-Path $root 'README.md')
$match = [regex]::Match($readme, '(?m)^```powershell\r?\n([^\r\n]+)\r?\n^```')
if (-not $match.Success) { throw 'No one-line PowerShell command in README' }
$launch = [scriptblock]::Create($match.Groups[1].Value)
# A runner can expose multiple copies of git.exe. Use one executable path for both calls.
$gitPath = (Get-Command git.exe -CommandType Application | Select-Object -First 1).Path
$revision = (& $gitPath -C $root rev-parse HEAD).Trim()
$previous = @{}
foreach ($name in @('HOME', 'USERPROFILE', 'TMP', 'TEMP', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME')) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
$sandbox = Join-Path ([IO.Path]::GetTempPath()) ('dotfiles-readme-test-' + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $sandbox | Out-Null
$assets = Join-Path $sandbox 'assets'
$server = $null
try {
    foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name, $sandbox, 'Process') }
    $env:LOCALAPPDATA = Join-Path $sandbox 'AppData'
    Set-Location $root
    bun --no-env-file --no-install scripts/setup-release.ts --candidate $revision $assets
    if ($LASTEXITCODE -ne 0) { throw 'Could not generate fixture assets' }
    $manifest = Get-Content -Raw -LiteralPath (Join-Path $assets 'setup-manifest.json') | ConvertFrom-Json

    $module = Join-Path $sandbox 'server.ts'
    @'
const [, , asset, portFile] = process.argv;
const server = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  fetch(request) {
    if (new URL(request.url).pathname === "/utf8") {
      return new Response("\u65e5\u672c\u8a9e", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    return new Response(Bun.file(asset), { headers: { "Content-Type": "application/octet-stream" } });
  },
});
await Bun.write(portFile, String(server.port));
'@ | Set-Content -Encoding Ascii -LiteralPath $module
    $portPath = Join-Path $sandbox 'port'
    $asset = Join-Path $assets 'install.ps1'
    $server = Start-Process bun -ArgumentList @(('"' + $module + '"'), ('"' + $asset + '"'), ('"' + $portPath + '"')) -PassThru -NoNewWindow
    for ($attempt = 0; $attempt -lt 100 -and -not (Test-Path -LiteralPath $portPath); $attempt++) {
        if ($server.HasExited) { throw 'HTTP fixture stopped' }
        Start-Sleep -Milliseconds 50
    }
    $port = (Get-Content -Raw -LiteralPath $portPath).Trim()
    $fixtureUrl = "http://127.0.0.1:$port"
    $utf8 = Microsoft.PowerShell.Utility\Invoke-RestMethod -UseBasicParsing "$fixtureUrl/utf8"
    if ($utf8 -isnot [string] -or $utf8 -cne (-join ([char[]]@(0x65e5, 0x672c, 0x8a9e)))) {
        throw 'PowerShell 5.1 corrupted the UTF-8 text response'
    }
    $fixture = @{ Fetched = 0; Launched = 0; Tampered = ''; FailedFetch = $false; Resuming = $false; RunOnce = ''; NativeScript = $null }
    $savedFixture = Join-Path $sandbox 'saved.ps1'
    $resumeState = Join-Path $env:LOCALAPPDATA 'dotfiles-start'
    $savedResume = $null
    function Get-ItemPropertyValue($LiteralPath, $Name, $ErrorAction) {
        if ($LiteralPath -cne 'HKCU:\Software\dotfiles' -or $Name -cne 'resume-sha256') { throw 'Incorrect resume hash location' }
        $resumeDigest
    }
    function Invoke-FixtureResponse([string]$Uri) {
        if ($Uri -cne 'https://github.com/posaune0423/dotfiles/releases/latest/download/install.ps1') { throw "Unexpected release URL: $Uri" }
        $fixture.Fetched++
        $body = Microsoft.PowerShell.Utility\Invoke-RestMethod -UseBasicParsing "$fixtureUrl/asset"
        if ($body -isnot [string] -or $body -cnotmatch '\A[\x20-\x7E\r\n]+\z') {
            throw 'The release asset did not arrive as ASCII text'
        }
        $body
    }
    # Windows PowerShell inherits irm with AllScope, which Set-Alias must preserve.
    $irmOptions = (Get-Alias -Name irm -Scope Script).Options
    Set-Alias -Name irm -Value Invoke-FixtureResponse -Option $irmOptions -Scope Script -Force

    function curl.exe {
        $uri = $args[-3]
        $target = $args[-1]
        $name = Split-Path -Leaf $target
        if ($uri -cne "https://raw.githubusercontent.com/posaune0423/dotfiles/$revision/scripts/$name" -or
            $args -notcontains '--proto-redir' -or $args -notcontains '=https') { throw "Unexpected fetch: $uri" }
        if ($fixture.FailedFetch) { $global:LASTEXITCODE = 22; return }
        # Use Git's bytes without a PowerShell text pipeline or CRLF conversion.
        $info = New-Object Diagnostics.ProcessStartInfo
        $info.FileName = $gitPath
        $info.Arguments = "show $revision`:scripts/$name"
        $info.WorkingDirectory = $root
        $info.UseShellExecute = $false
        $info.RedirectStandardOutput = $true
        $process = [Diagnostics.Process]::Start($info)
        $output = [IO.File]::Create($target)
        try { $process.StandardOutput.BaseStream.CopyTo($output) } finally { $output.Dispose() }
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "Missing candidate blob: $name" }
        if ($name -eq $fixture.Tampered) { [IO.File]::AppendAllText($target, 'tampered') }
        $global:LASTEXITCODE = 0
    }
    function powershell.exe {
        $entryPath = $args[[Array]::IndexOf($args, '-File') + 1]
        if ($entryPath -ceq $savedResume) {
            & $savedResume
            return
        }
        $fixture.Launched++
        if ($args -notcontains 'Bypass' -or $args -notcontains $revision -or
            $args -notcontains $manifest.dotagents.revision -or
            $args -notcontains $manifest.dotfiles.treeSha256 -or $args -notcontains $manifest.dotagents.treeSha256) {
            throw 'Wrong pinned native invocation'
        }
        if ($fixture.Resuming -ne [bool]($args -contains '-Resume')) { throw 'Unexpected resume option' }
        $entry = $args[[Array]::IndexOf($args, '-TrustedResume') + 1]
        Copy-Item -LiteralPath $entry -Destination $savedFixture -Force
        $tokens = $null
        $parseErrors = $null
        $fixture.NativeScript = [Management.Automation.Language.Parser]::ParseFile($entryPath, [ref]$tokens, [ref]$parseErrors)
        $command = $fixture.NativeScript.Find({
            param($node)
            $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Get-ResumeCommand'
        }, $false)
        if ($parseErrors.Count -or -not $command) { throw 'Missing checked RunOnce command' }
        $fixture.RunOnce = & ($command.Body.GetScriptBlock()) (Get-FileHash -LiteralPath $entry).Hash
        $global:LASTEXITCODE = 0
    }

    function Invoke-FixtureRunOnce([string]$Command, [string]$AppData) {
        # Use the registry arguments directly, without a cmd.exe quoting round trip.
        $info = New-Object Diagnostics.ProcessStartInfo
        $info.FileName = Join-Path $PSHOME 'powershell.exe'
        $info.Arguments = $Command -replace '^powershell ', '' -replace ' -NoE ', ' '
        $info.EnvironmentVariables['LOCALAPPDATA'] = $AppData
        $info.UseShellExecute = $false
        $info.RedirectStandardOutput = $true
        $info.RedirectStandardError = $true
        $process = [Diagnostics.Process]::Start($info)
        try {
            $output = $process.StandardOutput.ReadToEndAsync()
            $errors = $process.StandardError.ReadToEndAsync()
            $process.WaitForExit()
            @{ Code = $process.ExitCode; Output = $output.Result; Errors = $errors.Result }
        } finally {
            $process.Dispose()
        }
    }

    function Test-NextReleaseRestart {
        param($NativeScript)
        $appData = Join-Path $sandbox 'previous release'
        $State = Join-Path $appData 'dotfiles-start'
        Microsoft.PowerShell.Management\New-Item -ItemType Directory -Path $State | Out-Null
        $legacyScript = Join-Path $State 'resume.ps1'
        Set-Content -Encoding Ascii -LiteralPath $legacyScript -Value "'LEGACY-RELEASE'"
        $legacyDigest = (Get-FileHash -LiteralPath $legacyScript).Hash
        $ResumeOptions = Join-Path $State 'resume.json'
        $Pending = Join-Path $State 'restart-pending'
        $ResumeRegistry = 'HKCU:\Software\dotfiles'
        $Resume = $false
        $Part = 'linux'
        $request = $NativeScript.Find({
            param($node)
            $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Request-Restart'
        }, $false).Body.GetScriptBlock()
        $formatCommand = $NativeScript.Find({
            param($node)
            $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Get-ResumeCommand'
        }, $false).Body.GetScriptBlock()
        function Stop-Setup($Message) { throw $Message }
        function Get-BootTime { 'fixture' }
        function New-Item($Path) {
            if ($Path -notmatch '^HKCU:\\Software\\(Microsoft\\Windows\\CurrentVersion\\RunOnce|dotfiles)$') { throw "Unexpected registry path: $Path" }
        }
        function Set-ItemProperty {
            param($LiteralPath, $Name, $Value)
            if ($Name -eq 'dotfiles-start') { throw 'RunOnce registered' }
            if ($Name -ne 'resume-sha256' -or $Value -cne $ResumeDigest) { throw 'Incorrect restart digest' }
        }
        $releaseDigests = @()
        foreach ($version in @('FIRST', 'NEXT')) {
            $TrustedResume = Join-Path $sandbox "$version.ps1"
            Set-Content -Encoding Ascii -LiteralPath $TrustedResume -Value "'$version-RELEASE'"
            $ResumeDigest = (Get-FileHash -LiteralPath $TrustedResume).Hash
            $ResumeCommand = & $formatCommand $ResumeDigest
            $registered = $false
            try { & $request } catch {
                if ("$_" -cne 'RunOnce registered') { throw }
                $registered = $true
            }
            if (-not $registered -or -not (Test-Path -LiteralPath $Pending)) { throw "Release $version did not reach RunOnce" }
            $releaseDigests += $ResumeDigest
            if ($env:OS -eq 'Windows_NT') {
                $result = Invoke-FixtureRunOnce $ResumeCommand $appData
                if ($result.Code -ne 0 -or $result.Output.Trim() -cne "$version-RELEASE") {
                    throw "RunOnce did not invoke release ${version}: $($result.Errors)"
                }
            }
            # Successful resume clears pending state. Keep the original verified script in place.
            Remove-Item -LiteralPath $Pending, $ResumeOptions
        }
        foreach ($digest in $releaseDigests) {
            if ((Get-FileHash -LiteralPath (Join-Path $State "$digest.ps1")).Hash -cne $digest) {
                throw 'Setup modified another release script'
            }
        }
        if ((Get-FileHash -LiteralPath $legacyScript).Hash -cne $legacyDigest) { throw 'Setup modified the legacy resume script' }
    }

    & $launch
    if ($fixture.Launched -ne 1) { throw 'The README did not launch the checked installer' }
    $fixture.Resuming = $true
    New-Item -ItemType Directory -Path $resumeState | Out-Null
    Set-Content -LiteralPath (Join-Path $resumeState 'restart-pending') -Value 'fixture'
    $resumeDigest = (Get-FileHash -LiteralPath $savedFixture).Hash
    $savedResume = Join-Path $resumeState "$resumeDigest.ps1"
    # A tampered entry would emit this marker if interpreted or executed.
    Set-Content -Encoding Ascii -LiteralPath $savedResume -Value "'TAMPERED-RESUME-EXECUTED'"
    @{ ResumeSha256 = (Get-FileHash -LiteralPath $savedResume).Hash } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $resumeState 'resume.json')
    $failed = $false
    $resumeOutput = $(try { & $launch } catch {
        if ("$_" -notmatch 'saved resume script.*SHA-256') { throw }
        $failed = $true
    })
    if (-not $failed -or $resumeOutput -match 'TAMPERED-RESUME-EXECUTED' -or $fixture.Launched -ne 1) {
        throw 'The README accepted a modified resume script'
    }
    if ($fixture.RunOnce.Length -gt 260 -or $fixture.RunOnce -cnotmatch $resumeDigest) {
        throw 'The RunOnce command must fit Windows and pin the saved entry bytes'
    }
    if ($env:OS -eq 'Windows_NT') {
        $result = Invoke-FixtureRunOnce $fixture.RunOnce $env:LOCALAPPDATA
        if ($result.Code -eq 0 -or $result.Output -match 'TAMPERED-RESUME-EXECUTED' -or $result.Errors -notmatch '\bSHA\b') {
            throw "The RunOnce command did not reject the modified resume script: $($result.Errors)"
        }
    }
    Copy-Item -LiteralPath $savedFixture -Destination $savedResume -Force
    & $launch
    if ($fixture.Launched -ne 2 -or $fixture.Fetched -ne 3) { throw 'Resume did not keep the original release pins' }
    if ((Get-FileHash -LiteralPath $savedFixture).Hash -cne $resumeDigest) { throw 'Resume regenerated different launcher bytes' }
    Remove-Item -LiteralPath (Join-Path $resumeState 'restart-pending')
    Test-NextReleaseRestart $fixture.NativeScript
    $fixture.Resuming = $false
    foreach ($name in @('install-windows.ps1', 'install-unix.sh', 'windows.winget', 'unreachable')) {
        $fixture.Tampered = $name
        $fixture.FailedFetch = $name -eq 'unreachable'
        $failed = $false
        try { & $launch } catch {
            if ("$_" -notmatch 'wrong SHA-256|Could not download') { throw }
            $failed = $true
        }
        if (-not $failed -or $fixture.Launched -ne 2) { throw "Accepted failed fixture: $name" }
    }
    Write-Host '[ok] PowerShell 5.1 received text and ran the exact README line, rejected bad payloads, and kept both pins on resume'
} finally {
    if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id }
    foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
    Remove-Item -LiteralPath $sandbox -Recurse -Force
}
exit 0
