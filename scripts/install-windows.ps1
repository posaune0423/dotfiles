# The verified release entry invokes this script with pinned payloads.
[CmdletBinding()]
param(
    # Only the apps and settings of Windows, or only the tools in WSL.
    [ValidateSet('all', 'windows', 'linux')][string]$Part = 'all',
    # Where the disk of the Linux distribution goes, when the system drive is small.
    [string]$LinuxFolder = '',
    # Pass the same pins to install-unix.sh, including after a restart.
    [string]$Revision = '',
    [string]$Tree = '',
    [string]$AgentsRevision = '',
    [string]$AgentsTree = '',
    [string]$UnixSha256 = '',
    [string]$WingetSha256 = '',
    [string]$TrustedResume = '',
    # Used by the saved RunOnce command.
    [switch]$Resume
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:WSL_UTF8 = '1'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

# What the restart needs stays here, so the second half runs what you agreed to.
$State = Join-Path $env:LOCALAPPDATA 'dotfiles-start'
$Pending = Join-Path $State 'restart-pending'
$ResumeOptions = Join-Path $State 'resume.json'
$ResumeRegistry = 'HKCU:\Software\dotfiles'
$Configured = Join-Path $State 'configured'
$Distribution = 'dotfiles'
$Arm = $env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64'

$Files = @{
    'install-unix.sh' = $UnixSha256
    'windows.winget' = $WingetSha256
}
$WingetVersion = [version]'1.30.320'
$WingetUrl = 'https://github.com/microsoft/winget-cli/releases/download/v1.30.320'
$WingetBundleSha256 = 'b2e5161a4e767b18965712a709ddb1b9c01e277a315deb0e125637fa2e627a3c'
$WingetDependenciesSha256 = '30201a7a84d2204ec2f22729794f86f726cde5c6f33437d1e54a2bc113b500a0'
$DscVersion = [version]'3.3.0'
$WslVersion = [version]'3.0.5'
if ($Arm) {
    $WslUrl = 'https://github.com/microsoft/WSL/releases/download/3.0.5/wsl.3.0.5.0.arm64.msi'
    $WslSha256 = '0596d4e3f4df1d7c78eed39ac83576863a9fd663c90fac35f76ba7d2c8d79157'
    $UbuntuUrl = 'https://cdimages.ubuntu.com/releases/24.04.5/release/ubuntu-24.04.5-wsl-arm64.wsl'
    $UbuntuSha256 = '74478b5024d9047397ba79d17c27f73caf85ada4988f88cffc2892d65e6a806b'
} else {
    $WslUrl = 'https://github.com/microsoft/WSL/releases/download/3.0.5/wsl.3.0.5.0.x64.msi'
    $WslSha256 = '2313efc5873e3f8552f42e77f950fabd913c0289078fa89d2100f3421a525eaa'
    $UbuntuUrl = 'https://releases.ubuntu.com/24.04.5/ubuntu-24.04.5-wsl-amd64.wsl'
    $UbuntuSha256 = 'bb415d824822c4b878125729af451a5d18fb13d1cf5cbed9a7393ad64ac6039e'
}

function Stop-Setup([string]$Message) {
    Write-Host "[fail] $Message"
    exit 1
}

# The file exists only when the hash is right.
function Get-Checked([string]$Url, [string]$Sha256, [string]$Path, [switch]$SignedByMicrosoft) {
    if (-not (Test-Path -LiteralPath $Path) -or (Get-FileHash -LiteralPath $Path).Hash -ne $Sha256) {
        curl.exe -qfsSL --proto '=https' --proto-redir '=https' --retry 3 $Url --output "$Path.unchecked"
        if ($LASTEXITCODE -ne 0) { Stop-Setup "cannot download $Url" }
        $actual = (Get-FileHash -LiteralPath "$Path.unchecked").Hash
        if ($actual -ne $Sha256) {
            Remove-Item -LiteralPath "$Path.unchecked"
            Stop-Setup "$Url has the hash $actual, not $Sha256"
        }
        Move-Item -LiteralPath "$Path.unchecked" -Destination $Path -Force
    }
    if ($SignedByMicrosoft) {
        $signature = Get-AuthenticodeSignature $Path
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation,') {
            Remove-Item $Path
            Stop-Setup "$Url is not signed by Microsoft"
        }
    }
}

function Invoke-Step([string]$Name, [scriptblock]$Action) {
    Write-Host "==> $Name"
    $watch = [Diagnostics.Stopwatch]::StartNew()
    & $Action | Out-Host
    Write-Host ('[time] {0}: {1:n0} seconds' -f $Name, $watch.Elapsed.TotalSeconds)
}

function Get-WingetVersion {
    if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) { return [version]'0.0' }
    if ("$(winget.exe --version)" -match '(\d+\.\d+\.\d+)') { [version]$Matches[1] } else { [version]'0.0' }
}
function Get-DscVersion {
    $package = Get-AppxPackage Microsoft.DesiredStateConfiguration | Select-Object -First 1
    if ($package) { [version]$package.Version } else { [version]'0.0' }
}
# Without WSL, Windows has a wsl.exe that only offers to install it.
function Get-WslVersion {
    $program = Join-Path $env:ProgramFiles 'WSL\wsl.exe'
    if (Test-Path $program) { (Get-Item $program).VersionInfo.FileVersionRaw } else { [version]'0.0' }
}
function Test-WslFeature {
    $feature = Get-CimInstance Win32_OptionalFeature -Filter "Name='VirtualMachinePlatform'"
    [bool]($feature -and $feature.InstallState -eq 1)
}
function Test-Distribution {
    if ((Get-WslVersion) -lt $WslVersion) { return $false }
    @(wsl.exe --list --quiet | ForEach-Object { $_.Trim() }) -contains $Distribution
}
function Get-BootTime { (Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().ToString('o') }

function Install-Winget {
    $package = Join-Path $PSScriptRoot 'winget.msixbundle'
    $zip = Join-Path $PSScriptRoot 'winget-dependencies.zip'
    $dependencies = Join-Path $PSScriptRoot 'winget-dependencies'
    Get-Checked "$WingetUrl/Microsoft.DesktopAppInstaller_8wekyb3d8bbwe.msixbundle" $WingetBundleSha256 $package -SignedByMicrosoft
    Get-Checked "$WingetUrl/DesktopAppInstaller_Dependencies.zip" $WingetDependenciesSha256 $zip
    Expand-Archive -Force $zip $dependencies
    $folder = Join-Path $dependencies $(if ($Arm) { 'arm64' } else { 'x64' })
    # One that is already there in a newer version is fine.
    foreach ($file in Get-ChildItem $folder -File) {
        try { Add-AppxPackage $file.FullName } catch { if ("$_" -notmatch '0x80073D06') { throw } }
    }
    Add-AppxPackage $package -ForceApplicationShutdown
    if ((Get-WingetVersion) -lt $WingetVersion) { Stop-Setup 'winget is still too old; sign out, sign in, and run this again' }
    Remove-Item -Recurse -Force $package, $zip, $dependencies
}

function Install-Dsc {
    winget.exe install --id Microsoft.DSC --exact --version "$DscVersion" --source winget --accept-source-agreements --accept-package-agreements --disable-interactivity
    if ($LASTEXITCODE -ne 0) { Stop-Setup 'DSC was not installed' }
}

# Returns whether Windows has to restart. The only step that asks for administrator
# rights by itself.
function Install-Wsl {
    $msi = ''
    if ((Get-WslVersion) -lt $WslVersion) {
        $msi = Join-Path $PSScriptRoot 'wsl.msi'
        Get-Checked $WslUrl $WslSha256 $msi -SignedByMicrosoft
    }
    $command = @"
`$ErrorActionPreference = 'Stop'
`$ProgressPreference = 'SilentlyContinue'
`$restart = `$false
if ('$($msi.Replace("'", "''"))') {
    # Any program of the user can write to the first place, so check the hash again
    # in one that only administrators can write to.
    `$directory = Join-Path `$env:ProgramFiles ('dotfiles-wsl-' + [Guid]::NewGuid())
    New-Item -ItemType Directory `$directory | Out-Null
    try {
        `$msi = Join-Path `$directory 'wsl.msi'
        Copy-Item -LiteralPath '$($msi.Replace("'", "''"))' -Destination `$msi
        if ((Get-FileHash -LiteralPath `$msi).Hash -ne '$WslSha256') { exit 1 }
        `$code = (Start-Process msiexec.exe -ArgumentList '/i', ('"' + `$msi + '"'), '/qn', '/norestart' -Wait -PassThru).ExitCode
    } finally {
        Remove-Item -LiteralPath `$directory -Recurse -Force
    }
    if (`$code -notin 0, 3010) { exit 1 }
    `$restart = `$code -eq 3010
}
`$feature = Enable-WindowsOptionalFeature -Online -FeatureName VirtualMachinePlatform -All -NoRestart
if (`$restart -or `$feature.RestartNeeded) { exit 3010 }
exit 0
"@
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
    $process = Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile', '-EncodedCommand', $encoded
    if ($process.ExitCode -notin 0, 3010) { Stop-Setup "WSL was not installed ($($process.ExitCode))" }
    if ($msi) { Remove-Item $msi }
    $script:RestartNeeded = $process.ExitCode -eq 3010
}

function Get-ResumeCommand {
    param([string]$Digest)
    # RunOnce permits 260 characters. Hold a read lock from verification through invocation.
    'powershell -NoP -NoE -EP Bypass -C "$h=''@HASH@'';$p=$env:LOCALAPPDATA+''\dotfiles-start\''+$h+''.ps1'';$s=[IO.File]::OpenRead($p);try{if((Get-FileHash -Inp $s).Hash-ne$h){throw ''SHA''}&$p}finally{$s.Close()}"'.Replace('@HASH@', $Digest)
}

function Request-Restart {
    $savedScript = Join-Path $State "$ResumeDigest.ps1"
    $existing = Get-Item -LiteralPath $savedScript -Force -ErrorAction SilentlyContinue
    if ($existing -and ($existing.PSIsContainer -or ($existing.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
        Stop-Setup 'the saved resume script path is a directory or link; kept it as-is'
    }
    if (-not $existing) { [IO.File]::Copy($TrustedResume, $savedScript) }
    if ((Get-FileHash -LiteralPath $savedScript).Hash -cne $ResumeDigest) {
        Stop-Setup 'the saved resume script did not pass the SHA-256 check; kept it as-is'
    }
    if (-not $Resume) {
        @{ Part = $Part; Revision = $Revision; Tree = $Tree; AgentsRevision = $AgentsRevision;
            AgentsTree = $AgentsTree; UnixSha256 = $UnixSha256; WingetSha256 = $WingetSha256; LinuxFolder = $LinuxFolder } |
            ConvertTo-Json -Compress | Set-Content -LiteralPath $ResumeOptions -Encoding UTF8
        if (-not (Test-Path -LiteralPath $ResumeRegistry)) { New-Item -Path $ResumeRegistry | Out-Null }
        Set-ItemProperty -LiteralPath $ResumeRegistry -Name resume-sha256 -Value $ResumeDigest
    }
    Set-Content -Path $Pending -Value (Get-BootTime)
    $runOnce = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
    if (-not (Test-Path $runOnce)) { New-Item $runOnce | Out-Null }
    Set-ItemProperty $runOnce dotfiles-start $ResumeCommand
    Write-Host 'Windows has to restart for WSL. The rest runs by itself after you sign in.'
    Write-Host '[restart] restart Windows when you are ready'
    exit 3010
}

function Install-Distribution {
    $image = Join-Path $PSScriptRoot 'ubuntu.wsl'
    Get-Checked $UbuntuUrl $UbuntuSha256 $image
    $options = @('--install', '--from-file', $image, '--name', $Distribution, '--no-launch')
    if ($LinuxFolder) { $options += '--location', $LinuxFolder }
    wsl.exe @options
    if ($LASTEXITCODE -ne 0) { Stop-Setup 'the Linux distribution was not installed; check that virtualization is on in the UEFI settings' }
    Remove-Item $image
}

function Get-LinuxUser {
    $name = $env:USERNAME.ToLowerInvariant() -replace '[^a-z0-9_-]', ''
    if ($name -notmatch '^[a-z_][a-z0-9_-]{0,31}$' -or $name -eq 'root') { return 'me' }
    $name
}

# Run again when a run was cut off here.
function Add-LinuxUser([string]$Name) {
    # wsl -u root already needs no password, so a password for sudo would protect nothing.
    $current = "$(wsl.exe --distribution $Distribution -- id -un)".Trim()
    if ($LASTEXITCODE -ne 0 -or $current -notin 'root', $Name) {
        Stop-Setup 'WSL already uses a different default user; kept that user as-is'
    }
    $command = @'
set -eu
policy=/etc/sudoers.d/dotfiles-start
rule='__NAME__ ALL=(ALL) NOPASSWD: ALL'
[ ! -L "$policy" ] || exit 1
if [ -e "$policy" ]; then
    [ -f "$policy" ] && [ "$(cat "$policy")" = "$rule" ] || exit 1
fi
id -u '__NAME__' >/dev/null 2>&1 || useradd --create-home --shell /bin/bash --groups sudo '__NAME__'
if [ ! -e "$policy" ]; then
    umask 0337
    set -C
    printf '%s\n' "$rule" > "$policy"
fi
'@
    $encoded = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes($command.Replace('__NAME__', $Name).Replace([string][char]13, '')))
    wsl.exe --distribution $Distribution --user root -- sh -c "printf '%s' '$encoded' | base64 -d | sh"
    if ($LASTEXITCODE -ne 0) { Stop-Setup "the Linux user $name was not made" }
    if ($current -ne $Name) {
        wsl.exe --manage $Distribution --set-default-user $name
        if ($LASTEXITCODE -ne 0) { Stop-Setup "$name is not the default Linux user" }
    }
}

# Only after a run that set everything, because the comparison takes minutes.
function Test-Configuration {
    if (-not (Test-Path $Configured)) { return $false }
    winget.exe configure test --file (Join-Path $PSScriptRoot 'windows.winget') --accept-configuration-agreements --disable-interactivity | Out-Null
    $LASTEXITCODE -eq 0
}
function Set-Configuration {
    winget.exe configure --file (Join-Path $PSScriptRoot 'windows.winget') --accept-configuration-agreements --disable-interactivity
    $script:ConfigurationFailed = $LASTEXITCODE -ne 0
    if (-not $ConfigurationFailed) { New-Item -ItemType File -Force $Configured | Out-Null }
}

function Install-LinuxTools {
    $options = @('--revision', $Revision, '--tree', $Tree, '--agents-revision', $AgentsRevision, '--agents-tree', $AgentsTree)
    wsl.exe --distribution $Distribution --cd $PSScriptRoot -- sh ./install-unix.sh @options
    if ($LASTEXITCODE -ne 0) { Stop-Setup 'the tools in WSL were not set up; see the messages above' }
}

if ([Environment]::OSVersion.Version.Build -lt 22000) { Stop-Setup 'this needs Windows 11' }
if ($Revision -cnotmatch '\A[0-9a-f]{40}\z' -or $AgentsRevision -cnotmatch '\A[0-9a-f]{40}\z') {
    Stop-Setup 'the setup release needs two 40-digit commits'
}
foreach ($digest in @($Tree, $AgentsTree, $UnixSha256, $WingetSha256)) {
    if ($digest -cnotmatch '\A[0-9a-f]{64}\z') { Stop-Setup 'the setup release must pin every SHA-256' }
}
if (-not (Test-Path -LiteralPath $TrustedResume -PathType Leaf)) { Stop-Setup 'the verified resume entry is missing' }
if ((Test-Path -LiteralPath $State) -and ((Get-Item -LiteralPath $State -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    Stop-Setup 'the setup state directory is a link; kept it as-is'
}
foreach ($name in $Files.Keys) {
    $beside = Join-Path $PSScriptRoot $name
    if (-not (Test-Path -LiteralPath $beside -PathType Leaf) -or (Get-FileHash -LiteralPath $beside).Hash -ine $Files[$name]) {
        Stop-Setup "$name did not pass the SHA-256 check"
    }
}

$ResumeDigest = (Get-FileHash -LiteralPath $TrustedResume).Hash
if ($Resume) {
    if (-not (Test-Path $Pending) -or -not (Test-Path $ResumeOptions -PathType Leaf)) {
        Stop-Setup 'no saved restart options; rerun setup with the original options'
    }
    try { $saved = Get-Content -Raw -LiteralPath $ResumeOptions | ConvertFrom-Json } catch {
        Stop-Setup 'cannot read the saved restart options; rerun setup with the original options'
    }
    if ($saved.Part -notin 'all', 'linux' -or $saved.LinuxFolder -isnot [string] -or
        $saved.Revision -cne $Revision -or $saved.Tree -cne $Tree -or
        $saved.AgentsRevision -cne $AgentsRevision -or $saved.AgentsTree -cne $AgentsTree -or
        $saved.UnixSha256 -cne $UnixSha256 -or $saved.WingetSha256 -cne $WingetSha256 -or
        (Get-ItemPropertyValue -LiteralPath $ResumeRegistry -Name resume-sha256 -ErrorAction SilentlyContinue) -cne $ResumeDigest) {
        Stop-Setup 'saved restart options do not match the verified setup release'
    }
    $Part = $saved.Part
    $LinuxFolder = $saved.LinuxFolder
}
$windows = $Part -ne 'linux'
$linux = $Part -ne 'windows'
$hasPending = $linux -and (Test-Path $Pending)
$restartPending = $hasPending -and (Get-Content $Pending) -eq (Get-BootTime)
$needsWsl = $linux -and ((Get-WslVersion) -lt $WslVersion -or -not (Test-WslFeature))
$ResumeCommand = Get-ResumeCommand $ResumeDigest
if (($needsWsl -or $restartPending) -and $ResumeCommand.Length -gt 260) {
    Stop-Setup 'the verified restart command is too long for Windows RunOnce'
}
$needsDistribution = $false
if ($linux) {
    $linuxUser = Get-LinuxUser
    if (-not $restartPending) { $needsDistribution = -not (Test-Distribution) }
}

$needsWinget = $windows -and (Get-WingetVersion) -lt $WingetVersion
$needsDsc = $windows -and (Get-DscVersion) -lt $DscVersion
if ($needsDistribution) {
    # The first setup took 28 GB on a test machine.
    $drive = if ($LinuxFolder) { Split-Path -Qualifier $LinuxFolder } else { $env:SystemDrive }
    $free = (Get-PSDrive $drive.TrimEnd(':')).Free / 1GB
    if ($free -lt 35) { Stop-Setup ('the Linux tools need 35 GB on {0}, which has {1:n0} GB left; nothing was changed. -LinuxFolder takes another drive, and -Part windows leaves them out.' -f $drive, $free) }
}
Write-Host 'This sets up this PC. It will:'
if ($needsWinget) { Write-Host "  - update winget to $WingetVersion" }
if ($needsDsc) { Write-Host "  - install DSC $DscVersion, which winget needs for settings" }
if ($needsWsl) { Write-Host "  - install WSL $WslVersion and turn on its virtual machine (administrator, and Windows may have to restart)" }
if ($needsDistribution) { Write-Host "  - add Ubuntu 24.04 to WSL with the name `"$Distribution`", and a Linux user who needs no password for sudo" }
if ($windows) {
    Write-Host '  - set and install these where they are missing (administrator for some):'
    Select-String -Path (Join-Path $PSScriptRoot 'windows.winget') -Pattern '^  - name: (.+)$' | ForEach-Object { Write-Host "      $($_.Matches[0].Groups[1].Value)" }
    Write-Host '    You agree to the licences of these apps. Settings that you changed by hand get the values of this repository.'
}
if ($linux) { Write-Host '  - install Nix and the tools and settings of this repository in WSL (downloads several GB)' }
New-Item -ItemType Directory -Force $State | Out-Null
foreach ($name in @('restart-pending', 'resume.json', 'configured')) {
    $target = Join-Path $State $name
    $existing = Get-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue
    if ($existing -and ($existing.PSIsContainer -or ($existing.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
        Stop-Setup "$target is a directory or link; kept it as-is"
    }
}
if ($restartPending) { Request-Restart }

$RestartNeeded = $false
$ConfigurationFailed = $false
if ($needsWinget) { Invoke-Step 'winget' { Install-Winget } }
if ($needsDsc) { Invoke-Step 'DSC' { Install-Dsc } }
if ($needsWsl) {
    Invoke-Step 'WSL' { Install-Wsl }
    if ($RestartNeeded) { Request-Restart }
}
if ($windows) {
    Invoke-Step 'apps and settings' {
        if (Test-Configuration) { '[ok] nothing to change' } else { Set-Configuration }
    }
}
if ($linux) {
    if (-not (Test-Distribution)) { Invoke-Step 'Ubuntu' { Install-Distribution } }
    Invoke-Step 'Linux user' { Add-LinuxUser $linuxUser }
    Invoke-Step 'tools in WSL' { Install-LinuxTools }
}

if ($ConfigurationFailed) { Stop-Setup 'winget could not set up everything; see "apps and settings" above. Run this again to try only those.' }
if ($hasPending) {
    Remove-Item -LiteralPath $Pending
    if (Test-Path $ResumeOptions) { Remove-Item -LiteralPath $ResumeOptions }
    Remove-ItemProperty -LiteralPath $ResumeRegistry -Name resume-sha256 -ErrorAction SilentlyContinue
    $runOnce = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
    Remove-ItemProperty -LiteralPath $runOnce -Name dotfiles-start -ErrorAction SilentlyContinue
}
Write-Host '[ok] done.'
if ($windows) { Write-Host 'Sign out and in once for the keyboard.' }
if ($linux) { Write-Host "`"wsl -d $Distribution`" opens Linux." }
Write-Host "Manual steps: https://github.com/posaune0423/dotfiles/blob/$Revision/docs/manual-steps.md"
