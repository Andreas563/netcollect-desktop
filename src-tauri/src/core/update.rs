//! One-click update: finds the newest release on GitHub, downloads its installer, checks it and runs it
//! silently, then NETCOLLECT closes and the installer starts the new version.
//!
//! What is checked before anything runs:
//! * Only `https://` and only two fixed repositories: the public, releases-only [`PUBLIC_REPO`] (no login
//!   needed; CI copies every release there) and, with a read-only token, the private source repository [`REPO`].
//!   Asset ids come from GitHub's API answer for that repository; the download follows GitHub's redirect to its
//!   own storage without the token, and the token is never sent to the public repository.
//! * Every release carries `update-manifest.txt` (version, installer name, size, SHA-256). When this program was
//!   built with an update key (`src-tauri/update-key.pub`), the manifest must carry a valid Ed25519 signature
//!   (`update-manifest.sig`) by that key, so a release that someone else put on GitHub is refused.
//!   Without a key the SHA-256 still protects against a broken or swapped download.
//! * The manifest's version must match the release tag and be newer than this version (no downgrades), and
//!   the installer's size and SHA-256 must match the manifest. Only then the installer is started.
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::util::{self, Obj};
use crate::{app, dpapi, log};

/// the only place updates come from
pub const REPO: &str = "Andreas563/netcollect-desktop";
/// public repository that holds only the release files (installer, manifest, signature) - no source code
pub const PUBLIC_REPO: &str = "Andreas563/netcollect-desktop-releases";
const API: &str = "https://api.github.com";
const MANIFEST: &str = "update-manifest.txt";
const MANIFEST_SIG: &str = "update-manifest.sig";
const MANIFEST_HEAD: &str = "NETCOLLECT-Desktop-update 1";
const MAX_INSTALLER: u64 = 256 << 20;
const MAX_SMALL: u64 = 64 << 10;
const TOKEN_ENTROPY: &[u8] = b"NETCOLLECT-Desktop/update-token/v1";

/// Ed25519 public key (base64, 32 bytes) from `src-tauri/update-key.pub`, built in by build.rs
pub fn public_key() -> Option<&'static str> {
    option_env!("NC_UPDATE_PUBKEY").map(str::trim).filter(|k| !k.is_empty())
}

static INSTALLER_NAME: Lazy<Regex> = Lazy::new(|| Regex::new(r"^NETCOLLECT-Desktop-Setup-\d+\.\d+\.\d+\.exe$").unwrap());

#[derive(Clone, Default)]
struct State {
    phase: &'static str, // idle | downloading | verifying | installing | error
    done: u64,
    total: u64,
    error: String,
    version: String,
}
static STATE: Lazy<Mutex<State>> = Lazy::new(|| Mutex::new(State { phase: "idle", ..Default::default() }));

fn set_phase(phase: &'static str) { STATE.lock().unwrap().phase = phase; }

/* ---------------- settings: automatic check on/off, optional GitHub token (sealed by DPAPI) ---------------- */

fn settings_file() -> PathBuf { app().local_dir.join("update.json") }
fn settings() -> Obj { util::read_json_obj(&settings_file()) }
fn auto_check(s: &Obj) -> bool { s.get("auto").and_then(Value::as_bool).unwrap_or(true) }
fn token() -> Option<String> {
    let t = util::s(&settings(), "token");
    if t.is_empty() { return None; }
    B64.decode(t).ok().and_then(|b| dpapi::unprotect(&b, TOKEN_ENTROPY).ok()).and_then(|b| String::from_utf8(b).ok()).filter(|t| !t.is_empty())
}

/// `{auto, token}`: `token` "" removes it, a missing `token` keeps it
pub fn save_settings(b: &Obj) -> Result<(), String> {
    let mut s = settings();
    if let Some(a) = b.get("auto").and_then(Value::as_bool) { s.insert("auto".into(), json!(a)); }
    if b.contains_key("token") {
        let t = util::s(b, "token").trim().to_string();
        if t.is_empty() {
            s.remove("token");
            log::info("update: GitHub token removed");
        } else {
            if t.len() > 255 || !t.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') { return Err("That does not look like a GitHub token.".into()); }
            s.insert("token".into(), json!(B64.encode(dpapi::protect(t.as_bytes(), TOKEN_ENTROPY)?)));
            log::info("update: GitHub token saved (DPAPI)");
        }
    }
    util::write_atomic(&settings_file(), serde_json::to_string_pretty(&s).unwrap().as_bytes()).map_err(|e| e.to_string())
}

/* ---------------- versions ---------------- */

fn ver(v: &str) -> Option<Vec<u64>> {
    let v = v.trim().trim_start_matches('v');
    let p: Option<Vec<u64>> = v.split('.').map(|x| x.parse().ok()).collect();
    p.filter(|p| !p.is_empty() && p.len() <= 4)
}
/// true when `a` is a newer version than `b`
pub fn newer(a: &str, b: &str) -> bool {
    match (ver(a), ver(b)) {
        (Some(mut a), Some(mut b)) => {
            let n = a.len().max(b.len());
            a.resize(n, 0);
            b.resize(n, 0);
            a > b
        }
        _ => false,
    }
}

/* ---------------- manifest ---------------- */

#[derive(Debug, PartialEq)]
pub struct Manifest {
    pub version: String,
    pub file: String,
    pub size: u64,
    pub sha256: String,
}

pub fn parse_manifest(text: &str) -> Result<Manifest, String> {
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some(MANIFEST_HEAD) { return Err("update manifest: unknown format".into()); }
    let (mut version, mut file, mut size, mut sha) = (None, None, None, None);
    for l in lines {
        let Some((k, v)) = l.trim().split_once(' ') else { continue };
        let v = v.trim().to_string();
        match k {
            "version" => version = Some(v),
            "file" => file = Some(v),
            "size" => size = v.parse::<u64>().ok(),
            "sha256" => sha = Some(v.to_lowercase()),
            _ => {}
        }
    }
    let m = Manifest {
        version: version.filter(|v| ver(v).is_some()).ok_or("update manifest: no version")?,
        file: file.filter(|f| INSTALLER_NAME.is_match(f)).ok_or("update manifest: unexpected installer name")?,
        size: size.filter(|s| *s > 0 && *s <= MAX_INSTALLER).ok_or("update manifest: bad size")?,
        sha256: sha.filter(|h| h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit())).ok_or("update manifest: bad SHA-256")?,
    };
    Ok(m)
}

/// Ed25519 signature (base64) over the exact manifest bytes
pub fn verify_signature(manifest: &[u8], sig_b64: &str, key_b64: &str) -> Result<(), String> {
    use ed25519_dalek::{Signature, VerifyingKey};
    let key: [u8; 32] = B64.decode(key_b64.trim()).ok().and_then(|k| k.try_into().ok()).ok_or("update key: invalid")?;
    let key = VerifyingKey::from_bytes(&key).map_err(|_| "update key: invalid")?;
    let sig: [u8; 64] = B64.decode(sig_b64.trim()).ok().and_then(|s| s.try_into().ok()).ok_or("update signature: invalid format")?;
    key.verify_strict(manifest, &Signature::from_bytes(&sig)).map_err(|_| "update signature does not match - the release was not signed with the NETCOLLECT update key".to_string())
}

/// checks a downloaded manifest against the release it came from and against this version
pub fn check_manifest(text: &[u8], sig: Option<&str>, key: Option<&str>, tag: &str, current: &str) -> Result<Manifest, String> {
    if let Some(key) = key {
        verify_signature(text, sig.ok_or("this release is not signed - refused (the program requires signed updates)")?, key)?;
    }
    let m = parse_manifest(std::str::from_utf8(text).map_err(|_| "update manifest: not text")?)?;
    if ver(&m.version) != ver(tag) { return Err(format!("update manifest is for {} but the release is {tag}", m.version)); }
    if !newer(&m.version, current) { return Err(format!("{} is not newer than {current}", m.version)); }
    Ok(m)
}

/* ---------------- GitHub ---------------- */

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .https_only(true)
        .try_proxy_from_env(true)
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(60))
        .redirects(5)
        .user_agent(&format!("NETCOLLECT-Desktop/{}", crate::VERSION))
        .build()
}

fn get(repo: &str, url: &str, accept: &str) -> Result<ureq::Response, String> {
    if !(repo == REPO || repo == PUBLIC_REPO) || !url.starts_with(&format!("{API}/repos/{repo}/")) { return Err("refused: not the NETCOLLECT repository".into()); }
    let mut r = agent().get(url).set("Accept", accept).set("X-GitHub-Api-Version", "2022-11-28");
    // the token only ever goes to the private source repository
    let tok = if repo == REPO { token() } else { None };
    if let Some(t) = &tok { r = r.set("Authorization", &format!("Bearer {t}")); }
    r.call().map_err(|e| match e {
        ureq::Error::Status(401, _) => "GitHub refused the token (401) - check or renew it in Settings → Updates".into(),
        ureq::Error::Status(404, _) => format!("GitHub: no release found in {repo} (404)"),
        ureq::Error::Status(403, _) | ureq::Error::Status(429, _) => "GitHub: rate limit or access refused - try again later or add a token".into(),
        ureq::Error::Status(c, _) => format!("GitHub answered {c}"),
        ureq::Error::Transport(t) => format!("cannot reach GitHub: {t}"),
    })
}

fn read_small(r: ureq::Response) -> Result<Vec<u8>, String> {
    let mut v = Vec::new();
    r.into_reader().take(MAX_SMALL + 1).read_to_end(&mut v).map_err(|e| e.to_string())?;
    if v.len() as u64 > MAX_SMALL { return Err("answer too large".into()); }
    Ok(v)
}

struct Release {
    repo: &'static str,
    tag: String,
    notes: String,
    url: String,
    assets: Vec<(String, u64, u64)>, // name, id, size
}
impl Release {
    fn asset(&self, name: &str) -> Option<&(String, u64, u64)> { self.assets.iter().find(|a| a.0 == name) }
}

/// newest release: the source repository first (works without a token once it is public, or with a saved
/// token while it is private), then the public releases-only repository
fn latest() -> Result<Release, String> {
    match latest_in(REPO) {
        Ok(r) => Ok(r),
        Err(e) => latest_in(PUBLIC_REPO).map_err(|e2| format!("{e}; {e2}")),
    }
}

fn latest_in(repo: &'static str) -> Result<Release, String> {
    let body = read_small(get(repo, &format!("{API}/repos/{repo}/releases/latest"), "application/vnd.github+json")?)?;
    let v: Value = serde_json::from_slice(&body).map_err(|e| format!("GitHub: {e}"))?;
    let tag = v["tag_name"].as_str().unwrap_or_default().to_string();
    if ver(&tag).is_none() { return Err(format!("GitHub: unexpected release tag '{tag}'")); }
    let assets = v["assets"].as_array().map(|a| a.iter().filter_map(|x| Some((x["name"].as_str()?.to_string(), x["id"].as_u64()?, x["size"].as_u64().unwrap_or(0)))).collect()).unwrap_or_default();
    Ok(Release { repo, tag, notes: util::trunc(v["body"].as_str().unwrap_or_default(), 4000), url: v["html_url"].as_str().unwrap_or_default().to_string(), assets })
}

fn asset_url(repo: &str, id: u64) -> String { format!("{API}/repos/{repo}/releases/assets/{id}") }

fn fetch_manifest(rel: &Release) -> Result<Manifest, String> {
    let m = rel.asset(MANIFEST).ok_or("this release has no update manifest - install it by hand from GitHub")?;
    let text = read_small(get(rel.repo, &asset_url(rel.repo, m.1), "application/octet-stream")?)?;
    let sig = match rel.asset(MANIFEST_SIG) {
        Some(s) => Some(String::from_utf8_lossy(&read_small(get(rel.repo, &asset_url(rel.repo, s.1), "application/octet-stream")?)?).into_owned()),
        None => None,
    };
    check_manifest(&text, sig.as_deref(), public_key(), &rel.tag, crate::VERSION)
}

/* ---------------- how this copy was installed ---------------- */

/// "nsis" = per-user Setup (can update itself silently), otherwise "other" (MSI, portable, development)
fn install_kind() -> &'static str {
    if cfg!(windows) && app().program_dir.join("uninstall.exe").is_file() { "nsis" } else { "other" }
}

/* ---------------- API ---------------- */

/// `/api/update` GET: settings and progress, no network
pub fn status() -> Value {
    let s = settings();
    let st = STATE.lock().unwrap().clone();
    json!({ "current": crate::VERSION, "repo": REPO, "auto": auto_check(&s), "hasToken": !util::s(&s, "token").is_empty(),
        "signed": public_key().is_some(), "kind": install_kind(),
        "phase": st.phase, "done": st.done, "total": st.total, "error": st.error, "version": st.version })
}

/// `/api/update/check`: asks GitHub for the newest release (`auto`: only when automatic checks are on)
pub fn check(auto: bool) -> Result<Value, String> {
    if auto && !auto_check(&settings()) { return Ok(json!({ "skipped": true })); }
    let rel = latest()?;
    let latest_v = rel.tag.trim_start_matches('v').to_string();
    let available = newer(&latest_v, crate::VERSION);
    let mut r = json!({ "current": crate::VERSION, "latest": latest_v, "available": available, "notes": rel.notes, "url": rel.url, "source": rel.repo,
        "signed": public_key().is_some(), "kind": install_kind() });
    if available {
        match fetch_manifest(&rel) {
            Ok(m) => { r["size"] = json!(m.size); r["ready"] = json!(true); }
            Err(e) => { r["ready"] = json!(false); r["problem"] = json!(e); }
        }
    }
    Ok(r)
}

/// `/api/update/install`: downloads, checks and (for the per-user Setup) installs in the background.
/// The page follows it through `/api/update`. When the installer has started, NETCOLLECT quits.
pub fn install() -> Result<Value, String> {
    {
        let mut st = STATE.lock().unwrap();
        if matches!(st.phase, "downloading" | "verifying" | "installing") { return Ok(json!({ "ok": true, "running": true })); }
        *st = State { phase: "downloading", ..Default::default() };
    }
    std::thread::Builder::new().name("update".into()).spawn(|| {
        if let Err(e) = run_install() {
            log::error(&format!("update: {e}"));
            let mut st = STATE.lock().unwrap();
            st.phase = "error";
            st.error = e;
        }
    }).map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true }))
}

fn updates_dir() -> PathBuf { app().local_dir.join("updates") }

fn run_install() -> Result<(), String> {
    let rel = latest()?;
    let m = fetch_manifest(&rel)?;
    let a = rel.asset(&m.file).ok_or_else(|| format!("the release has no {}", m.file))?;
    if a.2 != 0 && a.2 != m.size { return Err("installer size on GitHub does not match the manifest".into()); }
    {
        let mut st = STATE.lock().unwrap();
        st.total = m.size;
        st.version = m.version.clone();
    }
    log::info(&format!("update: downloading {} ({} bytes)", m.file, m.size));
    let dir = updates_dir();
    let _ = std::fs::remove_dir_all(&dir); // old downloads
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let part = dir.join(format!("{}.part", m.file));
    let dst = dir.join(&m.file);

    let resp = get(rel.repo, &asset_url(rel.repo, a.1), "application/octet-stream")?;
    let mut rd = resp.into_reader().take(m.size + 1);
    let mut f = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 64 << 10];
    let mut n: u64 = 0;
    loop {
        let k = rd.read(&mut buf).map_err(|e| format!("download failed: {e}"))?;
        if k == 0 { break; }
        n += k as u64;
        if n > m.size { return Err("download is larger than the manifest says - refused".into()); }
        h.update(&buf[..k]);
        f.write_all(&buf[..k]).map_err(|e| e.to_string())?;
        STATE.lock().unwrap().done = n;
    }
    f.sync_all().map_err(|e| e.to_string())?;
    drop(f);

    set_phase("verifying");
    let got: String = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if n != m.size || got != m.sha256 {
        let _ = std::fs::remove_file(&part);
        return Err(format!("the downloaded installer does not match the release manifest (SHA-256 {got}) - refused"));
    }
    std::fs::rename(&part, &dst).map_err(|e| e.to_string())?;
    log::info(&format!("update: {} verified (SHA-256 {got}{})", m.file, if public_key().is_some() { ", signed manifest" } else { "" }));

    set_phase("installing");
    if install_kind() == "nsis" {
        // /S silent, /UPDATE keep settings, /R start the new version when done
        let mut c = std::process::Command::new(&dst);
        c.args(["/S", "/UPDATE", "/R"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0000_0008 | 0x0000_0200); // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        }
        c.spawn().map_err(|e| format!("could not start the installer: {e}"))?;
        log::info(&format!("update: installer started, quitting for {}", m.version));
        crate::api::quit();
    } else {
        // MSI or portable copy: the verified installer is ready in the folder, the user decides
        crate::sys::open_folder(&dir);
        STATE.lock().unwrap().phase = "downloaded";
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // test key pair generated with tools/update_sign.py (seed = 32 bytes of 0x01), never used for releases
    const TEST_PUB: &str = "iojj3XQJ8ZX9UtstPLpdcspnCb8dlBIb83SIAbQPb1w=";

    fn manifest(v: &str) -> String {
        format!("{MANIFEST_HEAD}\nversion {v}\nfile NETCOLLECT-Desktop-Setup-{v}.exe\nsize 5000000\nsha256 {}\n", "ab".repeat(32))
    }

    #[test]
    fn versions() {
        assert!(newer("4.1.24", "4.1.23"));
        assert!(newer("v4.2.0", "4.1.99"));
        assert!(newer("4.10.0", "4.9.9"));
        assert!(!newer("4.1.23", "4.1.23"));
        assert!(!newer("4.1.22", "4.1.23"));
        assert!(!newer("garbage", "4.1.23"));
        assert!(newer("4.1.23.1", "4.1.23"));
    }

    #[test]
    fn only_the_two_repositories() {
        assert!(get("someone/else", "https://api.github.com/repos/someone/else/releases/latest", "x").is_err());
        // URL must belong to the repository it is asked for (the token is chosen by the repository)
        assert!(get(PUBLIC_REPO, &format!("{API}/repos/{REPO}/releases/latest"), "x").is_err());
        assert!(get(REPO, "http://api.github.com/repos/Andreas563/netcollect-desktop/releases/latest", "x").is_err());
    }

    #[test]
    fn manifest_parsing() {
        let m = parse_manifest(&manifest("4.1.24")).unwrap();
        assert_eq!(m.version, "4.1.24");
        assert_eq!(m.file, "NETCOLLECT-Desktop-Setup-4.1.24.exe");
        assert_eq!(m.size, 5000000);
        assert!(parse_manifest("hello\nversion 1").is_err());
        assert!(parse_manifest(&manifest("4.1.24").replace("NETCOLLECT-Desktop-Setup-4.1.24.exe", "..\\evil.exe")).is_err());
        assert!(parse_manifest(&manifest("4.1.24").replace(&"ab".repeat(32), "abc")).is_err());
    }

    #[test]
    fn manifest_checks() {
        let t = manifest("4.1.24");
        assert!(check_manifest(t.as_bytes(), None, None, "v4.1.24", "4.1.23").is_ok());
        // downgrade / same version / tag mismatch
        assert!(check_manifest(t.as_bytes(), None, None, "v4.1.24", "4.1.24").is_err());
        assert!(check_manifest(t.as_bytes(), None, None, "v4.1.25", "4.1.23").is_err());
        // a program with a key refuses unsigned or wrongly signed manifests
        assert!(check_manifest(t.as_bytes(), None, Some(TEST_PUB), "v4.1.24", "4.1.23").is_err());
        assert!(check_manifest(t.as_bytes(), Some(&B64.encode([0u8; 64])), Some(TEST_PUB), "v4.1.24", "4.1.23").is_err());
    }

    #[test]
    fn signature_from_python_tool() {
        // tools/update_sign.py sign with the test seed over exactly this text
        let text = format!("{MANIFEST_HEAD}\nversion 4.1.24\nfile NETCOLLECT-Desktop-Setup-4.1.24.exe\nsize 5000000\nsha256 {}\n", "ab".repeat(32));
        let sig = "k+4AO+DajgI+IF350z1rBEd+zwL8wDbiyxuZAxcwyW/Iqp19hOcKp5DOAQUD4oI6pskF4hVmGPePLsvkGBopCw==";
        assert!(check_manifest(text.as_bytes(), Some(sig), Some(TEST_PUB), "v4.1.24", "4.1.23").is_ok());
        let tampered = text.replace("5000000", "5000001");
        assert!(check_manifest(tampered.as_bytes(), Some(sig), Some(TEST_PUB), "v4.1.24", "4.1.23").is_err());
    }
}
