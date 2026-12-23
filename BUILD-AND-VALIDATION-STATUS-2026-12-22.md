# UXR Desktop Build and Validation Status — 2026-12-22

## Result

The source-level and platform-neutral checks were executed in the available workspace. The actual macOS and Windows installers and the physical two-computer acceptance tests were **not** produced or executed because the available build host is Linux x86_64, not macOS or Windows, and no connected remote GitHub Actions runner/repository was available in this session.

This is an environment limitation, not a passing desktop build.

## Environment

- Host OS: Linux x86_64
- Node.js: v22.16.0
- Swift compiler: available, but Apple SDK frameworks are not present
- `xcodebuild`: unavailable
- `.NET SDK`: unavailable
- npm dependency installation: timed out after 90 seconds; no workspace `node_modules` were installed

## Checks actually run

| Check | Result | Notes |
|---|---|---|
| Swift parser (`swiftc -frontend -parse`) | PASS | Confirms Swift syntax parses; does not typecheck AppKit APIs or link an Apple binary |
| macOS build script invocation | BLOCKED as expected | Script correctly refuses to build on Linux (exit code 2) |
| Swift typecheck | BLOCKED as expected | Linux Swift toolchain reports `no such module AppKit` |
| Bash syntax for macOS build scripts | PASS | `bash -n` on both build scripts |
| Contracts TypeScript build | PASS | Global TypeScript compiler emitted the contract package successfully |
| Web SDK TypeScript build | PASS | After creating a temporary local workspace link to the just-built contracts package |
| Contract tests | PASS — 3/3 | Ran after building contract package |
| Device registry and signaling tests | PASS — 13/13 | Ran with Node 22 type stripping and temporary source-resolution links; no `tsx` package was available |
| Electron main/preload/renderer JavaScript syntax | PASS | `node --check` on `.cjs` and `.js` entrypoints |
| Demo web app TypeScript build | BLOCKED | `vite/client` type declarations unavailable because npm dependency installation timed out |
| Full control-plane build/typecheck | BLOCKED | External dependencies and `@types/node` were not installed |

Temporary symlinks and generated `dist` folders used for source checks were removed from the deliverable.

## Desktop build status

| Artifact or test | Status |
|---|---|
| Universal macOS helper (arm64 + x86_64) | NOT BUILT — requires macOS SDK and `lipo` |
| macOS DMG and ZIP | NOT BUILT — requires macOS runner |
| Windows input helper and NSIS installer | NOT BUILT — requires Windows runner, .NET and CMake toolchain |
| TextEdit-to-browser live session | NOT RUN — requires a physical Mac host and a second browser device |
| Windows application-to-browser live session | NOT RUN — requires a physical Windows host and a second browser device |
| Developer ID signing / Apple notarization | NOT RUN — requires Apple Developer credentials |
| Authenticode signing | NOT RUN — requires publisher certificate |

## CI improvements included in this package

`.github/workflows/ci.yml` now supports `workflow_dispatch` in addition to push and pull request triggers. The macOS runner compiles and packages the universal DMG/ZIP and uploads them as an artifact. The Windows runner builds the native helpers, packages the NSIS installer, verifies the installer exists and uploads it as an artifact.

## How to produce the actual desktop builds

1. Publish this repository to its GitHub remote (or copy the updated workflow into the existing UXR repository).
2. Run **Actions → UXR CI → Run workflow** on the intended branch, or push a commit to trigger CI.
3. Download `uxr-device-bridge-macos-universal` and `uxr-device-bridge-windows-x64` from the workflow run's artifacts.
4. Install the macOS build on a Mac, grant Screen Recording and Accessibility permissions, pair it to the control plane, and run the TextEdit-to-browser acceptance procedure.
5. Install the Windows build on a Windows 10/11 host, approve a local test application, pair it, and run the Windows-to-browser acceptance procedure.

A CI artifact proves that the application compiled and packaged on the corresponding runner. It does not replace the live host-to-browser test, which must be run with the host OS permissions and two real devices.
