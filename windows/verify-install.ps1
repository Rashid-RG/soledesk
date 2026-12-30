# Disposable hosted runner only. Never point this drill at an existing counter.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:SOLEDESK_DISPOSABLE -ne 'yes') {
    throw 'Use a fresh GitHub-hosted Windows runner.'
}
$title = 'SoleDesk TEST Evaluation'
$app = Join-Path $env:LOCALAPPDATA "Programs\RS Nextward\$title"
$profile = Join-Path $env:LOCALAPPDATA 'RS Nextward\SoleDesk TEST\Evaluation\Profile'
$meta = 'HKCU:\Software\RS Nextward\SoleDesk TEST\Evaluation'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) "$title.lnk"
foreach ($path in @($app, $profile, $meta, $shortcut)) {
    if (Test-Path -LiteralPath $path) { throw "Existing TEST install at $path" }
}
$package = @(Get-ChildItem -Path 'package' -Filter '*-Evaluation-x64-Setup.exe')
if ($package.Count -ne 1) { throw 'Expected one evaluation installer.' }
$setup = $package[0].FullName
$expected = (Get-Content -LiteralPath "$setup.sha256").Split(' ')[0]
if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne $expected) { throw 'Installer changed.' }
$fingerprint = Get-Content -LiteralPath 'package/TEST-signer.txt'
function Assert-TestSigner([string]$Path) {
    $signature = Get-AuthenticodeSignature -LiteralPath $Path
    $cert = [System.Security.Cryptography.X509Certificates.X509Certificate]::CreateFromSignedFile($Path)
    if ($cert.GetCertHashString([System.Security.Cryptography.HashAlgorithmName]::SHA256) -ne $fingerprint -or
        $signature.Status -in @('NotSigned','HashMismatch')) { throw "Invalid TEST signer on $Path" }
}
function Invoke-TestSetup([string]$Path, [bool]$Reject = $false) {
    $process = Start-Process -FilePath $Path -ArgumentList '/S' -Wait -PassThru
    if ($Reject) {
        if ($process.ExitCode -ne 2) { throw "Expected installer rejection, got $($process.ExitCode)" }
    } elseif ($process.ExitCode -ne 0) { throw "Setup returned $($process.ExitCode)" }
}
Assert-TestSigner $setup
Invoke-TestSetup $setup
Assert-TestSigner "$app\SoleDesk.exe"
Assert-TestSigner "$app\Uninstall.exe"
if (!(Test-Path -LiteralPath $shortcut)) { throw 'Missing shortcut.' }
New-Item -ItemType Directory -Path $profile -Force | Out-Null
$sentinel = Join-Path $profile 'fixture.txt'
Set-Content -LiteralPath $sentinel -Value 'preserve'
$binding = Get-ItemProperty -LiteralPath $meta
foreach ($field in @('Version','Publisher','Payload')) {
    $invalid = if ($field -eq 'Version') { '99.0.0.0' } else { 'changed' }
    Set-ItemProperty -LiteralPath $meta -Name $field -Value $invalid
    Invoke-TestSetup $setup $true
    Set-ItemProperty -LiteralPath $meta -Name $field -Value $binding.$field
}
Invoke-TestSetup $setup
if ((Get-Content $sentinel) -ne 'preserve') { throw 'Reinstall changed the profile.' }
# Use a fresh automation profile on the hosted runner. Never run this against a shop.
npm ci --prefix tests/windows --ignore-scripts --no-fund --no-audit
if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the offline counter test.' }
node tests/windows/trial.mjs "$app\SoleDesk.exe"
if ($LASTEXITCODE -ne 0) { throw 'Windows counter trial failed.' }
Invoke-TestSetup "$app\Uninstall.exe"
if ((Test-Path "$app\SoleDesk.exe") -or (Test-Path $shortcut) -or
    (Get-Content $sentinel) -ne 'preserve' -or !(Test-Path $meta)) { throw 'Unsafe removal.' }
Write-Host 'PASS signature identity, install, downgrade/issuer/payload guards, reinstall and data-preserving uninstall'
