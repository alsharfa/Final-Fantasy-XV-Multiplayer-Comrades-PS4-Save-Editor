use serde_json::Value;
use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

pub const EXPECTED_CORE_VERSION: &str = "2.8.0-wpf";
const OUTPUT_LIMIT: usize = 32 * 1024 * 1024;

pub(crate) trait Backend: Send + Sync {
    fn call(&self, args: &[OsString], cwd: &Path) -> Result<Value, String>;
}

/// Invokes only the selected bundled executable, without a shell or PATH lookup.
pub struct BackendProcess {
    executable: PathBuf,
    timeout: Duration,
}

impl BackendProcess {
    pub fn new(executable: PathBuf) -> Self {
        Self {
            executable: executable.canonicalize().unwrap_or(executable),
            timeout: Duration::from_secs(120),
        }
    }

    /// Allows a shorter deadline for diagnostics and tests.
    pub fn with_timeout(executable: PathBuf, timeout: Duration) -> Self {
        let mut process = Self::new(executable);
        process.timeout = timeout;
        process
    }

    pub fn invoke(&self, args: &[OsString], cwd: &Path) -> Result<Value, String> {
        self.call(args, cwd)
    }
}

fn read_pipe<R: Read + Send + 'static>(mut pipe: R) -> mpsc::Receiver<Result<Vec<u8>, String>> {
    let (tx, rx) = mpsc::sync_channel(1);
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let mut chunk = [0_u8; 16_384];
        let mut exceeded = false;
        let result = loop {
            match pipe.read(&mut chunk) {
                Ok(0) => {
                    break if exceeded {
                        Err("ForgeCore output exceeded 32 MiB.".to_string())
                    } else {
                        Ok(bytes)
                    }
                }
                Ok(n) => {
                    // Continue draining after the limit so the child cannot deadlock.
                    if bytes.len().saturating_add(n) <= OUTPUT_LIMIT {
                        bytes.extend_from_slice(&chunk[..n]);
                    } else {
                        exceeded = true;
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) => break Err(format!("Could not read ForgeCore output: {e}")),
            }
        };
        let _ = tx.send(result);
    });
    rx
}

fn decode_response(stdout: &[u8], stderr: &[u8], success: bool) -> Result<Value, String> {
    let text =
        std::str::from_utf8(stdout).map_err(|_| "ForgeCore returned invalid UTF-8.".to_string())?;
    let envelope: Value = serde_json::from_str(text.trim()).map_err(|_| {
        let detail = String::from_utf8_lossy(stderr);
        format!(
            "ForgeCore did not return a valid JSON response. {}",
            detail.chars().take(1000).collect::<String>()
        )
    })?;
    if !envelope.is_object() {
        return Err("ForgeCore returned an unexpected response type.".into());
    }
    if envelope.get("version").and_then(Value::as_str) != Some(EXPECTED_CORE_VERSION) {
        return Err(format!("This editor requires ForgeCore {EXPECTED_CORE_VERSION}. Rebuild or extract the complete matching package."));
    }
    if envelope.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(envelope
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("ForgeCore operation failed.")
            .to_string());
    }
    if !success {
        return Err(
            "ForgeCore reported success but exited abnormally. No changes were accepted.".into(),
        );
    }
    envelope
        .get("data")
        .filter(|data| !data.is_null())
        .cloned()
        .ok_or_else(|| "ForgeCore returned success without a data payload.".to_string())
}

impl Backend for BackendProcess {
    fn call(&self, args: &[OsString], cwd: &Path) -> Result<Value, String> {
        if !self.executable.is_absolute() || !self.executable.is_file() {
            return Err(format!("ForgeCore was not found:\n{}\nExtract the complete Windows package, or run its build script.", self.executable.display()));
        }
        let mut command = Command::new(&self.executable);
        command
            .args(args)
            .current_dir(cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let deadline = Instant::now() + self.timeout;
        let mut child = command
            .spawn()
            .map_err(|e| format!("ForgeCore could not be started: {e}"))?;
        let stdout = read_pipe(
            child
                .stdout
                .take()
                .ok_or("ForgeCore stdout was unavailable.")?,
        );
        let stderr = read_pipe(
            child
                .stderr
                .take()
                .ok_or("ForgeCore stderr was unavailable.")?,
        );
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(15)),
                Ok(None) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("ForgeCore did not finish within {} seconds. The previous working save is unchanged.", self.timeout.as_secs()));
                }
                Err(e) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("Could not wait for ForgeCore: {e}"));
                }
            }
        };
        let wait_pipe = |pipe: mpsc::Receiver<Result<Vec<u8>, String>>| {
            pipe.recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .map_err(|_| {
                    "ForgeCore output did not close before the operation deadline.".to_string()
                })?
        };
        let out = wait_pipe(stdout)?;
        let err = wait_pipe(stderr)?;
        decode_response(&out, &err, status.success())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn protocol_rejects_version_mismatch_and_false_success() {
        let valid = serde_json::to_vec(&json!({"ok":true,"version":EXPECTED_CORE_VERSION,"data":{"version":EXPECTED_CORE_VERSION}})).unwrap();
        assert!(decode_response(&valid, b"", true).is_ok());
        assert!(decode_response(&valid, b"", false).is_err());
        assert!(decode_response(br#"{"ok":true,"version":"old","data":{}}"#, b"", true).is_err());
        assert!(decode_response(br#"{"ok":true,"version":"2.8.0-wpf"}"#, b"", true).is_err());
        assert!(decode_response(
            br#"{"ok":"true","version":"2.8.0-wpf","data":{}}"#,
            b"",
            true
        )
        .is_err());
    }

    #[test]
    fn protocol_does_not_accept_extra_output_as_success() {
        assert!(decode_response(
            b"log\n{\"ok\":true,\"version\":\"2.8.0-wpf\",\"data\":{}}",
            b"",
            true
        )
        .is_err());
    }

    #[cfg(unix)]
    #[test]
    fn process_deadline_kills_a_stalled_child() {
        use std::os::unix::fs::PermissionsExt;
        let root = crate::session::private_temp_dir().unwrap();
        let script = root.join("stall");
        std::fs::write(&script, b"#!/bin/sh\nwhile :; do :; done\n").unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o700)).unwrap();
        let backend = BackendProcess::with_timeout(script, Duration::from_millis(80));
        let start = Instant::now();
        assert!(backend
            .call(&[], &root)
            .unwrap_err()
            .contains("did not finish"));
        assert!(start.elapsed() < Duration::from_secs(2));
        std::fs::remove_dir_all(root).unwrap();
    }
}
