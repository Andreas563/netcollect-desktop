//! The `/api/...` endpoints the page uses - the same as NETCOLLECT 3.21.1, plus `/api/savefile` (native Save dialog).
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};

use crate::collector::{self, Login};
use crate::util::{self, Obj};
use crate::{app, cleanup, creds, guard, jobs, log, ping, scanner, scheduler, sys, terminal, vault};

pub struct Response {
    pub status: u16,
    pub ctype: &'static str,
    pub body: Vec<u8>,
}
impl Response {
    pub fn json(v: &Value, status: u16) -> Self {
        Response { status, ctype: "application/json; charset=utf-8", body: serde_json::to_vec(v).unwrap() }
    }
    pub fn text(status: u16, t: &str) -> Self { Response { status, ctype: "text/plain; charset=utf-8", body: t.as_bytes().to_vec() } }
}

static LOGIN_KEY: Lazy<Regex> = Lazy::new(|| Regex::new(r"^site-[A-Za-z0-9\-]+$").unwrap());
static CFG_ID: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Za-z0-9\-]{8,64}$").unwrap());

/// The page with `window.__APP__` filled in (replaces the /*APPCONFIG*/ placeholder), and the Content-Security-Policy it
/// has to be served with. Only the page's own two script blocks carry the nonce, which is new for every load: if text read
/// from a switch (a hostname, an LLDP name) ever got into the page as markup, the script in it would not run, and nothing
/// can be loaded from or sent to another address.
pub fn page(html: &str) -> (String, String) {
    let nonce = util::random_hex(16);
    let cfg = json!({ "token": app().token, "version": crate::VERSION, "dataDir": app().data_dir.display().to_string(), "port": 0, "desktop": true });
    let html = html.replace("/*APPCONFIG*/", &format!("window.__APP__ = {};", cfg.to_string().replace("</", "<\\/"))).replace("__NONCE__", &nonce);
    (html, format!("default-src 'self'; script-src 'nonce-{nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"))
}

pub fn parse_query(q: &str) -> HashMap<String, String> {
    let mut m = HashMap::new();
    for kv in q.split('&').filter(|x| !x.is_empty()) {
        let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
        let dec = |s: &str| percent_encoding::percent_decode_str(&s.replace('+', " ")).decode_utf8_lossy().into_owned();
        m.insert(dec(k), dec(v));
    }
    m
}

/// "site\run" (as the page knows it) -> path below collected/
fn rel_path(rel: &str) -> Option<PathBuf> {
    let mut p = PathBuf::new();
    for part in rel.split(['\\', '/']).filter(|x| !x.is_empty()) {
        if part == ".." || part == "." || part.contains(':') { return None; }
        p.push(part);
    }
    Some(p)
}

pub fn handle(method: &str, path: &str, q: &HashMap<String, String>, token: Option<&str>, body: &[u8]) -> Response {
    if !path.starts_with("/api/") { return Response::text(404, "not found"); }
    if !token_ok(token) { return Response::text(403, "bad token"); }
    match route(method, path, q, body) {
        Ok(r) => r,
        Err(e) => {
            log::error(&format!("{path}: {e}"));
            Response::json(&json!({ "error": e }), 500)
        }
    }
}

/// constant-time comparison, so the token cannot be guessed byte by byte from response times
fn token_ok(token: Option<&str>) -> bool {
    let (Some(t), want) = (token, app().token.as_bytes()) else { return false };
    t.len() == want.len() && t.bytes().zip(want).fold(0u8, |a, (x, y)| a | (x ^ y)) == 0
}

fn ok(v: Value) -> Result<Response, String> { Ok(Response::json(&v, 200)) }

fn route(method: &str, path: &str, q: &HashMap<String, String>, body: &[u8]) -> Result<Response, String> {
    let body_s = String::from_utf8_lossy(body);
    let b: Obj = if method == "POST" && path != "/api/state" && !body_s.trim().is_empty() {
        match serde_json::from_str::<Value>(&body_s).map_err(|e| e.to_string())? { Value::Object(o) => o, _ => Obj::new() }
    } else { Obj::new() };
    match path {
        "/api/cfgstore" => {
            // running-configs are kept next to the project, one file per device, never in the project file itself
            let id = util::s(&b, "id");
            if !CFG_ID.is_match(&id) { return Err("invalid id".into()); }
            let dir = app().data_dir.join("configs");
            let _ = std::fs::create_dir_all(&dir);
            let file = dir.join(format!("{id}.txt"));
            if util::b(&b, "remove") { let _ = std::fs::remove_file(&file); return ok(json!({ "ok": true })); }
            if b.contains_key("text") {
                let text = util::s(&b, "text");
                if text.len() > 8 * 1024 * 1024 { return Err("configuration too large".into()); }
                vault::write_text(&file, &text)?;
                return ok(json!({ "ok": true }));
            }
            ok(json!({ "text": if file.is_file() { Value::String(vault::read_text(&file)?) } else { Value::Null } }))
        }
        // configuration history (revisions of the running-config per device) - see revisions.rs
        "/api/cfgrev" => {
            let dev = util::s(&b, "dev");
            match util::s(&b, "action").as_str() {
                "add" => ok(crate::revisions::add(&b)?),
                "list" => ok(crate::revisions::list(&dev)?),
                "get" => ok(crate::revisions::get(&dev, util::i(&b, "n", 0))?),
                "remove" => { crate::revisions::remove(&dev)?; ok(json!({ "ok": true })) }
                "usage" => ok(crate::revisions::usage()),
                // purge: { days, apply } - without apply it only counts what would be freed
                "purge" => ok(crate::revisions::purge(util::i(&b, "days", 90), util::b(&b, "apply"))?),
                _ => ok(crate::revisions::overview()?),
            }
        }
        // the sealed files of the data folder, opened for the viewer on the page (logs, change audit logs, scans)
        "/api/files" => ok(list_files(&util::s(&b, "what"))?),
        "/api/files/read" => ok(read_file(&util::s(&b, "what"), &util::s(&b, "path"))?),
        "/api/vault" => {
            match util::s(&b, "action").as_str() {
                "unlock" => {
                    if !vault::unlock(&util::s(&b, "passphrase")) { return ok(json!({ "ok": false, "error": vault::problem().unwrap_or_else(|| "Wrong passphrase".into()) })); }
                    std::thread::spawn(|| { let _ = creds::upgrade(); vault::seal_old_files(); });
                }
                "setpass" => vault::set_passphrase(&util::s(&b, "passphrase"))?,
                "lock" => vault::lock(),
                _ => {}
            }
            let hp = vault::has_passphrase();
            ok(json!({ "ok": true, "unlocked": vault::unlocked(), "passphrase": hp, "cipher": "AES-256-CBC + HMAC-SHA-512",
                "kdf": if hp { "PBKDF2-HMAC-SHA-512" } else if cfg!(windows) { "Windows DPAPI" } else { "none (development build)" } }))
        }
        "/api/info" => ok(json!({ "version": crate::VERSION, "dataDir": app().data_dir.display().to_string(), "programDir": app().program_dir.display().to_string(),
            "ssh": app().ssh_path.as_ref().map(|p| p.display().to_string()), "sshVersion": *app().ssh_version.read().unwrap(),
            "conpty": sys::conpty_supported(), "user": sys::user_name(), "machine": sys::machine_name(), "desktop": true })),
        "/api/profiles" => {
            let mut paging = serde_json::Map::new();
            let mut cmds = serde_json::Map::new();
            for v in guard::VENDORS { paging.insert(v.to_string(), json!(guard::paging(v))); cmds.insert(v.to_string(), json!(guard::commands(v).unwrap())); }
            ok(json!({ "guard": guard::DESCRIPTION, "paging": paging, "commands": cmds }))
        }
        "/api/state" => {
            if method == "GET" {
                match crate::store::load()? {
                    crate::store::Loaded::Json(t) => Ok(Response { status: 200, ctype: "application/json; charset=utf-8", body: t }),
                    // 423 Locked: the page asks for the vault passphrase, then loads again
                    crate::store::Loaded::Locked => Ok(Response::json(&json!({ "locked": true }), 423)),
                }
            } else {
                crate::store::save(&body_s)?;
                ok(json!({ "ok": true, "file": crate::store::project_file().display().to_string() }))
            }
        }
        // hourly backups of the project: the list, or one of them (the page opens it like a project file)
        "/api/backups" => {
            let name = util::s(&b, "name");
            if name.is_empty() { return ok(crate::store::backups()); }
            Ok(Response { status: 200, ctype: "application/json; charset=utf-8", body: crate::store::backup(&name)? })
        }
        "/api/scan" => scan(&b),
        "/api/collect" => collect(&b),
        // the only endpoints that change a switch - see change.rs
        "/api/change/approve" => {
            if app().ssh_path.is_none() { return Err("OpenSSH client (ssh) not found".into()); }
            let l = login_from(&b)?;
            ok(crate::change::approve(&b, l)?)
        }
        "/api/change/step" => ok(crate::change::step(&b)?),
        // firmware updates (Update switch) - see firmware.rs and tftp.rs
        "/api/fw/pick" => {
            let Some(h) = crate::hooks() else { return Err("no window".into()) };
            match (h.open_dialog)("Choose the firmware image", &["swi", "bin", "ipe"]) {
                None => ok(json!({ "cancelled": true })),
                Some(p) => ok(json!({ "image": crate::firmware::inspect(&p)?.json() })),
            }
        }
        "/api/fw/inspect" => ok(json!({ "image": crate::firmware::inspect(Path::new(util::s(&b, "path").trim().trim_matches('"')))?.json() })),
        "/api/fw/firewall" => ok(if util::s(&b, "action") == "open" { crate::firmware::firewall_open()? } else { crate::firmware::firewall_status() }),
        "/api/fw/check" => {
            if app().ssh_path.is_none() { return Err("OpenSSH client (ssh) not found".into()); }
            let l = login_from(&b)?;
            ok(crate::firmware::check(&b, l)?)
        }
        "/api/fw/plan" => ok(crate::firmware::get(&util::s(&b, "id"))?),
        "/api/fw/run" => ok(crate::firmware::run(&b)?),
        "/api/fw/status" => ok(crate::firmware::status()),
        "/api/change/finish" => { crate::change::finish(&util::s(&b, "id")); ok(json!({ "ok": true })) }
        "/api/job" => {
            let Some(job) = jobs::get(q.get("id").map(String::as_str).unwrap_or("")) else { return Ok(Response::json(&json!({ "error": "unknown job" }), 404)) };
            let since = q.get("since").and_then(|x| x.parse().ok()).unwrap_or(0);
            let log_since = q.get("logSince").and_then(|x| x.parse().ok()).unwrap_or(0);
            ok(job.snapshot(since, log_since))
        }
        "/api/cancel" => {
            if let Some(job) = jobs::get(&util::s(&b, "id")) { job.cancel.store(true, std::sync::atomic::Ordering::SeqCst); job.add_log("Cancel requested"); }
            ok(json!({ "ok": true }))
        }
        "/api/runs" => ok(runs()),
        "/api/run/load" => ok(load_run(&util::s(&b, "path"))?),
        "/api/open" => {
            let d = &app().data_dir;
            let mut dir = match util::s(&b, "what").as_str() { "collected" => d.join("collected"), "scans" => d.join("scans"), "logs" => d.join("logs"), "changes" => { let c = d.join("changes"); let _ = std::fs::create_dir_all(&c); c } _ => d.clone() };
            let sub = util::s(&b, "path");
            if !sub.is_empty() {
                if let Some(r) = rel_path(&sub) { let full = d.join("collected").join(r); if full.is_dir() { dir = full; } }
            }
            sys::open_folder(&dir);
            ok(json!({ "ok": true }))
        }
        "/api/creds" => {
            if method == "POST" {
                let key = util::s(&b, "key").trim().to_string();
                if !key.is_empty() && !util::is_host(&key) { return Err("invalid key".into()); }
                if util::b(&b, "remove") { creds::remove(&key); } else { creds::set(&key, util::s(&b, "username").trim(), &util::s(&b, "password"), &util::s(&b, "enable"), util::b(&b, "keep"))?; }
            }
            ok(creds::list())
        }
        "/api/ssh" => {
            let (cl, which, user) = terminal::open(util::s(&b, "ip").trim(), &util::s(&b, "client"), util::s(&b, "loginKey").trim())?;
            ok(json!({ "client": cl, "login": which, "user": user }))
        }
        "/api/schedule" => { if method == "POST" { scheduler::save(&b)?; } ok(scheduler::list()) }
        "/api/schedule/run" => { scheduler::run_now(util::s(&b, "siteId"))?; ok(json!({ "ok": true })) }
        "/api/schedule/pending" => ok(scheduler::pending()),
        "/api/schedule/ack" => { scheduler::ack(&util::s(&b, "id")); ok(json!({ "ok": true })) }
        "/api/cleanup" => ok(cleanup::run(&b)),
        // old collected output, scans and logs: { days } counts, with apply it deletes, with save it sets the daily clean-up
        "/api/cleanup/old" => {
            if b.is_empty() { return ok(Value::Object(cleanup::setting()?)); }
            let days = util::i(&b, "days", 90);
            if util::b(&b, "save") { cleanup::save_setting(days, util::b(&b, "auto"))?; return ok(json!({ "ok": true })); }
            ok(cleanup::old(days, util::b(&b, "apply"))?)
        }
        "/api/ping/start" => {
            let ips = valid_ips(&b, ping::MAX_DEVICES);
            ping::start(ips, util::f(&b, "interval", 1.0), util::i(&b, "count", 1000), util::i(&b, "timeout", 1000), util::i(&b, "size", 32));
            ok(ping::status())
        }
        "/api/window" => {
            if util::s(&b, "what") != "ping" { return Err("unknown window".into()); }
            let site = util::s(&b, "siteId");
            if site.len() > 64 || !site.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') { return Err("invalid site".into()); }
            let Some(h) = crate::hooks() else { return Err("no window".into()) };
            (h.open_window)("ping", &site)?;
            ok(json!({ "ok": true }))
        }
        // only two numbers come from the page: the texts are the program's own, so no customer data can end up in a Windows notification
        "/api/alerts" if method == "POST" => {
            let n = |k: &str| util::i(&b, k, 0).clamp(0, 9999) as u32;
            if let Some(h) = crate::hooks() { (h.alerts)(n("open"), n("fresh")); }
            ok(json!({ "ok": true }))
        }
        "/api/ping/stop" => { ping::stop(); ok(ping::status()) }
        "/api/ping/reset" => { ping::reset(); ok(ping::status()) }
        "/api/ping/status" => ok(ping::status()),
        // ICMP echo from this PC - read-only, nothing is sent to the devices except echo requests
        "/api/ping" => ok(ping::once(valid_ips(&b, 1024))),
        "/api/autostart" => { if method == "POST" { sys::set_autostart(util::b(&b, "on"))?; } ok(json!({ "on": sys::get_autostart() })) }
        "/api/quit" => {
            std::thread::spawn(|| { std::thread::sleep(std::time::Duration::from_millis(200)); quit(); });
            ok(json!({ "ok": true }))
        }
        "/api/savefile" => save_file(&b),
        // one-click update from the NETCOLLECT GitHub releases (see update.rs for what is checked)
        "/api/update" => { if method == "POST" { crate::update::save_settings(&b)?; } ok(crate::update::status()) }
        "/api/update/check" => ok(crate::update::check(util::b(&b, "auto"))?),
        // AI report: shows what would be sent, sends it on request, never without a saved key (see ai.rs)
        "/api/ai" => ok(crate::ai::api(&b)?),
        "/api/update/install" if method == "POST" => ok(crate::update::install()?),
        _ => Ok(Response::json(&json!({ "error": "unknown endpoint" }), 404)),
    }
}

pub fn quit() {
    log::info("Exit requested");
    jobs::cancel_all();
    match crate::hooks() { Some(h) => (h.quit)(), None => std::process::exit(0) }
}

fn valid_ips(b: &Obj, max: usize) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    util::l2(b, "ips").into_iter().filter(|x| util::is_ipv4(x) && seen.insert(x.clone())).take(max).collect()
}

/// native Save dialog for downloads from the page (exports, configs, reports)
fn save_file(b: &Obj) -> Result<Response, String> {
    let name = util::s(b, "name");
    let name = if name.trim().is_empty() { "download.txt".to_string() } else { name.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_") };
    let data = if b.contains_key("base64") { B64.decode(util::s(b, "base64")).map_err(|e| e.to_string())? } else { util::s(b, "text").into_bytes() };
    let Some(h) = crate::hooks() else { return Err("no window".into()) };
    match (h.save_dialog)(&name) {
        None => ok(json!({ "ok": false, "cancelled": true })),
        Some(p) => {
            std::fs::write(&p, data).map_err(|e| format!("could not save {}: {e}", p.display()))?;
            log::info(&format!("saved {}", p.display()));
            ok(json!({ "ok": true, "path": p.display().to_string() }))
        }
    }
}

fn files_root(what: &str) -> Result<PathBuf, String> {
    let d = &app().data_dir;
    Ok(match what { "logs" => d.join("logs"), "changes" => d.join("changes"), "scans" => d.join("scans"), _ => return Err("unknown folder".into()) })
}
fn list_files(what: &str) -> Result<Value, String> {
    let root = files_root(what)?;
    let mut out: Vec<(String, Value)> = vec![];
    let mut stack = vec![root.clone()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() { stack.push(p); continue; }
            let ext = p.extension().and_then(|x| x.to_str()).unwrap_or("");
            if !["log", "json", "csv", "txt"].contains(&ext) { continue; }
            let rel = p.strip_prefix(&root).unwrap().to_string_lossy().replace('/', "\\");
            let md = e.metadata().ok();
            let time = md.as_ref().and_then(|m| m.modified().ok()).map(|t| chrono::DateTime::<chrono::Local>::from(t).format("%Y-%m-%dT%H:%M:%S").to_string()).unwrap_or_default();
            out.push((time.clone(), json!({ "path": rel, "time": time, "size": md.map(|m| m.len()).unwrap_or(0) })));
        }
    }
    out.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(Value::Array(out.into_iter().take(400).map(|x| x.1).collect()))
}
fn read_file(what: &str, rel: &str) -> Result<Value, String> {
    let root = files_root(what)?;
    let f = rel_path(rel).map(|r| root.join(r)).filter(|p| p.is_file()).ok_or("file not found")?;
    let ext = f.extension().and_then(|x| x.to_str()).unwrap_or("");
    let text = if ext == "log" { vault::read_lines(&f)? } else { vault::read_text(&f)? };
    const MAX: usize = 4 * 1024 * 1024;
    let cut = text.len() > MAX;
    // the end of a long log is the interesting part
    let text = if cut { let mut i = text.len() - MAX; while !text.is_char_boundary(i) { i += 1; } text[i..].to_string() } else { text };
    Ok(json!({ "text": text, "cut": cut }))
}

fn runs() -> Value {
    let root = app().data_dir.join("collected");
    let mut res: Vec<(String, Value)> = vec![];
    let dirs = |p: &Path| -> Vec<PathBuf> { std::fs::read_dir(p).map(|r| r.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect()).unwrap_or_default() };
    for sd in dirs(&root) {
        for rd in dirs(&sd) {
            let site = sd.file_name().unwrap().to_string_lossy().to_string();
            let run = rd.file_name().unwrap().to_string_lossy().to_string();
            let files = std::fs::read_dir(&rd).map(|r| r.flatten().filter(|e| e.path().extension().and_then(|x| x.to_str()) == Some("txt")).count()).unwrap_or(0);
            let time = std::fs::metadata(&rd).and_then(|m| m.modified()).map(|t| chrono::DateTime::<chrono::Local>::from(t).format("%Y-%m-%dT%H:%M:%S").to_string()).unwrap_or_default();
            res.push((time.clone(), json!({ "site": site, "run": run, "path": format!("{site}\\{run}"), "files": files, "time": time })));
        }
    }
    res.sort_by(|a, b| b.0.cmp(&a.0));
    Value::Array(res.into_iter().take(60).map(|x| x.1).collect())
}

fn load_run(rel: &str) -> Result<Value, String> {
    let full = rel_path(rel).map(|r| app().data_dir.join("collected").join(r)).filter(|p| p.is_dir() && p != &app().data_dir.join("collected")).ok_or("run not found")?;
    let mut out = vec![];
    let mut files: Vec<PathBuf> = std::fs::read_dir(&full).map_err(|e| e.to_string())?.flatten().map(|e| e.path())
        .filter(|p| p.extension().and_then(|x| x.to_str()) == Some("txt")).collect();
    files.sort();
    for f in files { out.push(json!({ "file": f.file_name().unwrap().to_string_lossy(), "text": vault::read_text(&f)? })); }
    Ok(Value::Array(out))
}

fn check_can_collect() -> Result<(), String> {
    if app().ssh_path.is_none() {
        return Err(if cfg!(windows) { "Windows OpenSSH client (ssh.exe) not found. Add it under Settings > System > Optional features > OpenSSH Client." } else { "OpenSSH client (ssh) not found." }.into());
    }
    if !sys::conpty_supported() { return Err("This Windows version has no pseudo console (needs Windows 10 1809 or newer).".into()); }
    if jobs::any_running("collect") { return Err("a collection is already running".into()); }
    if !vault::unlocked() { return Err("The vault is locked - unlock it with your passphrase first (Settings).".into()); }
    Ok(())
}

fn login_from(b: &Obj) -> Result<Login, String> {
    let (user, pw, key, en) = (util::s(b, "username"), util::s(b, "password"), util::s(b, "loginKey").trim().to_string(), util::s(b, "enable"));
    if !key.is_empty() && !LOGIN_KEY.is_match(&key) { return Err("invalid login key".into()); }
    if !pw.is_empty() && util::b(b, "save") { creds::set(&key, &user, &pw, &en, false)?; }
    Ok(Login { user, pw, enable: en, legacy: util::b(b, "legacy"), parallel: util::i(b, "parallel", 6).clamp(1, 16) as usize, site_key: key, telnet: util::b(b, "telnet") })
}

fn scan(b: &Obj) -> Result<Response, String> {
    if jobs::any_running("scan") { return Err("a scan is already running".into()); }
    let (subnets, comm, tel) = (util::s(b, "subnets"), util::s(b, "community"), util::b(b, "telnet"));
    let (site_id, site_name) = (util::s(b, "siteId"), util::s(b, "siteName"));
    if !util::b(b, "andCollect") {
        let sj = jobs::create("scan", &site_id, &site_name);
        let j = sj.clone();
        jobs::start(&sj, move || { scanner::run(&j, &subnets, &comm, None, tel); Ok(()) });
        return ok(json!({ "id": sj.id }));
    }
    // scan & collect: every switch is collected as soon as it has been found
    check_can_collect()?;
    let l = login_from(b)?;
    let try_unknown = util::b(b, "tryUnknown");
    let scan_job = jobs::create("scan", &site_id, &site_name);
    let cj = jobs::create("collect", &site_id, &site_name);
    let (tx, rx) = crossbeam_channel::unbounded::<Arc<Mutex<Obj>>>();
    let cj2 = cj.clone();
    let on_found: scanner::OnFound = Box::new(move |it: Obj| {
        if util::s(&it, "vendor").is_empty() && !try_unknown { return; }
        let v = util::s(&it, "vendor");
        let h = cj2.add_item(crate::obj! { "ip" => util::s(&it, "ip"), "hostname" => util::s(&it, "hostname"), "vendor" => v, "status" => "queued", "msg" => "", "file" => "" });
        cj2.d.lock().unwrap().total += 1;
        cj2.add_log(&format!("{} found ({}) - collecting", util::s(&it, "ip"), if v.is_empty() { "vendor unknown".to_string() } else { v.clone() }));
        let _ = tx.send(h);
    });
    {
        let sj = scan_job.clone();
        jobs::start(&scan_job, move || { scanner::run(&sj, &subnets, &comm, Some(on_found), tel); Ok(()) }); // on_found (and the sender) is dropped at the end: the queue completes
    }
    if tel { cj.add_log("Telnet fallback is allowed for this site."); }
    {
        let (c, s) = (cj.clone(), scan_job.clone());
        jobs::start(&cj, move || collector::run_streaming(&c, &s, rx, &l));
    }
    ok(json!({ "id": scan_job.id, "collectId": cj.id }))
}

fn collect(b: &Obj) -> Result<Response, String> {
    check_can_collect()?;
    let l = login_from(b)?;
    let job = jobs::create("collect", &util::s(b, "siteId"), &util::s(b, "siteName"));
    let mut hosts = vec![];
    for h in util::l(b, "hosts") {
        let ip = util::s(&h, "ip").trim().to_string();
        if !util::is_ipv4(&ip) && !util::is_host(&ip) { continue; }
        hosts.push(job.add_item(crate::obj! { "ip" => ip, "hostname" => util::s(&h, "hostname"), "vendor" => util::s(&h, "vendor"), "status" => "queued", "msg" => "", "file" => "" }));
    }
    if l.telnet { job.add_log("Telnet fallback is allowed for this site: a switch that cannot be reached with SSH is tried with telnet (unencrypted)."); }
    let j = job.clone();
    jobs::start(&job, move || collector::run_job(&j, hosts, &l));
    ok(json!({ "id": job.id }))
}
