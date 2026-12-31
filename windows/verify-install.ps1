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
$candidate = Get-Content -LiteralPath 'package/TEST-candidate.json' -Raw | ConvertFrom-Json
$version = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
$kitHash = (Get-FileHash -LiteralPath 'package/SoleDesk-Device-Check.html' -Algorithm SHA256).Hash
if ($candidate.format -ne 1 -or $candidate.channel -ne 'TEST' -or $candidate.commercialRelease -ne $false -or
    $candidate.version -ne $version -or $candidate.edition -ne 'Evaluation' -or
    $candidate.signer -ne $fingerprint -or $candidate.sha256.setup -ne $expected -or
    $candidate.sha256.deviceCheck -ne $kitHash) { throw 'Wrong candidate or device check.' }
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
$launcherHash = (Get-FileHash -LiteralPath "$app\SoleDesk.exe" -Algorithm SHA256).Hash
if ($launcherHash -ne $candidate.sha256.launcher -or $binding.Payload -ne $candidate.sha256.payload -or
    $binding.Version -ne $version.Replace('-test.', '.')) { throw 'Installed candidate differs from package.' }
# Even supplying the disposable fingerprint and checksum must never qualify this build.
$refused = $false
try {
    & ./windows/verify-commercial.ps1 -Installer $setup -Launcher "$app\SoleDesk.exe" -Uninstaller "$app\Uninstall.exe" -PublisherCertificateSha256 $fingerprint -InstallerSha256 $expected
} catch {
    if ($_.Exception.Message -ne 'Commercial review refused a TEST component.') { throw }
    $refused = $true
}
if (-not $refused) { throw 'Commercial signing review accepted the TEST build.' }
Write-Host 'PASS candidate identity, embedded payload and commercial signing refusal'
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
