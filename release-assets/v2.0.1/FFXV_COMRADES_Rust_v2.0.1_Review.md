# Deep review and fixes — Rust Edition v2.0.1

Prepared 9 December 2026. This review covers the Rust/Tauri port delivered as v2.0.0, its save-session implementation, native command lifecycle, interface, and Windows portable packaging. The resulting release is v2.0.1.

The fixes below are implemented in the source and included in the rebuilt Windows x64 executable. This was local work; no GitHub issue, comment, release, or repository was changed.

## Save handling and data protection

| Finding | Observed failure or review evidence | Implemented fix |
| --- | --- | --- |
| Export recovery could overwrite another program's newer save. | A regression committed the first file, changed it externally, then failed the second file. The old rollback replaced the newer content with the pre-export backup. | Recovery checks that a destination still contains the bytes written by this export before removing it. A changed destination and its original backup are preserved, and the recovery error identifies the problem. |
| Renaming a loaded save's folder bypassed source-folder protection. | After opening and editing a save, the regression renamed its original folder and successfully exported into that same physical directory. String comparison did not recognize it. | The session retains filesystem directory identities. Export protection and matching-avatar checks use those identities instead of relying only on path spelling. This also avoids depending on Windows case normalization. |
| Redirecting an output path could send rollback into an original-save folder. | A Unix regression renamed the export folder and replaced its old path with a symlink. The old rollback could delete an original file when its bytes matched the planned output. | Export and recovery retain and recheck output-directory identity. Working-directory cleanup also refuses to remove a directory that has replaced the one originally created. |
| A newly appearing destination could be overwritten by the final commit. | A regression created an external destination between the existence check and the staged commit. Ordinary rename replaced it. | The final commit now uses `TempPath::persist_noclobber`, which refuses to replace an existing destination. The external file survives. |
| Accepted edits accumulated obsolete working files. | Repeated successful Applies retained every superseded operation directory until the editor exited. | Each accepted save owns its operation directory. Replacing it releases its obsolete files promptly. Failed operations retain the last accepted save and pending edits. |
| The Rust weapon command could change protected ownership. | A complete request with `owned: false` passed validation even though weapon ownership is preserved by the interface and port contract. | Rust now checks ownership preservation alongside rank and resident-ability links. |

All six issues above have focused regressions that failed before their fixes. Existing tests also check source-file preservation, failed Apply, partial encryption, metadata loss, staged backups, paired export, plaintext naming, and explicit shutdown cleanup.

The comparison helper now checks both streams' end-of-file conditions, preventing a file shortened after the initial metadata check from being mistaken for a matching prefix.

Directory and rollback checks are **best effort against concurrent filesystem changes**. The final commit refuses an existing destination, but this is not a global transaction across two save files and does not guarantee recovery after a process crash or power loss. If recovery reports a conflict, preserve the `.backup` files and inspect the destination before importing anything.

## Editing and interface correctness

| Finding | Before | After |
| --- | --- | --- |
| Character-file loading erased unrelated drafts. | Typing Gil `901` over stored `12345`, then loading the matching avatar, restored `12345` and cleared the draft state. | Drafts on other pages survive character-file loading. The native warning only concerns pending avatar edits or a Character-page draft, and the frontend re-synchronizes the actual dirty state. |
| Weapon Max overwrote newly selected abilities. | The preset rebuilt its payload from the stored weapon, silently restoring its old ability choices. | The preset preserves the ability selections currently shown. Its confirmation explains that numeric fields are replaced and applied immediately. |
| A missing Sigil identity could target record zero. | A null bank was converted to `0`; a controlled DOM test demonstrated an Apply request targeting the separate valid bank-zero record. | Sigil payload construction requires an actual integer bank. Missing identities are rejected before any Apply command. |
| Other missing record data was silently defaulted. | Null weapon, item and Chocobo identifiers could become zero, and short weapon status arrays were padded. | Payload helpers require valid identities and all 19 weapon status values. Incomplete weapons display an unavailable message. Rust provides an additional validation layer. |
| Re-selecting the current item discarded or challenged its draft unnecessarily. | Clicking the already selected row or choosing the same tab/record could request a discard. | Unchanged selections retain the draft and do not open that confirmation. |
| Unowned inventory showed an editable positive quantity. | The recommended group quantity appeared even while ownership was off. | Unowned items show zero with quantity editing disabled. Toggling ownership back on restores the previous quantity draft. |
| A filtered-out selected item had no explanation. | The user could continue editing an item that was no longer visible in the filtered table. | A visible status note identifies the hidden selection. Filtering preserves the fields. |
| Apply lost the user's table position. | Re-rendering reset the list to its top. | Re-rendering within the same page/group retains table and content scroll position. |
| Empty groups offered bulk editing. | The group action could submit an empty request that Rust would reject. | Empty-group actions are disabled and guarded. |

The interface also preserves drafts and pending state when native Open, Character file, or Export dialogs are cancelled. A failed Apply retains typed values. Applied files can be exported again, including while a separate unapplied draft remains on screen.

## Native host lifecycle

The previous host kept independent `busy`, `confirming_close`, and `allow_close` flags. Its non-parented asynchronous close confirmation allowed a new operation to begin before the user accepted an earlier discard prompt. Acceptance could then bypass the busy check.

The new `operation_gate` uses one atomic lifecycle. A close decision reserves the gate before checking pending changes. File operations cannot start while that confirmation is open, and a running operation prevents a close decision. Cancellation and operation errors release the gate. Failed native close requests allow a later retry. Four focused tests cover these transitions and competing operation/close requests.

Native message and file dialogs now have the main window as their parent. Status queries acquire the session mutex on a worker, so waiting for an operation does not block the native event loop. Startup errors returned before the webview opens now have a Windows message box instead of relying on an invisible release-console panic. The development engine lookup uses Cargo's actual target triple, including `windows-gnullvm`.

These host changes were independently reviewed and cross-compiled for Windows. Their actual dialog behavior still needs a native Windows execution check.

## Compact UI improvements

- Toolbar wording now consistently uses **Character file** and **Export saves**, with an **Open → Apply changes → Export** guide.
- The badge can show both unapplied fields and files waiting to be exported.
- Page headings can receive keyboard focus after navigation. A skip link, named regions, and shortcut metadata improve keyboard access.
- Secondary labels, ranges and statuses use stronger contrast. Explicit 8–9 px fonts were removed, and weapon ranges stay visible in compact layouts.
- List pages and the sidebar have scrolling fallbacks. Weapon and Chocobo actions remain sticky; action rows can wrap.
- Table rows are selectable across their cells, while the name buttons remain keyboard accessible. Read-only tables are focusable scroll regions.
- Long paths and messages wrap or stay within bounded regions. Long confirmations retain reachable action buttons.

The separate UI review in the source package (`docs/UI_REVIEW.md`) records the CSS changes, calculated color-pair contrast, and the remaining Windows layout checks. These are source, DOM and numerical checks, not screenshot-based verification.

## Packaging fixes

The PowerShell build previously looked for the application under a hardcoded project `target` directory. When Cargo used `CARGO_TARGET_DIR` or a configured `build.target-dir`, the script could select an older local EXE after a successful build elsewhere. It now reads the actual target directory from Cargo metadata.

Packaging now uses a newly created staging directory. Reusing a previous portable folder could accidentally include stale binaries or unrelated files placed there. The ZIP version is taken from the desktop configuration, and native lifecycle tests run before packaging. The package contains the editor, matched engine, x64 WebView2 loader, instructions, notices, this review, validation details and runtime checksums.

Only the **portable ZIP** is delivered and validated as an archive. The NSIS settings in the Tauri configuration are unverified installer configuration; no installer was produced or tested. The portable application still requires the Microsoft Edge WebView2 Runtime.

## Verification and limits

| Check | Result |
| --- | --- |
| Windows x64 Rust/Tauri release cross-compilation | Passed, `x86_64-pc-windows-gnullvm` |
| Rust session/core tests | 22 passed; 0 failed; 0 ignored with the real-engine fixtures enabled |
| Native operation/close lifecycle tests | 4 passed |
| Frontend payload/logic tests | 14 passed |
| Frontend DOM/event tests | 18 passed, including actual Go-produced sparse summaries |
| Go engine tests | 36 top-level tests passed; 31 fixture-dependent tests skipped; 0 failed |
| Go vet | Passed |
| Native Windows app, native dialogs and WebView2 rendering | Not run on this host |
| Browser screenshots and visual layout checks | Not completed; host browser startup is blocked |
| Console/game round-trip | Not run |

See `docs/VALIDATION.md` in the source package for the final build and lint checks, toolchain and reproduction instructions. The source package includes the tests; it does not include private real-save fixtures. Synthetic saves must never be imported into the game.

The Go engine's 31 production `.go` files were compared byte-for-byte with the v1.8.3 reference and are unchanged. The Windows engine is unchanged from the v2.0.0 package, with SHA-256 `939a078c65c032ef18766cd03b2f19b4905f1b368cfae22192a0db594dcbcfdd`. This release fixes the Rust session, desktop host, interface and packaging without changing the legacy parser or encryption algorithms.
