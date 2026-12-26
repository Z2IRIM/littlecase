# Sign only an operator-verified Windows archive. The private key stays in the user's CNG store.
[CmdletBinding(DefaultParameterSetName='Sign')]
param(
    [Parameter(Mandatory, ParameterSetName='Init')][switch]$Initialize,
    [Parameter(Mandatory, ParameterSetName='Sign')][string]$Archive,
    [Parameter(Mandatory, ParameterSetName='Sign')][string]$SHA256,
    [Parameter(Mandatory, ParameterSetName='Sign')][string]$Notes
)
$ErrorActionPreference = 'Stop'
$keyName = 'LittleCase.Release.Windows.x64.v1'
$publicFile = Join-Path $PSScriptRoot '../desktop/update-key.json'
if ($Initialize) {
    if (Test-Path -LiteralPath $publicFile) { throw 'Release trust anchor already configured' }
    if (![Security.Cryptography.CngKey]::Exists($keyName)) {
        $params = [Security.Cryptography.CngKeyCreationParameters]::new()
        $params.KeyUsage = [Security.Cryptography.CngKeyUsages]::Signing
        $params.ExportPolicy = [Security.Cryptography.CngExportPolicies]::None
        $params.Parameters.Add([Security.Cryptography.CngProperty]::new('Length',[BitConverter]::GetBytes(3072),0))
        [Security.Cryptography.CngKey]::Create([Security.Cryptography.CngAlgorithm]::Rsa,$keyName,$params).Dispose()
    }
}
# Encode a public integer in JWK format without padding.
function ConvertTo-JwkInteger([byte[]]$Value) {
    [Convert]::ToBase64String($Value).TrimEnd('=').Replace('+','-').Replace('/','_')
}
$key = [Security.Cryptography.CngKey]::Open($keyName)
$rsa = [Security.Cryptography.RSACng]::new($key)
try {
    $pub = $rsa.ExportParameters($false)
    $anchor = [ordered]@{kty='RSA';n=(ConvertTo-JwkInteger $pub.Modulus);e=(ConvertTo-JwkInteger $pub.Exponent)}
    if ($Initialize) {
        [IO.File]::WriteAllText($publicFile,($anchor | ConvertTo-Json -Compress)+[Environment]::NewLine)
        return
    }
    $expected = Get-Content -LiteralPath $publicFile -Raw | ConvertFrom-Json
    if ($anchor.n -cne $expected.n -or $anchor.e -cne $expected.e) { throw 'Signing identity mismatch' }
    $path = (Resolve-Path -LiteralPath $Archive).Path
    $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($hash -ne $SHA256) { throw 'Unexpected archive digest' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($path)
    try {
        $stream = [IO.StreamReader]::new($zip.GetEntry('LittleCase/resources/app/package.json').Open())
        try { $meta = $stream.ReadToEnd() | ConvertFrom-Json } finally { $stream.Dispose() }
        if ($meta.name -cne 'littlecase-desktop' -or !$zip.GetEntry('LittleCase/LittleCase.exe') -or
            $meta.version -notmatch '^\d+\.\d+\.\d+$' -or
            [IO.Path]::GetFileName($path) -cne "LittleCase-$($meta.version)-win32-x64.zip") { throw 'Wrong package' }
    } finally { $zip.Dispose() }
    $text = (Get-Content -LiteralPath $Notes -Raw -Encoding utf8).Replace([string][char]13+[char]10,[string][char]10).Trim()
    $bytes = (Get-Item -LiteralPath $path).Length
    if ($bytes -gt 536870912 -or !$text -or [Text.Encoding]::UTF8.GetByteCount($text) -gt 8192) { throw 'Invalid size or notes' }
    $record = [ordered]@{platform='win32-x64';version=$meta.version;bytes=$bytes;sha256=$hash;notes=$text}
    $message = 'LittleCase/Windows/v1',$record.platform,$record.version,$bytes,$hash,$text -join [char]10
    $sig = $rsa.SignData([Text.Encoding]::UTF8.GetBytes($message),[Security.Cryptography.HashAlgorithmName]::SHA256,
        [Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $record.signature = [Convert]::ToBase64String($sig)
    [IO.File]::WriteAllText("$path.json",($record | ConvertTo-Json -Compress))
    Write-Output 'Windows manifest signed'
} finally { $rsa.Dispose(); $key.Dispose() }
