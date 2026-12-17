//! Removes the local files that belong to deleted devices or sites: collected output, run summaries, scan rows,
//! scheduled-run results, the schedule, saved logins and log lines. Only files inside the data folder are touched,
//! and nothing that still belongs to a device with the same IP elsewhere in the project (keepIps).
//! Project backups (backups/, rotated after 4 days) are left so a mistake can be undone.
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::util::{self, Obj};
use crate::{app, creds, log, scheduler, vault};

fn root() -> PathBuf { std::fs::canonicalize(&app().data_dir).unwrap_or_else(|_| app().data_dir.clone()) }
fn inside(p: &Path) -> bool {
    let f = std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let r = root();
    f != r && f.starts_with(&r)
}
/// the IP appears as a whole address (not part of a longer one)
fn has_ip(line: &str, ip: &str) -> bool {
    let b = line.as_bytes();
    let mut from = 0;
    while let Some(pos) = line[from..].find(ip) {
        let st = from + pos;
        let en = st + ip.len();
        let before_ok = st == 0 || !(b[st - 1].is_ascii_digit() || b[st - 1] == b'.');
        let after_ok = en >= b.len() || !(b[en].is_ascii_digit() || b[en] == b'.');
        if before_ok && after_ok { return true; }
        from = st + 1;
    }
    false
}
fn dirs(p: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(p).map(|r| r.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect()).unwrap_or_default()
}
fn files(p: &Path, ext: &str) -> Vec<PathBuf> {
    std::fs::read_dir(p).map(|r| r.flatten().map(|e| e.path()).filter(|p| p.is_file() && p.extension().and_then(|x| x.to_str()).map(|x| x.eq_ignore_ascii_case(ext)).unwrap_or(false)).collect()).unwrap_or_default()
}
fn fname(p: &Path) -> String { p.file_name().map(|x| x.to_string_lossy().to_string()).unwrap_or_default() }
fn count_files(p: &Path) -> usize {
    let mut n = 0;
    if let Ok(rd) = std::fs::read_dir(p) { for e in rd.flatten() { let q = e.path(); if q.is_dir() { n += count_files(&q) } else { n += 1 } } }
    n
}

pub fn run(b: &Obj) -> Value {
    let (mut nfiles, mut ndirs, mut nlines, mut logins) = (0usize, 0usize, 0usize, 0usize);
    let site_name = util::s(b, "siteName");
    let site_id = util::s(b, "siteId");
    let site = util::b(b, "deleteSite");
    let keep: std::collections::HashSet<String> = util::l2(b, "keepIps").into_iter().collect();
    let (mut ips, mut names) = (vec![], vec![]);
    for d in util::l(b, "devices") {
        let ip = util::s(&d, "ip").trim().to_string();
        let hn = util::s(&d, "hostname").trim().to_string();
        if util::is_ipv4(&ip) && !keep.contains(&ip) { ips.push(ip); } else if ip.is_empty() && !hn.is_empty() { names.push(format!("{}_", util::safe_name(&hn))); }
    }
    let collected = app().data_dir.join("collected");
    let scans = app().data_dir.join("scans");

    // 1. a deleted site: its whole collected folder and its scan files
    if site && !site_name.is_empty() {
        let sd = collected.join(util::safe_name(&site_name));
        // another site whose name gives the same folder name keeps the folder
        let shared = util::l2(b, "keepSites").iter().any(|x| util::safe_name(x).eq_ignore_ascii_case(&util::safe_name(&site_name)));
        if !shared && sd.is_dir() && inside(&sd) {
            nfiles += count_files(&sd);
            if std::fs::remove_dir_all(&sd).is_ok() { ndirs += 1; }
        }
        let prefix = format!("scan-{}-", util::safe_name(&site_name)).to_lowercase();
        for f in files(&scans, "csv") {
            if fname(&f).to_lowercase().starts_with(&prefix) && std::fs::remove_file(&f).is_ok() { nfiles += 1; }
        }
    }
    // 2. collected output of the devices (in every site folder - sites may have been renamed)
    if collected.is_dir() && (!ips.is_empty() || !names.is_empty()) {
        for sd in dirs(&collected) {
            for run in dirs(&sd) {
                if !inside(&run) { continue; }
                let mut hits = 0;
                for f in files(&run, "txt") {
                    let n = fname(&f).to_lowercase();
                    let hit = ips.iter().any(|ip| { let s = util::safe_name(ip).to_lowercase(); n.ends_with(&format!("_{s}.txt")) || n == format!("{s}.txt") })
                        || names.iter().any(|p| n.starts_with(&p.to_lowercase()) && n.ends_with("_.txt"));
                    if hit && std::fs::remove_file(&f).is_ok() { nfiles += 1; hits += 1; }
                }
                let sum = run.join("_summary.csv");
                if sum.is_file() && !ips.is_empty() { nlines += strip(&sum, &ips, true); }
                // a run folder is removed only when this clean-up deleted its last device file
                if hits > 0 && files(&run, "txt").is_empty() && std::fs::remove_dir_all(&run).is_ok() { ndirs += 1; }
            }
        }
    }
    // empty site folders
    for sd in dirs(&collected) {
        if std::fs::read_dir(&sd).map(|mut r| r.next().is_none()).unwrap_or(false) && std::fs::remove_dir(&sd).is_ok() { ndirs += 1; }
    }
    // 3. scan results: rows of the devices
    if !ips.is_empty() { for f in files(&scans, "csv") { nlines += strip(&f, &ips, true); } }
    // 4. log lines that mention the devices
    if !ips.is_empty() { for f in files(&app().data_dir.join("logs"), "log") { nlines += strip(&f, &ips, false); } }
    // 5. saved logins of the devices
    for ip in &ips { if creds::has(ip) { creds::remove(ip); logins += 1; } }
    // 6. configuration history of the deleted devices
    let mut revs = 0;
    for dev in util::l2(b, "revIds") { if crate::revisions::remove(&dev).is_ok() { revs += 1; } }
    if revs > 0 { ndirs += revs; }
    // 7. schedule and scheduled-run results
    if site && !site_id.is_empty() { let _ = scheduler::save(&crate::obj! { "siteId" => site_id, "remove" => true }); }
    scheduler::drop_pending(&site_id, site);
    log::info(&format!("cleanup: {} - {nfiles} file(s), {ndirs} folder(s), {nlines} line(s), {logins} login(s)",
        if site { format!("site {site_name}") } else { format!("{} device(s)", ips.len()) }));
    json!({ "files": nfiles, "folders": ndirs, "lines": nlines, "logins": logins })
}

/// removes the lines that mention one of the IPs; a CSV that is left with only its header is deleted.
/// Files may be sealed whole (scans, summaries), line by line (logs) or plain (older versions).
fn strip(file: &Path, ips: &[String], csv: bool) -> usize {
    if !inside(file) { return 0; }
    let Ok(bytes) = std::fs::read(file) else { return 0 };
    let whole = vault::is_sealed(&bytes);
    let text = if csv || whole { match vault::read_text(file) { Ok(t) => t, Err(_) => return 0 } } else { match vault::read_lines(file) { Ok(t) => t, Err(_) => return 0 } };
    let all: Vec<&str> = text.split('\n').map(|l| l.trim_end_matches('\r')).collect();
    let all: Vec<&str> = if all.last() == Some(&"") { all[..all.len() - 1].to_vec() } else { all };
    let mut keep = vec![];
    let mut n = 0;
    for (i, l) in all.iter().enumerate() {
        if (!csv || i > 0) && ips.iter().any(|ip| has_ip(l, ip)) { n += 1; continue; }
        keep.push(*l);
    }
    if n == 0 { return 0; }
    if csv && keep.len() <= 1 { let _ = std::fs::remove_file(file); }
    else if csv || whole { let _ = vault::write_text(file, &keep.join("\r\n")); }
    else {
        let keep: Vec<String> = keep.iter().map(|l| l.to_string()).collect();
        if vault::write_lines(file, &keep).is_err() { return 0; }
    }
    n
}

#[cfg(test)]
mod tests {
    #[test]
    fn whole_ip() {
        assert!(super::has_ip("x 10.0.0.1 y", "10.0.0.1"));
        assert!(!super::has_ip("x 10.0.0.12 y", "10.0.0.1"));
        assert!(!super::has_ip("x 110.0.0.1", "10.0.0.1"));
        assert!(super::has_ip("10.0.0.1,", "10.0.0.1"));
    }
}
