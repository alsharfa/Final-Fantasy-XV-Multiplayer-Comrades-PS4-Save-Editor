"""Verify the reviewed release artifacts before publishing them."""
import hashlib
import json
from pathlib import Path, PurePosixPath
import tomllib
import zipfile

ROOT = Path(__file__).resolve().parents[2]
VERSION = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text())["version"]
PREFIX = f"FFXV_COMRADES_Rust_v{VERSION}"
ASSETS = ROOT / "release-assets" / f"v{VERSION}"
for path in ["src-tauri/Cargo.toml", "crates/editor-core/Cargo.toml"]:
    assert tomllib.loads((ROOT / path).read_text())["package"]["version"] == VERSION, path
assert json.loads((ROOT / "package.json").read_text())["version"] == VERSION
assert (ROOT / "docs/releases" / f"v{VERSION}.md").is_file()
expected = {f"{PREFIX}_Windows_x64.zip", f"{PREFIX}_Source.zip", f"{PREFIX}_Review.md"}
seen = set()
for line in (ASSETS / f"{PREFIX}_SHA256SUMS.txt").read_text().splitlines():
    digest, name = line.split("  ", 1)
    assert name in expected and name not in seen, f"Unexpected checksum entry: {name}"
    assert hashlib.sha256((ASSETS / name).read_bytes()).hexdigest() == digest, name
    seen.add(name)
assert seen == expected, "The checksums must cover every release artifact."
for suffix in ["Windows_x64", "Source"]:
    prefix = f"{PREFIX}_{suffix}/"
    with zipfile.ZipFile(ASSETS / f"{PREFIX}_{suffix}.zip") as archive:
        assert archive.testzip() is None
        assert len(archive.namelist()) == len(set(archive.namelist()))
        for name in archive.namelist():
            assert name.startswith(prefix) and ".." not in PurePosixPath(name).parts, name
        if suffix == "Windows_x64":
            runtime_files = {"FFXV_COMRADES_Save_Editor.exe", "ForgeCore.exe", "WebView2Loader.dll"}
            checked = set()
            for line in archive.read(prefix + "SHA256SUMS.txt").decode().splitlines():
                digest, name = line.split("  ", 1)
                assert name in runtime_files and name not in checked, name
                assert hashlib.sha256(archive.read(prefix + name)).hexdigest() == digest, name
                checked.add(name)
            assert checked == runtime_files
        else:
            for entry in archive.infolist():
                if entry.is_dir():
                    continue
                relative = entry.filename.removeprefix(prefix)
                # Repository documentation can evolve after publication; the
                # released implementation, assets and build inputs stay exact.
                if relative == "README.md" or (relative.startswith("docs/") and relative.endswith(".md")):
                    continue
                local = ROOT / relative
                assert local.is_file() and local.read_bytes() == archive.read(entry), relative
print(f"Verified v{VERSION}: release checksums, ZIPs, runtime files and reviewed source parity.")
