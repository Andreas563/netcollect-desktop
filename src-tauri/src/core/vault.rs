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

fn read() -> Option<Obj> {
    let f = key_file();
    if !f.exists() { return None; }
    match std::fs::read_to_string(&f).map_err(|e| e.to_string()).and_then(|t| serde_json::from_str::<Value>(t.trim_start_matches('\u{feff}')).map_err(|e| e.to_string())) {
        Ok(Value::Object(o)) => Some(o),
        Ok(_) => None,
        Err(e) => { log::error(&format!("vault: {e}")); None }
    }
}
fn write(d: &Obj) -> Result<(), String> {
    let f = key_file();
    let bak = f.with_extension("key.bak");
    if f.exists() { let _ = std::fs::copy(&f, &bak); }
    let data = serde_json::to_string(d).unwrap();
    util::write_atomic(&f, data.as_bytes()).map_err(|e| e.to_string())?;
    // The backup must never keep a weaker wrapping than the new file: after "set passphrase" the old copy
    // still held the key wrapped by DPAPI, so anyone logged in as this Windows user could open the vault
    // without the passphrase. Once the new file is safely written, the backup gets the same content.
    if bak.exists() { let _ = util::write_atomic(&bak, data.as_bytes()); }
    Ok(())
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
    match read() {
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
            // versions up to 4.1.23 left the DPAPI-wrapped key in vault.key.bak after a passphrase was set
            if d.contains_key("pass") && !d.contains_key("dpapi") {
                let bak = key_file().with_extension("key.bak");
                if std::fs::read_to_string(&bak).map(|t| t.contains("\"dpapi\"")).unwrap_or(false) {
                    match util::write_atomic(&bak, serde_json::to_string(&d).unwrap().as_bytes()) {
                        Ok(()) => log::info("vault: removed an old DPAPI-wrapped copy of the key from vault.key.bak"),
                        Err(e) => log::error(&format!("vault: could not clean vault.key.bak: {e}")),
                    }
                }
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
    let mut d = read().unwrap_or_else(|| crate::obj! { "v" => 1 });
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
    std::fs::write(file, seal_bytes(text.as_bytes())?).map_err(|e| e.to_string())
}
pub fn read_text(file: &Path) -> Result<String, String> {
    let b = std::fs::read(file).map_err(|e| e.to_string())?;
    if is_sealed(&b) {
        Ok(String::from_utf8_lossy(&open_bytes(&b)?).into_owned())
    } else {
        Ok(String::from_utf8_lossy(&b).trim_start_matches('\u{feff}').to_string())
    }
}

/// seals the plain files that older versions left (collect output, saved configs)
pub fn seal_old_files() -> usize {
    if !unlocked() { return 0; }
    let mut n = 0;
    for sub in ["collected", "configs"] {
        let mut stack = vec![app().data_dir.join(sub)];
        while let Some(dir) = stack.pop() {
            let Ok(rd) = std::fs::read_dir(&dir) else { continue };
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir() { stack.push(p); continue; }
                if p.extension().and_then(|x| x.to_str()) != Some("txt") { continue; }
                let Ok(b) = std::fs::read(&p) else { continue };
                if is_sealed(&b) { continue; }
                let plain = if b.starts_with(&[0xEF, 0xBB, 0xBF]) { &b[3..] } else { &b[..] };
                match seal_bytes(plain).and_then(|s| std::fs::write(&p, s).map_err(|e| e.to_string())) {
                    Ok(()) => n += 1,
                    Err(e) => log::error(&format!("seal {}: {e}", p.display())),
                }
            }
        }
    }
    if n > 0 { log::info(&format!("vault: sealed {n} older collect/config files")); }
    n
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn passphrase_leaves_no_dpapi_copy() {
        let dir = std::env::temp_dir().join(format!("nc-vault-test-{}", util::random_hex(6)));
        let local = crate::init(dir.join("data"), dir.join("local")).local_dir.clone();
        assert!(unlocked());
        set_passphrase("correct horse battery staple").unwrap();
        for f in ["vault.key", "vault.key.bak"] {
            let t = std::fs::read_to_string(local.join(f)).unwrap_or_default();
            assert!(!t.contains("dpapi"), "{f} still holds a DPAPI-wrapped key: {t}");
        }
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
