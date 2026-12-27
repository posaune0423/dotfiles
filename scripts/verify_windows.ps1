# Set up a clean Windows with start/windows.ps1 and check what it did. Only for a
# machine that is thrown away afterwards, because it first breaks what Windows
# already has right.
#   powershell -ExecutionPolicy Bypass -File scripts\verify_windows.ps1 -Part windows|linux -Revision <commit on GitHub>
#
# Each part takes a quarter of an hour, so two runners take one each, at the same time.
param(
    [Parameter(Mandatory)][ValidateSet('windows', 'linux')][string]$Part,
    [Parameter(Mandatory)][string]$Revision
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:WSL_UTF8 = '1'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'this changes the machine; run it only on a GitHub runner' }

$Root = Split-Path $PSScriptRoot
$Start = Join-Path $Root 'start\windows.ps1'
$State = Join-Path $env:LOCALAPPDATA 'dotfiles-start'
$RunOnce = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
$Explorer = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'
$Theme = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
$Desktop = 'HKCU:\Control Panel\Desktop'
$Keyboard = 'HKCU:\Control Panel\Keyboard'
$script:Failed = $false

# The later checks still run, so one run shows every failure.
function Assert([string]$Name, [bool]$Ok, $Found = '') {
    if ($Ok) { Write-Host "[ok] $Name" } else { Write-Host "[fail] $Name (found: $Found)"; $script:Failed = $true }
}
function Get-Value([string]$Key, [string]$Name) { (Get-ItemProperty $Key -ErrorAction SilentlyContinue).$Name }
# As a person starts it: a new PowerShell 5.1.
function Start-Setup([string[]]$Options) {
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File $Start -Part $Part @Options | Tee-Object -Variable lines | Out-Host
    $script:Code = $LASTEXITCODE
    $script:Output = $lines -join "`n"
}
Add-Type -Namespace Win32 -Name Taskbar -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct Data { public uint size; public IntPtr window; public uint message; public uint edge; public int left, top, right, bottom; public IntPtr param; }
[DllImport("shell32.dll")] public static extern UIntPtr SHAppBarMessage(uint message, ref Data data);
'@
$bar = New-Object Win32.Taskbar+Data
$bar.size = [Runtime.InteropServices.Marshal]::SizeOf($bar)
function Get-Display { powercfg /query SCHEME_CURRENT SUB_VIDEO VIDEOIDLE | Select-String '0x[0-9a-f]{8}$' | Select-Object -Last 2 | ForEach-Object { [Convert]::ToUInt32($_.Matches[0].Value, 16) } }
function Get-Settings {
    @(
        (Get-Value $Explorer Hidden), (Get-Value $Explorer HideFileExt), (Get-Value $Theme AppsUseLightTheme), (Get-Value $Theme SystemUsesLightTheme)
        (Get-Value $Keyboard KeyboardDelay), (Get-Value $Keyboard KeyboardSpeed)
        ((Get-Value 'HKLM:\SYSTEM\CurrentControlSet\Control\Keyboard Layout' 'Scancode Map') -join ' ')
        ([Win32.Taskbar]::SHAppBarMessage(4, [ref]$bar).ToUInt64() -band 1)
        (Get-Display)
        (Get-Value $Desktop ScreenSaveActive), (Get-Value $Desktop ScreenSaverIsSecure), (Get-Value $Desktop ScreenSaveTimeOut), (Get-Value $Desktop SCRNSAVE.EXE)
        (Get-NetFirewallProfile | ForEach-Object { "$($_.Name)=$($_.Enabled)" })
    ) -join ', '
}

function Get-Links { (wsl.exe --distribution dotfiles -- bash -c "find ~ -path ~/ghq -prune -o -path ~/.cache -prune -o -type l -printf '%p %l\n' | sort | sha256sum") -join '' }
function Show-Disk { Get-PSDrive -PSProvider FileSystem | ForEach-Object { Write-Host ('[disk] {0}: {1:n0} GB free' -f $_.Name, ($_.Free / 1GB)) } }

Write-Host '== a machine that has nothing right'
Show-Disk
wsl.exe --uninstall | Out-Host
Set-NetFirewallProfile -Name Public -Enabled False
Set-ItemProperty $Theme AppsUseLightTheme 1
Set-ItemProperty $Theme SystemUsesLightTheme 1
Set-ItemProperty $Keyboard KeyboardSpeed '10'
if ($Part -eq 'windows') {
    Set-ItemProperty $Desktop ScreenSaveActive '1'
    Set-ItemProperty $Desktop ScreenSaverIsSecure '1'
    Set-ItemProperty $Desktop ScreenSaveTimeOut '2400'
    Set-ItemProperty $Desktop SCRNSAVE.EXE (Join-Path $env:SystemRoot 'System32')
}
powercfg /change monitor-timeout-ac 0
powercfg /change monitor-timeout-dc 10
$bar.param = [IntPtr]0
$null = [Win32.Taskbar]::SHAppBarMessage(10, [ref]$bar)
$before = Get-Settings
Write-Host $before
Assert 'WSL is gone' (-not (Test-Path "$env:ProgramFiles\WSL\wsl.exe"))

if ($Part -eq 'linux') {
    Write-Host '== the saved script path is too long for RunOnce'
    $localAppData = $env:LOCALAPPDATA
    try {
        $env:LOCALAPPDATA = Join-Path $localAppData ('a' * 180)
        Start-Setup '-Yes', '-Revision', $Revision
        Assert 'setup stops before it stages files or changes settings' ($Code -eq 1 -and $Output -match 'too long for Windows RunOnce' -and -not (Test-Path $env:LOCALAPPDATA)) $Code
    } finally {
        $env:LOCALAPPDATA = $localAppData
    }

    Write-Host '== a system drive that is too small'
    # C: of a runner has less than Linux needs.
    Start-Setup '-Yes', '-Revision', $Revision
    Assert 'it stops before it changes anything' ($Code -eq 1 -and $Output -match 'GB left; nothing was changed' -and $Output -notmatch '==>') $Code
}
$folder = @(if ($Part -eq 'linux') { '-LinuxFolder', 'D:\wsl' })

if ($Part -eq 'linux') {
    Write-Host '== a branch name in place of a commit'
    Start-Setup (@('-Yes', '-Revision', 'main') + $folder)
    Assert 'it rejects the revision before setup' ($Code -eq 1 -and $Output -match '-Revision takes a commit of 40 digits' -and $Output -notmatch '==>') $Code
}

if ($Part -eq 'linux' -and (Select-String -Quiet -Path (Join-Path $Root 'start\unix.sh') -Pattern '^REVISION=""')) {
    Write-Host '== no commit to install'
    Start-Setup (@('-Yes') + $folder)
    Assert 'it stops before it changes anything' ($Code -eq 1 -and $Output -match 'no commit to install in Linux' -and $Output -notmatch '==>') $Code
}

Write-Host '== saying no'
'n' | powershell.exe -NoProfile -ExecutionPolicy Bypass -File $Start -Part $Part -Revision $Revision @folder | Tee-Object -Variable lines | Out-Host
Assert 'it stops' ($LASTEXITCODE -eq 1 -and ($lines -join ' ') -match 'This sets up this PC') $LASTEXITCODE
Assert 'and changes nothing' ((Get-Settings) -eq $before) (Get-Settings)

$watch = [Diagnostics.Stopwatch]::StartNew()
if ($Part -eq 'linux') {
    # The runner cannot restart. Simulate both boot times, with a path that
    # would make the old command too long for RunOnce.
    $longFolder = 'D:\wsl ' + ('long directory ' * 7) + 'disk'
    Write-Host '== before and after the restart that WSL needs'
    Set-Content (Join-Path $State 'restart-pending') (Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().ToString('o')
    Start-Setup '-Yes', '-Revision', $Revision, '-LinuxFolder', $longFolder
    Assert 'it asks for the restart' ($Code -eq 3010) $Code
    $command = Get-Value $RunOnce dotfiles-start
    Assert 'RunOnce holds a short resume command' ($command.Length -le 260 -and $command -match 'windows\.ps1" -Resume$') $command
    $saved = Get-Content -Raw (Join-Path $State 'resume.json') | ConvertFrom-Json
    Assert 'it saved the part, revision and full folder' ($saved.Part -eq 'linux' -and $saved.Revision -ceq $Revision -and $saved.LinuxFolder -ceq $longFolder)
    Set-Content (Join-Path $State 'restart-pending') '2000-01-01T00:00:00.0000000Z'
    Remove-ItemProperty $RunOnce dotfiles-start
    Write-Host '== the command that Windows runs after the sign-in'
    cmd.exe /d /c ($command -replace ' -NoExit', '') | Tee-Object -Variable lines | Out-Host
    Assert 'the resumed setup succeeds' ($LASTEXITCODE -eq 0) $LASTEXITCODE
    Assert 'the resumed setup placed the disk in the requested folder' (Test-Path -LiteralPath (Join-Path $longFolder 'ext4.vhdx') -PathType Leaf)
    Assert 'the resume files were cleared' (-not (Test-Path (Join-Path $State 'resume.json')) -and -not (Test-Path (Join-Path $State 'restart-pending')))
} else {
    Start-Setup '-Yes'
    Assert 'Windows-only setup succeeds without a revision' ($Code -eq 0) $Code
}
Write-Host ('[time] whole setup: {0:n0} seconds' -f $watch.Elapsed.TotalSeconds)

Show-Disk

if ($Part -eq 'windows') {
    Write-Host '== settings'
    $after = Get-Settings
    Write-Host $after
    Assert 'hidden files are shown' ((Get-Value $Explorer Hidden) -eq 1)
    Assert 'file extensions are shown' ((Get-Value $Explorer HideFileExt) -eq 0)
    Assert 'apps are dark' ((Get-Value $Theme AppsUseLightTheme) -eq 0)
    Assert 'Windows is dark' ((Get-Value $Theme SystemUsesLightTheme) -eq 0)
    Assert 'keys repeat fast' ((Get-Value $Keyboard KeyboardDelay) -eq '0' -and (Get-Value $Keyboard KeyboardSpeed) -eq '31')
    Assert 'Caps Lock is Control' (((Get-Value 'HKLM:\SYSTEM\CurrentControlSet\Control\Keyboard Layout' 'Scancode Map') -join ' ') -eq '0 0 0 0 0 0 0 0 2 0 0 0 29 0 58 0 0 0 0 0')
    Assert 'the taskbar hides itself' (([Win32.Taskbar]::SHAppBarMessage(4, [ref]$bar).ToUInt64() -band 1) -eq 1)
    $display = Get-Display
    Assert 'the display turns off after 30 minutes on power' ($display[0] -eq 1800) $display[0]
    Assert 'the shorter time on battery stays' ($display[1] -eq 600) $display[1]
    Assert 'the long screen lock timeout was capped' ((Get-Value $Desktop ScreenSaveTimeOut) -eq '1200')
    $defaultSaver = Join-Path $env:SystemRoot 'System32\scrnsave.scr'
    $saver = Get-Value $Desktop SCRNSAVE.EXE
    Assert 'the invalid saver was replaced and the screen locks' ($saver -eq $defaultSaver -and (Test-Path -LiteralPath $saver -PathType Leaf) -and (Get-Value $Desktop ScreenSaveActive) -eq '1' -and (Get-Value $Desktop ScreenSaverIsSecure) -eq '1') $saver
    Assert 'the firewall is on everywhere' (@(Get-NetFirewallProfile | Where-Object { $_.Enabled -ne 'True' }).Count -eq 0)

    Write-Host '== apps'
    Select-String -Path (Join-Path $Root 'start\windows.winget') -Pattern '^    properties: \{ id: ([^,]+),' | ForEach-Object {
        $id = $_.Matches[0].Groups[1].Value
        winget.exe list --id $id --exact --source winget --accept-source-agreements --disable-interactivity | Out-Null
        Assert "$id is installed" ($LASTEXITCODE -eq 0) $LASTEXITCODE
    }
} else {
    Write-Host '== Linux'
    $user = (wsl.exe --distribution dotfiles -- id -un) -join ''
    Assert 'the default user is not root' ($user -and $user -ne 'root') $user
    $head = (wsl.exe --distribution dotfiles -- sh -c 'git -C ~/ghq/github.com/posaune0423/dotfiles rev-parse HEAD') -join ''
    Assert 'the installed clone is at the requested commit' ($LASTEXITCODE -eq 0 -and $head -ceq $Revision) $head
    wsl.exe --distribution dotfiles -- bash -lc 'cd ~/ghq/github.com/posaune0423/dotfiles && git status --short --branch && sh scripts/verify_https.sh' | Out-Host
    Assert 'python3, node, curl, and git reach HTTPS from every shell' ($LASTEXITCODE -eq 0) $LASTEXITCODE
    $links = Get-Links

    Write-Host '== WSL exists but setup stopped before cloning'
    $checkout = '~/ghq/github.com/posaune0423/dotfiles'
    wsl.exe --distribution dotfiles -- sh -c "mv $checkout ${checkout}-test"
    if ($LASTEXITCODE -ne 0) { throw 'could not stage the missing-clone test' }
    try {
        'n' | powershell.exe -NoProfile -ExecutionPolicy Bypass -File $Start -Part all | Tee-Object -Variable lines | Out-Host
        $output = $lines -join "`n"
        Assert 'the missing clone and revision are refused before the Windows plan' ($LASTEXITCODE -eq 1 -and $output -match 'no commit to install in Linux' -and $output -notmatch 'This sets up this PC|==>')
    } finally {
        wsl.exe --distribution dotfiles -- sh -c "mv ${checkout}-test $checkout"
        if ($LASTEXITCODE -ne 0) { throw 'could not restore the test clone' }
    }
}

Write-Host '== a second time'
$watch.Restart()
if ($Part -eq 'linux') {
    # The user already exists even when the first setup was interrupted before sudo was configured.
    wsl.exe --distribution dotfiles --user root -- rm /etc/sudoers.d/dotfiles-start
    Assert 'the test interrupted the Linux sudo setup' ($LASTEXITCODE -eq 0) $LASTEXITCODE
}
Start-Setup (@('-Yes') + $folder)
Write-Host ('[time] second run: {0:n0} seconds' -f $watch.Elapsed.TotalSeconds)
Assert 'it succeeds' ($Code -eq 0) $Code
Assert 'it installs nothing again' ($Output -notmatch '==> (winget|DSC|WSL|Ubuntu)')
if ($Part -eq 'windows') {
    Assert 'winget finds nothing to change' ($Output -match '\[ok\] nothing to change')
    Assert 'the settings are the same' ((Get-Settings) -eq $after) (Get-Settings)

    Write-Host '== a shorter lock timeout and a valid custom saver'
    $customSaver = Join-Path $State 'valid-saver.scr'
    Copy-Item $defaultSaver $customSaver
    Set-ItemProperty $Desktop ScreenSaveTimeOut '600'
    Set-ItemProperty $Desktop SCRNSAVE.EXE $customSaver
    Set-ItemProperty $Desktop ScreenSaverIsSecure '0'
    Start-Setup '-Yes'
    Assert 'the short lock timeout was kept' ($Code -eq 0 -and (Get-Value $Desktop ScreenSaveTimeOut) -eq '600') $Code
    Assert 'the existing saver was kept and secured' ((Get-Value $Desktop SCRNSAVE.EXE) -eq $customSaver -and (Get-Value $Desktop ScreenSaverIsSecure) -eq '1')
} else {
    Assert 'the links in Linux are the same' ((Get-Links) -eq $links)
    wsl.exe --distribution dotfiles -- sudo -n true
    Assert 'the Linux sudo policy was restored' ($LASTEXITCODE -eq 0) $LASTEXITCODE
}

if ($Failed) { exit 1 }
Write-Host '[ok] Windows is set up'
