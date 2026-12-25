# Install this build for the current account. Never overwrite an existing version.
param([switch]$Isolated)
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'LittleCase'
$manifest = Get-Content -LiteralPath (Join-Path $source 'resources/app/package.json') -Raw -Encoding utf8 | ConvertFrom-Json
if ($manifest.name -ne 'littlecase-desktop' -or $manifest.version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid LittleCase package' }
$base = if ($Isolated) { Join-Path $PSScriptRoot 'TestInstall' } else { Join-Path $env:LOCALAPPDATA 'Programs/LittleCase' }
$target = Join-Path $base $manifest.version
if (Test-Path -LiteralPath $target) { throw 'This version already exists. Choose the installed version from the Start menu.' }
New-Item -ItemType Directory -Path $base -Force | Out-Null
Copy-Item -LiteralPath $source -Destination $target -Recurse
$exe = Join-Path $target 'LittleCase.exe'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Missing application executable' }
if (-not $Isolated) {
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) 'LittleCase.lnk'))
    $link.TargetPath = $exe
    $link.WorkingDirectory = $target
    $link.Save()

    # Keep an existing LittleCase management shortcut, and preserve its original target for rollback.
    $adminLink = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'LittleCase 服务管理.lnk'
    if (Test-Path -LiteralPath $adminLink -PathType Leaf) {
        $previous = $shell.CreateShortcut($adminLink)
        $oldBase = Join-Path $env:LOCALAPPDATA 'Programs/LittleCaseConsole'
        $legacy = $previous.TargetPath.StartsWith($oldBase+'\',[StringComparison]::OrdinalIgnoreCase) -and
            [IO.Path]::GetFileName($previous.TargetPath) -eq 'LittleCaseConsole.exe'
        $unified = $previous.TargetPath.StartsWith($base+'\',[StringComparison]::OrdinalIgnoreCase) -and
            [IO.Path]::GetFileName($previous.TargetPath) -eq 'LittleCase.exe' -and $previous.Arguments -eq '--manage'
        if ($legacy -or $unified) {
            Copy-Item -LiteralPath $adminLink -Destination (Join-Path $target 'previous-management.lnk')
            $previous.TargetPath = $exe
            $previous.WorkingDirectory = $target
            $previous.Arguments = '--manage'
            $previous.IconLocation = $exe+',0'
            $previous.Description = 'LittleCase 服务管理'
            $previous.Save()
        }
    }
}
Write-Output 'LittleCase installed.'
