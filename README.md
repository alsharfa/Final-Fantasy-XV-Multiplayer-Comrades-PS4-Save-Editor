# FFXV COMRADES Save Editor — Rust Edition v2.0.1

A Python-free Rust/Tauri desktop port of the v1.8.3 editor, with a compact interface and a bundled save engine.

![FFXV COMRADES](assets/comrades_header_1240_90.png)

## Download v2.0.1

**[Download the compiled Windows x64 application — 3.8 MB](https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/releases/download/v2.0.1/FFXV_COMRADES_Rust_v2.0.1_Windows_x64.zip)**

Extract the entire ZIP, then open `FFXV_COMRADES_Save_Editor.exe`. Keep the included engine and WebView2 loader alongside it. No Python installation is needed.

- [Release notes and all downloads](https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/releases/tag/v2.0.1)
- [Source/build package](https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/releases/download/v2.0.1/FFXV_COMRADES_Rust_v2.0.1_Source.zip)
- [Detailed review](https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/releases/download/v2.0.1/FFXV_COMRADES_Rust_v2.0.1_Review.md)
- [SHA-256 checksums](https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/releases/download/v2.0.1/FFXV_COMRADES_Rust_v2.0.1_SHA256SUMS.txt)


Version 2.0.1 fixes draft loss when loading a character file, weapon preset behavior, close/operation races and export recovery. It also improves focus, readable help text and access to actions in compact windows. See [the review and fixes](docs/REVIEW-2.0.1.md) and [the UI review](docs/UI_REVIEW.md).

## Run the Windows package

1. Extract the **entire** Windows x64 portable ZIP.
2. Keep `FFXV_COMRADES_Save_Editor.exe`, `ForgeCore.exe`, and `WebView2Loader.dll` in the same folder.
3. Open `FFXV_COMRADES_Save_Editor.exe`.

Python, Tkinter, Rust, Go and Node.js are **not required to run the compiled package**. Windows 10/11 x64 and the Microsoft Edge WebView2 Runtime are the intended environment. If WebView2 is missing, install it from https://developer.microsoft.com/microsoft-edge/webview2/.

The editor EXE was successfully cross-compiled for Windows x64. Native Windows execution and in-game verification were not available in this build environment. See [the validation report](docs/VALIDATION.md) for exactly what passed and what remains unverified.

## What was converted

The original `FFXV_COMRADES_Save_Editor.pyw` is only a launcher. This project replaces its Python/Tkinter application (`app.py`) and Python backend client (`forge_core.py`) with:

- **Rust session management:** isolated working copies, backend communication, edit validation, dirty state, staged export, backups, rollback and shutdown cleanup.
- **Tauri desktop host:** native file/folder dialogs, background operations, close protection and an embedded local interface.
- **HTML/CSS/JavaScript controls:** compact navigation, explicit Apply and Export saves actions, accessible labels, filtering, and per-page editing.

The existing **Go save parser, encryption, catalogs and writers are retained unchanged** in `engine/`. The Windows package includes that compiled engine. This preserves the v1.8.3 file-format behavior while removing the Python runtime requirement. The engine's historical protocol version is still `2.8.0-wpf`; the new desktop is Tauri, not WPF.

## Editing areas

| Page | Controls |
| --- | --- |
| Dashboard | Loaded save set, save health, verification and export state |
| Gil + kW | Manual values and the existing maximum presets |
| Character | Persistent Glaive stats from matching `avatar0.save` |
| Chocobos | Existing registered records, levels/caps, stamina, jump, speed and injury |
| Player weapons | Current weapon instances, levels, attack, bonuses, resistances and verified abilities |
| Abilities / Sigils | Existing ability level/enabled state, supported sigil ownership and ability-tree reference |
| Collections | Individual quantities and existing group actions |
| Inventory | Existing item ownership, quantities and group actions |
| Database | Searchable names, categories and identifiers |

Unknown weapon fields and current unmapped ability IDs are preserved. Duplicate weapon names remain distinct instances. The port does not add new Chocobo registration, unverified weapon EXP fields, or save-format guesses.

## Load, edit and export

1. Keep a backup of the original save set.
2. Open the individual COMRADES `gameplay0.save` file.
3. Keep the matching `avatar0.save` beside it for automatic loading. Use **Character file** if needed before changing persistent character stats.
4. Edit a page and click **Apply**. This prepares a verified working result.
5. Click **Export saves** or press **Ctrl+S**, and choose a separate output folder.
6. Read the export result before using your existing console-import workflow.

Applied changes and unapplied form values are tracked separately. Leaving a page protects typed changes; opening another save or closing the app prompts when changes would be lost. Loading a character file preserves drafts on other pages. Controls lock while an operation is running, and operations cannot start while a native close confirmation is pending. A failed Apply retains the last accepted working save and pending exports.

The session operates on private copies and never invokes the legacy engine on your original file. Export identifies the original save directory by filesystem identity, backs up existing destination files, and attempts to restore its earlier replacements if a later file fails. Its final staged commit refuses to overwrite an intervening new destination. When recovery detects an external change, it preserves that changed file and the backup instead of overwriting it. Superseded working files are removed after an accepted edit; normal shutdown explicitly removes the private workspace. Directory/recovery checks remain best effort under concurrent external changes, and paired exports are not a crash-proof two-file transaction.

## Save format and encryption

The editor accepts supported game-encrypted `.save` files and supported plaintext EBB saves. A raw PS4 USB save container or ZIP is a separate input format; this application does not extract/resign console containers or transfer saves to a console.

For supported encrypted game files, the core creates and retains the metadata required to re-encrypt edited output. If starting from plaintext, keep its matching `.ffxvmeta.json` sidecar with it when available. An encrypted session cannot silently downgrade to plaintext after an edit.

- Encrypted exports: `gameplay0.save` and/or `avatar0.save`.
- Plaintext-only exports: `gameplay0.edited.save` and/or `avatar0.edited.save`.
- Only files with applied changes are exported.

Extreme stat values can be valid in the file format while behaving poorly in the game. The original aggressive weapon-preset confirmation is retained. The port's automated verification does not establish that every stat combination works in-game.

## Build from source

Double-click `BUILD-WINDOWS.cmd` after installing the prerequisites in [docs/BUILDING.md](docs/BUILDING.md). It compiles the required engine instead of assuming it is already present, validates the matching protocol, builds the application, and packages all required files.

No Python script is needed. The frontend is embedded directly; no npm build step or JavaScript bundler is required. Optional frontend development tests are available through `npm test` and `npm run test:dom` after `npm ci --ignore-scripts`.

## Project layout

| Directory | Purpose |
| --- | --- |
| `crates/editor-core` | Rust process client, session state, validation and export implementation |
| `src-tauri` | Tauri application, native commands, configuration and original application icon |
| `ui` | Embedded interface |
| `engine` | Original Go engine plus focused port integration tests |
| `tests` | Pure interface logic, DOM/event and optional browser smoke tests |
| `scripts` | Reproducible build helpers |
| `docs` | Build steps, feature parity and validation evidence |

The reference release is https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/releases/tag/v1.8.3. Its source archive SHA-256 is `766ea4f74e190986ef20b4c03b95d7ba7b9a19f026beb3ff8ee80b524aec793d`. Release assets contain the reviewed v2.0.1 build and its test evidence. The review report records the local review before publication; this repository also contains the release workflow and download links. Earlier v1.8.3 assets remain available in the release history.
