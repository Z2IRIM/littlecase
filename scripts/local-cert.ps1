#requires -Version 7.4
# Generate an ephemeral test certificate without changing any trust store.
param([Parameter(Mandatory)][string]$Directory, [string]$DnsName = 'localhost', [switch]$Expired)
$ErrorActionPreference = "Stop"
$target = (Resolve-Path -LiteralPath $Directory).Path
$keyPath = Join-Path $target 'key.pem'
$certPath = Join-Path $target 'cert.pem'
if ((Test-Path -LiteralPath $keyPath) -or (Test-Path -LiteralPath $certPath)) { throw "Choose a fresh directory" }
$key = [System.Security.Cryptography.RSA]::Create(2048)
try {
    $request = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new("CN=$DnsName",$key,[System.Security.Cryptography.HashAlgorithmName]::SHA256,[System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $names = [System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
    $names.AddDnsName($DnsName)
    $request.CertificateExtensions.Add($names.Build())
    $now = [DateTimeOffset]::UtcNow
    $end = if ($Expired) { $now.AddHours(-1) } else { $now.AddDays(2) }
    $certificate = $request.CreateSelfSigned($now.AddDays(-1),$end)
    [IO.File]::WriteAllText($keyPath,$key.ExportPkcs8PrivateKeyPem())
    [IO.File]::WriteAllText($certPath,$certificate.ExportCertificatePem())
    $certificate.Dispose()
} finally { $key.Dispose() }
