# Run the published README command against the actual pinned downloads. Replace
# only curl's failure cases and the final installer invocation. Do not install apps or WSL.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$readme = Get-Content -Raw -LiteralPath (Join-Path $root 'README.md')
$match = [regex]::Match($readme, '(?ms)^```powershell\r?\n(.*?)^```')
if (-not $match.Success) { throw 'No PowerShell command in README' }
$launch = [scriptblock]::Create($match.Groups[1].Value)
$revision = (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'start-pins.json') | ConvertFrom-Json).windows.revision
$curl = (Get-Command curl.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $curl) { $curl = (Get-Command curl -CommandType Application | Select-Object -First 1).Source }

$previousTemp = $env:TEMP
$previousTmp = $env:TMP
$sandbox = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $sandbox | Out-Null
$env:TEMP = $sandbox
$env:TMP = $sandbox
$script:Downloads = @{}
$script:Launched = 0
$script:Tampered = ''
$script:FailedFetch = $false

function curl.exe {
    $uri = $args[-3]
    $path = $args[-1]
    $name = Split-Path -Leaf $path
    if ($uri -cne "https://raw.githubusercontent.com/posaune0423/dotfiles/$revision/start/$name") {
        throw "Unexpected download: $uri"
    }
    if ($script:FailedFetch) {
        $global:LASTEXITCODE = 22
        return
    }
    if (-not $script:Downloads.ContainsKey($name)) {
        & $curl @args
        if ($LASTEXITCODE -ne 0) { throw "Could not fetch published $name" }
        $script:Downloads[$name] = [IO.File]::ReadAllBytes($path)
    } else {
        [IO.File]::WriteAllBytes($path, $script:Downloads[$name])
    }
    if ($name -eq $script:Tampered) { [IO.File]::AppendAllText($path, 'tampered') }
    $global:LASTEXITCODE = 0
}

function powershell.exe {
    if ($args[-2] -ne '-Revision' -or $args[-1] -cne $revision) { throw 'Unexpected setup revision' }
    $installer = $args[-3]
    $directory = Split-Path -Parent $installer
    foreach ($name in 'windows.ps1', 'unix.sh', 'windows.winget') {
        $actual = [IO.File]::ReadAllBytes((Join-Path $directory $name))
        if ([Convert]::ToBase64String($actual) -cne [Convert]::ToBase64String($script:Downloads[$name])) {
            throw "Incorrect staged file: $name"
        }
    }
    $null = [scriptblock]::Create([IO.File]::ReadAllText($installer))
    $script:Launched++
    $global:LASTEXITCODE = 0
}

function Assert-EmptySandbox {
    if (@(Get-ChildItem -Force -LiteralPath $sandbox).Count -ne 0) { throw 'Setup left temporary files behind' }
}

function Expect-Rejected {
    try {
        & $launch
    } catch {
        if ($_.Exception.Message -notmatch 'Download or SHA-256 check failed:') { throw }
        Assert-EmptySandbox
        if ($script:Launched -ne 2) { throw 'An unverified installer was invoked' }
        return
    }
    throw 'Setup accepted a bad download'
}

try {
    foreach ($attempt in 1, 2) {
        & $launch
        Assert-EmptySandbox
        if ($script:Launched -ne $attempt) { throw "Installer did not run on attempt $attempt" }
    }
    foreach ($script:Tampered in 'windows.ps1', 'unix.sh', 'windows.winget') { Expect-Rejected }
    $script:FailedFetch = $true
    Expect-Rejected
    Write-Host '[ok] Windows README: verified launch, second launch, all three tampered files and transport failure'
} finally {
    $env:TEMP = $previousTemp
    $env:TMP = $previousTmp
    Remove-Item -LiteralPath $sandbox -Recurse -Force
}

# GitHub Actions propagates the last native status, including the expected failed fetch.
exit 0
