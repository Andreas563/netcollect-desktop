//! Approved configuration changes: pushing new VLANs.
//!
//! Everything else in NETCOLLECT is read-only. This module is the only place that sends configuration, and it
//! only does so for a plan the user approved on the Push page:
//!
//! * The plan (every command for every switch) is checked line by line against [`guard::check_change`] when it
//!   is approved and again before each line is sent. Only "create VLAN / name / interface / add to trunk" exist.
//! * Save, rollback and confirm commands are generated here, never taken from the page.
//! * The steps per switch run in a fixed order, which is enforced here:
//!   connect -> (page checks the fresh output) precheck-ok -> save -> arm rollback -> apply -> reconnect ->
//!   (page compares before/after) verified -> confirm (cancel the rollback, save).
//!   A switch that is not confirmed rolls itself back when the timer runs out (IOS / ProVision reload to the
//!   startup-config saved before the change, Comware "scheduler reboot delay" likewise, AOS-CX restores its checkpoint).
//! * The hostname in the CLI prompt must be the one in the plan - an IP that now belongs to another switch is refused.
//! * Every configuration line and the switch's answer are written to an audit log in <data>/changes/.

use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::collector::{self, cerr, Collector, Login};
use crate::util::{self, Obj};
use crate::{app, guard, jobs, log, vt};

pub const MIN_ROLLBACK: u32 = 3;
pub const MAX_ROLLBACK: u32 = 30;

#[derive(Default, Clone)]
#[allow(dead_code)]
struct Sw {
    id: String,
    ip: String,
    hostname: String,
    vendor: String,
    commands: Vec<String>,
    os: String,
    connected: bool,
    prechecked: bool,
    saved: bool,
    armed: bool,
    arm_until: String,
    checkpoint: String,
    applied: bool,
    reconnected: bool,
    hostname_after: String, // config changes: the hostname the switch has after the change (empty = unchanged)
    ip_after: String,       // config changes: the management IP after the change (empty = unchanged)
    allow_access: bool,     // config changes: the user allowed login / management access lines for this push
    set_clock: bool,        // config changes: set the clock to this PC's time once, in exec mode, after the change
    tail: usize,            // config changes with a new management IP: the last lines, sent together (they may end the session)
    forti_mode: String,     // FortiSwitch: cfg-save mode before the rollback was armed (restored afterwards)
    forti_timeout: String,  // FortiSwitch: cfg-revert-timeout before the rollback was armed
    verified: bool,
    done: bool,
}

#[allow(dead_code)]
struct Plan {
    id: String,
    kind: String, // "vlan" (VLAN push), "config" (Push changes) or "resetstats" (zero counters only)
    site: String,
    dir: PathBuf,
    rollback_min: u32,
    save_after: bool,
    dry_run: bool,
    login: Login,
    sws: HashMap<String, Sw>,
    job: Arc<jobs::Job>,
}

static PLANS: Lazy<Mutex<HashMap<String, Arc<Mutex<Plan>>>>> = Lazy::new(|| Mutex::new(HashMap::new()));
static SESS: Lazy<Mutex<HashMap<String, Arc<Mutex<Collector>>>>> = Lazy::new(|| Mutex::new(HashMap::new()));

fn rx(p: &str) -> Regex { Regex::new(p).unwrap() }

/// errors a switch prints for a configuration line
static CLI_ERR: Lazy<Regex> = Lazy::new(|| rx(r"(?im)^\s*(%\s*\S.*|.*invalid input.*|.*incomplete command.*|.*ambiguous command.*|error\b.*|.*not allowed.*|.*\bfailed\b.*|.*unrecognized command.*|.*unknown command.*|.*cannot be .*|.*permission denied.*|.*command authorization failed.*|.*not supported.*|.*command parse error.*|.*command fail\b.*|.*return code -\d+.*|.*entry not found in datasource.*|.*node_check_object fail.*|.*value parse error.*)$"));

pub fn cli_error(out: &str) -> Option<String> {
    CLI_ERR.find(out).map(|m| m.as_str().trim().to_string())
}

fn audit(p: &Plan, host: &str, line: &str) {
    let f = p.dir.join(format!("{}.log", util::safe_name(host)));
    // sealed line by line (the commands and switch output contain configuration)
    crate::vault::append_line(&f, &format!("{}  {}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"), line.replace('\n', "\n                     ")));
    p.job.add_log(&format!("{host} \u{203a} {}", line.lines().next().unwrap_or("")));
}

fn get_plan(id: &str) -> Result<Arc<Mutex<Plan>>, String> {
    PLANS.lock().unwrap().get(id).cloned().ok_or_else(|| "unknown or expired change plan - review it again".into())
}

/// The user approved the plan on the Push page (after reading every command and typing the confirmation).
pub fn approve(b: &Obj, login: Login) -> Result<Value, String> {
    if !crate::vault::unlocked() { return Err("The vault is locked - unlock it with your passphrase first (Settings).".into()); }
    let sws_in = util::l(b, "switches");
    if sws_in.is_empty() { return Err("no switches in the plan".into()); }
    let dry_run = util::b(b, "dryRun");
    if !dry_run && util::s(b, "confirm").trim() != sws_in.len().to_string() {
        return Err(format!("type {} to confirm the change", sws_in.len()));
    }
    let kind = { let k = util::s(b, "kind"); if k.is_empty() { "vlan".to_string() } else { k } };
    if !["vlan", "resetstats", "config"].contains(&kind.as_str()) { return Err(format!("unknown change kind '{kind}'")); }
    let rollback_min = util::i(b, "rollbackMin", 10).max(0) as u32;
    if rollback_min != 0 && !(MIN_ROLLBACK..=MAX_ROLLBACK).contains(&rollback_min) { return Err(format!("rollback timer must be {MIN_ROLLBACK}-{MAX_ROLLBACK} minutes or off")); }
    let mut sws = HashMap::new();
    for s in &sws_in {
        let (id, ip, hostname, vendor) = (util::s(s, "id"), util::s(s, "ip").trim().to_string(), util::s(s, "hostname").trim().to_string(), util::s(s, "vendor"));
        if id.is_empty() || hostname.is_empty() { return Err("switch without id or hostname".into()); }
        if !util::is_ipv4(&ip) && !util::is_host(&ip) { return Err(format!("{hostname}: invalid IP '{ip}'")); }
        if kind == "resetstats" {
            // the page sends the commands the user reviewed for this switch. They must be exactly the list generated
            // here for one of the vendor's OSes; once connected, the switch's real OS must give the same list.
            let oses = guard::reset_stats_oses(&vendor);
            if oses.is_empty() { return Err(format!("{hostname}: resetting statistics is not supported for '{vendor}'")); }
            let commands: Vec<String> = s.get("commands").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(|y| y.trim().to_string())).collect()).unwrap_or_default();
            if !oses.iter().any(|os| guard::reset_stats_cmds(os).iter().map(|c| c.to_string()).collect::<Vec<_>>() == commands) {
                return Err(format!("{hostname}: the reviewed commands are not the reset-statistics commands for this switch"));
            }
            sws.insert(id.clone(), Sw { id, ip, hostname, vendor, commands, ..Default::default() });
            continue;
        }
        if kind == "config" {
            if !["cisco", "arubacx", "aruba", "fortinet", "comware"].contains(&vendor.as_str()) { return Err(format!("{hostname}: pushing changes is not supported for '{vendor}'")); }
            let commands: Vec<String> = s.get("commands").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(|y| y.trim().to_string())).filter(|y| !y.is_empty()).collect()).unwrap_or_default();
            // no lines at all is only accepted for a one-time clock set or a plain save (the save step runs before every change)
            if commands.is_empty() && !util::b(s, "setClock") && !(util::b(s, "saveOnly") && vendor != "fortinet") { return Err(format!("{hostname}: no commands")); }
            if commands.len() > 2000 { return Err(format!("{hostname}: too many commands")); }
            let allow_access = util::b(b, "allowAccess");
            if allow_access && !dry_run && rollback_min == 0 { return Err("login / management access changes need the rollback timer - it restores access if the change locks you out".into()); }
            for c in &commands { guard::check_config(&vendor, c, allow_access).map_err(|e| format!("{hostname}: {e}"))?; }
            let hostname_after = util::s(s, "hostnameAfter").trim().to_string();
            if !hostname_after.is_empty() && !Regex::new(r"^[A-Za-z0-9][A-Za-z0-9._\-]{0,62}$").unwrap().is_match(&hostname_after) { return Err(format!("{hostname}: invalid new hostname '{hostname_after}'")); }
            let ip_after = util::s(s, "ipAfter").trim().to_string();
            if !ip_after.is_empty() && !util::is_ipv4(&ip_after) { return Err(format!("{hostname}: invalid new IP '{ip_after}'")); }
            if !ip_after.is_empty() && vendor == "fortinet" { return Err(format!("{hostname}: changing the management IP of a FortiSwitch is not offered from here")); }
            let set_clock = util::b(s, "setClock");
            if set_clock && !["cisco", "arubacx", "comware"].contains(&vendor.as_str()) { return Err(format!("{hostname}: setting the clock from here is offered for Cisco IOS, AOS-CX and Comware")); }
            let tail = util::i(s, "tail", 0).max(0) as usize;
            if tail > 0 && ip_after.is_empty() { return Err(format!("{hostname}: a final block is only used when the management IP changes")); }
            if tail > 16 || tail > commands.len() { return Err(format!("{hostname}: invalid final block")); }
            sws.insert(id.clone(), Sw { id, ip, hostname, vendor, commands, hostname_after, ip_after, set_clock, allow_access, tail, ..Default::default() });
            continue;
        }
        if !["cisco", "arubacx", "aruba", "fortinet", "comware"].contains(&vendor.as_str()) { return Err(format!("{hostname}: VLAN push is not supported for '{vendor}'")); }
        let commands: Vec<String> = s.get("commands").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(|y| y.trim().to_string())).collect()).unwrap_or_default();
        if commands.is_empty() { return Err(format!("{hostname}: no commands")); }
        if commands.len() > 400 { return Err(format!("{hostname}: too many commands")); }
        for c in &commands { guard::check_change(&vendor, c).map_err(|e| format!("{hostname}: {e}"))?; }
        sws.insert(id.clone(), Sw { id, ip, hostname, vendor, commands, ..Default::default() });
    }
    let id = util::random_hex(6);
    let site = util::s(b, "siteName");
    let mut dir = app().data_dir.join("changes").join(format!("{}_{}{}", chrono::Local::now().format("%Y-%m-%d_%H%M%S"), util::safe_name(&site), if dry_run { "_dry-run" } else { "" }));
    // two approvals in the same second for the same site must not share (and overwrite) one audit folder
    if dir.exists() { dir = dir.with_file_name(format!("{}_{id}", dir.file_name().unwrap().to_string_lossy())); }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let plan_json = json!({
        "id": id, "kind": kind, "site": site, "approved": util::now_s(), "dryRun": dry_run, "rollbackMin": rollback_min, "saveAfter": util::b(b, "saveAfter"),
        "summary": util::s(b, "summary"), "tool": format!("NETCOLLECT Desktop {}", crate::VERSION),
        "switches": sws_in.iter().map(|s| json!({ "hostname": util::s(s, "hostname"), "ip": util::s(s, "ip"), "vendor": util::s(s, "vendor"), "commands": s.get("commands") })).collect::<Vec<_>>(),
    });
    crate::vault::write_sealed(&dir.join("plan.json"), serde_json::to_string_pretty(&plan_json).unwrap().as_bytes())?;
    let job = jobs::create("change", &util::s(b, "siteId"), &site);
    let plan = Plan { id: id.clone(), kind: kind.clone(), site, dir: dir.clone(), rollback_min, save_after: util::b(b, "saveAfter"), dry_run, login, sws, job };
    log::info(&format!("change {id} ({kind}) approved{}: {} switch(es), rollback {} min, audit log {}", if dry_run { " (dry run)" } else { "" }, plan.sws.len(), rollback_min, dir.display()));
    let mut all = PLANS.lock().unwrap();
    all.retain(|_, p| p.lock().map(|p| p.job.state() == "running").unwrap_or(false)); // finished plans still hold the login that was used
    all.insert(id.clone(), Arc::new(Mutex::new(plan)));
    Ok(json!({ "id": id, "dir": dir.display().to_string() }))
}

fn base_host(prompt: &str) -> String { collector::prompt_host(prompt) }

/// Send one configuration line and wait for any prompt of this switch (exec or config mode).
/// `answers`: questions the switch may ask for this command and what to answer.
fn run_cfg(c: &mut Collector, cmd: &str, answers: &[(&Regex, &str)], timeout_ms: u128) -> Result<String, String> {
    run_cfg_alt(c, cmd, answers, timeout_ms, None)
}
/// as run_cfg, but also accepts the prompt of `alt` (the new hostname, after a "hostname" line)
fn run_cfg_alt(c: &mut Collector, cmd: &str, answers: &[(&Regex, &str)], timeout_ms: u128, alt: Option<&str>) -> Result<String, String> {
    let host = c.host_name();
    let hosts = match alt { Some(a) if !a.is_empty() => format!("(?:{}|{})", regex::escape(&host), regex::escape(a)), _ => regex::escape(&host) };
    let prx = collector::prompt_rx(&hosts, true);
    let start = c.s().len();
    let nl = c.s().newline();
    c.s().write_raw(&format!("{cmd}{nl}"))?;
    let w = Instant::now();
    let mut answered: Vec<usize> = vec![];
    let mut handled = start;
    loop {
        std::thread::sleep(Duration::from_millis(40));
        let fresh = vt::clean(&c.s().text_from(handled));
        let last = vt::last_line(&fresh);
        if let Some((i, (_, a))) = answers.iter().enumerate().find(|(i, (r, _))| !answered.contains(i) && r.is_match(&last)) {
            answered.push(i);
            c.s().write_raw(a)?;
            handled = c.s().len();
            continue;
        }
        let all = vt::clean(&c.s().text_from(start));
        let lines: Vec<&str> = all.split('\n').map(str::trim_end).collect();
        if let Some(li) = lines.iter().rposition(|l| !l.trim().is_empty()) {
            if li > 0 && prx.is_match(lines[li].trim()) {
                c.prompt = lines[li].trim().to_string();
                return Ok(lines[1..li].join("\n"));
            }
        }
        if c.s().exited() { return Err(format!("connection closed during '{cmd}'")); }
        if w.elapsed().as_millis() > timeout_ms { return Err(format!("no prompt after '{cmd}' within {} s (last: {})", timeout_ms / 1000, util::trunc(&last, 80))); }
    }
}

/// writes several configuration lines at once and waits until a prompt has come back for each of them,
/// the connection ended (expected when the lines move the management IP / gateway) or the time is up.
/// Returns the output and whether the session went away.
fn paste_block(c: &mut Collector, lines: &[String], timeout_ms: u128, alt: Option<&str>) -> Result<(String, bool), String> {
    let host = c.host_name();
    let hosts = match alt { Some(a) if !a.is_empty() => format!("(?:{}|{})", regex::escape(&host), regex::escape(a)), _ => regex::escape(&host) };
    let prx = collector::prompt_rx(&hosts, false);
    let start = c.s().len();
    let nl = c.s().newline();
    let text: String = lines.iter().map(|l| format!("{l}{nl}")).collect();
    c.s().write_raw(&text)?;
    let w = Instant::now();
    loop {
        std::thread::sleep(Duration::from_millis(100));
        let all = vt::clean(&c.s().text_from(start));
        let ls: Vec<&str> = all.split('\n').map(str::trim_end).collect();
        let prompts = ls.iter().filter(|l| prx.is_match(l.trim())).count();
        let last = ls.iter().rev().find(|l| !l.trim().is_empty()).map(|l| l.trim()).unwrap_or("");
        if prompts >= lines.len() && prx.is_match(last) && last.ends_with(['#', '>', ']']) {
            c.prompt = last.to_string();
            return Ok((all, false));
        }
        if c.s().exited() { return Ok((all, true)); }
        if w.elapsed().as_millis() > timeout_ms { return Ok((all, true)); }
    }
}

fn session(key: &str) -> Result<Arc<Mutex<Collector>>, String> {
    SESS.lock().unwrap().get(key).cloned().ok_or_else(|| "not connected".into())
}

fn os_of(vendor: &str, show_version: &str) -> String {
    let v = show_version.to_lowercase();
    match vendor {
        "cisco" if v.contains("nx-os") || v.contains("nexus") => "nxos".into(),
        "cisco" => "ios".into(),
        x => x.into(),
    }
}

fn save_cmd(os: &str) -> &'static str { match os { "nxos" => "copy running-config startup-config", "fortinet" => "execute cfg save", "comware" => "save force", _ => "write memory" } }

/// Comware: is a reboot scheduled? ("display scheduler reboot": "System will reboot at 14:30:00 12/18/2026 ...")
fn comware_reboot_scheduled(out: &str) -> bool { rx(r"(?i)will reboot at|reboot (is )?scheduled|reboot at \d").is_match(out) && !rx(r"(?i)no (reboot|schedul)").is_match(out) }

/// FortiSwitch: "cfg-save" and "cfg-revert-timeout" from "get system global"
fn forti_cfg_save(global: &str) -> (String, String) {
    let g = |k: &str| rx(&format!(r"(?mi)^\s*{k}\s*:\s*(\S+)")).captures(global).map(|m| m[1].to_lowercase()).unwrap_or_default();
    (g("cfg-save"), g("cfg-revert-timeout"))
}
/// FortiSwitch: set the cfg-save mode (and the revert timeout) - the only "config system global" lines the engine sends itself
fn forti_set_mode(c: &mut Collector, mode: &str, timeout_s: Option<&str>) -> Result<String, String> {
    let yn = rx(r"(?i)\(y/n\)\s*$|\[y/n\]\s*$");
    let mut out = String::new();
    let mut lines = vec!["config system global".to_string()];
    if let Some(t) = timeout_s { lines.push(format!("set cfg-revert-timeout {t}")); }
    lines.push(format!("set cfg-save {mode}"));
    lines.push("end".into());
    for l in &lines {
        let o = run_cfg(c, l, &[(&yn, "y\r")], 30000)?;
        out.push_str(&format!("{l}\n{}", if o.trim().is_empty() { String::new() } else { format!("{o}\n") }));
        if let Some(e) = cli_error(&o) {
            if collector::in_config(&c.prompt) { let _ = run_cfg(c, "end", &[], 20000); }
            return Err(format!("'{l}': {e}"));
        }
    }
    Ok(out)
}

/// The switch did not answer after the command that starts the rollback timer: the timer may be running. Cancel it, and
/// say so when that cannot be confirmed - a switch must never restart later without the user knowing.
fn arm_failed(c: &mut Collector, cancel: &str, aud: &dyn Fn(&str), e: &str) -> String {
    let r = run_cfg(c, cancel, &[], 20000);
    aud(&format!("arming the rollback failed: {e}\n{cancel}\n{}", match &r { Ok(o) => o.clone(), Err(x) => x.clone() }));
    match r {
        Ok(o) if cli_error(&o).is_none() => format!("could not start the rollback timer ({e}) - sent '{cancel}' and stopped before changing anything"),
        _ => format!("could not start the rollback timer ({e}) and could not confirm that it is off - nothing was changed, but the switch may still restart or roll back: run '{cancel}' on the switch NOW"),
    }
}

/// one step for one switch, in the enforced order
pub fn step(b: &Obj) -> Result<Value, String> {
    let plan = get_plan(&util::s(b, "id"))?;
    let sw_id = util::s(b, "sw");
    let step = util::s(b, "step");
    let key = format!("{}|{sw_id}", util::s(b, "id"));
    let (mut sw, login, rollback_min, save_after, dry_run, job, kind) = {
        let p = plan.lock().unwrap();
        let sw = p.sws.get(&sw_id).cloned().ok_or("switch is not in the approved plan")?;
        (sw, Login { user: p.login.user.clone(), pw: p.login.pw.clone(), enable: p.login.enable.clone(), legacy: p.login.legacy, parallel: 1, site_key: p.login.site_key.clone(), telnet: false }, p.rollback_min, p.save_after, p.dry_run, p.job.clone(), p.kind.clone())
    };
    let host = sw.hostname.clone();
    let aud = |line: &str| { let p = plan.lock().unwrap(); audit(&p, &host, line); };
    let mutating = ["save", "arm", "apply", "confirm", "revert", "clearstats"].contains(&step.as_str());
    if mutating && dry_run { return Err("dry run: nothing is changed on the switches".into()); }
    if sw.done && !["disconnect", "show", "note"].contains(&step.as_str()) { return Err("this switch is finished".into()); }   // reading (read-only) after the end is fine

    let out: Value = match step.as_str() {
        "connect" => {
            SESS.lock().unwrap().remove(&key); // a new connection replaces an old one
            let (u, p, e) = collector::resolve_login(&sw.ip, &login); // the login saved for the old address
            if u.is_empty() || p.is_empty() { return Err("no login for this switch".into()); }
            // after a management-IP change the switch is reached on its new address
            let target = if sw.applied && !sw.ip_after.is_empty() { sw.ip_after.clone() } else { sw.ip.clone() };
            let item = job.add_item(crate::obj! { "ip" => target.clone(), "hostname" => host.clone(), "vendor" => sw.vendor.clone(), "status" => "connecting", "msg" => "" });
            let mut c = Collector {
                job: job.clone(), item, ip: target.clone(), user: u, pw: p, enable_pw: e, run_dir: plan.lock().unwrap().dir.clone(),
                known_hosts: collector::known_hosts_path(), vendor: sw.vendor.clone(), prompt: String::new(), legacy: login.legacy, telnet: false,
                telnet_fallback: false, user_prompts: 0, gated: None, s: None, host: String::new(),
            };
            let t = Instant::now();
            c.open_ssh()?;
            let prompt_host = base_host(&c.prompt);
            // the device must be the one that was reviewed: same hostname in the prompt (ProVision may shorten long names)
            let a = prompt_host.to_lowercase();
            let same = |h: &str| { let h = h.to_lowercase(); !h.is_empty() && (a == h || (a.len() >= 10 && h.starts_with(&a))) };
            // after a hostname change the switch answers with its new name
            if !(same(&host) || (sw.applied && same(&sw.hostname_after))) {
                aud(&format!("REFUSED: {target} answers as '{prompt_host}', the plan is for '{host}'"));
                return Err(format!("{target} answers as '{prompt_host}', not '{host}' - wrong device{}", if sw.applied { "" } else { ", nothing was changed" }));
            }
            if sw.vendor == "fortinet" {
                if let Err(e) = collector::forti_change_allowed(&mut c) { aud(&format!("REFUSED: {e}")); return Err(e); }
            }
            let ver = c.run_cmd(match sw.vendor.as_str() { "aruba" => "show system", "fortinet" => "get system status", "comware" => "display version", _ => "show version" }, 60000).map_err(cerr)?;
            sw.os = os_of(&sw.vendor, &ver);
            if sw.applied { sw.reconnected = true; }
            sw.connected = true;
            aud(&format!("connected to {} as {} ({}, {} ms){}", target, c.user, sw.os, t.elapsed().as_millis(), if sw.applied { " - reconnect after the change" } else { "" }));
            let prompt = c.prompt.clone();
            SESS.lock().unwrap().insert(key.clone(), Arc::new(Mutex::new(c)));
            json!({ "prompt": prompt, "os": sw.os, "ms": t.elapsed().as_millis() as u64 })
        }
        "show" => {
            let s = session(&key)?;
            let mut c = s.lock().unwrap();
            let mut text = format!("#STPCOLLECT vendor={}\n#STPCOLLECT hostname={host}\n#STPCOLLECT target={}\n#STPCOLLECT collected={}\n\n", sw.vendor, sw.ip, util::now_s());
            let cmds: Vec<String> = b.get("cmds").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
            for cmd in cmds.iter().take(40) {
                guard::check(cmd)?; // read-only
                match c.run_cmd(cmd, 150000) {
                    Ok(o) => text.push_str(&format!("{} {cmd}\n{o}\n", c.prompt.trim_end())),
                    Err(e) => { let e = cerr(e); text.push_str(&format!("{} {cmd}\n[collector: {e}]\n", c.prompt.trim_end())); if c.s.as_mut().map(|x| x.exited()).unwrap_or(true) { return Err(e); } }
                }
            }
            let text = c.scrub(&text);
            aud(&format!("read: {}", cmds.join(", ")));
            json!({ "text": text })
        }
        "precheck-ok" => {
            if !sw.connected || sw.applied { return Err("pre-check out of order".into()); }
            sw.prechecked = true;
            aud(&format!("pre-check passed{}", { let n = util::s(b, "note"); if n.is_empty() { String::new() } else { format!(": {n}") } }));
            json!({ "ok": true })
        }
        "save" => {
            if !sw.prechecked || sw.applied { return Err("save is only done after the pre-check and before the change".into()); }
            let s = session(&key)?;
            let mut c = s.lock().unwrap();
            let cmd = save_cmd(&sw.os);
            let o = run_cfg(&mut c, cmd, &[], 180000)?;
            aud(&format!("{cmd}\n{o}"));
            if let Some(e) = cli_error(&o) { return Err(format!("saving failed: {e}")); }
            if sw.os == "ios" && !o.contains("[OK]") { return Err(format!("saving was not confirmed by the switch ([OK] missing): {}", util::trunc(o.trim(), 160))); }
            if sw.os == "nxos" && !o.to_lowercase().contains("copy complete") { return Err(format!("saving was not confirmed by the switch: {}", util::trunc(o.trim(), 160))); }
            if sw.os == "fortinet" && !rx(r"(?i)config saved|no config to be saved").is_match(&o) && !o.trim().is_empty() { return Err(format!("saving was not confirmed by the switch: {}", util::trunc(o.trim(), 160))); }
            if sw.os == "comware" && !rx(r"(?i)success").is_match(&o) { return Err(format!("saving was not confirmed by the switch ('successfully' missing): {}", util::trunc(o.trim(), 160))); }
            sw.saved = true;
            json!({ "ok": true, "output": o })
        }
        "arm" => {
            if !sw.saved || sw.applied { return Err("the rollback is armed after saving and before the change".into()); }
            if rollback_min == 0 { return Err("rollback is off for this change".into()); }
            let s = session(&key)?;
            let mut c = s.lock().unwrap();
            let until = (chrono::Local::now() + chrono::Duration::minutes(rollback_min as i64)).format("%H:%M").to_string();
            let note: String;
            match sw.os.as_str() {
                "ios" => {
                    let (save_q, confirm_q) = (rx(r"(?i)save\?\s*\[yes/no\]:?\s*$"), rx(r"(?i)\[confirm\]\s*$"));
                    let o = run_cfg(&mut c, &format!("reload in {rollback_min}"), &[(&save_q, "no\r"), (&confirm_q, "\r")], 30000).map_err(|e| arm_failed(&mut c, "reload cancel", &aud, &e))?;
                    aud(&format!("reload in {rollback_min}\n{o}"));
                    if let Some(e) = cli_error(&o) { return Err(format!("could not schedule the rollback reload: {e}")); }
                    let chk = run_cfg(&mut c, "show reload", &[], 20000).unwrap_or_else(|e| e);
                    aud(&format!("show reload\n{chk}"));
                    if !rx(r"(?i)reload scheduled").is_match(&chk) {
                        let o = run_cfg(&mut c, "reload cancel", &[], 30000).unwrap_or_else(|e| e);
                        aud(&format!("reload cancel\n{o}"));
                        return Err(format!("the rollback reload is not scheduled ('show reload': {}) - cancelled it and stopped before changing anything", util::trunc(chk.trim(), 120)));
                    }
                    note = format!("reload scheduled at {until} (back to the saved config unless confirmed)");
                }
                "aruba" => {
                    let (yn, save_q) = (rx(r"(?i)continue.*\[y/n\]\??\s*$|\(y/n\)\??\s*$|\[y/n\]\??\s*$"), rx(r"(?i)save.*\[y/n(/\^c)?\]\??\s*$"));
                    let o = run_cfg(&mut c, &format!("reload after {rollback_min}"), &[(&save_q, "n\r"), (&yn, "y\r")], 30000).map_err(|e| arm_failed(&mut c, "no reload", &aud, &e))?;
                    aud(&format!("reload after {rollback_min}\n{o}"));
                    if let Some(e) = cli_error(&o) {
                        let x = run_cfg(&mut c, "no reload", &[], 30000).unwrap_or_else(|e| e);
                        aud(&format!("no reload\n{x}"));
                        return Err(format!("could not schedule the rollback reload: {e} - stopped before changing anything"));
                    }
                    note = format!("reload scheduled at {until} (back to the saved config unless confirmed)");
                }
                "comware" => {
                    // like IOS "reload in": the switch reboots into the configuration saved just before, unless cancelled
                    let (save_q, yn) = (rx(r"(?i)save.{0,80}\[y/n\]:?\s*$"), rx(r"(?i)\[y/n\]:?\s*$"));
                    let cmd = format!("scheduler reboot delay {rollback_min}");
                    let o = run_cfg(&mut c, &cmd, &[(&save_q, "n\r"), (&yn, "y\r")], 30000).map_err(|e| arm_failed(&mut c, "undo scheduler reboot", &aud, &e))?;
                    aud(&format!("{cmd}\n{o}"));
                    if let Some(e) = cli_error(&o) {
                        let x = run_cfg(&mut c, "undo scheduler reboot", &[], 30000).unwrap_or_else(|e| e);
                        aud(&format!("undo scheduler reboot\n{x}"));
                        return Err(format!("could not schedule the rollback reboot: {e} - stopped before changing anything"));
                    }
                    let chk = run_cfg(&mut c, "display scheduler reboot", &[], 20000).unwrap_or_else(|e| e);
                    aud(&format!("display scheduler reboot\n{chk}"));
                    if !comware_reboot_scheduled(&chk) {
                        let x = run_cfg(&mut c, "undo scheduler reboot", &[], 30000).unwrap_or_else(|e| e);
                        aud(&format!("undo scheduler reboot\n{x}"));
                        return Err(format!("the rollback reboot is not scheduled ('display scheduler reboot': {}) - cancelled it and stopped before changing anything", util::trunc(chk.trim(), 120)));
                    }
                    note = format!("reboot scheduled at {until} (back to the saved config unless confirmed)");
                }
                "arubacx" => {
                    let o = run_cfg(&mut c, &format!("checkpoint auto {rollback_min}"), &[], 30000).map_err(|e| arm_failed(&mut c, "checkpoint auto confirm", &aud, &e))?;
                    aud(&format!("checkpoint auto {rollback_min}\n{o}"));
                    if let Some(e) = cli_error(&o) { return Err(format!("could not start the automatic rollback: {e}")); }
                    note = format!("auto-checkpoint: the switch restores the current config at {until} unless confirmed");
                }
                "nxos" => {
                    let name = format!("netcollect-{}", plan.lock().unwrap().id);
                    let o = run_cfg(&mut c, &format!("checkpoint {name}"), &[], 120000)?;
                    aud(&format!("checkpoint {name}\n{o}"));
                    if let Some(e) = cli_error(&o) { return Err(format!("could not create the checkpoint: {e}")); }
                    sw.checkpoint = name.clone();
                    note = format!("NX-OS has no timed rollback: checkpoint '{name}' was created - if the check fails, NETCOLLECT rolls back to it while connected");
                }
                "fortinet" => {
                    // FortiSwitchOS has no timed reload; "cfg-save revert" keeps changes unsaved and, if they are not
                    // saved within cfg-revert-timeout, the switch goes back to the saved configuration by itself
                    let g = c.run_cmd("get system global", 30000).map_err(cerr)?;
                    let (mode, tmo) = forti_cfg_save(&g);
                    if mode.is_empty() { return Err("could not read cfg-save from 'get system global' - stopped before changing anything".into()); }
                    sw.forti_mode = mode.clone();
                    sw.forti_timeout = tmo.clone();
                    let secs = (rollback_min * 60).to_string();
                    match forti_set_mode(&mut c, "revert", Some(&secs)) {
                        Ok(o) => aud(&format!("(cfg-save was {mode}, cfg-revert-timeout {tmo})\n{o}")),
                        Err(e) => {
                            aud(&format!("arming the revert failed: {e}"));
                            let back = forti_set_mode(&mut c, &mode, if tmo.is_empty() { None } else { Some(&tmo) });
                            aud(&format!("restore cfg-save {mode}: {}", match &back { Ok(o) => o.clone(), Err(e) => e.clone() }));
                            return Err(format!("could not arm the automatic revert ({e}) - stopped before changing anything"));
                        }
                    }
                    let chk = c.run_cmd("get system global", 30000).map_err(cerr)?;
                    if forti_cfg_save(&chk).0 != "revert" {
                        let back = forti_set_mode(&mut c, &mode, if tmo.is_empty() { None } else { Some(&tmo) });
                        aud(&format!("cfg-save is not 'revert' after setting it - restored {mode}: {}", match &back { Ok(o) => o.clone(), Err(e) => e.clone() }));
                        return Err("the switch did not switch to cfg-save revert - stopped before changing anything".into());
                    }
                    note = format!("cfg-save revert: unless confirmed, the switch goes back to the saved configuration at {until} (FortiSwitchOS may restart for it)");
                }
                x => return Err(format!("no rollback for '{x}'")),
            }
            sw.armed = sw.os != "nxos";
            sw.arm_until = until;
            json!({ "ok": true, "note": note, "auto": sw.armed })
        }
        "disarm" => {
            if !sw.armed || sw.applied { return Err("nothing to disarm".into()); }
            let s = session(&key)?;
            let mut c = s.lock().unwrap();
            if sw.os == "fortinet" {
                // nothing was changed: restore the old cfg-save mode (the saved configuration is the one from before)
                let (mode, tmo) = (if sw.forti_mode.is_empty() { "automatic".to_string() } else { sw.forti_mode.clone() }, sw.forti_timeout.clone());
                let o = forti_set_mode(&mut c, &mode, if tmo.is_empty() { None } else { Some(&tmo) });
                aud(&format!("restore cfg-save {mode}   (nothing was changed - the revert is no longer needed)\n{}", match &o { Ok(x) => x.clone(), Err(e) => e.clone() }));
                if let Err(e) = o { return Err(format!("could not switch cfg-save back ({e}) - run 'execute cfg save' on the switch before {}", sw.arm_until)); }
                let s2 = run_cfg(&mut c, "execute cfg save", &[], 120000).unwrap_or_else(|e| e);
                aud(&format!("execute cfg save\n{s2}"));
                sw.armed = false;
                return Ok({ plan.lock().unwrap().sws.insert(sw_id, sw); json!({ "ok": true }) });
            }
            let cmd = match sw.os.as_str() { "ios" => "reload cancel", "aruba" => "no reload", "arubacx" => "checkpoint auto confirm", "comware" => "undo scheduler reboot", _ => return Err("nothing to disarm".into()) };
            let o = run_cfg(&mut c, cmd, &[], 60000)?;
            aud(&format!("{cmd}   (nothing was changed - the rollback is no longer needed)\n{o}"));
            if let Some(e) = cli_error(&o) { return Err(format!("could not cancel the rollback ({e}) - run '{cmd}' on the switch before {}", sw.arm_until)); }
            if sw.os == "ios" {
                let chk = run_cfg(&mut c, "show reload", &[], 20000)?;
                if rx(r"(?i)reload scheduled").is_match(&chk) { return Err(format!("the reload is still scheduled - run 'reload cancel' on the switch before {}", sw.arm_until)); }
            }
            if sw.os == "comware" {
                let chk = run_cfg(&mut c, "display scheduler reboot", &[], 20000)?;
                if comware_reboot_scheduled(&chk) { return Err(format!("the reboot is still scheduled - run 'undo scheduler reboot' on the switch before {}", sw.arm_until)); }
            }
            sw.armed = false;
            json!({ "ok": true })
        }
        "apply" => {
            if !sw.saved || sw.applied { return Err("apply is only possible once, after saving".into()); }
            if rollback_min > 0 && !sw.armed && sw.checkpoint.is_empty() { return Err("the rollback is not armed".into()); }
            let s = session(&key)?;
            let mut c = s.lock().unwrap();
            let exec_prompt = c.prompt.clone();
            let mut log_out = vec![];
            sw.applied = true; // from here on the switch counts as changed, even if a line fails
            let mut failed: Option<String> = None;
            let mut dropped = false; // the connection went away on the management-IP line (expected)
            if kind == "config" {
                // the engine enters configuration mode; every line of the change must run inside it
                // (FortiSwitchOS has no configuration mode: its lines open "config ..." blocks and close them with "end")
                let forti = sw.vendor == "fortinet";
                if !forti {
                    let enter = match sw.vendor.as_str() { "aruba" => "configure", "comware" => "system-view", _ => "configure terminal" };
                    match run_cfg(&mut c, enter, &[], 30000) {
                        Ok(o) => { aud(&format!("{} {enter}", exec_prompt.trim_end())); if let Some(e) = cli_error(&o) { failed = Some(format!("'{enter}': {e}")); } }
                        Err(e) => failed = Some(e),
                    }
                }
                let alt = sw.hostname_after.clone();
                let cmds = sw.commands.clone();
                // with a new management IP the last line(s) move the switch away from this session: they are sent
                // together, like a paste, so the switch runs all of them even when the session ends after the first
                let tail_at = if sw.ip_after.is_empty() { usize::MAX } else { cmds.len().saturating_sub(sw.tail.max(1)) };
                for (i, cmd) in cmds.iter().enumerate() {
                    if failed.is_some() { break; }
                    guard::check_config(&sw.vendor, cmd, sw.allow_access)?;
                    if i == tail_at && sw.tail > 1 {
                        if !collector::in_config(&c.prompt) { failed = Some(format!("the switch left configuration mode before '{cmd}' - stopped")); break; }
                        let block = &cmds[i..];
                        for l in block { guard::check_config(&sw.vendor, l, sw.allow_access)?; }
                        let at = c.prompt.clone();
                        match paste_block(&mut c, block, 15000, if alt.is_empty() { None } else { Some(alt.as_str()) }) {
                            Ok((o, gone)) => {
                                aud(&format!("{} (sent together)\n{}{}", at.trim_end(), block.join("\n"), if o.trim().is_empty() { String::new() } else { format!("\n--- output ---\n{o}") }));
                                log_out.push(json!({ "cmd": block.join(" ⏎ "), "out": if gone { "(sent together; the connection to the old address ended - expected)".to_string() } else { o.clone() } }));
                                if let Some(e) = cli_error(&o) { failed = Some(format!("final block: {e}")); }
                                if gone { dropped = true; }
                            }
                            Err(e) => failed = Some(e),
                        }
                        break;
                    }
                    if !forti && !collector::in_config(&c.prompt) { failed = Some(format!("the switch left configuration mode before '{cmd}' - stopped (a line like 'exit' / 'quit' at the top level ends configuration mode)")); break; }
                    let at = c.prompt.clone();
                    let ipline = !sw.ip_after.is_empty() && i + 1 == cmds.len(); // the management-IP line is always the last one
                    let o = match run_cfg_alt(&mut c, cmd, &[], if ipline { 15000 } else { 60000 }, if alt.is_empty() { None } else { Some(alt.as_str()) }) {
                        Ok(o) => o,
                        Err(e) => {
                            if ipline && (c.s().exited() || e.contains("no prompt") || e.contains("connection closed")) {
                                aud(&format!("{} {cmd}\n(the connection to the old address ended - expected after a management-IP change)", at.trim_end()));
                                log_out.push(json!({ "cmd": cmd, "out": "(connection to the old address ended - expected)" }));
                                dropped = true;
                                
                                break;
                            }
                            failed = Some(e); break;
                        }
                    };
                    aud(&format!("{} {cmd}{}", at.trim_end(), if o.trim().is_empty() { String::new() } else { format!("\n{o}") }));
                    log_out.push(json!({ "cmd": cmd, "out": o }));
                    if let Some(e) = cli_error(&o) { failed = Some(format!("'{cmd}': {e}")); break; }
                }
            } else {
                for cmd in &sw.commands {
                    guard::check_change(&sw.vendor, cmd)?;
                    let at = c.prompt.clone();
                    let o = match run_cfg(&mut c, cmd, &[], 60000) { Ok(o) => o, Err(e) => { failed = Some(e); break; } };
                    aud(&format!("{} {cmd}{}", at.trim_end(), if o.trim().is_empty() { String::new() } else { format!("\n{o}") }));
                    log_out.push(json!({ "cmd": cmd, "out": o }));
                    if let Some(e) = cli_error(&o) { failed = Some(format!("'{cmd}': {e}")); break; }
                }
            }
            // always leave configuration mode
            // (configuration prompts carry a context in brackets on every vendor: (config), (config-if), (vlan-10), (eth-1))
            if sw.vendor == "fortinet" {
                // close every "config" block that is still open (after a refused line)
                for _ in 0..6 { if dropped || !c.prompt.contains('(') { break; } if run_cfg_alt(&mut c, "end", &[], 20000, if sw.hostname_after.is_empty() { None } else { Some(sw.hostname_after.as_str()) }).is_err() { break; } }
            } else if !dropped && (c.prompt.trim() != exec_prompt.trim() && (kind != "config" || collector::in_config(&c.prompt))) { let _ = run_cfg_alt(&mut c, collector::end_cmd(&sw.vendor), &[], 20000, if sw.hostname_after.is_empty() { None } else { Some(sw.hostname_after.as_str()) }); }
            // the clock is not part of the configuration: if it fails, the change itself still counts
            let mut clock_err: Option<String> = None;
            // a one-time clock set (exec mode), built here from this PC's clock at the moment it runs - never text from the page
            if kind == "config" && sw.set_clock && failed.is_none() && !dropped && !collector::in_config(&c.prompt) {
                match clock_cmd(&sw.vendor, &sw.os, chrono::Local::now().naive_local()) {
                    None => clock_err = Some(format!("setting the clock is not offered on '{}'", sw.os)),
                    Some(cmd) => {
                        let at = c.prompt.clone();
                        match run_cfg_alt(&mut c, &cmd, &[], 20000, if sw.hostname_after.is_empty() { None } else { Some(sw.hostname_after.as_str()) }) {
                            Ok(o) => {
                                aud(&format!("{} {cmd}{}", at.trim_end(), if o.trim().is_empty() { String::new() } else { format!("\n{o}") }));
                                log_out.push(json!({ "cmd": cmd, "out": o }));
                                if let Some(e) = cli_error(&o) { clock_err = Some(format!("'{cmd}': {e}")); }
                            }
                            Err(e) => clock_err = Some(e),
                        }
                    }
                }
            }
            if let Some(f) = &failed { aud(&format!("STOPPED: {f}")); }
            if let Some(e) = &clock_err { aud(&format!("CLOCK NOT SET: {e}")); }
            json!({ "ok": failed.is_none(), "error": failed, "lines": log_out, "dropped": dropped, "clockError": clock_err })
        }
        "clearstats" => {
            // Reset statistics: zero the interface and spanning-tree counters. The commands are generated
            // here from the switch OS (never taken from the page) and each is re-checked. Nothing in the
            // configuration changes, so there is no save, no rollback and no post-check.
            if !sw.connected { return Err("connect first".into()); }
            let cmds = guard::reset_stats_cmds(&sw.os);
            if cmds.is_empty() { return Err(format!("resetting statistics is not supported on '{}'", sw.os)); }
            // what runs must be what was reviewed (e.g. a Cisco reviewed as IOS that turns out to be NX-OS)
            if cmds.iter().map(|c| c.to_string()).collect::<Vec<_>>() != sw.commands {
                aud(&format!("REFUSED: the switch runs '{}', the reviewed commands were: {}", sw.os, sw.commands.join(" / ")));
                return Err(format!("the switch runs {} - the commands you reviewed were for another OS. Nothing was run; review again.", sw.os));
            }
            let s = session(&key)?;
            let mut c = s.lock().unwrap();
            let exec_prompt = c.prompt.clone();
            // the only questions these commands ask: IOS "[confirm]", AOS-CX "Continue (y/n)?"
            let (confirm_q, yn_q) = (rx(r"(?i)\[confirm\]\s*$"), rx(r"(?i)\(y/n\)\??\s*$|\[y/n\]\??\s*$"));
            let answers: [(&Regex, &str); 2] = [(&confirm_q, "\r"), (&yn_q, "y\r")];
            let not_here = rx(r"(?i)invalid input|unknown command|unrecognized command|incomplete command");
            let mut log_out = vec![];
            let mut failed: Option<String> = None;
            for cmd in cmds {
                guard::check_reset_stats(&sw.os, cmd)?;
                let at = c.prompt.clone();
                let mut o = match run_cfg(&mut c, cmd, &answers, 60000) { Ok(o) => o, Err(e) => { failed = Some(e); break; } };
                aud(&format!("{} {cmd}{}", at.trim_end(), if o.trim().is_empty() { String::new() } else { format!("\n{o}") }));
                // some Aruba releases only take it in configuration mode: enter it, run the same line, leave again
                if let (Some(cfg), true) = (guard::reset_stats_cfg_mode(&sw.os), cli_error(&o).map(|e| not_here.is_match(&e)).unwrap_or(false)) {
                    let r = run_cfg(&mut c, cfg, &[], 30000).and_then(|x| { aud(&format!("{cfg}   (this release takes the command in configuration mode - nothing is configured){}", if x.trim().is_empty() { String::new() } else { format!("\n{x}") })); run_cfg(&mut c, cmd, &answers, 60000) });
                    match r { Ok(x) => { aud(&format!("{} {cmd}{}", c.prompt.trim_end(), if x.trim().is_empty() { String::new() } else { format!("\n{x}") })); o = x; } Err(e) => { failed = Some(e); } }
                    if c.prompt.trim() != exec_prompt.trim() { let _ = run_cfg(&mut c, collector::end_cmd(&sw.vendor), &[], 20000); }
                    if failed.is_some() { break; }
                }
                log_out.push(json!({ "cmd": cmd, "out": o }));
                if let Some(e) = cli_error(&o) { failed = Some(format!("'{cmd}': {e}")); break; }
            }
            if c.prompt.trim() != exec_prompt.trim() { let _ = run_cfg(&mut c, collector::end_cmd(&sw.vendor), &[], 20000); }
            if let Some(f) = &failed { aud(&format!("STOPPED: {f}")); } else { sw.done = true; aud("DONE (statistics reset)"); }
            json!({ "ok": failed.is_none(), "error": failed, "lines": log_out })
        }
        "disconnect" => {
            SESS.lock().unwrap().remove(&key);
            sw.connected = false;
            json!({ "ok": true })
        }
        "verified" => {
            if !sw.applied || !sw.reconnected { return Err("verification needs a new connection after the change".into()); }
            sw.verified = true;
            aud(&format!("post-check passed{}", { let n = util::s(b, "note"); if n.is_empty() { String::new() } else { format!(": {n}") } }));
            json!({ "ok": true })
        }
        "confirm" => {
            if !sw.verified { return Err("confirm only after a successful post-check".into()); }
            let s = session(&key)?;
            let mut c = s.lock().unwrap();
            let mut notes = vec![];
            if sw.armed {
                match sw.os.as_str() {
                    "ios" => {
                        let o = run_cfg(&mut c, "reload cancel", &[], 30000)?;
                        aud(&format!("reload cancel\n{o}"));
                        std::thread::sleep(Duration::from_millis(1500));
                        let chk = run_cfg(&mut c, "show reload", &[], 20000)?;
                        aud(&format!("show reload\n{chk}"));
                        if rx(r"(?i)reload scheduled").is_match(&chk) { return Err(format!("the scheduled reload is still active - cancel it on the switch NOW with 'reload cancel' (it reloads at {})", sw.arm_until)); }
                    }
                    "aruba" => {
                        let o = run_cfg(&mut c, "no reload", &[], 30000)?;
                        aud(&format!("no reload\n{o}"));
                        if let Some(e) = cli_error(&o) { return Err(format!("cancelling the scheduled reload failed ({e}) - cancel it on the switch NOW with 'no reload' (it reloads at {})", sw.arm_until)); }
                    }
                    "comware" => {
                        let o = run_cfg(&mut c, "undo scheduler reboot", &[], 30000)?;
                        aud(&format!("undo scheduler reboot\n{o}"));
                        std::thread::sleep(Duration::from_millis(1000));
                        let chk = run_cfg(&mut c, "display scheduler reboot", &[], 20000)?;
                        aud(&format!("display scheduler reboot\n{chk}"));
                        if cli_error(&o).is_some() || comware_reboot_scheduled(&chk) { return Err(format!("the scheduled reboot is still active - cancel it on the switch NOW with 'undo scheduler reboot' (it reboots at {})", sw.arm_until)); }
                    }
                    "fortinet" => {
                        // saving stops the revert; then the old cfg-save mode comes back and is saved too
                        let o = run_cfg(&mut c, "execute cfg save", &[], 180000)?;
                        aud(&format!("execute cfg save\n{o}"));
                        if let Some(e) = cli_error(&o) { return Err(format!("saving failed ({e}) - save it on the switch NOW with 'execute cfg save' (it reverts at {})", sw.arm_until)); }
                        let (mode, tmo) = (if sw.forti_mode.is_empty() { "automatic".to_string() } else { sw.forti_mode.clone() }, sw.forti_timeout.clone());
                        match forti_set_mode(&mut c, &mode, if tmo.is_empty() { None } else { Some(&tmo) }) {
                            Ok(x) => aud(&format!("restore cfg-save {mode}\n{x}")),
                            Err(e) => { aud(&format!("restore cfg-save {mode} failed: {e}")); notes.push(format!("cfg-save is still 'revert' - set it back to {mode} on the switch")); }
                        }
                        let o = run_cfg(&mut c, "execute cfg save", &[], 180000)?;
                        aud(&format!("execute cfg save\n{o}"));
                        notes.push("saved".into());
                    }
                    "arubacx" => {
                        let o = run_cfg(&mut c, "checkpoint auto confirm", &[], 60000)?;
                        aud(&format!("checkpoint auto confirm\n{o}"));
                        if let Some(e) = cli_error(&o) { return Err(format!("confirming the auto-checkpoint failed ({e}) - confirm it on the switch NOW with 'checkpoint auto confirm' (it rolls back at {})", sw.arm_until)); }
                    }
                    _ => {}
                }
                notes.push("rollback cancelled".to_string());
            }
            if save_after && !(sw.os == "fortinet" && sw.armed) {
                let cmd = save_cmd(&sw.os);
                let o = run_cfg(&mut c, cmd, &[], 180000)?;
                aud(&format!("{cmd}\n{o}"));
                if let Some(e) = cli_error(&o) { return Err(format!("the change works but saving it failed: {e}")); }
                notes.push("saved".into());
            }
            // a login saved for the old address goes with the switch to its new address
            if !sw.ip_after.is_empty() && sw.ip_after != sw.ip && !crate::creds::has(&sw.ip_after) {
                if let Some((u, p, e)) = crate::creds::get(&sw.ip) {
                    match crate::creds::set(&sw.ip_after, &u, &p, &e, false) {
                        Ok(()) => { aud(&format!("login of {} copied to {}", sw.ip, sw.ip_after)); notes.push(format!("login copied to {}", sw.ip_after)); }
                        Err(er) => aud(&format!("could not copy the login to {}: {er}", sw.ip_after)),
                    }
                }
            }
            sw.done = true;
            aud("DONE");
            json!({ "ok": true, "notes": notes })
        }
        "revert" => {
            // NX-OS only (no timed rollback): go back to the checkpoint taken before the change
            if sw.os != "nxos" || sw.checkpoint.is_empty() || !sw.applied { return Err("nothing to revert here - the rollback timer restores the switch".into()); }
            let s = session(&key)?;
            let mut c = s.lock().unwrap();
            let cmd = format!("rollback running-config checkpoint {}", sw.checkpoint);
            let o = run_cfg(&mut c, &cmd, &[], 300000)?;
            aud(&format!("{cmd}\n{o}"));
            if let Some(e) = cli_error(&o) { return Err(format!("rollback failed: {e}")); }
            sw.done = true;
            json!({ "ok": true, "output": o })
        }
        "note" => { aud(&util::s(b, "note")); json!({ "ok": true }) }
        _ => return Err("unknown step".into()),
    };
    plan.lock().unwrap().sws.insert(sw_id, sw);
    Ok(out)
}

/// end of a run: close every connection of the plan
pub fn finish(id: &str) {
    SESS.lock().unwrap().retain(|k, _| !k.starts_with(&format!("{id}|")));
    if let Some(p) = PLANS.lock().unwrap().get(id) { let p = p.lock().unwrap(); p.job.set_state("done"); log::info(&format!("change {id} finished, audit log {}", p.dir.display())); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn errors_are_seen() {
        assert!(cli_error("% Invalid input detected at '^' marker.").is_some());
        assert!(cli_error("Invalid input: foo").is_some());
        assert!(cli_error("Error: VLAN 4095 is reserved").is_some());
        assert!(cli_error("Building configuration...\n[OK]").is_none());
        assert!(cli_error("").is_none());
        assert!(cli_error("[########################################] 100%\nCopy complete.").is_none());
        assert_eq!(base_host("SW-CORE-1(config-if)#"), "SW-CORE-1");
        assert_eq!(base_host("HP-2930F(vlan-20)# "), "HP-2930F");
        assert_eq!(base_host("<HPE-5940-1>"), "HPE-5940-1");
        assert!(cli_error("                ^\n % Unrecognized command found at '^' position.").is_some());
        assert!(cli_error(" % Wrong parameter found at '^' position.").is_some());
        assert!(cli_error("Validating file. Please wait...\nSaved the current configuration to mainboard device successfully.").is_none());
        assert!(comware_reboot_scheduled("System will reboot at 14:30:00 12/18/2026 (in 0 hours and 10 minutes)."));
        assert!(!comware_reboot_scheduled(""));
    }
}

/// the exec-mode command that sets a switch's clock to `t` (Cisco IOS / IOS-XE, AOS-CX); None for anything else
pub(crate) fn clock_cmd(vendor: &str, os: &str, t: chrono::NaiveDateTime) -> Option<String> {
    match (vendor, os) {
        ("cisco", "ios") => Some(format!("clock set {}", t.format("%H:%M:%S %-d %b %Y"))),
        ("arubacx", _) => Some(format!("clock datetime {}", t.format("%Y-%m-%d %H:%M:%S"))),
        // Comware 5 / 7, user view (Comware 7 only takes it with "clock protocol none")
        ("comware", _) => Some(format!("clock datetime {}", t.format("%H:%M:%S %m/%d/%Y"))),
        _ => None,
    }
}

#[cfg(test)]
mod clock_tests {
    #[test]
    fn clock_lines() {
        let t = chrono::NaiveDate::from_ymd_opt(2026, 12, 5).unwrap().and_hms_opt(17, 35, 9).unwrap();
        assert_eq!(super::clock_cmd("cisco", "ios", t).unwrap(), "clock set 17:35:09 5 Dec 2026");
        assert_eq!(super::clock_cmd("arubacx", "arubacx", t).unwrap(), "clock datetime 2026-12-05 17:35:09");
        assert!(super::clock_cmd("cisco", "nxos", t).is_none());
        assert!(super::clock_cmd("aruba", "aruba", t).is_none());
        assert_eq!(super::clock_cmd("comware", "comware", t).unwrap(), "clock datetime 17:35:09 12/05/2026");
    }
}
