param(
    [switch]$Resume,
    [ValidateSet('all', 'windows', 'linux')][string]$Part = 'all',
    [string]$LinuxFolder = ''
)

function Invoke-DotfilesInstall {
    param([switch]$Resume, [string]$Part = 'all', [string]$LinuxFolder = '')
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    $state = Join-Path $env:LOCALAPPDATA 'dotfiles-start'
    $pending = Join-Path $state 'restart-pending'
    if ((Test-Path -LiteralPath $state) -and ((Get-Item -LiteralPath $state -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'The setup state directory is a link. Kept it as-is.'
    }
    if (-not $Resume -and (Test-Path -LiteralPath $pending)) {
        $digest = Get-ItemPropertyValue -LiteralPath 'HKCU:\Software\dotfiles' -Name resume-sha256 -ErrorAction SilentlyContinue
        if ($digest -notmatch '\A[0-9a-f]{64}\z') {
            throw 'The saved resume script has no pinned SHA-256. Kept it as-is.'
        }
        $savedLauncher = Join-Path $state "$digest.ps1"
        if (-not (Test-Path -LiteralPath $savedLauncher)) {
            # A candidate using the old name may already be waiting to restart.
            $savedLauncher = Join-Path $state 'resume.ps1'
        }
        $optionsPath = Join-Path $state 'resume.json'
        foreach ($path in @($savedLauncher, $optionsPath)) {
            if (-not (Test-Path -LiteralPath $path -PathType Leaf) -or
                ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw 'The saved resume script or options are missing or are links. Kept them as-is.'
            }
        }
        $stream = [IO.File]::OpenRead($savedLauncher)
        try {
            if ((Get-FileHash -InputStream $stream).Hash -ine $digest) {
                throw 'The saved resume script did not pass the SHA-256 check. Kept it as-is.'
            }
            powershell.exe -NoProfile -ExecutionPolicy Bypass -File $savedLauncher
            if ($LASTEXITCODE -notin 0, 3010) { throw "Setup failed ($LASTEXITCODE)." }
        } finally {
            $stream.Dispose()
        }
        return
    }

    $revision = '@DOTFILES_REVISION@'
    $tree = '@DOTFILES_TREE_SHA256@'
    $agentsRevision = '@DOTAGENTS_REVISION@'
    $agentsTree = '@DOTAGENTS_TREE_SHA256@'
    $files = @{
        'install-windows.ps1' = '@WINDOWS_SHA256@'
        'install-unix.sh' = '@UNIX_SHA256@'
        'windows.winget' = '@WINGET_SHA256@'
    }
    if ($revision -cnotmatch '\A[0-9a-f]{40}\z') {
        throw 'Use the install.ps1 asset from a verified dotfiles release.'
    }

    $work = Join-Path ([IO.Path]::GetTempPath()) ('dotfiles-setup-' + [Guid]::NewGuid())
    New-Item -ItemType Directory -Path $work | Out-Null
    try {
        foreach ($name in $files.Keys) {
            $path = Join-Path $work $name
            $url = "https://raw.githubusercontent.com/posaune0423/dotfiles/$revision/scripts/$name"
            curl.exe -qfsSL --proto '=https' --proto-redir '=https' --retry 3 $url -o $path
            if ($LASTEXITCODE -ne 0) { throw "Could not download $name." }
            if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $files[$name]) {
                throw "$name has the wrong SHA-256."
            }
        }

        $resumeLauncher = Join-Path $work 'resume.ps1'
        $body = (Get-Command Invoke-DotfilesInstall -CommandType Function).ScriptBlock.ToString()
        [IO.File]::WriteAllText($resumeLauncher, ('function Invoke-DotfilesInstall {' + $body + "}`r`nInvoke-DotfilesInstall -Resume`r`n"), [Text.Encoding]::ASCII)
        $options = @('-Part', $Part, '-Revision', $revision, '-Tree', $tree, '-AgentsRevision', $agentsRevision,
            '-AgentsTree', $agentsTree, '-UnixSha256', $files['install-unix.sh'], '-WingetSha256', $files['windows.winget'],
            '-TrustedResume', $resumeLauncher)
        if ($LinuxFolder) { $options += '-LinuxFolder', $LinuxFolder }
        if ($Resume) { $options += '-Resume' }
        powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $work 'install-windows.ps1') @options
        if ($LASTEXITCODE -notin 0, 3010) { throw "Setup failed ($LASTEXITCODE)." }
    } finally {
        Remove-Item -LiteralPath $work -Recurse -Force
    }
}

Invoke-DotfilesInstall -Resume:$Resume -Part $Part -LinuxFolder $LinuxFolder
