# Install a dedicated private console. Inject the already verified SSH target and host key at install time.
param([Parameter(Mandatory)][string]$Archive, [Parameter(Mandatory)][string]$Sha256)
$ErrorActionPreference = 'Stop'
$address = $env:LC_VPS_ADDRESS
$account = $env:LC_VPS_ACCOUNT
$publicKey = $env:LC_VPS_HOST_KEY
if ($account -notmatch '^[a-z_][a-z0-9_-]*$' -or $address -notmatch '^[a-zA-Z0-9.-]+$' -or
    $publicKey -notmatch '^ssh-ed25519 [a-zA-Z0-9+/=]+$') { throw 'Verified SSH configuration required' }
if ((Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash -ne $Sha256) { throw 'Console archive mismatch' }
$base = Join-Path $env:LOCALAPPDATA 'Programs\LittleCaseConsole'
$version = '0.2.0'
$target = Join-Path $base $version
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$linkPath = Join-Path $desktop 'LittleCase 服务管理.lnk'
$key = Join-Path $HOME '.ssh\id_ed25519'
$binding = Join-Path $base 'known_hosts'
$config = Join-Path $base 'host.conf'
if (-not (Test-Path -LiteralPath $key -PathType Leaf)) { throw 'Missing local SSH identity' }
foreach ($path in @($target,$linkPath,$config,$binding)) {
    if (Test-Path -LiteralPath $path) { throw 'Existing console or profile, refusing overwrite' }
}
New-Item -ItemType Directory -Path $target | Out-Null
Expand-Archive -LiteralPath $Archive -DestinationPath $target
$app = Join-Path $target 'LittleCaseConsole'
$exe = Join-Path $app 'LittleCaseConsole.exe'
$manifest = Get-Content -LiteralPath (Join-Path $app 'resources\app\package.json') -Raw -Encoding utf8 | ConvertFrom-Json
if ($manifest.name -ne 'littlecase-console' -or $manifest.version -ne $version -or
    -not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Incorrect application bundle' }
[IO.File]::WriteAllText($binding,"littlecase-vps $publicKey`n")
$lines = @(
    'Host littlecase-vps'
    "    HostName $address"
    "    User $account"
    '    HostKeyAlias littlecase-vps'
    '    IdentitiesOnly yes'
    ('    IdentityFile "' + $key.Replace('\','/') + '"')
    ('    UserKnownHostsFile "' + $binding.Replace('\','/') + '"')
    '    GlobalKnownHostsFile none'
    '    HostKeyAlgorithms ssh-ed25519'
    '    UpdateHostKeys no'
    '    StrictHostKeyChecking yes'
)
[IO.File]::WriteAllLines($config,$lines)
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($linkPath)
$shortcut.TargetPath = $exe
$shortcut.WorkingDirectory = $app
$shortcut.Description = '通过 SSH 打开 LittleCase 私有服务管理'
$shortcut.IconLocation = "$exe,0"
$shortcut.Save()
if ($shell.CreateShortcut($linkPath).TargetPath -ne $exe) { throw 'Shortcut verification failed' }
Write-Output 'Console installed and shortcut verified'
