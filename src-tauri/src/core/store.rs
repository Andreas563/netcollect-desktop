//! The project file (`<data>\project.json`) and its hourly backups, sealed by the vault like everything else
//! NETCOLLECT keeps on disk. Plain project files of older versions (and of NETCOLLECT 3.x) are still read and are
//! sealed at the next start.
use std::path::PathBuf;
use std::sync::Mutex;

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
    let b = match std::fs::read(&f) { Ok(b) => b, Err(_) => return Ok(Loaded::Json(b"null".to_vec())) };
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
    let mut olds: Vec<PathBuf> = std::fs::read_dir(&bdir).map(|r| r.flatten().map(|e| e.path())
        .filter(|p| { let n = p.file_name().unwrap().to_string_lossy(); n.starts_with("project-") && n.ends_with(".json") }).collect()).unwrap_or_default();
    olds.sort();
    olds.reverse();
    for o in olds.into_iter().skip(KEEP_BACKUPS) { let _ = std::fs::remove_file(o); }
    Ok(())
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
