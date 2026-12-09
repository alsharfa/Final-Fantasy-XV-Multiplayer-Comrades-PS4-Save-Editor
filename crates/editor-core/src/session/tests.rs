use super::*;
use std::sync::{Arc, Mutex};

struct MockBackend {
    mode: Arc<Mutex<String>>,
}

impl Backend for MockBackend {
    fn call(&self, args: &[OsString], cwd: &Path) -> Result<Value, String> {
        let command = args[0].to_str().unwrap();
        if command == "version" {
            return Ok(json!({"version":EXPECTED_CORE_VERSION}));
        }
        let input = PathBuf::from(&args[2]);
        let avatar = command.starts_with("avatar");
        let summary = |plain: &Path| {
            if avatar {
                json!({"sourcePath":input,"plainPath":plain,"wasEncrypted":false,"hp":10,"hpMax":10,"mp":5,"mpMax":5,"level":1,"levelMax":99,"strength":1,"vitality":1,"magic":1,"spirit":1,"critical":1})
            } else {
                json!({"sourcePath":input,"plainPath":plain,"wasEncrypted":false,"gameMode":"Comrades","gil":1,"kw":2,"weapons":[],"chocobos":[],"collections":[],"inventoryGroups":[]})
            }
        };
        if command == "open" || command == "avatar-open" {
            return Ok(summary(&input));
        }
        let mode = self.mode.lock().unwrap().clone();
        if mode == "fail" {
            fs::write(&input, b"POISON!!").unwrap();
            return Err("Simulated writer failure".into());
        }
        let output = cwd.join("edited.save");
        let mut bytes = fs::read(&input).unwrap();
        bytes[0] = bytes[0].wrapping_add(1);
        fs::write(&output, bytes).unwrap();
        let edits: Value =
            serde_json::from_slice(&fs::read(PathBuf::from(&args[4])).unwrap()).unwrap();
        let mut updated = summary(&output);
        if let Some(gil) = edits.get("gil") {
            updated["gil"] = gil.clone();
        }
        let mut result = json!({"editedPlainPath":output,"saveStatus":"plaintext_only","summary":updated,"verification":{"result":"PLAINTEXT PASS","modelReadback":"PASS","protectedFields":"PASS","equipmentIntegrity":"PASS","saveSizePreserved":true,"footerPreserved":true,"unexpectedByteChanges":0,"encryptionRoundTrip":"NOT RUN"}});
        if mode == "partial" {
            result["saveStatus"] = json!("partial");
            result["encryptionError"] = json!("Simulated encryption failure");
        }
        if mode == "outside" {
            result["editedPlainPath"] = json!(std::env::current_exe().unwrap());
        }
        Ok(result)
    }
}

fn fixture() -> (OperationDirectory, EditorSession, Arc<Mutex<String>>) {
    let root = private_temp_dir().unwrap();
    let operation = OperationDirectory::from_path(root).unwrap();
    fs::write(operation.path.join("gameplay0.save"), b"abcdefgh").unwrap();
    fs::write(operation.path.join("avatar0.save"), b"ABCDEFGH").unwrap();
    let mode = Arc::new(Mutex::new("ok".to_string()));
    let session = EditorSession::with_backend(Box::new(MockBackend { mode: mode.clone() }));
    (operation, session, mode)
}

#[test]
fn failed_apply_keeps_previous_pending_bytes_and_summary() {
    let (fixture, mut session, mode) = fixture();
    let original = fixture.path.join("gameplay0.save");
    session.open_gameplay(&original).unwrap();
    assert!(session.avatar.is_some());
    session.apply_gameplay(json!({"gil":20})).unwrap();
    let prior = session.gameplay.as_ref().unwrap().plain.clone();
    let bytes = fs::read(&prior).unwrap();
    *mode.lock().unwrap() = "fail".into();
    assert!(session.apply_gameplay(json!({"gil":30})).is_err());
    assert_eq!(session.status()["gameplay"]["gil"], 20);
    assert_eq!(session.gameplay.as_ref().unwrap().plain, prior);
    assert_eq!(fs::read(prior).unwrap(), bytes);
    assert_eq!(fs::read(original).unwrap(), b"abcdefgh");
    assert!(session.has_pending());
}

#[test]
fn partial_encryption_and_outside_paths_are_not_accepted() {
    let (fixture, mut session, mode) = fixture();
    session
        .open_gameplay(&fixture.path.join("gameplay0.save"))
        .unwrap();
    for fault in ["partial", "outside"] {
        *mode.lock().unwrap() = fault.into();
        assert!(session.apply_gameplay(json!({"gil":20})).is_err());
        assert_eq!(session.status()["gameplay"]["gil"], 1);
        assert!(!session.has_pending());
    }
}

#[test]
fn rejects_original_output_folder_and_backs_up_existing_exports() {
    let (fixture, mut session, _) = fixture();
    session
        .open_gameplay(&fixture.path.join("gameplay0.save"))
        .unwrap();
    session.apply_gameplay(json!({"gil":20})).unwrap();
    assert!(session.export_saves(&fixture.path).is_err());
    let output = fixture.path.join("exports");
    fs::create_dir(&output).unwrap();
    fs::write(output.join("gameplay0.edited.save"), b"old export").unwrap();
    let exported = session.export_saves(&output).unwrap();
    assert_eq!(exported["files"].as_array().unwrap().len(), 1);
    assert_eq!(exported["backups"].as_array().unwrap().len(), 1);
    assert_eq!(
        fs::read(output.join("gameplay0.edited.backup.save")).unwrap(),
        b"old export"
    );
    assert!(!session.has_pending());
    assert_eq!(
        fs::read(fixture.path.join("gameplay0.save")).unwrap(),
        b"abcdefgh"
    );
}

#[test]
fn export_preflight_failure_does_not_replace_first_destination() {
    let fixture = OperationDirectory::from_path(private_temp_dir().unwrap()).unwrap();
    let first = fixture.path.join("source1");
    let second = fixture.path.join("source2");
    fs::write(&first, b"new first").unwrap();
    fs::write(&second, b"new second").unwrap();
    let output = fixture.path.join("output");
    fs::create_dir(&output).unwrap();
    let target1 = output.join("gameplay0.save");
    let target2 = output.join("avatar0.save");
    fs::write(&target1, b"old first").unwrap();
    fs::create_dir(&target2).unwrap();
    assert!(transactional_export(&[(first, target1.clone()), (second, target2)], &output).is_err());
    assert_eq!(fs::read(target1).unwrap(), b"old first");
}

#[test]
fn export_commit_failure_rolls_back_the_already_replaced_file() {
    let fixture = OperationDirectory::from_path(private_temp_dir().unwrap()).unwrap();
    let first = fixture.path.join("source1");
    let second = fixture.path.join("source2");
    fs::write(&first, b"new first").unwrap();
    fs::write(&second, b"new second").unwrap();
    let output = fixture.path.join("output");
    fs::create_dir(&output).unwrap();
    let target1 = output.join("gameplay0.save");
    let target2 = output.join("avatar0.save");
    fs::write(&target1, b"old first").unwrap();
    fs::write(&target2, b"old second").unwrap();
    let result = export_with_commit_check(
        &[(first, target1.clone()), (second, target2.clone())],
        &output,
        |index| {
            if index == 1 {
                assert_eq!(fs::read(&target1).unwrap(), b"new first");
                Err("Simulated second-file commit failure".into())
            } else {
                Ok(())
            }
        },
    );
    assert!(result.unwrap_err().contains("were restored"));
    assert_eq!(fs::read(target1).unwrap(), b"old first");
    assert_eq!(fs::read(target2).unwrap(), b"old second");
}

#[test]
fn export_rollback_preserves_a_concurrent_update_and_its_original_backup() {
    let fixture = OperationDirectory::from_path(private_temp_dir().unwrap()).unwrap();
    let source1 = fixture.path.join("source1");
    let source2 = fixture.path.join("source2");
    fs::write(&source1, b"our first export").unwrap();
    fs::write(&source2, b"our second export").unwrap();
    let output = fixture.path.join("output");
    fs::create_dir(&output).unwrap();
    let target1 = output.join("gameplay0.save");
    let target2 = output.join("avatar0.save");
    fs::write(&target1, b"original first export").unwrap();
    fs::write(&target2, b"original second export").unwrap();

    let result = export_with_commit_check(
        &[(source1, target1.clone()), (source2, target2.clone())],
        &output,
        |index| {
            if index == 1 {
                // Another program changes the already committed first file.
                fs::write(&target1, b"newer external save").unwrap();
                return Err("Simulated second-file failure".into());
            }
            Ok(())
        },
    );
    assert!(result.is_err());
    assert_eq!(fs::read(&target1).unwrap(), b"newer external save");
    assert_eq!(fs::read(&target2).unwrap(), b"original second export");
    assert_eq!(
        fs::read(output.join("gameplay0.backup.save")).unwrap(),
        b"original first export"
    );
    assert!(result.unwrap_err().contains("could not be restored"));
}

#[test]
fn superseded_workspaces_are_released_without_removing_the_current_save() {
    let (fixture, mut session, mode) = fixture();
    let input = fixture.path.join("gameplay0.save");
    session.open_gameplay(&input).unwrap();
    let opened_gameplay = session.gameplay.as_ref().unwrap().plain.clone();
    let opened_avatar = session.avatar.as_ref().unwrap().plain.clone();

    session.apply_gameplay(json!({"gil":20})).unwrap();
    assert!(
        !opened_gameplay.exists(),
        "The accepted Apply no longer needs its predecessor's working files"
    );
    assert!(opened_avatar.is_file());
    let applied = session.gameplay.as_ref().unwrap().plain.clone();
    let accepted = fs::read(&applied).unwrap();

    *mode.lock().unwrap() = "fail".into();
    assert!(session.apply_gameplay(json!({"gil":30})).is_err());
    assert_eq!(fs::read(&applied).unwrap(), accepted);
    *mode.lock().unwrap() = "ok".into();
    session.open_gameplay(&input).unwrap();
    assert!(!applied.exists());
    assert!(!opened_avatar.exists());
    assert!(session.gameplay.as_ref().unwrap().plain.is_file());
    assert!(session.avatar.as_ref().unwrap().plain.is_file());
    assert_eq!(fs::read(input).unwrap(), b"abcdefgh");
    assert_eq!(
        fs::read_dir(session.root.as_ref().unwrap())
            .unwrap()
            .count(),
        2
    );
}

#[test]
fn renamed_source_directory_remains_protected_from_export() {
    let (fixture, mut session, _) = fixture();
    let source = fixture.path.join("original-directory");
    fs::create_dir(&source).unwrap();
    fs::write(source.join("gameplay0.save"), b"abcdefgh").unwrap();
    session
        .open_gameplay(&source.join("gameplay0.save"))
        .unwrap();
    session.apply_gameplay(json!({"gil":20})).unwrap();
    let renamed = fixture.path.join("renamed-original-directory");
    fs::rename(&source, &renamed).unwrap();
    assert!(session.export_saves(&renamed).is_err());
    assert_eq!(fs::read_dir(&renamed).unwrap().count(), 1);
    assert_eq!(
        fs::read(renamed.join("gameplay0.save")).unwrap(),
        b"abcdefgh"
    );
    assert!(session.has_pending());
}

#[test]
fn staged_commit_does_not_overwrite_an_intervening_file() {
    let fixture = OperationDirectory::from_path(private_temp_dir().unwrap()).unwrap();
    let staged = fixture.path.join("staged");
    let target = fixture.path.join("target");
    fs::write(&staged, b"our planned save").unwrap();
    // Simulate creation after export's existence check but before its rename.
    fs::write(&target, b"a newer external save").unwrap();
    assert!(commit_staged_file(&staged, &target).is_err());
    assert_eq!(fs::read(&target).unwrap(), b"a newer external save");
    assert_eq!(fs::read(&staged).unwrap(), b"our planned save");
}

#[cfg(unix)]
#[test]
fn redirected_export_directory_cannot_redirect_rollback_into_originals() {
    use std::os::unix::fs::symlink;
    let fixture = OperationDirectory::from_path(private_temp_dir().unwrap()).unwrap();
    let source1 = fixture.path.join("prepared1");
    let source2 = fixture.path.join("prepared2");
    fs::write(&source1, b"unchanged original data").unwrap();
    fs::write(&source2, b"second planned save").unwrap();
    let originals = fixture.path.join("originals");
    fs::create_dir(&originals).unwrap();
    fs::write(originals.join("gameplay0.save"), b"unchanged original data").unwrap();
    fs::write(originals.join("avatar0.save"), b"original avatar").unwrap();
    let output = fixture.path.join("output");
    let moved_output = fixture.path.join("moved-output");
    fs::create_dir(&output).unwrap();
    let target1 = output.join("gameplay0.save");
    let target2 = output.join("avatar0.save");
    fs::write(&target1, b"old export").unwrap();
    fs::write(&target2, b"old avatar export").unwrap();
    let result = export_with_commit_check(
        &[(source1, target1), (source2, target2)],
        &output,
        |index| {
            if index == 1 {
                fs::rename(&output, &moved_output).unwrap();
                symlink(&originals, &output).unwrap();
                return Err("Simulated output-directory redirection".into());
            }
            Ok(())
        },
    );
    assert!(result.is_err());
    assert_eq!(
        fs::read(originals.join("gameplay0.save")).unwrap(),
        b"unchanged original data"
    );
    assert_eq!(
        fs::read(originals.join("avatar0.save")).unwrap(),
        b"original avatar"
    );
    assert_eq!(
        fs::read(moved_output.join("gameplay0.backup.save")).unwrap(),
        b"old export"
    );
}

#[test]
fn avatar_must_be_from_the_matching_original_directory() {
    let (fixture, mut session, _) = fixture();
    session
        .open_gameplay(&fixture.path.join("gameplay0.save"))
        .unwrap();
    let other = fixture.path.join("different-save");
    fs::create_dir(&other).unwrap();
    fs::write(other.join("avatar0.save"), b"OTHERONE").unwrap();
    assert!(session.load_avatar(&other.join("avatar0.save")).is_err());
    assert_eq!(
        session.avatar.as_ref().unwrap().original,
        fixture.path.join("avatar0.save")
    );
}

#[test]
fn malformed_open_preserves_current_save_and_pending_changes() {
    let (fixture, mut session, _) = fixture();
    session
        .open_gameplay(&fixture.path.join("gameplay0.save"))
        .unwrap();
    session.apply_gameplay(json!({"gil":20})).unwrap();
    assert!(session
        .open_gameplay(&fixture.path.join("missing.save"))
        .is_err());
    assert_eq!(session.status()["gameplay"]["gil"], 20);
    assert!(session.has_pending());
}

#[test]
fn explicit_cleanup_removes_working_files_and_preserves_originals_and_exports() {
    let (fixture, mut session, _) = fixture();
    let original = fixture.path.join("gameplay0.save");
    session.open_gameplay(&original).unwrap();
    session.apply_gameplay(json!({"gil":20})).unwrap();
    let export = fixture.path.join("exports");
    session.export_saves(&export).unwrap();
    let exported_before = fs::read(export.join("gameplay0.edited.save")).unwrap();
    session.apply_gameplay(json!({"gil":30})).unwrap();
    let private_root = session.root.clone().unwrap();
    assert!(private_root.is_dir());
    assert!(session.has_pending());
    session.cleanup().unwrap();
    assert!(!private_root.exists());
    assert!(!session.has_pending());
    assert_eq!(session.status()["backendReady"], false);
    assert_eq!(session.status()["canExport"], false);
    assert!(session.status()["gameplay"].is_null());
    assert!(session.status()["avatar"].is_null());
    assert_eq!(fs::read(original).unwrap(), b"abcdefgh");
    assert_eq!(
        fs::read(export.join("gameplay0.edited.save")).unwrap(),
        exported_before
    );
    session.cleanup().unwrap();
    assert!(session
        .open_gameplay(&fixture.path.join("gameplay0.save"))
        .is_err());
}

/// Run with:
/// FFXV_TEST_CORE=/path/ForgeCore FFXV_TEST_FIXTURES=/path/fixtures cargo test -p ffxv-editor-core -- --include-ignored
#[test]
#[ignore = "Requires the original compiled ForgeCore and synthetic EBB fixtures"]
fn real_engine_encrypted_pair_survives_successive_apply_and_export() {
    let backend = PathBuf::from(std::env::var_os("FFXV_TEST_CORE").expect("Set FFXV_TEST_CORE"));
    let fixture_root =
        PathBuf::from(std::env::var_os("FFXV_TEST_FIXTURES").expect("Set FFXV_TEST_FIXTURES"));
    let fixture = OperationDirectory::from_path(private_temp_dir().unwrap()).unwrap();
    let source = fixture.path.join("source");
    fs::create_dir(&source).unwrap();
    for name in ["gameplay0.save", "avatar0.save"] {
        fs::copy(fixture_root.join("encrypted").join(name), source.join(name)).unwrap();
    }
    let original_gameplay = fs::read(source.join("gameplay0.save")).unwrap();
    let original_avatar = fs::read(source.join("avatar0.save")).unwrap();
    let mut session = EditorSession::new(backend.clone());
    assert_eq!(
        session.status()["backendReady"],
        true,
        "{}",
        session.status()
    );
    let opened = session
        .open_gameplay(&source.join("gameplay0.save"))
        .unwrap();
    assert_eq!(opened["gameplay"]["gil"], 1234);
    assert!(opened["avatar"].is_object());
    session
        .apply_gameplay(json!({"gil":987_654,"kw":1000}))
        .unwrap();
    session.apply_gameplay(json!({"gil":123_456})).unwrap();
    let stats = json!({"hp":2000,"hpMax":2500,"mp":200,"mpMax":250,"level":30,"strength":101,"vitality":102,"magic":103,"spirit":104,"critical":20});
    session.apply_avatar(stats).unwrap();
    let target = fixture.path.join("export");
    let result = session.export_saves(&target).unwrap();
    assert_eq!(result["files"].as_array().unwrap().len(), 2);
    assert!(target.join("gameplay0.save").is_file());
    assert!(target.join("avatar0.save").is_file());
    let mut reopened = EditorSession::new(backend);
    let summary = reopened
        .open_gameplay(&target.join("gameplay0.save"))
        .unwrap();
    assert_eq!(summary["gameplay"]["gil"], 123_456);
    assert_eq!(summary["gameplay"]["kw"], 1000);
    assert_eq!(summary["avatar"]["hp"], 2000);
    assert_eq!(summary["avatar"]["strength"], 101);
    assert_eq!(
        fs::read(source.join("gameplay0.save")).unwrap(),
        original_gameplay
    );
    assert_eq!(
        fs::read(source.join("avatar0.save")).unwrap(),
        original_avatar
    );
    assert_eq!(
        fs::read_dir(&source).unwrap().count(),
        2,
        "No work files should be placed beside the originals"
    );
}

#[test]
#[ignore = "Requires the original compiled ForgeCore and synthetic EBB fixtures"]
fn real_engine_plaintext_export_is_explicit_and_does_not_claim_encryption() {
    let backend = PathBuf::from(std::env::var_os("FFXV_TEST_CORE").expect("Set FFXV_TEST_CORE"));
    let fixtures =
        PathBuf::from(std::env::var_os("FFXV_TEST_FIXTURES").expect("Set FFXV_TEST_FIXTURES"));
    let target = OperationDirectory::from_path(private_temp_dir().unwrap()).unwrap();
    let mut session = EditorSession::new(backend);
    session
        .open_gameplay(&fixtures.join("plaintext/gameplay0.save"))
        .unwrap();
    session.apply_gameplay(json!({"gil":99})).unwrap();
    let result = session.export_saves(&target.path).unwrap();
    assert_eq!(
        result["files"][0].as_str().unwrap(),
        target.path.join("gameplay0.edited.save").to_str().unwrap()
    );
    assert!(!target.path.join("gameplay0.save").exists());
}
