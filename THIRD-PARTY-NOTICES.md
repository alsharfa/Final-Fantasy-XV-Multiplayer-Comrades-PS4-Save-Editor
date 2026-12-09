# Source and dependency notices

The editor and original save engine are based on Mohammed Alsharfa's FFXV COMRADES Save Editor v1.8.3:

https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor

The original Go production source is retained in `engine/`. The Python desktop application is replaced with Rust session management, a Tauri desktop host, and local HTML/CSS/JavaScript controls. There is no Python runtime dependency. The original application icon is reused.

Tauri is distributed under MIT or Apache-2.0 terms. Rust ecosystem dependency versions and sources are recorded in Cargo.lock. The Go runtime and standard library are distributed under the Go project's BSD-style license. The compiled engine includes only the supplied engine and the standard library.

The Microsoft WebView2 SDK loader DLL is included under its redistribution terms. Its license text is included in THIRD-PARTY-LICENSES.txt. Microsoft Edge WebView2 Runtime is a separate Microsoft component and is not included in the portable ZIP. Install it from Microsoft's official distribution if it is missing.

FINAL FANTASY and related game names and artwork belong to their respective owners. This community editor is not affiliated with Square Enix or Sony.

