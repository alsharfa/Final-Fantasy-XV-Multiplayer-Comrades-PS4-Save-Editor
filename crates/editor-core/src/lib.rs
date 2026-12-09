//! Python-free desktop session management for the existing verified save engine.
//!
//! The bundled ForgeCore executable owns binary serialization and cryptography.
//! This crate owns input validation, subprocess protocol, private working copies,
//! transactional Apply, and rollback-capable export.

mod backend;
mod session;
mod validation;

pub use backend::{BackendProcess, EXPECTED_CORE_VERSION};
pub use session::EditorSession;
