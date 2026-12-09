use std::{env, path::Path};

fn main() {
    // Always re-embed the interface after an HTML/CSS/JavaScript change.
    println!("cargo:rerun-if-changed=../ui");
    let target = env::var("TARGET").expect("Cargo target is required");
    println!("cargo:rustc-env=FFXV_BUILD_TARGET={target}");
    let suffix = if target.contains("windows") {
        ".exe"
    } else {
        ""
    };
    let sidecar = format!("binaries/ForgeCore-{target}{suffix}");
    println!("cargo:rerun-if-changed={sidecar}");
    assert!(
        Path::new(&sidecar).is_file(),
        "The matched save engine is missing: {sidecar}. Run scripts/build-engine.mjs before building the desktop application."
    );
    tauri_build::build();
}
