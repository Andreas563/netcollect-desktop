//! Scheduled collection (runs while the program is in the tray) and "Collect all" for a whole site.
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{Datelike, Local, NaiveDateTime};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};

use crate::collector::{self, Login};
use crate::util::{self, Obj};
use crate::{app, jobs, log, sys, vault};

static LK: Mutex<()> = Mutex::new(());
fn file() -> PathBuf { app().data_dir.join("schedule.json") }
fn pending_file() -> PathBuf { app().data_dir.join("schedule-results.json") }
// both files are sealed by the vault (site names, IPs, results); while the vault is locked they cannot be read,
// and nothing is written over them
fn store(f: &PathBuf, d: &Obj) { if let Err(e) = vault::write_json(f, d) { log::error(&format!("schedule: {e}")); } }
fn load(f: &PathBuf) -> Result<Obj, String> { vault::read_json(f) }
const FMT: &str = "%Y-%m-%dT%H:%M:%S";

pub fn start() {
    std::thread::Builder::new().name("scheduler".into()).spawn(|| {
        std::thread::sleep(Duration::from_secs(20));
        loop {
            if std::panic::catch_unwind(tick).is_err() { log::error("scheduler: panic"); }
            std::thread::sleep(Duration::from_secs(30));
        }
    }).unwrap();
}

pub fn list() -> Value { let _g = LK.lock().unwrap(); Value::Array(load(&file()).unwrap_or_default().values().cloned().collect()) }

/// drops scheduled-run results of a deleted site, and results whose collected folder no longer exists
pub fn drop_pending(site_id: &str, site: bool) {
    let _g = LK.lock().unwrap();
    let Ok(mut d) = load(&pending_file()) else { return };
    let before = d.len();
    d.retain(|_, v| {
        let Some(o) = v.as_object() else { return true };
        let rel = util::s(o, "path");
        let gone = (site && util::s(o, "siteId") == site_id) || (!rel.is_empty() && !app().data_dir.join("collected").join(rel.replace('\\', std::path::MAIN_SEPARATOR_STR)).is_dir());
        !gone
    });
    if d.len() != before { store(&pending_file(), &d); }
}

pub fn save(b: &Obj) -> Result<(), String> {
    static AT: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\d{1,2}:\d{2}$").unwrap());
    let site_id = util::s(b, "siteId");
    if site_id.is_empty() { return Err("siteId missing".into()); }
    let _g = LK.lock().unwrap();
    let mut d = load(&file())?;
    if util::b(b, "remove") { d.remove(&site_id); store(&file(), &d); return Ok(()); }
    let mut o = d.get(&site_id).and_then(|v| v.as_object().cloned()).unwrap_or_default();
    o.insert("siteId".into(), json!(site_id));
    o.insert("siteName".into(), json!(util::s(b, "siteName")));
    o.insert("enabled".into(), json!(util::b(b, "enabled")));
    o.insert("mode".into(), json!(if util::s(b, "mode") == "daily" { "daily" } else { "interval" }));
    o.insert("every".into(), json!(util::i(b, "every", 24).clamp(1, 168)));
    o.insert("at".into(), json!(if AT.is_match(&util::s(b, "at")) { util::s(b, "at") } else { "06:00".into() }));
    let days: Vec<i64> = match b.get("days") {
        Some(Value::Array(a)) => a.iter().filter_map(|x| match x { Value::Number(n) => n.as_i64(), Value::String(s) => s.parse().ok(), _ => None }).filter(|v| (0..=6).contains(v)).collect(),
        _ => vec![],
    };
    o.insert("days".into(), json!(days));
    o.insert("legacy".into(), json!(util::b(b, "legacy")));
    o.insert("parallel".into(), json!(util::i(b, "parallel", 6).clamp(1, 16)));
    o.insert("next".into(), json!(next_run(&o, Local::now().naive_local()).format(FMT).to_string()));
    log::info(&format!("schedule saved for site {}: {}", util::s(&o, "siteName"),
        if util::b(&o, "enabled") { format!("{}, next {}", util::s(&o, "mode"), util::s(&o, "next")) } else { "disabled".into() }));
    d.insert(site_id, Value::Object(o));
    store(&file(), &d);
    Ok(())
}

fn next_run(o: &Obj, from: NaiveDateTime) -> NaiveDateTime {
    if util::s(o, "mode") == "daily" {
        let at = util::s(o, "at");
        let mut p = at.split(':').map(|x| x.parse::<u32>().unwrap_or(0));
        let (h, m) = (p.next().unwrap_or(6).min(23), p.next().unwrap_or(0).min(59));
        let days: Vec<u32> = match o.get("days") { Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_u64().map(|v| v as u32)).collect(), _ => vec![] };
        for i in 0..8 {
            let c = (from.date() + chrono::Duration::days(i)).and_hms_opt(h, m, 0).unwrap();
            if c > from && (days.is_empty() || days.contains(&c.weekday().num_days_from_sunday())) { return c; }
        }
        return from + chrono::Duration::days(1);
    }
    from + chrono::Duration::hours(util::i(o, "every", 24))
}

fn tick() {
    jobs::prune(jobs::KEEP_FINISHED);
    crate::cleanup::daily();
    let due: Vec<Obj> = {
        let _g = LK.lock().unwrap();
        let now = Local::now().naive_local();
        let Ok(d) = load(&file()) else { return }; // locked: scheduled collects wait for the passphrase
        d.values().filter_map(|v| v.as_object().cloned())
            .filter(|o| util::b(o, "enabled") && NaiveDateTime::parse_from_str(&util::s(o, "next"), FMT).map(|n| n <= now).unwrap_or(false)).collect()
    };
    for o in due {
        if jobs::any_running("collect") { return; } // try again in 30 s
        run_site(&util::s(&o, "siteId"), true);
    }
}

pub fn run_now(site_id: String) -> Result<(), String> {
    if jobs::any_running("collect") { return Err("a collection is already running".into()); }
    std::thread::spawn(move || run_site(&site_id, false));
    Ok(())
}

/// Collect all switches of a site, taken from the saved project. Uses the saved (encrypted) logins only.
fn run_site(site_id: &str, scheduled: bool) {
    let o = {
        let _g = LK.lock().unwrap();
        let mut d = load(&file()).unwrap_or_default();
        let mut o = d.get(site_id).and_then(|v| v.as_object().cloned())
            .unwrap_or_else(|| crate::obj! { "siteId" => site_id, "siteName" => site_id, "legacy" => true, "parallel" => 6 });
        if scheduled && vault::unlocked() {
            o.insert("next".into(), json!(next_run(&o, Local::now().naive_local()).format(FMT).to_string()));
            d.insert(site_id.into(), Value::Object(o.clone()));
            store(&file(), &d);
        }
        o
    };
    let proj = crate::store::load_obj();
    let mut site_name = util::s(&o, "siteName");
    let (mut stel, mut skey) = (false, String::new());
    for site in util::l(&proj, "sites") {
        if util::s(&site, "id") == site_id { site_name = util::s(&site, "name"); skey = util::s(&site, "loginKey"); stel = util::b(&site, "telnetFallback"); }
    }
    let mut hosts = vec![];
    for sw in util::l(&proj, "switches") {
        let kind = util::s(&sw, "kind");
        if util::s(&sw, "siteId") != site_id || util::s(&sw, "ip").is_empty() || (!kind.is_empty() && kind != "switch") { continue; }
        let v = util::s(&sw, "vendor");
        hosts.push(crate::obj! { "ip" => util::s(&sw, "ip"), "hostname" => util::s(&sw, "hostname"), "vendor" => if v == "unknown" { String::new() } else { v }, "status" => "queued", "msg" => "", "file" => "" });
    }
    if hosts.is_empty() { log::warn(&format!("scheduled collect for {site_name}: no switches with an IP")); return; }
    if app().ssh_path.is_none() || !sys::conpty_supported() { log::warn("scheduled collect skipped: ssh/ConPTY missing"); return; }
    let job = jobs::create("collect", site_id, &site_name);
    let hosts: Vec<_> = hosts.into_iter().map(|h| job.add_item(h)).collect();
    job.add_log(&format!("{} run for site {site_name} ({} switches, saved logins)", if scheduled { "Scheduled" } else { "Collect all" }, hosts.len()));
    job.scheduled.store(true, std::sync::atomic::Ordering::SeqCst);
    if !vault::unlocked() {
        job.add_log("Skipped: the vault is locked (passphrase not entered since NETCOLLECT started)");
        job.set_state("failed");
    } else {
        let l = Login { user: String::new(), pw: String::new(), enable: String::new(), legacy: util::b(&o, "legacy"), parallel: util::i(&o, "parallel", 6).max(1) as usize, site_key: skey, telnet: stel };
        // a panic must not leave the job "running": no collect could start again before a restart
        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| collector::run_job(&job, hosts, &l))).unwrap_or_else(|_| Err("internal error".into())) {
            Ok(()) => job.set_state("done"),
            Err(e) => { job.add_log(&format!("ERROR: {e}")); job.set_state("failed"); }
        }
    }
    finish_site(site_id, &site_name, &job);
}

fn finish_site(site_id: &str, site_name: &str, job: &Arc<jobs::Job>) {
    let _g = LK.lock().unwrap();
    let items = job.items_copy();
    let ok = items.iter().filter(|i| util::s(i, "status") == "done").count();
    let Ok(mut d) = load(&file()) else { return };
    if let Some(Value::Object(so)) = d.get_mut(site_id) {
        so.insert("lastRun".into(), json!(util::now_s()));
        so.insert("lastResult".into(), json!(format!("{ok} ok / {} switches", items.len())));
        store(&file(), &d);
    }
    // results wait here until the window imports them (also after a restart)
    let mut pend = load(&pending_file()).unwrap_or_default();
    let root = app().data_dir.join("collected");
    let rf = job.d.lock().unwrap().result_file.clone();
    let rel = std::path::Path::new(&rf).strip_prefix(&root).map(|p| p.to_string_lossy().replace('/', "\\")).unwrap_or(rf);
    let log_lines = job.d.lock().unwrap().log.clone();
    pend.insert(job.id.clone(), json!({ "id": job.id, "siteId": site_id, "siteName": site_name, "path": rel, "time": util::now_s(), "log": log_lines, "items": items }));
    store(&pending_file(), &pend);
}

pub fn pending() -> Value { let _g = LK.lock().unwrap(); Value::Array(load(&pending_file()).unwrap_or_default().values().cloned().collect()) }
/// the collected folders ("site\\run") of results that the page has not read yet
pub fn waiting_runs() -> Result<Vec<String>, String> {
    let _g = LK.lock().unwrap();
    Ok(load(&pending_file())?.values().filter_map(|v| v.as_object()).map(|o| util::s(o, "path")).collect())
}
pub fn ack(id: &str) {
    let _g = LK.lock().unwrap();
    let Ok(mut p) = load(&pending_file()) else { return };
    if p.remove(id).is_some() { store(&pending_file(), &p); }
}
