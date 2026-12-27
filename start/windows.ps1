# Set up a Windows 11 PC from nothing: apps and settings with winget, and the
# command line tools of this repository in WSL. Says what it will change and asks
# first. Safe to run again: it skips what is already there. ASCII only, for the
# PowerShell 5.1 that comes with Windows.
#   powershell -ExecutionPolicy Bypass -File start\windows.ps1 [-Yes] [-Part windows|linux] [-LinuxFolder D:\wsl] [-Revision <commit>]
#
# README.md has the command that downloads this file and checks its hash. After a
# change here, run `bun scripts/start-files.ts --write`.
[CmdletBinding()]
param(
    [switch]$Yes,
    # Only the apps and settings of Windows, or only the tools in WSL.
    [ValidateSet('all', 'windows', 'linux')][string]$Part = 'all',
    # Where the disk of the Linux distribution goes, when the system drive is small.
    [string]$LinuxFolder = '',
    # Pass the same commit to start/unix.sh, including after a restart.
    [string]$Revision = '',
    # Used by the saved RunOnce command.
    [switch]$Resume
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:WSL_UTF8 = '1'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

$Source = 'https://raw.githubusercontent.com/posaune0423/dotfiles/main'
# What the restart needs stays here, so the second half runs what you agreed to.
$State = Join-Path $env:LOCALAPPDATA 'dotfiles-start'
$Pending = Join-Path $State 'restart-pending'
$ResumeOptions = Join-Path $State 'resume.json'
$SavedScript = Join-Path $State 'windows.ps1'
$ResumeCommand = 'powershell.exe -NoProfile -NoExit -ExecutionPolicy Bypass -File "{0}" -Resume' -f $SavedScript
$Configured = Join-Path $State 'configured'
$Distribution = 'dotfiles'
$Arm = $env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64'

$Files = @(
    @{ Path = 'start/unix.sh'; Sha256 = 'd6d9959ed261f247c230bc0622c3ae1f8d0ff1d5ccc70036adbf29a62cd6c624' }
    @{ Path = 'start/windows.winget'; Sha256 = 'c3e82ffbed8f51c56340bf04248867b3f652c641a06fd23757534f702624bb39' }
)
$WingetVersion = [version]'1.30.320'
$WingetUrl = 'https://github.com/microsoft/winget-cli/releases/download/v1.30.320'
$WingetSha256 = 'b2e5161a4e767b18965712a709ddb1b9c01e277a315deb0e125637fa2e627a3c'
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
    if ((Test-Path $Path) -and (Get-FileHash $Path).Hash -eq $Sha256) { return }
    curl.exe --fail --silent --show-error --location --proto '=https' --retry 3 $Url --output "$Path.unchecked"
    if ($LASTEXITCODE -ne 0) { Stop-Setup "cannot download $Url" }
    $actual = (Get-FileHash "$Path.unchecked").Hash
    if ($actual -ne $Sha256) {
        Remove-Item "$Path.unchecked"
        Stop-Setup "$Url has the hash $actual, not $Sha256"
    }
    Move-Item -Force "$Path.unchecked" $Path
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
    $package = Join-Path $State 'winget.msixbundle'
    $zip = Join-Path $State 'winget-dependencies.zip'
    $dependencies = Join-Path $State 'winget-dependencies'
    Get-Checked "$WingetUrl/Microsoft.DesktopAppInstaller_8wekyb3d8bbwe.msixbundle" $WingetSha256 $package -SignedByMicrosoft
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
        $msi = Join-Path $State 'wsl.msi'
        Get-Checked $WslUrl $WslSha256 $msi -SignedByMicrosoft
    }
    $command = @"
`$ErrorActionPreference = 'Stop'
`$ProgressPreference = 'SilentlyContinue'
`$restart = `$false
if ('$($msi.Replace("'", "''"))') {
    # Any program of the user can write to the first place, so check the hash again
    # in one that only administrators can write to.
    `$msi = Join-Path `$env:ProgramFiles 'dotfiles-wsl.msi'
    Copy-Item -Force '$($msi.Replace("'", "''"))' `$msi
    if ((Get-FileHash `$msi).Hash -ne '$WslSha256') { Remove-Item `$msi; exit 1 }
    `$code = (Start-Process msiexec.exe -ArgumentList '/i', ('"' + `$msi + '"'), '/qn', '/norestart' -Wait -PassThru).ExitCode
    Remove-Item `$msi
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

function Request-Restart {
    @{ Part = $Part; Revision = $Revision; LinuxFolder = $LinuxFolder } |
        ConvertTo-Json -Compress | Set-Content -LiteralPath $ResumeOptions -Encoding UTF8
    Set-Content -Path $Pending -Value (Get-BootTime)
    $runOnce = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
    if (-not (Test-Path $runOnce)) { New-Item $runOnce | Out-Null }
    Set-ItemProperty $runOnce dotfiles-start $ResumeCommand
    Write-Host 'Windows has to restart for WSL. The rest runs by itself after you sign in.'
    # Never without asking, because it can close files that are not saved.
    if (-not $Yes -and (Read-Host 'Save your work. Restart now? [y/N]') -match '^(y|yes)$') { Restart-Computer -Force }
    Write-Host '[restart] restart Windows when you are ready'
    exit 3010
}

function Install-Distribution {
    $image = Join-Path $State 'ubuntu.wsl'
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

function Test-LinuxClone([string]$Name) {
    try {
        wsl.exe --distribution $Distribution --user $Name --cd '~' --exec git --no-optional-locks --git-dir ghq/github.com/posaune0423/dotfiles/.git rev-parse --verify 'HEAD^{commit}' 2>$null | Out-Null
        $LASTEXITCODE -eq 0
    } catch {
        $false
    }
}

# Run again when a run was cut off here.
function Add-LinuxUser([string]$Name) {
    # wsl -u root already needs no password, so a password for sudo would protect nothing.
    wsl.exe --distribution $Distribution --user root -- sh -c "{ id -u $name > /dev/null 2>&1 || useradd --create-home --shell /bin/bash --groups sudo $name; } && echo '$name ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/dotfiles-start && chmod 440 /etc/sudoers.d/dotfiles-start"
    if ($LASTEXITCODE -ne 0) { Stop-Setup "the Linux user $name was not made" }
    wsl.exe --manage $Distribution --set-default-user $name
    if ($LASTEXITCODE -ne 0) { Stop-Setup "$name is not the default Linux user" }
}

# Only after a run that set everything, because the comparison takes minutes.
function Test-Configuration {
    if (-not (Test-Path $Configured)) { return $false }
    winget.exe configure test --file (Join-Path $State 'windows.winget') --accept-configuration-agreements --disable-interactivity | Out-Null
    $LASTEXITCODE -eq 0
}
function Set-Configuration {
    winget.exe configure --file (Join-Path $State 'windows.winget') --accept-configuration-agreements --disable-interactivity
    $script:ConfigurationFailed = $LASTEXITCODE -ne 0
    if (-not $ConfigurationFailed) { New-Item -ItemType File -Force $Configured | Out-Null }
}

function Install-LinuxTools {
    $options = @('--yes')
    if ($Revision) { $options += '--revision', $Revision }
    wsl.exe --distribution $Distribution --cd $State -- sh ./unix.sh @options
    if ($LASTEXITCODE -ne 0) { Stop-Setup 'the tools in WSL were not set up; see the messages above' }
}

if ([Environment]::OSVersion.Version.Build -lt 22000) { Stop-Setup 'this needs Windows 11' }
if ($Resume) {
    if (-not (Test-Path $Pending) -or -not (Test-Path $ResumeOptions -PathType Leaf)) {
        Stop-Setup 'no saved restart options; rerun setup with the original options'
    }
    try { $saved = Get-Content -Raw -LiteralPath $ResumeOptions | ConvertFrom-Json } catch {
        Stop-Setup 'cannot read the saved restart options; rerun setup with the original options'
    }
    if ($saved.Part -notin 'all', 'linux' -or $saved.Revision -isnot [string] -or $saved.LinuxFolder -isnot [string]) {
        Stop-Setup 'invalid saved restart options; rerun setup with the original options'
    }
    $Yes = $true
    $Part = $saved.Part
    $Revision = $saved.Revision
    $LinuxFolder = $saved.LinuxFolder
}
if (($PSBoundParameters.ContainsKey('Revision') -or $Revision) -and $Revision -cnotmatch '\A[0-9a-f]{40}\z') {
    Stop-Setup '-Revision takes a commit of 40 digits'
}
$windows = $Part -ne 'linux'
$linux = $Part -ne 'windows'
$hasPending = $linux -and (Test-Path $Pending)
$restartPending = $hasPending -and (Get-Content $Pending) -eq (Get-BootTime)
$needsWsl = $linux -and ((Get-WslVersion) -lt $WslVersion -or -not (Test-WslFeature))
if (($needsWsl -or $restartPending) -and $ResumeCommand.Length -gt 260) {
    Stop-Setup 'the saved script path is too long for Windows RunOnce; use a shorter LOCALAPPDATA path before setting up WSL'
}
New-Item -ItemType Directory -Force $State | Out-Null
foreach ($file in $Files) {
    $target = Join-Path $State (Split-Path -Leaf $file.Path)
    # A clone has them already.
    $beside = Join-Path $PSScriptRoot (Split-Path -Leaf $file.Path)
    if ($beside -ne $target -and (Test-Path $beside) -and (Get-FileHash $beside).Hash -eq $file.Sha256) { Copy-Item -Force $beside $target }
    Get-Checked "$Source/$($file.Path)" $file.Sha256 $target
}
if ($PSCommandPath -ne $SavedScript) { Copy-Item -Force $PSCommandPath $SavedScript }

$needsDistribution = $false
if ($linux) {
    $linuxUser = Get-LinuxUser
    $hasRevision = $Revision -or (Select-String -Quiet -CaseSensitive -Path (Join-Path $State 'unix.sh') -Pattern '^REVISION="[0-9a-f]{40}"$')
    # A known revision can be saved without starting WSL before the restart.
    if (-not $restartPending) { $needsDistribution = -not (Test-Distribution) }
    if (-not $hasRevision -and ($needsDistribution -or -not (Test-LinuxClone $linuxUser))) {
        Stop-Setup 'no commit to install in Linux; nothing was changed. Name one with -Revision <40 digits>, or leave Linux out with -Part windows.'
    }
}
if ($restartPending) { Request-Restart }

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
    Select-String -Path (Join-Path $State 'windows.winget') -Pattern '^  - name: (.+)$' | ForEach-Object { Write-Host "      $($_.Matches[0].Groups[1].Value)" }
    Write-Host '    You agree to the licences of these apps. Settings that you changed by hand get the values of this repository.'
}
if ($linux) { Write-Host '  - install Nix and the tools and settings of this repository in WSL (downloads several GB)' }
if (-not $Yes) {
    if ((Read-Host 'Go on? [y/N]') -notmatch '^(y|yes)$') { Stop-Setup 'stopped, nothing was changed' }
}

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
}
Write-Host '[ok] done.'
if ($windows) { Write-Host 'Sign out and in once for the keyboard.' }
if ($linux) { Write-Host "`"wsl -d $Distribution`" opens Linux." }
Write-Host 'What is left to do by hand: https://github.com/posaune0423/dotfiles/blob/main/docs/manual-steps.md'
