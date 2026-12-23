$ErrorActionPreference = 'Stop'

function Require-Command([string]$Name, [string]$InstallHint) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "$Name was not found. $InstallHint"
  }
}

Require-Command 'node' 'Install Node.js 22 or later.'
Require-Command 'npm' 'Install npm 10 or later with Node.js.'
Require-Command 'dotnet' 'Install the .NET 10 SDK for Windows x64.'

$nodeVersion = (node -p "process.versions.node").Trim()
$nodeMajor = [int]($nodeVersion.Split('.')[0])
if ($nodeMajor -lt 22) { throw "Node.js 22+ is required; found $nodeVersion." }

$sdks = dotnet --list-sdks
if (-not ($sdks | Where-Object { $_ -match '^10\.' })) {
  throw '.NET 10 SDK is required. Install the current .NET 10 LTS SDK and rerun this script.'
}

$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
  Write-Host 'Installing UXR workspace dependencies…' -ForegroundColor Cyan
  npm install
  if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }

  Write-Host 'Building contracts and web SDK…' -ForegroundColor Cyan
  npm run build --workspace @uxr/contracts
  if ($LASTEXITCODE -ne 0) { throw 'Contracts build failed.' }
  npm run build --workspace @uxr/web-sdk
  if ($LASTEXITCODE -ne 0) { throw 'Web SDK build failed.' }

  Write-Host 'Building and packaging the Windows Device Bridge…' -ForegroundColor Cyan
  npm run package:windows-bridge
  if ($LASTEXITCODE -ne 0) { throw 'Windows installer packaging failed.' }

  $installer = Get-ChildItem (Join-Path $repoRoot 'apps/device-bridge/release') -Filter '*Setup.exe' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $installer) { throw 'Packaging completed but the expected NSIS installer was not found.' }
  Write-Host "Installer created: $($installer.FullName)" -ForegroundColor Green
  Write-Host 'Before sharing it: Authenticode-sign both UxrInput.exe and the installer, publish SHA-256 checksums, and complete Windows security testing.' -ForegroundColor Yellow
} finally {
  Pop-Location
}
