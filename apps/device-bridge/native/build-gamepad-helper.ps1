$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $PSScriptRoot 'UxrGamepad'
$build = Join-Path $PSScriptRoot 'gamepad-build'
$output = Join-Path $PSScriptRoot 'gamepad-publish'
if (-not (Get-Command cmake -ErrorAction SilentlyContinue)) { throw 'CMake 3.25+ is required to build the virtual gamepad helper.' }
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'Git is required by CMake FetchContent.' }
New-Item -ItemType Directory -Force -Path $output | Out-Null
cmake -S $source -B $build -A x64 -DCMAKE_BUILD_TYPE=Release
if ($LASTEXITCODE -ne 0) { throw 'CMake configure failed.' }
cmake --build $build --config Release --target UxrGamepad
if ($LASTEXITCODE -ne 0) { throw 'Virtual gamepad helper build failed.' }
$exe = Get-ChildItem $build -Recurse -Filter UxrGamepad.exe -File | Where-Object { $_.FullName -match 'Release' } | Select-Object -First 1
if (-not $exe) { throw 'UxrGamepad.exe was not produced.' }
Copy-Item $exe.FullName (Join-Path $output 'UxrGamepad.exe') -Force
Write-Host "Gamepad helper built: $output\UxrGamepad.exe" -ForegroundColor Green
Write-Host 'A separately installed, compatible and licensed Virtual HID Driver is required for a Windows virtual controller. The driver is not bundled.' -ForegroundColor Yellow
