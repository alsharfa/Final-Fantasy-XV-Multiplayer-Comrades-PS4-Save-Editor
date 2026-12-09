# Validation — Rust Edition v2.0.1

Prepared 9 December 2026. This report separates compilation, automated behavior checks, native execution and gameplay verification.

## Results

| Check | Result | Scope |
| --- | --- | --- |
| Windows x64 Rust/Tauri application | PASS | Release cross-compilation for `x86_64-pc-windows-gnullvm` |
| Windows x64 save engine | PASS | Unchanged Go production source, `GOOS=windows`, `GOARCH=amd64`, `CGO_ENABLED=0` |
| Windows binary structure/dependencies | PASS | PE32+ x86-64 GUI application; required x64 WebView2Loader DLL included |
| Rust session/core tests | 22 passed, 0 failed, 0 ignored in the full fixture-enabled run | Actual engine interaction, successive Applies, paired export, backups, rollback, directory identity, no-clobber commit and cleanup |
| Native lifecycle tests | 4 passed, 0 failed | Operation/close gate tested independently of the Windows windowing runtime |
| Rust core Clippy | PASS | Final code, all targets, warnings denied |
| Rust formatting | PASS | Workspace formatting checked |
| Go tests | 36 passed top-level, 31 skipped, 0 failed | Original suite plus CLI integration; skipped cases require unavailable private real-save fixtures |
| Go vet | PASS | Original engine plus added integration tests |
| Frontend pure logic | 14 passed, 0 failed | Request construction, exact record identity, signed resistances, ability slots, malformed-data rejection and numeric limits |
| Frontend DOM/event integration | 18 passed, 0 failed | Actual modules with a test-only native-command adapter; all pages, draft retention, preset abilities, exact Sigil identity, selection and control lifecycle |
| Browser layout/screenshot checks | NOT COMPLETED | Chromium startup blocked by the build host's socket syscall policy |
| Windows GUI/native dialogs/WebView2 runtime | NOT RUN | No Windows desktop runtime available in this environment |
| Actual console/game round-trip | NOT RUN | No console or live gameplay session used |

The Go count is top-level tests; its encrypted-save test also contains gameplay and avatar subtests. The 31 skipped tests are not counted as passing. The source archive does not contain those private original save fixtures.

## Toolchain

- Rust 1.100.1, target `x86_64-pc-windows-gnullvm`.
- Go 1.27.5.
- LLVM-MinGW 20261202, UCRT, x86-64 host.
- Tauri 2.13.0; Tauri dialog plugin 2.9.0.
- Node.js 24.22.3 for development tests.
- jsdom 26.1.0 for DOM/event tests.

Cargo.lock and package-lock.json record exact resolved dependencies. The runtime package needs neither these compilers nor Python.

## Save pipeline checks

The tests generate synthetic EBB plaintext and encrypted game-format saves. They contain currency, a registered Chocobo record, and a matching avatar, but no personal save data. They must never be imported into the game.

The fixture-enabled Rust tests invoke the compiled Linux version of the unchanged Go engine and verify:

1. Opening supported encrypted gameplay and matching avatar files on private copies.
2. Applying gameplay changes twice without losing earlier accepted edits.
3. Applying persistent avatar stats and exporting both modified files.
4. Reopening exports and checking edited values.
5. Original file bytes and original directory contents remaining unchanged.
6. Plaintext-only exports retaining explicit `.edited.save` filenames.
7. Partial encryption, absent metadata and paths outside the private workspace being rejected.
8. Failed Apply preserving the previous accepted save and pending changes.
9. Staged exports backing up existing output and rolling back after a later replacement fails.
10. Explicit shutdown cleanup removing private working files while preserving originals and completed exports.

The v2.0.1 review added regressions for external file changes during recovery, superseded workspaces, protected weapon ownership, renamed source folders, output-directory redirection, and a destination appearing before staged commit. Each of those six regressions failed before its corresponding fix. Original-directory checks now use retained filesystem identities. Directory and content checks remain best effort under concurrent external changes; the editor does not promise a two-file atomic transaction or crash/power-loss recovery.

## Frontend checks

Pure logic tests compare full request payloads, not just visible labels. They cover reversed weapon ability display order, negative resistance storage, unchanged opaque status slots, current unknown abilities, duplicate weapon instances, persistent avatar fields, Chocobo float precision, inventory ownership and exact ability identity tuples.

DOM/event tests load the actual production HTML and modules. The native bridge is substituted only inside the test harness. They cover missing backend states, all pages, nullable real engine summaries, bulk confirmations, native command routing, failed-Apply input retention, busy locking, dirty navigation, cancellation, exporting with unapplied values, and repeated export. New checks cover character-file loading with another page's draft, weapon Max preserving currently selected abilities, missing Sigil identity, re-selecting a record, scroll preservation, hidden filtered selections, unowned quantity controls, empty groups, and incomplete weapon data.

These tests do not measure rendered layout. The Playwright harness in `tests/browser_smoke.mjs` is provided for a suitable host and is not marked passed. Native Windows close confirmation and file/folder dialogs still require a Windows execution check.

The atomic native operation/close gate has four independent pure-Rust tests. They establish its state transitions, not the behavior of the Windows dialog implementation. The Windows PowerShell build script was source-reviewed but was not executed on this Linux host. A portable ZIP is provided; NSIS installer creation is not claimed.

The HTML/CSS review preserved all 23 existing IDs, parsed the stylesheet without errors, and calculated stronger contrast for selected text colors. See [UI_REVIEW.md](UI_REVIEW.md) for the exact scope. The complete issue-by-issue review is in [REVIEW-2.0.1.md](REVIEW-2.0.1.md).

## Reproduce the full Rust/engine integration run

Build the native engine for the machine running the tests, and generate temporary synthetic fixtures with the engine test:

```text
go test -buildvcs=false -run TestPortCLIEncryptedSaveSetRoundTrip -count=1
```

Set `FFXV_TEST_FIXTURE_DIR` before that command to the directory in which fixtures should be generated. Set `FFXV_PORT_CORE_EXE` to the built native engine to exercise that exact binary. Then set `FFXV_TEST_CORE` to the same executable and `FFXV_TEST_FIXTURES` to the generated fixture directory before running:

```text
cargo test --locked -p ffxv-editor-core -- --include-ignored
```

The ordinary Rust test command intentionally ignores the two actual-engine tests when those explicit fixture inputs are unavailable. See `docs/BUILDING.md` for frontend and Windows build commands.

