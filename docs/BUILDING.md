# Building the Rust edition

## Windows x64

The portable download is already compiled. These instructions are for rebuilding the source.

Install the current Rust stable toolchain, the Microsoft C++ Build Tools with the Desktop development with C++ workload, the Windows SDK, and Go 1.23 or newer. Install the Microsoft Edge WebView2 Runtime to run the application. Node.js 20 or newer is optional for the frontend unit tests; no npm packages or frontend bundler are required.

- Rust: https://www.rust-lang.org/tools/install
- Tauri Windows prerequisites: https://v2.tauri.app/start/prerequisites/#windows
- Go: https://go.dev/dl/
- WebView2: https://developer.microsoft.com/microsoft-edge/webview2/

Double-click `BUILD-WINDOWS.cmd`. The PowerShell script builds and checks the Go engine, checks the Rust session layer, builds the native Tauri application using the committed Cargo.lock, and creates a portable ZIP under `dist` with both executables, the matched WebView2 loader, and SHA-256 checksums. It stops on any failed build or protocol check.

The package is assembled in fresh temporary staging. The version comes from the desktop configuration, and the EXE is located using Cargo metadata so a custom `CARGO_TARGET_DIR` is respected. The script also runs the native operation/close lifecycle tests. The portable ZIP is the supported deliverable here; the NSIS configuration has not been exercised as an installer build. On this Linux build host, the PowerShell script was reviewed but not run.

The default target is `x86_64-pc-windows-msvc`. The release engine protocol remains `2.8.0-wpf`; that protocol label is retained for compatibility and does not describe the new interface framework.

Manual commands from a terminal with the build toolchains on PATH:

```powershell
node scripts/build-engine.mjs --target x86_64-pc-windows-msvc
cargo test --locked -p ffxv-editor-core
cargo build --locked --release -p ffxv-comrades-editor --target x86_64-pc-windows-msvc
```

The Node helper is optional if you use BUILD-WINDOWS.cmd. Keep the generated `ForgeCore.exe` next to the frontend executable when distributing a manually built portable folder. Also include the x64 `WebView2Loader.dll` from the locked `webview2-com-sys` dependency; GNU/LLVM builds import it dynamically. `src-tauri/build.rs` checks the target-specific engine exists before permitting a desktop build.

## Frontend and core tests

```text
node --test tests/ui_logic.test.mjs
cargo test --locked -p ffxv-editor-core
rustc --edition=2021 --test src-tauri/src/operation_gate.rs -o operation-gate-tests
./operation-gate-tests
cd engine
go test -buildvcs=false ./...
go vet -buildvcs=false ./...
```

On Windows, name the standalone lifecycle test executable `operation-gate-tests.exe` and run `./operation-gate-tests.exe`; the PowerShell build helper handles that automatically.

Some original engine tests need private real-save fixtures that are not distributed. Those tests explicitly skip. See the validation report for the actual pass/skip counts and the synthetic integration tests run for this port.

Optional DOM/event tests use the checked-in package-lock.json:

```text
npm ci --ignore-scripts
npm test
npm run test:dom
```

The DOM tests run the actual interface modules with a test-only native-command adapter. They check control behavior and payloads, not browser layout or native Windows integration. `npm run test:browser` is a separate Playwright harness; install its browser with `npx playwright install chromium` on a host that permits browser processes. It was not successfully executed in the build environment because browser startup was blocked by the host's socket policy.

## Linux to Windows cross compilation

The delivered portable build uses Rust's `x86_64-pc-windows-gnullvm` target with LLVM-MinGW (UCRT), plus the Go `windows/amd64` engine. This produces Windows executables; it does not run them on Linux.

Use a current LLVM-MinGW distribution from https://github.com/mstorsjo/llvm-mingw, install the Rust target with `rustup target add x86_64-pc-windows-gnullvm`, and place its bin directory on PATH. Build the Go engine with `GOOS=windows GOARCH=amd64 CGO_ENABLED=0`, naming it `src-tauri/binaries/ForgeCore-x86_64-pc-windows-gnullvm.exe`.

Set `CARGO_TARGET_X86_64_PC_WINDOWS_GNULLVM_LINKER` to `x86_64-w64-mingw32-clang` and `CARGO_TARGET_X86_64_PC_WINDOWS_GNULLVM_AR` to `llvm-ar`, then build the desktop package for that target. Resource compilation also uses LLVM-MinGW's windres. Native Windows runtime verification is a separate check from successful cross compilation.

