use crate::backend::{Backend, BackendProcess, EXPECTED_CORE_VERSION};
use crate::validation::{validate_avatar, validate_gameplay};
use same_file::Handle;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

const METADATA_SUFFIX: &str = ".ffxvmeta.json";
const MAX_INPUT_BYTES: u64 = 1024 * 1024 * 1024;
static DIRECTORY_COUNTER: AtomicU64 = AtomicU64::new(0);

struct LoadedSave {
    // Owning the operation lifetime releases superseded saves immediately.
    // A failed replacement never takes ownership from the accepted save.
    _workspace: OperationDirectory,
    original: PathBuf,
    original_directory: Arc<Handle>,
    plain: PathBuf,
    metadata: Option<PathBuf>,
    summary: Value,
    encrypted_input: bool,
    output: Option<PathBuf>,
    encrypted_output: bool,
}

/// Stateful desktop session. Serialize calls through the host's Mutex.
/// All engine writes are confined to private copies; loaded originals are read-only.
pub struct EditorSession {
    backend: Box<dyn Backend>,
    root: Option<PathBuf>,
    root_identity: Option<Handle>,
    backend_version: Option<String>,
    backend_error: Option<String>,
    gameplay: Option<LoadedSave>,
    avatar: Option<LoadedSave>,
    dirty: BTreeSet<String>,
    last_verification: Option<Value>,
    notice: Option<String>,
}

impl EditorSession {
    pub fn new(backend: PathBuf) -> Self {
        Self::with_backend(Box::new(BackendProcess::new(backend)))
    }

    fn with_backend(backend: Box<dyn Backend>) -> Self {
        let root_result = private_temp_dir().and_then(|root| match Handle::from_path(&root) {
            Ok(identity) => Ok((root, identity)),
            Err(error) => {
                let _ = fs::remove_dir_all(&root);
                Err(io_error(error))
            }
        });
        let (root, root_identity, mut error) = match root_result {
            Ok((root, identity)) => (Some(root), Some(identity), None),
            Err(e) => (None, None, Some(e)),
        };
        let mut version = None;
        if let Some(path) = &root {
            match backend.call(&[OsString::from("version")], path) {
                Ok(value) if value.get("version").and_then(Value::as_str) == Some(EXPECTED_CORE_VERSION) => version = Some(EXPECTED_CORE_VERSION.to_string()),
                Ok(_) => error = Some(format!("This editor requires ForgeCore {EXPECTED_CORE_VERSION}. Extract or build the matching package.")),
                Err(e) => error = Some(e),
            }
        }
        Self {
            backend,
            root,
            root_identity,
            backend_version: version,
            backend_error: error,
            gameplay: None,
            avatar: None,
            dirty: BTreeSet::new(),
            last_verification: None,
            notice: None,
        }
    }

    pub fn status(&self) -> Value {
        json!({
            "backendReady":self.backend_error.is_none() && self.backend_version.is_some(),
            "backendVersion":self.backend_version,
            "backendError":self.backend_error,
            "gameplay":self.gameplay.as_ref().map(|save| &save.summary),
            "avatar":self.avatar.as_ref().map(|save| &save.summary),
            "dirty":self.dirty.iter().collect::<Vec<_>>(),
            "lastVerification":self.last_verification,
            "notice":self.notice,
            "canExport":self.gameplay.as_ref().is_some_and(|s| s.output.is_some()) || self.avatar.as_ref().is_some_and(|s| s.output.is_some()),
        })
    }

    pub fn has_pending(&self) -> bool {
        !self.dirty.is_empty()
    }

    /// End a session explicitly before a desktop runtime exits the process.
    /// Repeated calls are safe. A failed removal retains the private root so
    /// the caller or Drop can retry, while editing remains disabled.
    pub fn cleanup(&mut self) -> Result<(), String> {
        self.gameplay = None;
        self.avatar = None;
        self.dirty.clear();
        self.last_verification = None;
        self.notice = None;
        self.backend_version = None;
        self.backend_error = Some("This editor session is closed.".into());
        if let Some(root) = &self.root {
            match Handle::from_path(root) {
                Ok(identity) if Some(&identity) == self.root_identity.as_ref() => {}
                Ok(_) => {
                    return Err(
                        "The temporary directory was replaced; the replacement was left untouched."
                            .into(),
                    )
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    self.root = None;
                    self.root_identity = None;
                    return Ok(());
                }
                Err(error) => return Err(io_error(error)),
            }
            match fs::remove_dir_all(root) {
                Ok(()) => self.root = None,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => self.root = None,
                Err(error) => {
                    return Err(format!(
                        "Could not remove the private working files: {error}"
                    ))
                }
            }
            self.root_identity = None;
        }
        Ok(())
    }

    fn ready_root(&self) -> Result<&Path, String> {
        if let Some(error) = &self.backend_error {
            return Err(error.clone());
        }
        let root = self
            .root
            .as_deref()
            .ok_or("The private save workspace is unavailable.")?;
        ensure_directory_identity(
            root,
            self.root_identity
                .as_ref()
                .ok_or("The private save workspace is unavailable.")?,
        )?;
        Ok(root)
    }

    pub fn open_gameplay(&mut self, path: &Path) -> Result<Value, String> {
        self.ready_root()?;
        let gameplay = self.load_copy(path, "gameplay0", "open")?;
        let avatar_path = gameplay
            .original
            .parent()
            .ok_or("The save has no parent directory.")?
            .join("avatar0.save");
        let (avatar, notice) = if avatar_path.is_file() {
            match self.load_copy(&avatar_path, "avatar0", "avatar-open") {
                Ok(avatar) => (Some(avatar), Some("Loaded gameplay0 and its matching avatar0. Your original files are unchanged.".into())),
                Err(e) => (None, Some(format!("gameplay0 loaded. The sibling avatar0 could not be loaded: {e}"))),
            }
        } else {
            (None, Some("Loaded gameplay0. Load its matching avatar0 to edit persistent character stats.".into()))
        };
        // Commit both selections only after the main input has opened successfully.
        self.gameplay = Some(gameplay);
        self.avatar = avatar;
        self.dirty.clear();
        self.last_verification = None;
        self.notice = notice;
        Ok(self.status())
    }

    pub fn load_avatar(&mut self, path: &Path) -> Result<Value, String> {
        let gameplay = self
            .gameplay
            .as_ref()
            .ok_or("Open gameplay0 first, then load its matching avatar0.")?;
        let original = canonical_input(path)?;
        let directory = Handle::from_path(
            original
                .parent()
                .ok_or("The save has no parent directory.")?,
        )
        .map_err(io_error)?;
        if &directory != gameplay.original_directory.as_ref() {
            return Err("Choose avatar0 from the same original save folder as gameplay0. Mixing different save sets is refused.".into());
        }
        let avatar = self.load_copy(&original, "avatar0", "avatar-open")?;
        self.avatar = Some(avatar);
        self.dirty.remove("avatar0");
        self.last_verification = None;
        self.notice =
            Some("Loaded the matching avatar0. Persistent character editing is available.".into());
        Ok(self.status())
    }

    fn load_copy(&self, path: &Path, kind: &str, command: &str) -> Result<LoadedSave, String> {
        let root = self.ready_root()?;
        let original = canonical_input(path)?;
        let original_directory = Arc::new(
            Handle::from_path(
                original
                    .parent()
                    .ok_or("The save has no parent directory.")?,
            )
            .map_err(io_error)?,
        );
        let operation = OperationDirectory::new(root, "open")?;
        let input = operation.path.join(format!("{kind}.save"));
        copy_exclusive(&original, &input)?;
        let source_metadata = sidecar(&original);
        if source_metadata.exists() {
            let source_metadata = canonical_input(&source_metadata)?;
            copy_exclusive(&source_metadata, &sidecar(&input))?;
        }
        let mut summary = self.backend.call(
            &[command.into(), "--input".into(), input.into_os_string()],
            &operation.path,
        )?;
        validate_returned_paths(&summary, &operation.path)?;
        if !summary.is_object() {
            return Err("ForgeCore returned an invalid save summary.".into());
        }
        let plain = returned_file(&summary, "plainPath", &operation.path)?;
        let metadata = optional_file(&summary, "metadataPath", &operation.path)?;
        let encrypted_input = summary
            .get("wasEncrypted")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if encrypted_input && metadata.is_none() {
            return Err("The encrypted save did not produce its required metadata sidecar.".into());
        }
        if kind == "gameplay0"
            && summary.get("gameMode").and_then(Value::as_str) != Some("Comrades")
        {
            return Err("This editor supports COMRADES gameplay0 saves only.".into());
        }
        summary["sourcePath"] = json!(original.to_string_lossy());
        Ok(LoadedSave {
            _workspace: operation,
            original,
            original_directory,
            plain,
            metadata,
            summary,
            encrypted_input,
            output: None,
            encrypted_output: false,
        })
    }

    pub fn apply_gameplay(&mut self, edits: Value) -> Result<Value, String> {
        let current = self
            .gameplay
            .as_ref()
            .ok_or("Open gameplay0 before applying changes.")?;
        validate_gameplay(&edits, &current.summary)?;
        let (save, verification, notice) = self.apply_copy(current, "gameplay0", "apply", edits)?;
        self.gameplay = Some(save);
        self.last_verification = Some(verification);
        self.notice = Some(notice);
        self.dirty.insert("gameplay0".into());
        Ok(self.status())
    }

    pub fn apply_avatar(&mut self, edits: Value) -> Result<Value, String> {
        let current = self
            .avatar
            .as_ref()
            .ok_or("Load the matching avatar0 before editing character stats.")?;
        validate_avatar(&edits, &current.summary)?;
        let (save, verification, notice) =
            self.apply_copy(current, "avatar0", "avatar-apply", edits)?;
        self.avatar = Some(save);
        self.last_verification = Some(verification);
        self.notice = Some(notice);
        self.dirty.insert("avatar0".into());
        Ok(self.status())
    }

    fn apply_copy(
        &self,
        current: &LoadedSave,
        kind: &str,
        command: &str,
        edits: Value,
    ) -> Result<(LoadedSave, Value, String), String> {
        let root = self.ready_root()?;
        let operation = OperationDirectory::new(root, "apply")?;
        let input = operation.path.join(format!("{kind}.save"));
        copy_exclusive(&current.plain, &input)?;
        if let Some(metadata) = &current.metadata {
            copy_exclusive(metadata, &sidecar(&input))?;
        }
        let request_path = operation.path.join("edits.json");
        let encoded = serde_json::to_vec(&edits).map_err(|e| e.to_string())?;
        if encoded.len() > 8 * 1024 * 1024 {
            return Err("The edit request is too large.".into());
        }
        write_exclusive(&request_path, &encoded)?;
        let result = self.backend.call(
            &[
                command.into(),
                "--input".into(),
                input.clone().into_os_string(),
                "--edits".into(),
                request_path.into_os_string(),
            ],
            &operation.path,
        )?;
        validate_returned_paths(&result, &operation.path)?;
        validate_verification(&result, kind)?;
        let plain = returned_file(&result, "editedPlainPath", &operation.path)?;
        if fs::metadata(&plain).map_err(io_error)?.len()
            != fs::metadata(&input).map_err(io_error)?.len()
        {
            return Err(
                "Save size changed unexpectedly. The previous working save is unchanged.".into(),
            );
        }
        let encrypted = optional_file(&result, "moddedPath", &operation.path)?;
        if (current.encrypted_input || current.metadata.is_some()) && encrypted.is_none() {
            return Err("The engine could not produce a verified encrypted file from this save. The previous working save is unchanged.".into());
        }
        let mut summary = result
            .get("summary")
            .filter(|v| v.is_object())
            .cloned()
            .ok_or("ForgeCore did not return an updated save summary.")?;
        let metadata = if sidecar(&plain).is_file() {
            Some(checked_file(&sidecar(&plain), &operation.path)?)
        } else {
            None
        };
        if encrypted.is_some() && metadata.is_none() {
            return Err(
                "The edited save is missing the metadata required for subsequent edits.".into(),
            );
        }
        let output = encrypted.clone().unwrap_or_else(|| plain.clone());
        let verification = result
            .get("verification")
            .cloned()
            .ok_or("ForgeCore did not return verification results.")?;
        summary["sourcePath"] = json!(current.original.to_string_lossy());
        summary["wasEncrypted"] = json!(current.encrypted_input);
        let notice = if encrypted.is_some() {
            "Changes applied and verified. Use Save files to export the modified save files."
        } else {
            "Changes applied to plaintext. Save files exports .edited.save files; a matching metadata sidecar is required for game encryption."
        }.to_string();
        Ok((
            LoadedSave {
                _workspace: operation,
                original: current.original.clone(),
                original_directory: Arc::clone(&current.original_directory),
                plain,
                metadata,
                summary,
                encrypted_input: current.encrypted_input,
                output: Some(output),
                encrypted_output: encrypted.is_some(),
            },
            verification,
            notice,
        ))
    }

    pub fn catalog(&self) -> Result<Value, String> {
        let data = self.backend.call(&["catalog".into()], self.ready_root()?)?;
        if !data.is_array() {
            return Err("ForgeCore returned an invalid catalog.".into());
        }
        Ok(data)
    }

    pub fn weapon_options(&self) -> Result<Value, String> {
        let data = self
            .backend
            .call(&["weapon-options".into()], self.ready_root()?)?;
        if !data.is_object() {
            return Err("ForgeCore returned invalid weapon options.".into());
        }
        Ok(data)
    }

    pub fn export_saves(&mut self, target: &Path) -> Result<Value, String> {
        self.ready_root()?;
        let saves: Vec<(&str, &LoadedSave)> = [
            ("gameplay0", self.gameplay.as_ref()),
            ("avatar0", self.avatar.as_ref()),
        ]
        .into_iter()
        .filter_map(|(kind, value)| value.filter(|v| v.output.is_some()).map(|v| (kind, v)))
        .collect();
        if saves.is_empty() {
            return Err("Apply a change before using Save files.".into());
        }
        fs::create_dir_all(target).map_err(io_error)?;
        let destination = target.canonicalize().map_err(io_error)?;
        if !destination.is_dir() {
            return Err("Choose a folder for exported save files.".into());
        }
        let destination_identity = Handle::from_path(&destination).map_err(io_error)?;
        if directory_has_ancestor(
            &destination,
            self.root_identity
                .as_ref()
                .ok_or("The private save workspace is unavailable.")?,
        )? {
            return Err(
                "Choose a persistent output folder outside the temporary working directory.".into(),
            );
        }
        for save in [self.gameplay.as_ref(), self.avatar.as_ref()]
            .into_iter()
            .flatten()
        {
            if save.original_directory.as_ref() == &destination_identity {
                return Err("Choose a separate output folder. Exporting into the original save folder is refused.".into());
            }
        }
        let mut entries = Vec::new();
        for (kind, save) in saves {
            let name = if save.encrypted_output {
                format!("{kind}.save")
            } else {
                format!("{kind}.edited.save")
            };
            entries.push((
                save.output.clone().ok_or("Missing prepared output.")?,
                destination.join(name),
            ));
        }
        let (files, backups) = transactional_export(&entries, &destination)?;
        self.dirty.clear();
        self.notice = Some(format!(
            "Exported {} modified file(s). Your original saves are unchanged.",
            files.len()
        ));
        Ok(json!({"files":files,"backups":backups,"status":self.status()}))
    }
}

impl Drop for EditorSession {
    fn drop(&mut self) {
        let _ = self.cleanup();
    }
}

fn validate_verification(result: &Value, kind: &str) -> Result<(), String> {
    if let Some(error) = result
        .get("encryptionError")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        return Err(format!(
            "Encryption failed: {error}. The previous working save is unchanged."
        ));
    }
    if result.get("saveStatus").and_then(Value::as_str) == Some("partial") {
        return Err(
            "The engine returned a partial result. The previous working save is unchanged.".into(),
        );
    }
    let verification = result
        .get("verification")
        .ok_or("The engine did not return verification results.")?;
    if !matches!(
        verification.get("result").and_then(Value::as_str),
        Some("PASS" | "PLAINTEXT PASS")
    ) {
        return Err(
            "The edit did not pass verification. The previous working save is unchanged.".into(),
        );
    }
    if kind == "gameplay0" {
        for key in ["modelReadback", "protectedFields", "equipmentIntegrity"] {
            if verification.get(key).and_then(Value::as_str) != Some("PASS") {
                return Err(format!(
                    "The edit failed its {key} check. No changes were accepted."
                ));
            }
        }
        for key in ["saveSizePreserved", "footerPreserved"] {
            if verification.get(key).and_then(Value::as_bool) != Some(true) {
                return Err(format!(
                    "The edit failed its {key} check. No changes were accepted."
                ));
            }
        }
        if verification
            .get("unexpectedByteChanges")
            .and_then(Value::as_u64)
            != Some(0)
        {
            return Err(
                "The engine detected unexpected byte changes. No changes were accepted.".into(),
            );
        }
        if result
            .get("moddedPath")
            .and_then(Value::as_str)
            .is_some_and(|p| !p.is_empty())
            && verification
                .get("encryptionRoundTrip")
                .and_then(Value::as_str)
                != Some("PASS")
        {
            return Err("The encrypted output did not pass its round-trip check.".into());
        }
    }
    Ok(())
}

fn canonical_input(path: &Path) -> Result<PathBuf, String> {
    let path = path
        .canonicalize()
        .map_err(|e| format!("Could not open {}: {e}", path.display()))?;
    let metadata = fs::metadata(&path).map_err(io_error)?;
    if !metadata.is_file() {
        return Err("Select an individual game save file.".into());
    }
    if metadata.len() == 0 || metadata.len() > MAX_INPUT_BYTES {
        return Err("The selected file is empty or larger than the 1 GiB input limit.".into());
    }
    Ok(path)
}

fn sidecar(path: &Path) -> PathBuf {
    let mut value = path.as_os_str().to_os_string();
    value.push(METADATA_SUFFIX);
    PathBuf::from(value)
}

fn checked_file(path: &Path, root: &Path) -> Result<PathBuf, String> {
    let canonical = path
        .canonicalize()
        .map_err(|e| format!("The engine output is unavailable: {e}"))?;
    if !canonical.starts_with(root) || !canonical.is_file() {
        return Err("The engine returned an output outside its private working directory.".into());
    }
    Ok(canonical)
}

fn returned_file(value: &Value, key: &str, root: &Path) -> Result<PathBuf, String> {
    let path = value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("The engine did not return {key}."))?;
    checked_file(Path::new(path), root)
}

fn optional_file(value: &Value, key: &str, root: &Path) -> Result<Option<PathBuf>, String> {
    match value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        Some(path) => checked_file(Path::new(path), root).map(Some),
        None => Ok(None),
    }
}

fn validate_returned_paths(value: &Value, root: &Path) -> Result<(), String> {
    match value {
        Value::Object(map) => {
            for (key, value) in map {
                if key.ends_with("Path") {
                    if let Some(path) = value.as_str().filter(|path| !path.is_empty()) {
                        let path = Path::new(path).canonicalize().map_err(|e| {
                            format!("The engine returned an unavailable {key}: {e}")
                        })?;
                        if !path.starts_with(root) {
                            return Err(format!(
                                "The engine returned {key} outside its private working directory."
                            ));
                        }
                    }
                } else {
                    validate_returned_paths(value, root)?;
                }
            }
        }
        Value::Array(rows) => {
            for row in rows {
                validate_returned_paths(row, root)?;
            }
        }
        _ => {}
    }
    Ok(())
}

pub(crate) fn private_temp_dir() -> Result<PathBuf, String> {
    let root = std::env::temp_dir().canonicalize().map_err(io_error)?;
    unique_dir(&root, "ffxv-comrades")
}

fn unique_dir(parent: &Path, prefix: &str) -> Result<PathBuf, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io_error)?
        .as_nanos();
    for _ in 0..100 {
        let number = DIRECTORY_COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = parent.join(format!(
            "{prefix}-{}-{stamp:x}-{number:x}",
            std::process::id()
        ));
        match fs::create_dir(&path) {
            Ok(()) => {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    if let Err(error) =
                        fs::set_permissions(&path, fs::Permissions::from_mode(0o700))
                    {
                        let _ = fs::remove_dir(&path);
                        return Err(io_error(error));
                    }
                }
                return path.canonicalize().map_err(io_error);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(io_error(error)),
        }
    }
    Err("Could not create a private working directory.".into())
}

struct OperationDirectory {
    path: PathBuf,
    identity: Handle,
}
impl OperationDirectory {
    fn new(root: &Path, kind: &str) -> Result<Self, String> {
        Self::from_path(unique_dir(root, kind)?)
    }

    fn from_path(path: PathBuf) -> Result<Self, String> {
        let identity = Handle::from_path(&path).map_err(io_error)?;
        Ok(Self { path, identity })
    }
}
impl Drop for OperationDirectory {
    fn drop(&mut self) {
        if ensure_directory_identity(&self.path, &self.identity).is_ok() {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

fn ensure_directory_identity(path: &Path, expected: &Handle) -> Result<(), String> {
    let actual = Handle::from_path(path).map_err(io_error)?;
    if &actual != expected {
        return Err("The selected directory changed during this operation; its replacement was left untouched.".into());
    }
    Ok(())
}

fn directory_has_ancestor(path: &Path, expected: &Handle) -> Result<bool, String> {
    // File identities handle Windows case variants, junctions, and renamed
    // directories without interpreting platform-specific path spellings.
    for parent in path.ancestors() {
        if &Handle::from_path(parent).map_err(io_error)? == expected {
            return Ok(true);
        }
    }
    Ok(false)
}

fn io_error(error: impl std::fmt::Display) -> String {
    format!("File operation failed: {error}")
}

fn write_exclusive(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(io_error)?;
    file.write_all(bytes).map_err(io_error)?;
    file.sync_all().map_err(io_error)
}

fn copy_exclusive(source: &Path, target: &Path) -> Result<(), String> {
    let mut input = File::open(source).map_err(io_error)?;
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)
        .map_err(io_error)?;
    std::io::copy(&mut input, &mut output).map_err(io_error)?;
    output.sync_all().map_err(io_error)
}

fn same_bytes(a: &Path, b: &Path) -> Result<bool, String> {
    if fs::metadata(a).map_err(io_error)?.len() != fs::metadata(b).map_err(io_error)?.len() {
        return Ok(false);
    }
    let mut a = File::open(a).map_err(io_error)?;
    let mut b = File::open(b).map_err(io_error)?;
    let mut left = [0; 16_384];
    let mut right = [0; 16_384];
    loop {
        let n = a.read(&mut left).map_err(io_error)?;
        if n == 0 {
            // Recheck the other EOF: a file can shrink after the initial
            // metadata comparison while another program is writing it.
            return b.read(&mut right[..1]).map(|n| n == 0).map_err(io_error);
        }
        b.read_exact(&mut right[..n]).map_err(io_error)?;
        if left[..n] != right[..n] {
            return Ok(false);
        }
    }
}

fn backup_path(target: &Path) -> Result<PathBuf, String> {
    let stem = target
        .file_stem()
        .ok_or("The output filename is invalid.")?
        .to_string_lossy();
    let extension = target
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    for index in 1..10_000 {
        let suffix = if index == 1 {
            String::new()
        } else {
            index.to_string()
        };
        let path = target.with_file_name(format!("{stem}.backup{suffix}{extension}"));
        if !path.try_exists().map_err(io_error)? {
            return Ok(path);
        }
    }
    Err("There are too many backup files in this output folder.".into())
}

struct ExportPlan {
    source: PathBuf,
    staged: PathBuf,
    target: PathBuf,
    backup: Option<PathBuf>,
    touched: bool,
    committed: bool,
}

fn transactional_export(
    entries: &[(PathBuf, PathBuf)],
    destination: &Path,
) -> Result<(Vec<String>, Vec<String>), String> {
    export_with_commit_check(entries, destination, |_| Ok(()))
}

fn commit_staged_file(staged: &Path, target: &Path) -> Result<(), String> {
    let mut path = tempfile::TempPath::try_from_path(staged).map_err(io_error)?;
    // The enclosing OperationDirectory owns cleanup and checks its identity.
    path.disable_cleanup(true);
    path.persist_noclobber(target)
        .map_err(|error| io_error(error.error))
}

fn export_with_commit_check<F: FnMut(usize) -> Result<(), String>>(
    entries: &[(PathBuf, PathBuf)],
    destination: &Path,
    mut before_commit: F,
) -> Result<(Vec<String>, Vec<String>), String> {
    let destination_identity = Handle::from_path(destination).map_err(io_error)?;
    let staging = OperationDirectory::new(destination, ".ffxv-export")?;
    let mut plans = Vec::<ExportPlan>::new();
    // Complete every source copy and backup before changing any destination file.
    for (index, (source, target)) in entries.iter().enumerate() {
        ensure_directory_identity(destination, &destination_identity)?;
        let staged = staging.path.join(format!("save-{index}"));
        copy_exclusive(source, &staged)?;
        let backup = match fs::symlink_metadata(target) {
            Ok(metadata) => {
                if !metadata.file_type().is_file() || metadata.file_type().is_symlink() {
                    return Err("An export destination is not a regular file. Choose another output folder.".into());
                }
                let backup = backup_path(target)?;
                copy_exclusive(target, &backup)?;
                Some(backup)
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(io_error(error)),
        };
        plans.push(ExportPlan {
            source: source.clone(),
            staged,
            target: target.clone(),
            backup,
            touched: false,
            committed: false,
        });
    }
    for index in 0..plans.len() {
        let operation = (|| -> Result<(), String> {
            before_commit(index)?;
            ensure_directory_identity(destination, &destination_identity)?;
            let plan = &mut plans[index];
            match &plan.backup {
                Some(backup) => {
                    let metadata = fs::symlink_metadata(&plan.target).map_err(io_error)?;
                    if !metadata.file_type().is_file() || !same_bytes(&plan.target, backup)? {
                        return Err("An output file changed during export. Retry after closing other programs using that file.".into());
                    }
                    fs::remove_file(&plan.target).map_err(io_error)?;
                    plan.touched = true;
                }
                None => {
                    if plan.target.try_exists().map_err(io_error)? {
                        return Err("An output file appeared during export. Retry after checking the output folder.".into());
                    }
                }
            }
            commit_staged_file(&plan.staged, &plan.target)?;
            plan.touched = true;
            plan.committed = true;
            Ok(())
        })();
        if let Err(error) = operation {
            let mut restore_errors = Vec::new();
            for plan in plans.iter().rev().filter(|p| p.touched) {
                let restore = (|| -> Result<(), String> {
                    ensure_directory_identity(destination, &destination_identity)?;
                    match fs::symlink_metadata(&plan.target) {
                        Ok(metadata) => {
                            // Roll back only our own output. Another application
                            // may have saved to this path after the first commit
                            // and before a later file failed. Preserve that newer
                            // content and leave the original backup for recovery.
                            if !plan.committed
                                || !metadata.file_type().is_file()
                                || metadata.file_type().is_symlink()
                                || !same_bytes(&plan.target, &plan.source)?
                            {
                                return Err(
                                    "The output changed during export and was left untouched."
                                        .into(),
                                );
                            }
                            fs::remove_file(&plan.target).map_err(io_error)?;
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                            if plan.committed && plan.backup.is_some() {
                                return Err("The output was removed during export; its backup was retained.".into());
                            }
                        }
                        Err(error) => return Err(io_error(error)),
                    }
                    if let Some(backup) = &plan.backup {
                        copy_exclusive(backup, &plan.target)?;
                    }
                    Ok(())
                })();
                if let Err(e) = restore {
                    restore_errors.push(format!("{}: {e}", plan.target.display()));
                }
            }
            if restore_errors.is_empty() {
                return Err(format!(
                    "Export failed; files changed by this export were restored: {error}"
                ));
            }
            return Err(format!("Export failed: {error}. Some destination files could not be restored automatically. Keep the .backup files. {}", restore_errors.join("; ")));
        }
    }
    Ok((
        plans
            .iter()
            .map(|p| p.target.to_string_lossy().into_owned())
            .collect(),
        plans
            .iter()
            .filter_map(|p| p.backup.as_ref().map(|v| v.to_string_lossy().into_owned()))
            .collect(),
    ))
}

#[cfg(test)]
mod tests;
