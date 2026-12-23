$ErrorActionPreference = 'Stop'
$required = @('UXR_AUTHENTICODE_PUBLISHER', 'UXR_UPDATE_URL')
foreach ($name in $required) {
  $value = [Environment]::GetEnvironmentVariable($name)
  if ([string]::IsNullOrWhiteSpace($value)) { throw "Missing required release environment variable: $name" }
}
if ([string]::IsNullOrWhiteSpace($env:CSC_LINK) -and [string]::IsNullOrWhiteSpace($env:WIN_CSC_LINK)) { throw 'Set CSC_LINK or WIN_CSC_LINK to the Authenticode certificate.' }
if ([string]::IsNullOrWhiteSpace($env:CSC_KEY_PASSWORD) -and [string]::IsNullOrWhiteSpace($env:WIN_CSC_KEY_PASSWORD)) { throw 'Set CSC_KEY_PASSWORD or WIN_CSC_KEY_PASSWORD.' }
$env:UXR_RELEASE_BUILD = '1'
if (-not $env:UXR_AUTHENTICODE_PUBLISHER.StartsWith('CN=')) { throw 'UXR_AUTHENTICODE_PUBLISHER must be the exact certificate subject distinguished name.' }
if (-not $env:UXR_UPDATE_URL.StartsWith('https://')) { throw 'UXR_UPDATE_URL must use HTTPS.' }
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '../../..')
Push-Location $repoRoot
try {
  npm run package:win --workspace @uxr/device-bridge
  if ($LASTEXITCODE -ne 0) { throw 'Signed Windows packaging failed.' }
  $bridgeRoot = Join-Path $repoRoot 'apps/device-bridge'
  $unpackedResources = Join-Path $bridgeRoot 'release/win-unpacked/resources'
  $nativeArtifacts = @(
    (Join-Path $unpackedResources 'uxr-input.exe'),
    (Join-Path $unpackedResources 'uxr-gamepad.exe')
  )
  foreach ($artifact in $nativeArtifacts) {
    if (-not (Test-Path $artifact)) { throw "Required native helper was not built: $artifact" }
    $nativeSignature = Get-AuthenticodeSignature -FilePath $artifact
    if ($nativeSignature.Status -ne 'Valid') { throw "Native helper signature is not valid ($artifact): $($nativeSignature.Status)" }
  }
  $installer = Get-ChildItem (Join-Path $bridgeRoot 'release') -Filter '*Setup.exe' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $installer) { throw 'Installer artifact not found.' }
  $signature = Get-AuthenticodeSignature -FilePath $installer.FullName
  if ($signature.Status -ne 'Valid') { throw "Installer Authenticode signature is not valid: $($signature.Status)" }
  Write-Host 'Native helper signatures and installer signature are valid.' -ForegroundColor Green
  Write-Host "Signed installer: $($installer.FullName)" -ForegroundColor Green
  Get-FileHash -Algorithm SHA256 $installer.FullName | Format-List
} finally { Pop-Location }
