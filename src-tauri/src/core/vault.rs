//! Local vault (logins, running-configs, collect output) - same format as NETCOLLECT 3.21.1.
//!
//! Everything secret is sealed with one random 256-bit vault key: AES-256-CBC, then HMAC-SHA-512 over the result
//! (encrypt-then-MAC). Only symmetric cryptography is used, which is what is considered safe against quantum computers.
//! The vault key itself is wrapped either by Windows DPAPI (default) or - when the user sets a passphrase - only by the
//! passphrase (PBKDF2-HMAC-SHA-512, 310 000 iterations), so no asymmetric key is involved at all.
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, BlockEncryptMut, KeyIvInit};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha512;

use crate::util::{self, Obj};
use crate::{app, log};

type HmacSha512 = Hmac<Sha512>;
type Enc = cbc::Encryptor<aes::Aes256>;
type Dec = cbc::Decryptor<aes::Aes256>;

static KEY: Mutex<Option<Vec<u8>>> = Mutex::new(None); // None while locked
const DP_ENTROPY: &[u8] = b"NETCOLLECT/vault/v1";
const ITER: u32 = 310_000;
const MAGIC: [u8; 4] = [b'N', b'C', b'V', 1];

fn key_file() -> PathBuf { app().local_dir.join("vault.key") }

pub fn unlocked() -> bool { KEY.lock().unwrap().is_some() }
pub fn has_passphrase() -> bool { read().map(|d| d.contains_key("pass")).unwrap_or(false) }

fn read_key(f: &Path) -> Result<Option<Obj>, String> {
    let Some(b) = util::read_file(f).map_err(|e| e.to_string())? else { return Ok(None) };
    match serde_json::from_slice::<Value>(b.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&b)) {
        Ok(Value::Object(o)) if o.contains_key("dpapi") || o.contains_key("pass") => Ok(Some(o)),
        _ => Err("the file is damaged".into()),
    }
}
/// The wrapped vault key. `Ok(None)` = there is none yet. A key file that is there but cannot be read is an error,
/// never "none": a new key in its place would make everything sealed with the old one unreadable for good.
fn load_key() -> Result<Option<Obj>, String> {
    let (f, bak) = (key_file(), key_file().with_extension("key.bak"));
    let main = read_key(&f);
    if let Ok(Some(_)) = main { return main; }
    if let Ok(Some(d)) = read_key(&bak) {
        log::warn(&format!("vault: {} - using vault.key.bak", main.err().unwrap_or_else(|| "vault.key is missing".into())));
        return Ok(Some(d));
    }
    main.map_err(|e| format!("vault.key: {e}"))
}
fn read() -> Option<Obj> { load_key().unwrap_or_else(|e| { log::error(&format!("vault: {e}")); None }) }
/// The backup always gets the same content: it must never keep a weaker wrapping than the new file (after "set
/// passphrase" an old copy would still open with the Windows login alone).
fn write(d: &Obj) -> Result<(), String> {
    let data = serde_json::to_string(d).unwrap();
    let f = key_file();
    util::write_atomic(&f, data.as_bytes()).map_err(|e| e.to_string())?;
    util::write_atomic(&f.with_extension("key.bak"), data.as_bytes()).map_err(|e| format!("vault.key.bak: {e}"))
}
fn pass_key(pass: &str, salt: &[u8]) -> Vec<u8> {
    let mut k = vec![0u8; 32];
    pbkdf2::pbkdf2_hmac::<Sha512>(pass.as_bytes(), salt, ITER, &mut k);
    k
}
fn hmac(k: &[u8], data: &[u8]) -> Vec<u8> {
    let mut h = <HmacSha512 as Mac>::new_from_slice(k).unwrap();
    h.update(data);
    h.finalize().into_bytes().to_vec()
}
fn keys(k: &[u8]) -> (Vec<u8>, Vec<u8>) {
    (hmac(k, b"enc")[..32].to_vec(), hmac(k, b"mac"))
}

pub fn seal(k: &[u8], plain: &[u8]) -> Vec<u8> {
    let (enc, mac) = keys(k);
    let iv = util::random_bytes(16);
    let ct = Enc::new_from_slices(&enc, &iv).unwrap().encrypt_padded_vec_mut::<Pkcs7>(plain);
    let mut body = Vec::with_capacity(4 + 16 + ct.len() + 64);
    body.extend_from_slice(&MAGIC);
    body.extend_from_slice(&iv);
    body.extend_from_slice(&ct);
    let tag = hmac(&mac, &body);
    body.extend_from_slice(&tag);
    body
}
pub fn open(k: &[u8], bx: &[u8]) -> Result<Vec<u8>, String> {
    if bx.len() < 4 + 16 + 16 + 64 || bx[..4] != MAGIC { return Err("not a vault item".into()); }
    let (enc, mac) = keys(k);
    let tag = hmac(&mac, &bx[..bx.len() - 64]);
    let diff = tag.iter().zip(&bx[bx.len() - 64..]).fold(0u8, |a, (x, y)| a | (x ^ y));
    if diff != 0 { return Err("vault item damaged or wrong key".into()); }
    Dec::new_from_slices(&enc, &bx[4..20]).unwrap()
        .decrypt_padded_vec_mut::<Pkcs7>(&bx[20..bx.len() - 64])
        .map_err(|_| "vault item damaged".to_string())
}

/// at start-up: open the vault with DPAPI, or create it. With a passphrase it stays locked until unlock.
pub fn init() {
    let mut key = KEY.lock().unwrap();
    let stored = match load_key() {
        Ok(d) => d,
        Err(e) => { log::error(&format!("vault: {e} - the vault stays locked and nothing is overwritten")); return; }
    };
    match stored {
        None => {
            let k = util::random_bytes(32);
            match crate::dpapi::protect(&k, DP_ENTROPY) {
                Ok(w) => {
                    let d = crate::obj! { "v" => 1, "created" => util::now_s(), "dpapi" => B64.encode(w) };
                    if let Err(e) = write(&d) { log::error(&format!("vault: {e}")); }
                    log::info("vault created (AES-256 + HMAC-SHA-512, key wrapped by Windows DPAPI)");
                    *key = Some(k);
                }
                Err(e) => log::error(&format!("vault: {e}")),
            }
        }
        Some(d) => {
            // both files the same: older versions had no backup of the first key, and versions up to 4.1.23 left the
            // DPAPI-wrapped key in vault.key.bak after a passphrase was set
            let same = |f: PathBuf| read_key(&f).ok().flatten().as_ref() == Some(&d);
            if !same(key_file()) || !same(key_file().with_extension("key.bak")) {
                if let Err(e) = write(&d) { log::error(&format!("vault: {e}")); }
            }
            if let Some(Value::String(w)) = d.get("dpapi") {
                match B64.decode(w).map_err(|e| e.to_string()).and_then(|b| crate::dpapi::unprotect(&b, DP_ENTROPY)) {
                    Ok(k) => *key = Some(k),
                    Err(e) => log::error(&format!("vault: cannot open with this Windows account: {e}")),
                }
            }
        }
    }
}

/// why a locked vault cannot be opened by typing a passphrase (None = it can, or it is open)
pub fn problem() -> Option<String> {
    if unlocked() { return None; }
    match load_key() {
        Err(e) => Some(format!("The vault key cannot be read ({e}). Nothing has been overwritten. Restart NETCOLLECT; if that does not help, restore vault.key in {} from a backup of this PC.", app().local_dir.display())),
        Ok(Some(d)) if !d.contains_key("pass") => Some("The vault cannot be opened with this Windows account. Sign in as the Windows user who created it.".into()),
        _ => None,
    }
}

pub fn unlock(pass: &str) -> bool {
    let Some(d) = read() else { return unlocked() };
    let Some(Value::Object(p)) = d.get("pass") else { return unlocked() };
    let r = B64.decode(util::s(p, "salt")).map_err(|e| e.to_string())
        .and_then(|salt| B64.decode(util::s(p, "key")).map_err(|e| e.to_string()).map(|k| (salt, k)))
        .and_then(|(salt, wrapped)| open(&pass_key(pass, &salt), &wrapped));
    match r {
        Ok(k) => { *KEY.lock().unwrap() = Some(k); log::info("vault unlocked"); true }
        Err(_) => { log::info("vault: wrong passphrase"); false }
    }
}

/// pass "" removes the passphrase again (key wrapped by DPAPI only)
pub fn set_passphrase(pass: &str) -> Result<(), String> {
    let key = KEY.lock().unwrap().clone().ok_or("the vault is locked")?;
    let mut d = load_key()?.unwrap_or_else(|| crate::obj! { "v" => 1 });
    if pass.is_empty() {
        d.remove("pass");
        d.insert("dpapi".into(), json!(B64.encode(crate::dpapi::protect(&key, DP_ENTROPY)?)));
        log::info("vault passphrase removed - key wrapped by Windows DPAPI");
    } else {
        if pass.chars().count() < 12 { return Err("use at least 12 characters".into()); }
        let salt = util::random_bytes(32);
        d.insert("pass".into(), json!({ "kdf": "PBKDF2-HMAC-SHA512", "iter": ITER, "salt": B64.encode(&salt), "key": B64.encode(seal(&pass_key(pass, &salt), &key)) }));
        d.remove("dpapi");
        log::info("vault passphrase set - key wrapped by the passphrase only");
    }
    write(&d)
}

pub fn lock() {
    if has_passphrase() {
        let mut k = KEY.lock().unwrap();
        if let Some(v) = k.as_mut() { v.iter_mut().for_each(|b| *b = 0); }
        *k = None;
    }
}

fn k() -> Result<Vec<u8>, String> {
    KEY.lock().unwrap().clone().ok_or_else(|| "the vault is locked - unlock it with your passphrase".into())
}
pub fn seal_bytes(plain: &[u8]) -> Result<Vec<u8>, String> { Ok(seal(&k()?, plain)) }
pub fn open_bytes(bx: &[u8]) -> Result<Vec<u8>, String> { open(&k()?, bx) }
pub fn is_sealed(b: &[u8]) -> bool { b.len() >= 4 && b[..4] == MAGIC }
pub fn seal_string(x: &str) -> Result<String, String> { Ok(format!("nc2:{}", B64.encode(seal_bytes(x.as_bytes())?))) }
pub fn open_string(x: &str) -> Result<String, String> {
    let b = B64.decode(x.get(4..).unwrap_or("")).map_err(|e| e.to_string())?;
    String::from_utf8(open_bytes(&b)?).map_err(|e| e.to_string())
}

/// sealed text file (collect output, running-config); plain files from older versions are still read
pub fn write_text(file: &Path, text: &str) -> Result<(), String> {
    write_sealed(file, text.as_bytes())
}
pub fn read_text(file: &Path) -> Result<String, String> {
    let b = std::fs::read(file).map_err(|e| e.to_string())?;
    if is_sealed(&b) {
        Ok(String::from_utf8_lossy(&open_bytes(&b)?).into_owned())
    } else {
        Ok(String::from_utf8_lossy(&b).trim_start_matches('\u{feff}').to_string())
    }
}

/// seals and writes a file atomically (temp file + rename), so a crash never leaves half a file
pub fn write_sealed(file: &Path, plain: &[u8]) -> Result<(), String> {
    let b = seal_bytes(plain)?;
    util::write_atomic(file, &b).map_err(|e| format!("{}: {e}", file.display()))
}
/// a file that may be sealed: its plain bytes. A sealed file while the vault is locked is an error,
/// never "empty", so nothing is overwritten with an empty copy by mistake.
pub fn read_plain(file: &Path) -> Result<Option<Vec<u8>>, String> {
    let Some(b) = util::read_file(file).map_err(|e| e.to_string())? else { return Ok(None) };
    if is_sealed(&b) { return open_bytes(&b).map(Some); }
    Ok(Some(if b.starts_with(&[0xEF, 0xBB, 0xBF]) { b[3..].to_vec() } else { b }))
}
/// JSON object file that may be sealed (missing file = empty object)
pub fn read_json(file: &Path) -> Result<Obj, String> {
    match read_plain(file)? {
        None => Ok(Obj::new()),
        Some(b) => match serde_json::from_slice::<Value>(&b) {
            Ok(Value::Object(o)) => Ok(o),
            Ok(_) => Ok(Obj::new()),
            Err(e) => { log::error(&format!("{}: {e}", file.display())); Ok(Obj::new()) }
        },
    }
}
pub fn write_json(file: &Path, d: &Obj) -> Result<(), String> {
    write_sealed(file, serde_json::to_string(d).unwrap().as_bytes())
}

/// Append-only text files (program log, change audit log): every line is sealed on its own as `nc2:<base64>`,
/// so lines can be added without rewriting the file. Without the key (passphrase not entered yet, or while the
/// vault itself is being opened) the line is written plain; those lines never carry passwords.
pub const LINE_PREFIX: &str = "nc2:";
pub fn seal_line(line: &str) -> Option<String> {
    let g = KEY.try_lock().ok()?;
    let k = g.as_ref()?;
    Some(format!("{LINE_PREFIX}{}", B64.encode(seal(k, line.as_bytes()))))
}
pub fn append_line(file: &Path, line: &str) {
    use std::io::Write;
    let rec = seal_line(line).unwrap_or_else(|| line.replace('\n', "\n    "));
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
        let _ = write!(f, "{rec}\r\n");
    }
}
/// one stored line back as text (sealed or plain); None = sealed and the vault is locked / the line is damaged
pub fn open_line(rec: &str) -> Option<String> {
    let rec = rec.trim_end_matches(['\r', '\n']);
    match rec.strip_prefix(LINE_PREFIX) {
        Some(b) => B64.decode(b).ok().and_then(|x| open_bytes(&x).ok()).map(|x| String::from_utf8_lossy(&x).into_owned()),
        None => Some(rec.to_string()),
    }
}
/// a line-sealed file as plain text
pub fn read_lines(file: &Path) -> Result<String, String> {
    let b = std::fs::read(file).map_err(|e| e.to_string())?;
    if is_sealed(&b) { return Ok(String::from_utf8_lossy(&open_bytes(&b)?).into_owned()); }
    let t = String::from_utf8_lossy(&b);
    let mut out = String::with_capacity(t.len());
    for l in t.trim_start_matches('\u{feff}').lines() {
        out.push_str(&open_line(l).unwrap_or_else(|| "[encrypted line - unlock the vault]".into()));
        out.push('\n');
    }
    Ok(out)
}
/// writes lines back line-sealed (used when lines are removed by the clean-up)
pub fn write_lines(file: &Path, lines: &[String]) -> Result<(), String> {
    let k = k()?;
    let mut body = String::new();
    for l in lines { body.push_str(LINE_PREFIX); body.push_str(&B64.encode(seal(&k, l.as_bytes()))); body.push_str("\r\n"); }
    util::write_atomic(file, body.as_bytes()).map_err(|e| e.to_string())
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() { walk(&p, out); } else { out.push(p); }
    }
}

/// Seals what older versions (and NETCOLLECT 3.x) left as plain files: collect output, saved configs, the project and
/// its backups, scan results, collect summaries, the schedule, change plans and logs. Runs at start-up and after unlock.
pub fn seal_old_files() -> usize {
    if !unlocked() { return 0; }
    let d = &app().data_dir;
    let mut n = 0;
    let mut whole = vec![];
    for sub in ["collected", "configs", "scans", "backups", "changes"] { walk(&d.join(sub), &mut whole); }
    for f in ["schedule.json", "schedule-results.json"] { whole.push(d.join(f)); }
    for p in whole {
        let ext = p.extension().and_then(|x| x.to_str()).unwrap_or("").to_ascii_lowercase();
        if !["txt", "csv", "json", "log"].contains(&ext.as_str()) { continue; }
        // audit logs of changes are line-sealed (append-only)
        let lines = ext == "log";
        let Ok(b) = std::fs::read(&p) else { continue };
        if is_sealed(&b) { continue; }
        if lines {
            let t = String::from_utf8_lossy(&b);
            if t.lines().all(|l| l.is_empty() || l.starts_with(LINE_PREFIX)) { continue; }
            let all: Vec<String> = t.trim_start_matches('\u{feff}').lines().map(|l| open_line(l).unwrap_or_default()).collect();
            match write_lines(&p, &all) { Ok(()) => n += 1, Err(e) => log::error(&format!("seal {}: {e}", p.display())) }
            continue;
        }
        let plain = if b.starts_with(&[0xEF, 0xBB, 0xBF]) { &b[3..] } else { &b[..] };
        match write_sealed(&p, plain) {
            Ok(()) => n += 1,
            Err(e) => log::error(&format!("seal {}: {e}", p.display())),
        }
    }
    n += crate::store::seal_project();
    n += seal_old_logs();
    if n > 0 { log::info(&format!("vault: sealed {n} older plain file(s)")); }
    n
}

/// program logs: plain lines of earlier days are sealed line by line (today's file is left to the logger)
fn seal_old_logs() -> usize {
    let mut n = 0;
    let today = format!("app-{}.log", chrono::Local::now().format("%Y%m%d"));
    let Ok(rd) = std::fs::read_dir(app().data_dir.join("logs")) else { return 0 };
    for e in rd.flatten() {
        let p = e.path();
        if p.extension().and_then(|x| x.to_str()) != Some("log") || p.file_name().map(|f| f == today.as_str()).unwrap_or(true) { continue; }
        let Ok(t) = std::fs::read_to_string(&p) else { continue };
        if t.lines().all(|l| l.is_empty() || l.starts_with(LINE_PREFIX)) { continue; }
        let all: Vec<String> = t.trim_start_matches('\u{feff}').lines().map(|l| open_line(l).unwrap_or_default()).collect();
        if write_lines(&p, &all).is_ok() { n += 1; }
    }
    n
}

/// Tests that set the process-wide vault key (KEY, or crate::init) take this lock, so they never swap
/// the key under each other when the test runner runs them in parallel.
#[cfg(test)]
static GLOBAL_KEY: Mutex<()> = Mutex::new(());
#[cfg(test)]
pub(crate) fn test_key() -> std::sync::MutexGuard<'static, ()> { GLOBAL_KEY.lock().unwrap_or_else(|e| e.into_inner()) }

#[cfg(test)]
pub(crate) fn test_set_key() -> std::sync::MutexGuard<'static, Option<Vec<u8>>> { KEY.lock().unwrap() }

#[cfg(test)]
mod tests {
    use super::*;
    fn global_key() -> std::sync::MutexGuard<'static, ()> { test_key() }
    #[test]
    fn passphrase_leaves_no_dpapi_copy() {
        let dir = std::env::temp_dir().join(format!("nc-vault-test-{}", util::random_hex(6)));
        let _g = global_key();
        let local = crate::init(dir.join("data"), dir.join("local")).local_dir.clone();
        assert!(unlocked());
        set_passphrase("correct horse battery staple").unwrap();
        for f in ["vault.key", "vault.key.bak"] {
            let t = std::fs::read_to_string(local.join(f)).unwrap_or_default();
            assert!(!t.contains("dpapi"), "{f} still holds a DPAPI-wrapped key: {t}");
        }
        // a damaged vault.key is replaced by its backup; with both damaged the vault stays locked and the files are left
        // alone - a new key would make everything sealed so far unreadable
        let (f, bak, good) = (local.join("vault.key"), local.join("vault.key.bak"), std::fs::read(local.join("vault.key")).unwrap());
        std::fs::write(&f, b"").unwrap();
        init();
        assert_eq!(std::fs::read(&f).unwrap(), good);
        assert!(unlock("correct horse battery staple"));
        for p in [&f, &bak] { std::fs::write(p, b"\0\0\0").unwrap(); }
        *KEY.lock().unwrap() = None;
        init();
        assert!(!unlocked() && std::fs::read(&f).unwrap() == b"\0\0\0");
        let _ = std::fs::remove_dir_all(dir);
    }
    #[test]
    fn roundtrip() {
        let k = util::random_bytes(32);
        let b = seal(&k, b"hello world");
        assert_eq!(open(&k, &b).unwrap(), b"hello world");
        let mut bad = b.clone();
        bad[30] ^= 1;
        assert!(open(&k, &bad).is_err());
        assert!(open(&util::random_bytes(32), &b).is_err());
    }
    #[test]
    fn lines_and_files() {
        let _g = global_key();
        *KEY.lock().unwrap() = Some(util::random_bytes(32));
        let dir = std::env::temp_dir().join(format!("nc-vault-{}", util::random_hex(4)));
        std::fs::create_dir_all(&dir).unwrap();
        // line-sealed log: nothing readable on disk, every line comes back
        let f = dir.join("a.log");
        append_line(&f, "10.0.0.1 collected");
        append_line(&f, "second line");
        let raw = std::fs::read_to_string(&f).unwrap();
        assert!(!raw.contains("10.0.0.1") && raw.lines().all(|l| l.starts_with(LINE_PREFIX)));
        assert_eq!(read_lines(&f).unwrap(), "10.0.0.1 collected\nsecond line\n");
        // whole-file sealed JSON
        let j = dir.join("x.json");
        let mut o = Obj::new();
        o.insert("site".into(), json!("Customer HQ"));
        write_json(&j, &o).unwrap();
        assert!(!String::from_utf8_lossy(&std::fs::read(&j).unwrap()).contains("Customer"));
        assert_eq!(read_json(&j).unwrap(), o);
        assert!(read_json(&dir.join("missing.json")).unwrap().is_empty());
        // plain files of older versions are still read
        std::fs::write(&j, b"{\"a\":1}").unwrap();
        assert_eq!(read_json(&j).unwrap().get("a"), Some(&json!(1)));
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// CI (Windows): data sealed by tools/compat-vault.ps1 the way NETCOLLECT 3.x (.NET) does must open here.
#[cfg(all(test, windows))]
mod compat {
    use super::*;
    #[test]
    fn opens_netcollect3_data() {
        let Ok(f) = std::env::var("NC_COMPAT_FILE") else { eprintln!("NC_COMPAT_FILE not set - skipped"); return };
        let d: Value = serde_json::from_str(std::fs::read_to_string(f).unwrap().trim_start_matches('\u{feff}')).unwrap();
        let g = |k: &str| B64.decode(d[k].as_str().unwrap()).unwrap();
        let key = crate::dpapi::unprotect(&g("dpapi"), DP_ENTROPY).expect("DPAPI-wrapped vault key of 3.x");
        assert_eq!(String::from_utf8(open(&key, &g("box")).unwrap()).unwrap(), "hello from NETCOLLECT 3.x");
        assert_eq!(pass_key("correct horse battery", &g("salt")), g("passkey"), "PBKDF2-HMAC-SHA512 like .NET Rfc2898DeriveBytes");
        assert_eq!(crate::dpapi::unprotect(&g("legacy"), b"STP-Topology/credentials/v1").unwrap(), b"OldPassw0rd");
        // and the other way round: what this port seals, the same algorithm opens
        let mine = seal(&key, b"x");
        assert_eq!(open(&key, &mine).unwrap(), b"x");
    }
}
