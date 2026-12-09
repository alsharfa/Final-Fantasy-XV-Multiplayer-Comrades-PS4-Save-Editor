# FINAL FANTASY XV: COMRADES

## PS4 Save Editor

**Rust Edition · v2.0.1 · Windows x64**

A compact desktop editor for FINAL FANTASY XV: COMRADES, built with Rust and Tauri. Edit supported saves on private working copies, then export the changes to a separate folder.

![FFXV COMRADES](assets/comrades_header_1240_90.png)

**[Visit the project website](https://alsharfa.github.io/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/)** · **[Download for Windows — 3.8 MB](https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/releases/download/v2.0.1/FFXV_COMRADES_Rust_v2.0.1_Windows_x64.zip)**

## Download and run

1. Download the compiled Windows package and extract the entire ZIP.
2. Keep `FFXV_COMRADES_Save_Editor.exe`, `ForgeCore.exe`, and `WebView2Loader.dll` together.
3. Open `FFXV_COMRADES_Save_Editor.exe`.

Windows 10/11 x64 and the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) are required. Python, Rust, Go, and Node.js are not needed to run the compiled application.

- [Release notes and all downloads](https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/releases/tag/v2.0.1)
- [Source/build package](https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/releases/download/v2.0.1/FFXV_COMRADES_Rust_v2.0.1_Source.zip)
- [Detailed review](https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/releases/download/v2.0.1/FFXV_COMRADES_Rust_v2.0.1_Review.md)
- [SHA-256 checksums](https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/releases/download/v2.0.1/FFXV_COMRADES_Rust_v2.0.1_SHA256SUMS.txt)

## What you can edit

| Area | Controls |
| --- | --- |
| Gil and kW | Manual values and maximum presets |
| Character | Persistent Glaive HP, MP, level and base stats from matching `avatar0.save` |
| Player weapons | Owned weapon instances, levels, attack, mapped bonuses, resistances and supported abilities |
| Chocobos | Existing registered records, levels/caps, stamina, jump, speed and injury |
| Abilities and Sigils | Existing ability level/enabled state and supported Sigil ownership |
| Collections and inventory | Supported quantities, ownership and group actions |
| Dashboard and database | Save status, verification and searchable reference records |

The editor preserves unknown weapon fields and currently unmapped ability IDs. New Chocobo registration and unverified weapon EXP/evolution writes are not supported.

## Open, apply, export

1. Keep a backup of the original save set.
2. Open the individual COMRADES `gameplay0.save` file. Keep its matching `avatar0.save` beside it for automatic character loading, or use **Character file**.
3. Change the controls on a page and select **Apply**. This prepares the working result.
4. Select **Export saves** or press **Ctrl+S**, then choose a separate output folder.
5. Read the result before using your existing console-import workflow.

The application accepts supported game-encrypted saves and plaintext EBB saves. A plaintext input needs its matching `.ffxvmeta.json` sidecar for re-encryption. Plaintext-only exports use `.edited.save` filenames. Raw PS4 USB containers and ZIP archives must be handled separately; this application does not extract, resign or transfer console saves.

## Working copies and backups

The editor uses private copies and protects the original save directory by filesystem identity. Existing destination files are backed up before replacement. Failed edits retain the last accepted working save. Applied changes and unapplied fields are tracked separately, and loading a character file preserves drafts on other pages.

Export recovery preserves detected external changes. Recovery remains best effort when other programs change files or directories; paired saves are not a crash-proof two-file transaction.

## Review and validation

The v2.0.1 review fixed draft loss, weapon preset behavior, missing record identities, export recovery, source-folder protection and close/operation races. The compact interface adds clearer action labels, stronger contrast, keyboard focus, persistent list position and reachable action rows.

- Windows x64 release cross-compilation passed.
- Rust core: **22 passed**; native operation/close gate: **4 passed**.
- Frontend logic: **14 passed**; DOM/event checks: **18 passed**.
- Go engine: **36 top-level tests passed**, **31 skipped** because private fixtures were unavailable.
- Rust linting/formatting and Go vet passed.

**Native Windows GUI, rendered layout and console/game round-trip verification remain separate and were not completed for this release.** See the [validation report](docs/VALIDATION.md), [review](docs/REVIEW-2.0.1.md), and [UI review](docs/UI_REVIEW.md).

## Build and contribute

Follow [the Windows build instructions](docs/BUILDING.md), then run `BUILD-WINDOWS.cmd`. Rust manages the desktop commands and editing session; Tauri hosts the interface. The included Go engine retains the existing save parser, encryption, catalogs and writers. See [source and dependency notices](THIRD-PARTY-NOTICES.md).

| Directory | Purpose |
| --- | --- |
| `crates/editor-core` | Rust session, validation, process client and export |
| `src-tauri` | Tauri desktop host and native dialogs |
| `ui` | Embedded desktop interface |
| `engine` | Bundled save engine and integration tests |
| `site` | Public project website |
| `tests` / `docs` | Regression checks, build instructions and review evidence |

The active download is the Rust edition. [Report a problem](https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/issues) with the editor version, the step that failed and the error text.
