//! NETCOLLECT Desktop - backend core.
//!
//! A Rust port of the C# program of NETCOLLECT 3.21.1. The page (the same HTML/JS as 3.21.1) talks to it
//! through the same `/api/...` endpoints; in the desktop app they are answered inside the Tauri custom
//! protocol, so no TCP port is opened at all.
//!
//! * READ-ONLY: every line sent to a switch passes [`guard::check`]. Only fixed show/get commands,
//!   paging-off for the session and `enable` are allowed. The one exception is an approved VLAN push
//!   ([`change`]): its own, narrower allowlist, a plan the user approved, and fixed save / rollback steps.
//! * Logs in to switches with the OpenSSH client (ssh.exe on Windows) inside a pseudo console (ConPTY),
//!   exactly like a person typing in a terminal; optional telnet fallback per site.
//! * Everything kept on disk - the project and its backups, saved logins, running-configs and their revision
//!   history, collect output, scans, schedules, change plans and logs - is sealed in a local vault
//!   (AES-256-CBC + HMAC-SHA-512, key wrapped by Windows DPAPI or a passphrase). All data stays on this PC, except the
//!   summary without names and addresses that the user sends for an AI report ([`ai`]).

pub mod ai;
pub mod api;
pub mod change;
pub mod cleanup;
pub mod collector;
pub mod conpty;
pub mod crash;
pub mod creds;
pub mod dpapi;
pub mod firmware;
pub mod guard;
pub mod jobs;
pub mod log;
pub mod ping;
pub mod scanner;
pub mod scheduler;
pub mod revisions;
pub mod session;
pub mod store;
pub mod sys;
pub mod terminal;
pub mod tftp;
pub mod update;
pub mod util;
pub mod vault;
pub mod vt;

use once_cell::sync::OnceCell;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const APP_NAME: &str = "NETCOLLECT Desktop";

/// Callbacks into the window/tray layer (Tauri); the dev server leaves them unset.
pub struct Hooks {
    pub quit: Box<dyn Fn() + Send + Sync>,
    /// native "Save as" dialog: suggested file name -> chosen path (None = cancelled)
    pub save_dialog: Box<dyn Fn(&str) -> Option<PathBuf> + Send + Sync>,
    /// native "Open" dialog: (title, extensions) -> chosen file (None = cancelled)
    pub open_dialog: Box<dyn Fn(&str, &[&str]) -> Option<PathBuf> + Send + Sync>,
    /// opens (or focuses) an extra window of the page: ("ping", site id) shows only the running ping
    pub open_window: Box<dyn Fn(&str, &str) -> Result<(), String> + Send + Sync>,
    /// alerts from scheduled collects: (number not reviewed, for the tray icon; number just found, 0 = no notification)
    pub alerts: Box<dyn Fn(u32, u32) + Send + Sync>,
}

pub struct App {
    pub program_dir: PathBuf,
    pub exe: PathBuf,
    pub data_dir: PathBuf,
    pub local_dir: PathBuf,
    pub token: String,
    pub ssh_path: Option<PathBuf>,
    pub ssh_version: RwLock<String>,
    pub ssh_algos: RwLock<SshAlgos>,
}

#[derive(Default, Clone)]
pub struct SshAlgos {
    pub kex: Vec<String>,
    pub keys: Vec<String>,
    pub ciphers: Vec<String>,
    pub macs: Vec<String>,
}

static APP: OnceCell<App> = OnceCell::new();
static HOOKS: OnceCell<Hooks> = OnceCell::new();

pub fn app() -> &'static App {
    APP.get().expect("ncore::init not called")
}
pub fn hooks() -> Option<&'static Hooks> {
    HOOKS.get()
}
pub fn set_hooks(h: Hooks) {
    let _ = HOOKS.set(h);
}

/// Data folders. `data_dir`: projects, collected output, scans, logs. `local_dir`: vault key, saved logins,
/// known_hosts. Both default to their own NETCOLLECT-Desktop folders so the 3.x program keeps its own data.
pub fn default_dirs() -> (PathBuf, PathBuf) {
    let home = sys::home_dir();
    let local = sys::local_appdata_dir();
    (home.join("NETCOLLECT-Desktop"), local.join("NETCOLLECT-Desktop"))
}

pub fn init(data_dir: PathBuf, local_dir: PathBuf) -> &'static App {
    let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("netcollect-desktop"));
    let program_dir = exe.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("."));
    let first_start = !data_dir.join("project.json").exists() && !local_dir.join("vault.key").exists();
    for sub in ["", "collected", "scans", "backups", "logs", "configs", "revisions"] {
        let _ = std::fs::create_dir_all(data_dir.join(sub));
    }
    let _ = std::fs::create_dir_all(&local_dir);
    let token = util::random_hex(24);
    let new_app = App {
        program_dir,
        exe,
        data_dir,
        local_dir,
        token,
        ssh_path: sys::find_ssh(),
        ssh_version: RwLock::new(String::new()),
        ssh_algos: RwLock::new(SshAlgos::default()),
    };
    let _ = APP.set(new_app);
    let a = app();
    if first_start {
        sys::import_from_v3(a);
    }
    log::info(&format!(
        "Started {} v{} data={} ssh={}",
        APP_NAME,
        VERSION,
        a.data_dir.display(),
        a.ssh_path.as_ref().map(|p| p.display().to_string()).unwrap_or_else(|| "NOT FOUND".into())
    ));
    std::thread::spawn(|| {
        let v = sys::read_ssh_version();
        *app().ssh_version.write().unwrap() = v;
        let algos = SshAlgos {
            kex: sys::ssh_query("kex"),
            keys: sys::ssh_query("key"),
            ciphers: sys::ssh_query("cipher"),
            macs: sys::ssh_query("mac"),
        };
        log::info(&format!("ssh supports kex: {} | macs: {}", algos.kex.join(","), algos.macs.join(",")));
        *app().ssh_algos.write().unwrap() = algos;
    });
    vault::init();
    std::thread::spawn(|| {
        if let Err(e) = creds::upgrade() {
            log::error(&format!("vault upgrade: {e}"));
        }
        vault::seal_old_files();
        collector::hash_known_hosts();
    });
    scheduler::start();
    a
}

/// Old algorithms to append, limited to what this ssh knows (an unknown name makes ssh refuse the option).
pub fn legacy(supported: &[String], wanted: &[&str]) -> Option<String> {
    let list: Vec<&str> = wanted
        .iter()
        .copied()
        .filter(|w| supported.is_empty() || supported.iter().any(|s| s == w))
        .collect();
    if list.is_empty() {
        None
    } else {
        Some(format!("+{}", list.join(",")))
    }
}

#[allow(non_snake_case)]
pub(crate) fn APP_REF() -> Option<&'static App> {
    APP.get()
}
