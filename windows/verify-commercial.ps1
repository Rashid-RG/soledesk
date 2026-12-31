# Read-only signing review on a clean Windows host. Does not install, execute,
# sign, publish, or change certificate trust. Use independently approved inputs.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$Launcher,
    [Parameter(Mandatory)][string]$Uninstaller,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$PublisherCertificateSha256,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$InstallerSha256
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Use PowerShell 7 on Windows.' }
$seen = @{}
foreach ($path in @($Installer, $Launcher, $Uninstaller)) {
    $file = Get-Item -LiteralPath $path -Force
    if ($file.PSIsContainer -or $file.Extension -ne '.exe' -or $file.LinkType) {
        throw 'Select three regular Windows executable files.'
    }
    $digest = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    if ($path -eq $Installer -and $digest -ne $InstallerSha256) {
        throw 'Installer differs from approved build.'
    }
    if ($seen.ContainsKey($digest)) { throw 'Each component must be distinct.' }
    $seen[$digest] = $true
    $sig = Get-AuthenticodeSignature -LiteralPath $file.FullName
    $cert = $sig.SignerCertificate
    $info = $file.VersionInfo
    if ($file.Name -match '(?i)test|evaluation' -or $info.ProductName -match '(?i)test|evaluation' -or
        $info.FileVersion -match '(?i)test' -or $cert.Subject -match '(?i)SoleDesk TEST ONLY') {
        throw 'Commercial review refused a TEST component.'
    }
    if ($sig.Status -ne 'Valid' -or $sig.SignatureType -ne 'Authenticode' -or
        -not $cert -or -not $sig.TimeStamperCertificate) {
        throw "Missing trusted timestamped Authenticode signature on $($file.Name)"
    }
    $pin = $cert.GetCertHashString([System.Security.Cryptography.HashAlgorithmName]::SHA256)
    if ($pin -ne $PublisherCertificateSha256) { throw 'Publisher approval mismatch.' }
    if ((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne $digest) {
        throw 'File changed during verification.'
    }
}
Write-Output 'Signing checks passed for all three components. Release approval remains separate.'
