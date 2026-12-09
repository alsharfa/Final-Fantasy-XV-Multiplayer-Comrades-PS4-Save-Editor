# Rust / Tauri port: behavior and compatibility

## Scope and source

The desktop application replaces the Python/Tkinter interface and Python process
client. Rust manages the application session, backend process, validation, and
file export; Tauri hosts the desktop interface. The existing Go save parser,
cryptography, catalogs, and writers remain in `engine/`. Running the packaged
application requires no Python installation. This is a Rust/Tauri desktop port,
not a claim that the binary save engine has been rewritten in Rust.

The reference is the [v1.8.3 source release](https://github.com/alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor/releases/tag/v1.8.3),
specifically `FFXV_COMRADES_Save_Editor_v1.8.3_SOURCE.tar.xz` with SHA-256
`766ea4f74e190986ef20b4c03b95d7ba7b9a19f026beb3ff8ee80b524aec793d`.
The archive's `app.py`, `forge_core.py`, and `core_source/` define the behavior.
The shorter repository-root README differs from the archive README and should
not be used as the sole source of workflow details.

All original production files in `core_source/` were copied byte-for-byte to
`engine/`. The port adds `port_bridge_integration_test.go`; it does not change the
production save serialization or encryption algorithms. The engine deliberately
keeps protocol version `2.8.0-wpf`, including its historical suffix, because it is
the version expected by the v1.8.3 interface.

## Feature contract

| Area | Original behavior to preserve | Data / operation |
| --- | --- | --- |
| Dashboard | Save health, loaded-file status, currency and active-character summary | `open` result; optional structures may be absent |
| Gil / kW | Manual values and original maximum-value presets | `apply` with `gil` and optional `kw` |
| Character / Glaive | Persistent HP, MP, level, strength, vitality, magic, spirit and critical | Matching `avatar0`, `avatar-open`, `avatar-apply` |
| Chocobos | Existing records only; level/caps, skill level, stamina, jump, speed and injury percentage | `chocoboEdits`; preserve identities, flags and training arrays |
| Player Weapons | Active Glaive's owned/equipped instances; levels, attack, mapped bonuses, resistances and abilities | `weaponEdits`, indexed by bank rather than display name |
| Abilities / Sigils | Existing character ability level/enabled state and supported sigil ownership | `characterAbilityEdits`, `sigilEdits` |
| Collections | Selected item and recommended quantities for a whole group | Explicit `collectionEdits`, never legacy `collectionActions` |
| Inventory | Selected ownership/quantity and group-wide maximum quantities | `inventoryEdits` |
| Database | Searchable catalog, names, identifiers and categories | `catalog` |
| Save files | Apply prepares working files; Export saves every modified member of the set | Distinguish encrypted and plaintext-only output |

The original GUI intentionally has no separate equipment page. Unverified
ability-tree resizing, new chocobo registration, weapon EXP, and evolution writes
are not added by this port. The separate `avatar0` file is necessary for persistent
character stats; changing calculated `gameplay0` totals is not an equivalent edit.

## Input and export behavior

The editor opens individual `gameplay0.save` files. The exact sibling filename
`avatar0.save` can be loaded automatically; manual avatar loading must use the same
save set. A ZIP archive or an outer PS4 USB save container is not an interchangeable
input. Console extraction, resigning, and console import are separate workflows.

The core accepts supported FFXV-encrypted inputs and supported EBB plaintext.
Encrypted inputs are decrypted to working copies and produce a matching
`.ffxvmeta.json` metadata file. Encryption requires that matching metadata. An
already-plaintext input without it can be edited but yields plaintext-only output.

The original GUI names encrypted exports `gameplay0.save` / `avatar0.save` and
plaintext-only exports `gameplay0.edited.save` / `avatar0.edited.save`. Only modified
members of the set are exported. Applying a change is distinct from exporting it.
Keep source files and backups until a console/game round-trip has been checked.

The Rust session must invoke the core on its private copies: the legacy core
creates decrypted files, metadata, backups, and workspaces beside its input.
Invoking `open` on the user's original path would therefore write into that
directory even though the original file itself remains unchanged.

## Backend protocol

Every CLI reply is one JSON object:

```json
{"ok":true,"data":{},"version":"2.8.0-wpf"}
```

An error uses `ok:false` and `error`. The legacy executable can exit with code zero
while returning `ok:false`; callers must inspect both the process result and JSON
envelope. A success requires the expected protocol version and a non-null payload.

| Command | Arguments | Response payload |
| --- | --- | --- |
| `version` | none | `{ "version": "2.8.0-wpf" }` |
| `open` | `--input PATH` | gameplay summary, working plaintext path, metadata/encryption state |
| `apply` | `--input PLAIN_PATH --edits JSON_PATH` | edited paths, summary, verification, `saveStatus` |
| `avatar-open` | `--input PATH` | flat avatar summary and working plaintext path |
| `avatar-apply` | `--input PLAIN_PATH --edits JSON_PATH` | edited paths, flat avatar summary, verification |
| `catalog` | none | catalog row array |
| `weapon-options` | none | backend ability/resident options and capability flags |

`apply` request keys used by the original GUI are `gil`, `kw`, `weaponEdits`,
`chocoboEdits`, `collectionEdits`, `inventoryEdits`, `sigilEdits`, and
`characterAbilityEdits`. Avatar edits are a separate, flat object with all of
`hp`, `hpMax`, `mp`, `mpMax`, `level`, `strength`, `vitality`, `magic`, `spirit`, and
`critical`.

Summary `inventoryGroups` is not named `inventory`. `kw`, `character`, `equipment`,
and `abilitiesSigils` are optional. Empty Go slices may appear as JSON `null`.
Frontend tables must safely handle both missing and null structures.

### Result acceptance

Gameplay `saveStatus` distinguishes `complete`, `plaintext_only`, and `partial`.
An `ok:true` reply can still have `saveStatus:"partial"`, an `encryptionError`,
and verification `PARTIAL`. Do not replace the current accepted session or pending
export with a partial result. A successful encrypted session must continue to
produce `moddedPath`; losing metadata must not silently change its output to
plaintext-only.

Avatar verification reports `PASS` even for plaintext-only edits. Presence of
`moddedPath`, not that single verification word, identifies encrypted output.
The legacy avatar response also omits some metadata warnings, so the session must
track the input's encryption state independently.

## Mappings that must remain exact

### Weapons

A weapon edit is a complete record. Omitted scalar fields deserialize to zero in
Go and can remove ownership or overwrite links. Start from the current record and
preserve unknown fields. Duplicate weapon names are separate instances identified
by bank.

| UI field | Backend field / array index |
| --- | --- |
| Current level | `remodelFails` |
| Level cap | `statusAdjust[17]` |
| STR / VIT / MAG / SPI bonus | `statusAdjust[0]` / `[1]` / `[2]` / `[3]` |
| HP / MP bonus | `statusAdjust[4]` / `[6]` |
| Shot / Fire / Ice / Lightning / Dark resistance | Negative of `statusAdjust[11]` through `[15]` |
| Ability 1, left in game | `ability2` |
| Ability 2, right in game | `ability1` |

Keep the 19-element status array, rank, ownership, resident ability, and resident
ability bank. Normal Apply in the original clamps only the hidden legacy scalars:
direct vitality to 0–50, critical to 0–100, MP recovery to 0–9999, and slot count to
0–2. These are distinct from the visible bonus-stat slots.

The GUI exposes three verified choices plus the weapon's current unknown IDs:

| Name | ID |
| --- | --- |
| None | `0x01009E27` |
| Penetrator X | `0x0105E7CA` |
| Punisher II | `0x0105CE8F` |

Do not treat every backend catalog label as a verified localized ability name.
Preserve currently unmapped IDs unless the user explicitly chooses a replacement.
The aggressive weapon maximum preset preserves unknown array slots and ability
links. The original warning remains relevant: very high displayed attack can
produce incorrect in-game combat damage, including 0–1 damage.

### Other records

Character ability edits carry the exact identity tuple `recordIndex`, `fixId`,
`abilityId`, and `weaponBank`, plus `enabled` and `level`. A display name is not a
safe replacement for those fields. Sigils use `bank` plus `owned`; the original
prevents adding an uninitialized/unwritable sigil.

Collection and inventory items can refer to the same underlying item. Send a
single unambiguous desired state for each FixID. Collections use `kind`, `fixId`,
and `quantity` (1–99); inventory adds an explicit `owned` boolean.

Chocobo edits carry `index`, `level`, `levelCap`, `limitMaxLevel`, `skillLevel`,
`stamina`, `jump`, `speed`, and `injuryPercent`. Preserve
`level <= levelCap <= limitMaxLevel`. Setting injury percentage to zero does not
authorize changing the separate injury flag, training arrays, registration, or
identity. The original maximum preset leaves skill level unchanged.

## Engine validation performed for the port

On 2026-12-09, Go 1.27.5 built a static Linux x86-64 engine and a Windows x86-64
engine. Both use the unchanged original production source. The Linux executable
returned the expected `2.8.0-wpf` protocol version.

The complete Go suite, with the added CLI integration tests running against that
actual Linux executable, produced **36 passed top-level tests, 31 skipped, and
zero failures**. The new round-trip test contains separate gameplay and avatar
subtests. `go vet ./...` also passed.

The new tests cover:

- CLI JSON and version agreement with the actual executable.
- Encrypted gameplay open, Gil/kW/chocobo edits, and encrypted output decoding
  byte-for-byte to the edited plaintext.
- Encrypted avatar open, persistent-stat edits, and the same byte-for-byte
  cryptographic round-trip.
- Preservation of source files, unrelated bytes, schema, footer, identity and
  flags, using explicit allowed changed-byte ranges.
- Rejection of an out-of-range edit before any output files are created.
- Correct distinction between plaintext-only output and verified encryption.

The synthetic fixtures are generated in tests and contain no personal save data.
They intentionally contain no weapon instances, initialized abilities, or real
inventory bank. They test the protocol and save pipeline; they do not substitute
for the missing private gameplay regression fixtures or prove console gameplay.
The original 31 fixture-dependent tests continue to skip when those private
files are absent. This validation is not a Windows GUI execution or a PS4
round-trip claim.

For repeatable local verification from `engine/`:

```text
go test ./...
go vet ./...
```

To exercise a separately built executable, set `FFXV_PORT_CORE_EXE` to its absolute
path before running the tests. To emit synthetic plaintext/encrypted fixtures for
desktop bridge integration, set `FFXV_TEST_FIXTURE_DIR` to a disposable directory
and run `go test -run TestPortCLIEncryptedSaveSetRoundTrip -count=1`.
Generated fixture files must never be imported into the game.
