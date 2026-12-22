//! Configuration history: every collect keeps the running-config (and startup-config) of each switch as a
//! revision, so the page can show what changed between two collects.
//!
//! `<data>\revisions\<device>\index.ncv` lists the revisions, `<n>.ncv` holds one revision's text. Both are sealed by
//! the vault (AES-256-CBC + HMAC-SHA-512) like every other file NETCOLLECT writes. A collect whose configuration is
//! the same as the previous revision (lines that change on their own, like "! Last configuration change at", are
//! left out of the comparison) only records that it was seen again; no new revision is written.
//! Nothing is ever deleted automatically: the history grows until the user purges old revisions (the page warns
//! above 1 GB), and a purge always keeps the current configuration of every device.
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::util::{self, Obj};
use crate::{app, log, vault};

static LK: Mutex<()> = Mutex::new(());
static DEV_ID: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Za-z0-9\-]{8,64}$").unwrap());
/// Revisions are never deleted by themselves. Above this size the page warns and offers a purge (see `purge`).
pub const WARN_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_TEXT: usize = 8 * 1024 * 1024;

/// lines that change by themselves on every collect - the same rules as `cfgNorm` in web/parser.js
static NOISE: Lazy<Vec<Regex>> = Lazy::new(|| {
    [
        r"(?i)^(building configuration|current configuration|running configuration|startup configuration|using \d+ out of \d+ bytes)",
        r"(?i)^!\s*(last configuration change|nvram config last updated|no configuration change|time:|version |export-password|command:|startup config saved at|running configuration last done at)",
        r"^!\s*$",
        r"(?i)^;.*(configuration editor|created on release)",
        r"(?i)^ntp clock-period",
        r"(?i)^feature signature-verification$",
        r"^\s*$",
        r"(?i)^--more--",
        r"^\s*\^\s*$",
        r"(?i)^(end|exit)$",
        // Cisco Small Business: checksum of the configuration
        r"(?i)^ssd-control-end\s",
        // Junos commit time and "{master:0}", Extreme VOSS time stamp
        r"(?i)^##\s*last (commit|changed):",
        r"^\{(master|backup|linecard|primary|secondary)[\w:]*\}(\[.*\])?$",
        r"(?i)^#\s*(mon|tue|wed|thu|fri|sat|sun)\s.*\d{4}",
    ]
    .iter()
    .map(|p| Regex::new(p).unwrap())
    .collect()
});
static SKIP_BLOCK: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^crypto pki certificate chain\b").unwrap());

/// the lines that count when two configurations are compared (indented lines carry their block)
pub fn norm(text: &str) -> Vec<String> {
    let (mut parent, mut skip, mut out) = (String::new(), false, vec![]);
    for raw in text.lines() {
        let l = raw.trim_end();
        let top = l.chars().next().map(|c| !c.is_whitespace()).unwrap_or(false);
        if top { skip = SKIP_BLOCK.is_match(l); }
        if skip { continue; }
        if NOISE.iter().any(|r| r.is_match(l.trim())) { continue; }
        if top { parent = l.to_string(); out.push(l.to_string()); } else { out.push(format!("{parent} \u{203a} {}", l.trim())); }
    }
    out
}
pub fn hash(lines: &[String]) -> String {
    let mut h = Sha256::new();
    for l in lines { h.update(l.as_bytes()); h.update(b"\n"); }
    h.finalize().iter().take(16).map(|b| format!("{b:02x}")).collect()
}
/// (added, removed) lines from `old` to `new`, counted as multisets
pub fn delta(old: &[String], new: &[String]) -> (usize, usize) {
    let mut cnt: HashMap<&str, i64> = HashMap::new();
    for l in old { *cnt.entry(l).or_default() += 1; }
    let mut added = 0;
    for l in new {
        let c = cnt.entry(l).or_default();
        if *c > 0 { *c -= 1; } else { added += 1; }
    }
    let removed = cnt.values().filter(|v| **v > 0).sum::<i64>() as usize;
    (added, removed)
}

fn root() -> PathBuf { app().data_dir.join("revisions") }
fn dir(dev: &str) -> Result<PathBuf, String> {
    if !DEV_ID.is_match(dev) { return Err("invalid device id".into()); }
    Ok(root().join(dev))
}
fn rev_file(dev: &str, n: i64) -> Result<PathBuf, String> { Ok(dir(dev)?.join(format!("{n:06}.ncv"))) }

fn load_index(dev: &str) -> Result<Vec<Obj>, String> {
    let f = dir(dev)?.join("index.ncv");
    Ok(util::l(&vault::read_json(&f)?, "revs"))
}
fn save_index(dev: &str, revs: &[Obj], meta: &Obj) -> Result<(), String> {
    let d = dir(dev)?;
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    let mut o = meta.clone();
    o.insert("revs".into(), Value::Array(revs.iter().cloned().map(Value::Object).collect()));
    vault::write_json(&d.join("index.ncv"), &o)
}
fn load_meta(dev: &str) -> Obj {
    let mut m = dir(dev).ok().and_then(|d| vault::read_json(&d.join("index.ncv")).ok()).unwrap_or_default();
    m.remove("revs");
    m
}
fn read_rev(dev: &str, n: i64) -> Result<Obj, String> {
    vault::read_json(&rev_file(dev, n)?)
}

/// keeps one collect of a device. Body: dev, text (running-config), start (startup-config, optional), at (collect
/// time, ISO), host, ip, site. Returns { changed, n, added, removed }.
pub fn add(b: &Obj) -> Result<Value, String> {
    let dev = util::s(b, "dev");
    let text = util::s(b, "text");
    if text.trim().is_empty() { return Err("empty configuration".into()); }
    if text.len() > MAX_TEXT { return Err("configuration too large".into()); }
    let start = b.get("start").and_then(|v| v.as_str()).map(str::to_string);
    let mut at = util::s(b, "at");
    if chrono::DateTime::parse_from_rfc3339(&at).is_err() && chrono::NaiveDateTime::parse_from_str(&at, "%Y-%m-%dT%H:%M:%S").is_err() {
        at = chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
    }
    let key = at_key(&at);
    let lines = norm(&text);
    let h = hash(&lines);
    let _g = LK.lock().unwrap();
    let mut revs = load_index(&dev)?;
    let mut meta = load_meta(&dev);
    for (k, f) in [("host", "host"), ("ip", "ip"), ("site", "site")] {
        let v = util::s(b, f);
        if !v.is_empty() { meta.insert(k.into(), json!(v)); }
    }
    revs.sort_by_key(|r| at_key(&util::s(r, "at")));
    let pos = revs.iter().position(|r| at_key(&util::s(r, "at")) > key).unwrap_or(revs.len());
    // the same configuration as the revision before (or after) this collect: only note that it was seen
    let same = |r: &Obj| util::s(r, "hash") == h;
    if pos > 0 && same(&revs[pos - 1]) {
        let r = &mut revs[pos - 1];
        // the same collect imported again (same time) is not counted twice
        let again = key == at_key(&util::s(r, "at")) || key == at_key(&util::s(r, "lastSeen"));
        if key > at_key(&util::s(r, "lastSeen")) { r.insert("lastSeen".into(), json!(at)); }
        if !again { r.insert("seen".into(), json!(util::i(r, "seen", 1) + 1)); }
        let n = util::i(r, "n", 0);
        save_index(&dev, &revs, &meta)?;
        return Ok(json!({ "changed": false, "n": n }));
    }
    if pos < revs.len() && same(&revs[pos]) {
        let r = &mut revs[pos];
        r.insert("at".into(), json!(at));
        r.insert("seen".into(), json!(util::i(r, "seen", 1) + 1));
        let n = util::i(r, "n", 0);
        save_index(&dev, &revs, &meta)?;
        return Ok(json!({ "changed": false, "n": n }));
    }
    let n = revs.iter().map(|r| util::i(r, "n", 0)).max().unwrap_or(0) + 1;
    let prev_lines = if pos > 0 { read_rev(&dev, util::i(&revs[pos - 1], "n", 0)).map(|o| norm(&util::s(&o, "text"))).unwrap_or_default() } else { vec![] };
    let (added, removed) = if pos > 0 { delta(&prev_lines, &lines) } else { (0, 0) };
    let mut body = crate::obj! { "n" => n, "at" => at.clone(), "host" => util::s(b, "host"), "ip" => util::s(b, "ip"), "text" => text };
    if let Some(s) = &start { body.insert("start".into(), json!(s)); }
    std::fs::create_dir_all(dir(&dev)?).map_err(|e| e.to_string())?;
    vault::write_json(&rev_file(&dev, n)?, &body)?;
    let entry = crate::obj! { "n" => n, "at" => at.clone(), "lastSeen" => at, "seen" => 1, "hash" => h, "lines" => lines.len(),
        "added" => added, "removed" => removed, "first" => pos == 0, "host" => util::s(b, "host"), "ip" => util::s(b, "ip"), "hasStart" => start.is_some() };
    revs.insert(pos, entry);
    // a collect imported out of order: the revision after it is now compared with this one
    if pos + 1 < revs.len() {
        let nn = util::i(&revs[pos + 1], "n", 0);
        if let Ok(o) = read_rev(&dev, nn) {
            let (a, r) = delta(&lines, &norm(&util::s(&o, "text")));
            let x = &mut revs[pos + 1];
            x.insert("added".into(), json!(a));
            x.insert("removed".into(), json!(r));
            x.insert("first".into(), json!(false));
        }
    }
    save_index(&dev, &revs, &meta)?;
    if pos > 0 { log::info(&format!("config revision {n} for {}: +{added} -{removed} line(s)", util::s(b, "host"))); }
    Ok(json!({ "changed": true, "n": n, "added": added, "removed": removed, "first": pos == 0 }))
}

/// sortable key of a collect time ("2026-12-17T08:00:00+01:00" or local "2026-12-17T08:00:00")
fn at_key(at: &str) -> i64 {
    if let Ok(t) = chrono::DateTime::parse_from_rfc3339(at) { return t.timestamp(); }
    if let Ok(t) = chrono::NaiveDateTime::parse_from_str(at, "%Y-%m-%dT%H:%M:%S") {
        use chrono::TimeZone;
        return chrono::Local.from_local_datetime(&t).earliest().map(|x| x.timestamp()).unwrap_or(0);
    }
    0
}

pub fn list(dev: &str) -> Result<Value, String> {
    let _g = LK.lock().unwrap();
    let mut revs = load_index(dev)?;
    revs.sort_by_key(|r| at_key(&util::s(r, "at")));
    let mut meta = load_meta(dev);
    meta.insert("dev".into(), json!(dev));
    meta.insert("revs".into(), Value::Array(revs.into_iter().map(Value::Object).collect()));
    Ok(Value::Object(meta))
}

pub fn get(dev: &str, n: i64) -> Result<Value, String> {
    let _g = LK.lock().unwrap();
    let f = rev_file(dev, n)?;
    if !f.is_file() { return Err("revision not found".into()); }
    Ok(Value::Object(vault::read_json(&f)?))
}

/// one line per device: how many revisions, when the configuration last changed and when it was last collected
pub fn overview() -> Result<Value, String> {
    let _g = LK.lock().unwrap();
    let mut out = vec![];
    let Ok(rd) = std::fs::read_dir(root()) else { return Ok(json!([])) };
    for e in rd.flatten() {
        let dev = e.file_name().to_string_lossy().to_string();
        if !DEV_ID.is_match(&dev) || !e.path().is_dir() { continue; }
        let mut revs = match load_index(&dev) { Ok(r) => r, Err(e) => return Err(e) };
        if revs.is_empty() { continue; }
        revs.sort_by_key(|r| at_key(&util::s(r, "at")));
        let meta = load_meta(&dev);
        let last = revs.last().unwrap();
        let changes: Vec<Value> = revs.iter().filter(|r| !util::b(r, "first")).rev().take(20)
            .map(|r| json!({ "n": util::i(r, "n", 0), "at": util::s(r, "at"), "added": util::i(r, "added", 0), "removed": util::i(r, "removed", 0) })).collect();
        out.push(json!({ "dev": dev, "host": util::s(&meta, "host"), "ip": util::s(&meta, "ip"), "site": util::s(&meta, "site"), "count": revs.len(),
            "first": util::s(&revs[0], "at"), "lastChange": if revs.len() > 1 { util::s(last, "at") } else { String::new() },
            "lastSeen": revs.iter().map(|r| util::s(r, "lastSeen")).max_by_key(|x| at_key(x)).unwrap_or_default(), "changes": changes }));
    }
    Ok(Value::Array(out))
}

fn file_size(p: &std::path::Path) -> u64 { std::fs::metadata(p).map(|m| m.len()).unwrap_or(0) }

/// size of the whole history on disk
pub fn usage() -> Value {
    let _g = LK.lock().unwrap();
    let (mut bytes, mut files, mut devices) = (0u64, 0usize, 0usize);
    if let Ok(rd) = std::fs::read_dir(root()) {
        for e in rd.flatten() {
            if !e.path().is_dir() { continue; }
            devices += 1;
            for f in std::fs::read_dir(e.path()).map(|r| r.flatten().collect::<Vec<_>>()).unwrap_or_default() {
                bytes += file_size(&f.path());
                if f.file_name().to_string_lossy() != "index.ncv" { files += 1; }
            }
        }
    }
    json!({ "bytes": bytes, "revisions": files, "devices": devices, "warnBytes": WARN_BYTES, "over": bytes > WARN_BYTES })
}

/// Revisions that were REPLACED by a newer one more than `days` ago. The newest revision of every device (its
/// current configuration) is always kept, however old it is. `apply` false only counts what would be freed.
pub fn purge(days: i64, apply: bool) -> Result<Value, String> {
    if days < 1 { return Err("use at least 1 day".into()); }
    let cutoff = chrono::Local::now().timestamp() - days * 86400;
    let _g = LK.lock().unwrap();
    let (mut bytes, mut n, mut devs) = (0u64, 0usize, 0usize);
    let Ok(rd) = std::fs::read_dir(root()) else { return Ok(json!({ "bytes": 0, "revisions": 0, "devices": 0, "days": days })) };
    for e in rd.flatten() {
        let dev = e.file_name().to_string_lossy().to_string();
        if !DEV_ID.is_match(&dev) || !e.path().is_dir() { continue; }
        let mut revs = load_index(&dev)?;
        revs.sort_by_key(|r| at_key(&util::s(r, "at")));
        let old: Vec<usize> = (0..revs.len().saturating_sub(1)).filter(|&i| at_key(&util::s(&revs[i + 1], "at")) < cutoff).collect();
        if old.is_empty() { continue; }
        devs += 1;
        for &i in &old { bytes += file_size(&rev_file(&dev, util::i(&revs[i], "n", 0))?); }
        n += old.len();
        if !apply { continue; }
        for &i in &old { let _ = std::fs::remove_file(rev_file(&dev, util::i(&revs[i], "n", 0))?); }
        let keep: Vec<Obj> = revs.into_iter().enumerate().filter(|(i, _)| !old.contains(i)).map(|(_, r)| r).collect();
        let mut keep = keep;
        // the oldest one left has nothing before it any more
        if let Some(f) = keep.first_mut() { f.insert("first".into(), json!(true)); f.insert("added".into(), json!(0)); f.insert("removed".into(), json!(0)); }
        let meta = load_meta(&dev);
        save_index(&dev, &keep, &meta)?;
    }
    if apply && n > 0 { log::info(&format!("config history: purged {n} revision(s) replaced more than {days} days ago ({} KB)", bytes / 1024)); }
    Ok(json!({ "bytes": bytes, "revisions": n, "devices": devs, "days": days }))
}

pub fn remove(dev: &str) -> Result<(), String> {
    let _g = LK.lock().unwrap();
    let d = dir(dev)?;
    if d.is_dir() { std::fs::remove_dir_all(&d).map_err(|e| e.to_string())?; }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn noise_is_ignored() {
        let a = norm("Building configuration...\n! Last configuration change at 10:00\nhostname SW1\ninterface Gi1/0/1\n description up\n!\nend");
        let b = norm("Building configuration...\n! Last configuration change at 11:30\nhostname SW1\ninterface Gi1/0/1\n description up\n!\nend\n");
        assert_eq!(hash(&a), hash(&b));
        assert_eq!(a, vec!["hostname SW1", "interface Gi1/0/1", "interface Gi1/0/1 \u{203a} description up"]);
    }
    #[test]
    fn counts_changes() {
        let a: Vec<String> = ["a", "b", "c", "c"].iter().map(|s| s.to_string()).collect();
        let b: Vec<String> = ["a", "c", "d", "e"].iter().map(|s| s.to_string()).collect();
        assert_eq!(delta(&a, &b), (2, 2));
        assert_eq!(delta(&a, &a), (0, 0));
    }
    #[test]
    fn purge_keeps_current() {
        let _k = crate::vault::test_key();
        let dir = std::env::temp_dir().join(format!("nc-rev-{}", util::random_hex(4)));
        crate::init(dir.join("data"), dir.join("local")); // the first init of the test run wins: use app() paths
        if !vault::unlocked() { *vault::test_set_key() = Some(util::random_bytes(32)); }
        let dev = "dev-0000-purge";
        let _ = remove(dev);
        let day = |d: i64| (chrono::Local::now() - chrono::Duration::days(d)).to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
        for (d, t) in [(400, "a"), (200, "a\nb"), (100, "a\nb\nc"), (10, "a\nc")] {
            add(&crate::obj! { "dev" => dev, "text" => t, "at" => day(d), "host" => "SW" }).unwrap();
        }
        // replaced more than 90 days ago: the 400- and 200-day revisions (the 100-day one was replaced 10 days ago)
        let p = purge(90, false).unwrap();
        assert_eq!(p["revisions"], 2);
        assert_eq!(list(dev).unwrap()["revs"].as_array().unwrap().len(), 4, "a preview deletes nothing");
        purge(90, true).unwrap();
        let revs = list(dev).unwrap()["revs"].as_array().unwrap().clone();
        assert_eq!(revs.len(), 2);
        assert_eq!(revs[0]["first"], true);
        // even a very short purge keeps the current configuration
        purge(1, true).unwrap();
        assert_eq!(list(dev).unwrap()["revs"].as_array().unwrap().len(), 1);
        assert!(usage()["bytes"].as_u64().unwrap() > 0);
        let _ = remove(dev);
    }
    #[test]
    fn times_sort() {
        assert!(at_key("2026-12-17T08:00:00+01:00") < at_key("2026-12-17T08:00:01+01:00"));
        assert!(at_key("2026-12-17T08:00:00Z") > at_key("2026-12-16T23:00:00Z"));
    }
}
