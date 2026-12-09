//! Keep file operations and close confirmation in one atomic lifecycle.
//!
//! Separate `busy` and `allow_close` flags permit an operation to start while
//! a discard dialog is open, then allow that dialog to terminate the operation.
//! A single gate makes these transitions mutually exclusive.

use std::sync::{
    atomic::{AtomicU8, Ordering},
    Arc,
};

const IDLE: u8 = 0;
const BUSY: u8 = 1;
const CONFIRMING_CLOSE: u8 = 2;
const CLOSED: u8 = 3;

#[derive(Default)]
pub(crate) struct OperationGate {
    phase: AtomicU8,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum CloseRequest {
    CheckChanges,
    OperationInProgress,
    ConfirmationOpen,
    Allowed,
}

pub(crate) struct OperationGuard {
    gate: Arc<OperationGate>,
}

impl OperationGate {
    pub(crate) fn begin(self: &Arc<Self>) -> Result<OperationGuard, String> {
        self.phase
            .compare_exchange(IDLE, BUSY, Ordering::SeqCst, Ordering::SeqCst)
            .map_err(|current| {
                if current == BUSY {
                    "Please wait for the current operation to finish."
                } else {
                    "Finish the close confirmation before starting another operation."
                }
                .to_string()
            })?;
        Ok(OperationGuard {
            gate: Arc::clone(self),
        })
    }

    /// Reserve the close decision before inspecting pending edits. New file
    /// operations cannot enter until the user cancels that decision.
    pub(crate) fn request_close(&self) -> CloseRequest {
        match self.phase.compare_exchange(
            IDLE,
            CONFIRMING_CLOSE,
            Ordering::SeqCst,
            Ordering::SeqCst,
        ) {
            Ok(_) => CloseRequest::CheckChanges,
            Err(BUSY) => CloseRequest::OperationInProgress,
            Err(CONFIRMING_CLOSE) => CloseRequest::ConfirmationOpen,
            Err(CLOSED) => CloseRequest::Allowed,
            Err(_) => unreachable!("invalid editor lifecycle state"),
        }
    }

    /// Return true only for the confirmation that still owns the close gate.
    pub(crate) fn finish_close(&self, discard: bool) -> bool {
        self.phase
            .compare_exchange(
                CONFIRMING_CLOSE,
                if discard { CLOSED } else { IDLE },
                Ordering::SeqCst,
                Ordering::SeqCst,
            )
            .is_ok()
    }

    pub(crate) fn close_failed(&self) {
        let _ = self
            .phase
            .compare_exchange(CLOSED, IDLE, Ordering::SeqCst, Ordering::SeqCst);
    }
}

impl Drop for OperationGuard {
    fn drop(&mut self) {
        let _ = self
            .gate
            .phase
            .compare_exchange(BUSY, IDLE, Ordering::SeqCst, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Barrier;

    #[test]
    fn pending_close_blocks_new_operations_until_cancelled() {
        let gate = Arc::new(OperationGate::default());
        assert_eq!(gate.request_close(), CloseRequest::CheckChanges);
        assert!(gate.begin().is_err());
        assert_eq!(gate.request_close(), CloseRequest::ConfirmationOpen);
        assert!(gate.finish_close(false));
        assert!(gate.begin().is_ok());
    }

    #[test]
    fn discard_cannot_close_a_running_operation() {
        let gate = Arc::new(OperationGate::default());
        let operation = gate.begin().unwrap();
        assert_eq!(gate.request_close(), CloseRequest::OperationInProgress);
        assert!(!gate.finish_close(true));
        assert!(gate.begin().is_err());
        drop(operation);
        assert_eq!(gate.request_close(), CloseRequest::CheckChanges);
        assert!(gate.finish_close(true));
        assert_eq!(gate.request_close(), CloseRequest::Allowed);
        assert!(gate.begin().is_err());
    }

    #[test]
    fn failed_native_close_releases_gate_for_retry() {
        let gate = Arc::new(OperationGate::default());
        assert_eq!(gate.request_close(), CloseRequest::CheckChanges);
        assert!(gate.finish_close(true));
        gate.close_failed();
        let operation = gate.begin().unwrap();
        assert!(gate.begin().is_err());
        drop(operation);
        assert!(gate.begin().is_ok());
    }

    #[test]
    fn concurrent_close_and_operation_have_only_one_owner() {
        let gate = Arc::new(OperationGate::default());
        let ready = Arc::new(Barrier::new(2));
        let finished = Arc::new(Barrier::new(2));
        let worker_gate = Arc::clone(&gate);
        let worker_ready = Arc::clone(&ready);
        let worker_finished = Arc::clone(&finished);
        let worker = std::thread::spawn(move || {
            worker_ready.wait();
            let operation = worker_gate.begin();
            worker_finished.wait();
            operation.is_ok()
        });
        ready.wait();
        let close = gate.request_close();
        finished.wait();
        let operation_started = worker.join().unwrap();
        assert!(matches!(
            (operation_started, close),
            (true, CloseRequest::OperationInProgress) | (false, CloseRequest::CheckChanges)
        ));
    }
}
