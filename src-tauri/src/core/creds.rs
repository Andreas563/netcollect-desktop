//! Saved logins in credentials.json, passwords sealed by the vault (same file format as NETCOLLECT 3.x).
//! Key "" = shared default login of older sites, "site-..." = a site's default login, otherwise an IP address.
//! Passwords are never sent back to the page. Each password is sealed on its own (`nc2:`), and the whole file is
//! sealed again, so not even the user names and IP addresses are readable on disk.
use std::path::PathBuf;
use std::sync::Mutex;

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};

use crate::util::{self, Obj};
use crate::{app, log, vault};

static LK: Mutex<()> = Mutex::new(());
const ENTROPY: &[u8] = b"STP-Topology/credentials/v1";
pub const ASKPASS_ENTROPY: &[u8] = b"STP-Topology/askpass/v1";

fn file() -> PathBuf { app().local_dir.join("credentials.json") }
/// an error (never an empty list) when the file is sealed and the vault is locked, so it is never overwritten
fn load() -> Result<Obj, String> { vault::read_json(&file()) }
fn save(d: &Obj) -> Result<(), String> { vault::write_json(&file(), d) }
fn k(key: &str) -> String { key.trim().to_lowercase() }
fn find(d: &Obj, key: &str) -> Option<String> {
    let kk = k(key);
    if d.contains_key(&kk) { return Some(kk); }
    d.keys().find(|x| k(x) == kk).cloned()
}

fn unprotect(b: &str) -> String {
    if b.is_empty() { return String::new(); }
    if b.starts_with("nc2:") {
        return vault::open_string(b).unwrap_or_else(|e| { log::error(&format!("login: {e}")); String::new() });
    }
    // logins saved by NETCOLLECT 3.x before the vault: DPAPI only
    B64.decode(b).ok().and_then(|x| crate::dpapi::unprotect(&x, ENTROPY).ok()).and_then(|x| String::from_utf8(x).ok()).unwrap_or_default()
}

pub fn set(key: &str, user: &str, pw: &str, en: &str, keep_secrets: bool) -> Result<(), String> {
    {
        let _g = LK.lock().unwrap();
        let mut d = load()?;
        let kk = k(key);
        if let Some(fk) = find(&d, key) {
            if fk != kk { let v = d.remove(&fk).unwrap(); d.insert(kk.clone(), v); }
        }
        let mut o = d.get(&kk).and_then(|v| v.as_object().cloned()).unwrap_or_default();
        o.insert("user".into(), json!(user));
        if !(keep_secrets && pw.is_empty()) { o.insert("pw".into(), json!(if pw.is_empty() { String::new() } else { vault::seal_string(pw)? })); }
        if !(keep_secrets && en.is_empty()) { o.insert("en".into(), json!(if en.is_empty() { String::new() } else { vault::seal_string(en)? })); }
        o.insert("updated".into(), json!(util::now_s()));
        d.insert(kk, Value::Object(o));
        save(&d)?;
    }
    log::info(&format!("login saved for {} (user {user})", if key.is_empty() { "default" } else { key }));
    Ok(())
}
pub fn has(key: &str) -> bool { let _g = LK.lock().unwrap(); load().map(|d| find(&d, key).is_some()).unwrap_or(false) }
pub fn remove(key: &str) {
    {
        let _g = LK.lock().unwrap();
        let Ok(mut d) = load() else { return };
        if let Some(fk) = find(&d, key) { d.remove(&fk); let _ = save(&d); }
    }
    log::info(&format!("login removed for {}", if key.is_empty() { "default" } else { key }));
}
/// (user, password, enable password) when a login with a user or password is saved for the key
pub fn get(key: &str) -> Option<(String, String, String)> {
    let _g = LK.lock().unwrap();
    let d = load().ok()?;
    let fk = find(&d, key)?;
    let x = d.get(&fk)?.as_object()?;
    let (u, p, e) = (util::s(x, "user"), unprotect(&util::s(x, "pw")), unprotect(&util::s(x, "en")));
    if u.is_empty() && p.is_empty() { None } else { Some((u, p, e)) }
}

/// re-seals logins saved by older versions (DPAPI only) with the vault key, and seals a plain credentials file
pub fn upgrade() -> Result<usize, String> {
    if !vault::unlocked() { return Ok(0); }
    let _g = LK.lock().unwrap();
    let plain_file = std::fs::read(file()).map(|b| !vault::is_sealed(&b)).unwrap_or(false);
    let mut d = load()?;
    let mut n = 0;
    for (_, v) in d.iter_mut() {
        let Some(x) = v.as_object_mut() else { continue };
        for f in ["pw", "en"] {
            let val = util::s(x, f);
            if val.is_empty() || val.starts_with("nc2:") { continue; }
            let plain = unprotect(&val);
            if plain.is_empty() { continue; }
            x.insert(f.into(), json!(vault::seal_string(&plain)?));
            n += 1;
        }
    }
    if n > 0 || plain_file { save(&d)?; }
    if n > 0 { log::info(&format!("vault: re-sealed {n} saved passwords")); }
    Ok(n)
}

pub fn list() -> Value {
    let _g = LK.lock().unwrap();
    let d = load().unwrap_or_default();
    Value::Array(d.iter().map(|(key, v)| {
        let x = v.as_object().cloned().unwrap_or_default();
        json!({ "key": key, "user": util::s(&x, "user"), "hasPassword": !util::s(&x, "pw").is_empty(), "hasEnable": !util::s(&x, "en").is_empty(), "updated": util::s(&x, "updated") })
    }).collect())
}
