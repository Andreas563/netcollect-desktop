//! The project file (`<data>\project.json`) and its hourly backups, sealed by the vault like everything else
//! NETCOLLECT keeps on disk. Plain project files of older versions (and of NETCOLLECT 3.x) are still read and are
//! sealed at the next start.
use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::{json, Value};

use crate::{app, log, util, vault};

static LK: Mutex<()> = Mutex::new(());
const KEEP_BACKUPS: usize = 96;

pub fn project_file() -> PathBuf { app().data_dir.join("project.json") }

pub enum Loaded {
    /// the project JSON (or `null` when there is none yet)
    Json(Vec<u8>),
    /// sealed, and the vault is locked: the page must ask for the passphrase first
    Locked,
}

pub fn load() -> Result<Loaded, String> {
    let _g = LK.lock().unwrap();
    let f = project_file();
    // a project that is there but cannot be read is an error: as "no project" the page would save an empty one over it
    let Some(b) = util::read_file(&f).map_err(|e| format!("project file: {e}"))? else { return Ok(Loaded::Json(b"null".to_vec())) };
    if !vault::is_sealed(&b) { return Ok(Loaded::Json(b)); }
    if !vault::unlocked() { return Ok(Loaded::Locked); }
    vault::open_bytes(&b).map(Loaded::Json).map_err(|e| format!("project file: {e}"))
}

/// the project as JSON object for the program itself (scheduler); empty when it cannot be read
pub fn load_obj() -> util::Obj {
    let _g = LK.lock().unwrap();
    vault::read_json(&project_file()).unwrap_or_default()
}

pub fn save(body: &str) -> Result<(), String> {
    if !body.trim_start().starts_with('{') { return Err("not a project".into()); }
    if body.len() > 512 * 1024 * 1024 { return Err(format!("project too large to save ({} MB)", body.len() / 1024 / 1024)); }
    if !vault::unlocked() { return Err("the vault is locked - unlock it with your passphrase, then the project is saved".into()); }
    let _g = LK.lock().unwrap();
    let pf = project_file();
    vault::write_sealed(&pf, body.as_bytes())?;
    let bdir = app().data_dir.join("backups");
    let _ = std::fs::create_dir_all(&bdir);
    let bk = bdir.join(format!("project-{}.json", chrono::Local::now().format("%Y%m%d-%H")));
    if !bk.exists() { let _ = std::fs::copy(&pf, &bk); } // a copy of the sealed file is sealed too
    for n in backup_names().into_iter().skip(KEEP_BACKUPS) { let _ = std::fs::remove_file(bdir.join(n)); }
    Ok(())
}

/// the hourly backups, newest first ("project-20261223-10.json")
fn backup_names() -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(app().data_dir.join("backups")).map(|r| r.flatten().map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with("project-") && n.ends_with(".json")).collect()).unwrap_or_default();
    v.sort();
    v.reverse();
    v
}
pub fn backups() -> Value {
    let d = app().data_dir.join("backups");
    Value::Array(backup_names().into_iter().map(|n| json!({ "size": std::fs::metadata(d.join(&n)).map(|m| m.len()).unwrap_or(0), "name": n })).collect())
}
/// one backup as project JSON (only names from the list above, so no path can be asked for)
pub fn backup(name: &str) -> Result<Vec<u8>, String> {
    if !backup_names().iter().any(|n| n == name) { return Err("backup not found".into()); }
    vault::read_plain(&app().data_dir.join("backups").join(name))?.ok_or_else(|| "backup not found".into())
}

/// seals a plain project file left by an older version; 1 when it did
pub fn seal_project() -> usize {
    let _g = LK.lock().unwrap();
    let f = project_file();
    let Ok(b) = std::fs::read(&f) else { return 0 };
    if vault::is_sealed(&b) { return 0; }
    let plain = if b.starts_with(&[0xEF, 0xBB, 0xBF]) { &b[3..] } else { &b[..] };
    match vault::write_sealed(&f, plain) {
        Ok(()) => 1,
        Err(e) => { log::error(&format!("seal project: {e}")); 0 }
    }
}
