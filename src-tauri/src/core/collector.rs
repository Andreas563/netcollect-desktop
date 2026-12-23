//! Collecting from one switch: log in (ssh in a pseudo console, or telnet), enable, detect the vendor,
//! run the fixed read-only command list and save the output sealed in the vault. Same flow as 3.21.1.
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crossbeam_channel::Receiver;
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::json;

use crate::jobs::{self, Gate, Job, MAX_LOGINS};
use crate::session::{CliSession, TelnetSession};
#[cfg(not(windows))]
use crate::session::PtySession;
use crate::util::{self, Obj};
use crate::{app, creds, guard, log, vault, vt};

pub(crate) enum CErr {
    Failed(String),
    Legacy(String),
    Cancelled,
    Other(String),
    /// the switch has a new SSH host key (e.g. after "crypto key generate rsa"); the old key was removed, connect again
    KeyChanged(String),
}
impl From<String> for CErr {
    fn from(e: String) -> Self { CErr::Other(e) }
}
type R<T> = Result<T, CErr>;
pub(crate) fn cerr(e: CErr) -> String { match e { CErr::Failed(m) | CErr::Legacy(m) | CErr::Other(m) | CErr::KeyChanged(m) => m, CErr::Cancelled => "cancelled".into() } }

fn rx(p: &str) -> Regex { Regex::new(p).unwrap() }
macro_rules! re { ($p:expr) => {{ static R: Lazy<Regex> = Lazy::new(|| rx($p)); &*R }}; }

pub fn known_hosts_path() -> String {
    let _ = std::fs::create_dir_all(&app().local_dir);
    app().local_dir.join("known_hosts").display().to_string().replace('\\', "/")
}
/// known_hosts has to stay a plain file for ssh, so the host names / IP addresses in it are hashed
/// (`HashKnownHosts=yes` for new entries; entries of older versions are hashed once with ssh-keygen -H).
pub fn hash_known_hosts() {
    let kh = app().local_dir.join("known_hosts");
    let Ok(t) = std::fs::read_to_string(&kh) else { return };
    if t.lines().all(|l| l.trim().is_empty() || l.starts_with("|1|") || l.starts_with('#')) { return; }
    let Some(ssh) = app().ssh_path.clone() else { return };
    let keygen = ssh.with_file_name(if cfg!(windows) { "ssh-keygen.exe" } else { "ssh-keygen" });
    if !keygen.is_file() { return; }
    let mut c = std::process::Command::new(&keygen);
    c.arg("-H").arg("-f").arg(&kh).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); } // CREATE_NO_WINDOW
    match c.status() {
        Ok(s) if s.success() => { let _ = std::fs::remove_file(kh.with_extension("old")); log::info("known_hosts: host names hashed"); }
        _ => log::warn("known_hosts: could not hash the host names (ssh-keygen -H)"),
    }
}
/// Removes the saved SSH host key of one switch (all its key types) from known_hosts, so the next connection
/// accepts the switch's new key ("accept-new"). Used when a switch got a new key, e.g. after "crypto key generate rsa".
pub fn forget_host_key(host: &str) -> bool {
    if !util::is_host(host) { return false; }
    let kh = app().local_dir.join("known_hosts");
    if !kh.is_file() { return false; }
    let Some(ssh) = app().ssh_path.clone() else { return false };
    let keygen = ssh.with_file_name(if cfg!(windows) { "ssh-keygen.exe" } else { "ssh-keygen" });
    if !keygen.is_file() { log::warn("known_hosts: ssh-keygen not found - cannot replace a changed host key"); return false; }
    let mut c = std::process::Command::new(&keygen);
    c.arg("-R").arg(host).arg("-f").arg(&kh).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); } // CREATE_NO_WINDOW
    let ok = matches!(c.status(), Ok(s) if s.success());
    let _ = std::fs::remove_file(kh.with_extension("old"));
    if ok { log::warn(&format!("{host}: SSH host key changed - old key removed, the new key is accepted on the next connection")); }
    else { log::warn(&format!("{host}: could not remove the old SSH host key (ssh-keygen -R)")); }
    ok
}
pub fn known_hosts_arg(kh: &str) -> String {
    if kh.contains(' ') { format!("UserKnownHostsFile=\"{kh}\"") } else { format!("UserKnownHostsFile={kh}") }
}
pub fn legacy_args() -> Vec<String> {
    let a = app().ssh_algos.read().unwrap().clone();
    let mut v = vec![];
    let pairs = [
        ("KexAlgorithms", crate::legacy(&a.kex, &["diffie-hellman-group14-sha1", "diffie-hellman-group1-sha1", "diffie-hellman-group-exchange-sha1"])),
        ("HostKeyAlgorithms", crate::legacy(&a.keys, &["ssh-rsa", "ssh-dss"])),
        ("Ciphers", crate::legacy(&a.ciphers, &["aes128-cbc", "aes192-cbc", "aes256-cbc", "3des-cbc"])),
        ("MACs", crate::legacy(&a.macs, &["hmac-sha1", "hmac-sha1-96", "hmac-md5", "hmac-md5-96"])),
    ];
    for (k, val) in pairs {
        if let Some(x) = val { v.push("-o".into()); v.push(format!("{k}={x}")); }
    }
    v
}

pub(crate) struct Collector {
    pub(crate) job: Arc<Job>,
    pub(crate) item: Arc<Mutex<Obj>>,
    pub(crate) ip: String,
    pub(crate) user: String,
    pub(crate) pw: String,
    pub(crate) enable_pw: String,
    pub(crate) run_dir: PathBuf,
    pub(crate) known_hosts: String,
    pub(crate) vendor: String,
    pub(crate) prompt: String,
    pub(crate) legacy: bool,
    pub(crate) telnet: bool,
    pub(crate) telnet_fallback: bool,
    pub(crate) user_prompts: u32,
    pub(crate) gated: Option<Arc<Gate>>,
    pub(crate) s: Option<Box<dyn CliSession>>,
    /// the hostname of the logged-in session (from the first prompt). Comware's configuration prompts carry the view
    /// after the name ("[SW1-vlan10]"), so the name cannot be taken from every prompt again.
    pub(crate) host: String,
}

fn trunc(s: &str, n: usize) -> String { util::trunc(s, n) }

pub(crate) fn is_prompt(line: &str) -> bool {
    let l = line.trim();
    l.chars().count() > 1 && l.chars().count() < 100 && !l.starts_with('#')
        && (re!(r"^[A-Za-z0-9_.\-()/:@ ]+[#>]$").is_match(l) || is_comware_prompt(l) || is_exos_prompt(l))
}
/// Extreme EXOS: "X450.12 # ", "* X450.12 # " (unsaved changes), "Slot-1 STACK.3 > ". The number counts the commands.
pub(crate) fn is_exos_prompt(line: &str) -> bool { EXOS.is_match(line.trim()) }
static EXOS: Lazy<Regex> = Lazy::new(|| rx(r"^(?:([*!])\s*)?(?:\([\w -]+\)\s*)?(?:Slot-\d+\s+)?([A-Za-z0-9][A-Za-z0-9_.\-]*)\.\d+ ([#>])$"));
/// Juniper Junos operational mode: "user@SW1>", "user@SW1-re0>" ("#" would be its configuration mode)
pub(crate) fn is_junos_prompt(line: &str) -> bool { re!(r"^[A-Za-z0-9_.\-]+@[A-Za-z0-9_.\-]+>$").is_match(line.trim()) }
/// a UNIX shell instead of a switch CLI (Junos gives one to "root"): nothing is ever sent to it
fn is_shell_prompt(line: &str) -> bool { re!(r"^(?:root@[^\s#>]*\s*[%#]|root@\S*:\S*\s*[%#]|%)$").is_match(line.trim()) }
/// Extreme Fabric Engine / VOSS: "VSP-8284:1>" / "VSP-8284:1#"
fn is_voss_prompt(line: &str) -> bool { re!(r"^[A-Za-z0-9_.\-]+:\d+[#>]$").is_match(line.trim()) }
/// what stays the same in the prompt from one command to the next (EXOS counts the commands and marks unsaved changes)
fn prompt_key(p: &str) -> String {
    match EXOS.captures(p.trim()) { Some(m) => format!("{}.n {}", &m[2], &m[3]), None => ws(p.trim()) }
}
/// Which Cisco (or look-alike) operating system "show version" shows: Nexus, or Small Business, or "" for IOS / IOS-XE
fn cisco_os(ver: &str) -> &'static str {
    if re!(r"(?i)nx-?os|nexus operating system").is_match(ver) { "nxos" }
    else if re!(r"(?im)^\s*(active-image\s*:|sw version\s+\d)").is_match(ver) { "smb" }
    else { "" }
}
/// H3C / HPE Comware user view: "<SW1>" (system view is "[SW1]", interface view "[SW1-GigabitEthernet1/0/1]")
pub(crate) fn is_comware_prompt(line: &str) -> bool { re!(r"^<[A-Za-z0-9][A-Za-z0-9_.\-()/:@ ]{0,95}>$").is_match(line.trim()) }
/// the hostname in a prompt: "SW1(config-if)#" / "SW1#" / "SW1>" / "<SW1>" -> "SW1"; "[SW1]" -> "SW1"
/// (a Comware view prompt "[SW1-vlan10]" cannot be split safely: use the session's `host`)
pub(crate) fn prompt_host(prompt: &str) -> String {
    let p = prompt.trim();
    if let Some(m) = re!(r"^<([^<>]+)>$").captures(p) { return m[1].trim().to_string(); }
    if let Some(m) = re!(r"^\[([^\[\]]+)\]$").captures(p) { return m[1].trim().to_string(); }
    if is_junos_prompt(p) { return p.trim_end_matches('>').rsplit('@').next().unwrap_or("").to_string(); }
    re!(r"\s*(\([^)]*\))?\s*[#>]\s*$").replace(p, "").trim().to_string()
}
/// any prompt of `hosts` (an escaped name, or an alternation of escaped names) in exec or configuration mode:
/// Cisco / Aruba "SW1#", "SW1(config-if)#", "SW1>"; Comware "<SW1>", "[SW1]", "[SW1-GigabitEthernet1/0/1]"
pub(crate) fn prompt_rx(hosts: &str, to_end: bool) -> Regex {
    rx(&format!(r"(?i)^(?:{hosts}\s*(\([^)]*\))?\s*[#>]|<{hosts}>|\[\*?{hosts}(?:-[^\]]*)?\]){}", if to_end { "$" } else { "" }))
}
/// true in configuration mode: "(config...)" on Cisco / Aruba / FortiSwitch blocks, "[...]" (system view) on Comware
pub(crate) fn in_config(prompt: &str) -> bool { let p = prompt.trim(); p.contains('(') || p.starts_with('[') }
/// the line that leaves configuration mode back to exec / user view
pub(crate) fn end_cmd(vendor: &str) -> &'static str { if vendor == "comware" { "return" } else { "end" } }
fn first_line(text: &str, pat: &Regex) -> String {
    for l in text.split('\n') {
        if pat.is_match(l) { return trunc(l.trim(), 160); }
    }
    trunc(&vt::last_line(text), 160)
}
fn ws(s: &str) -> String { re!(r"\s+").replace_all(s, " ").into_owned() }

/// SSH could not connect or agree on algorithms (not a wrong password): telnet may help.
fn ssh_unreachable(m: &str) -> bool {
    re!(r"(?i)connect to host|Connection (timed out|refused|reset|closed)|No route|Network is unreachable|kex_exchange_identification|ssh ended|no matching|Unable to negotiate|Bad SSH2|Could not resolve").is_match(m)
        && !re!(r"(?i)authentication failed|password|denied").is_match(m)
}

impl Collector {
    pub(crate) fn s(&mut self) -> &mut Box<dyn CliSession> { self.s.as_mut().expect("session") }
    /// the hostname of this session (see `host`)
    pub(crate) fn host_name(&self) -> String { if self.host.is_empty() { prompt_host(&self.prompt) } else { self.host.clone() } }
    fn status(&self, st: &str, msg: &str) { self.job.set(&self.item, st, msg); }
    fn check_cancel(&self) -> R<()> { if self.job.cancelled() { Err(CErr::Cancelled) } else { Ok(()) } }

    pub(crate) fn ssh_args(&self, batch: bool) -> Vec<String> {
        let mut a: Vec<String> = vec![
            "-F", "none", // ignore system/user ssh_config so nothing removes the legacy algorithms
            "-o", "StrictHostKeyChecking=accept-new",
        ].into_iter().map(String::from).collect();
        a.push("-o".into());
        a.push(known_hosts_arg(&self.known_hosts));
        for x in ["-o", "HashKnownHosts=yes", "-o", "PubkeyAuthentication=no", "-o", "GSSAPIAuthentication=no", "-o"] { a.push(x.into()); }
        a.push(if batch { "BatchMode=yes" } else { "PreferredAuthentications=keyboard-interactive,password" }.into());
        // all switches connect at once - give slow ones time
        for x in ["-o", "NumberOfPasswordPrompts=1", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=1", "-o", "ServerAliveCountMax=30"] { a.push(x.into()); }
        if self.legacy { a.extend(legacy_args()); }
        a.push("-l".into());
        a.push(self.user.replace('"', ""));
        a.push(self.ip.clone());
        a
    }

    fn run(&mut self) {
        let mut key_replaced = false;
        for _attempt in 0..4 {
            match self.run_once() {
                Ok(()) => return,
                Err(CErr::KeyChanged(m)) if !key_replaced => {
                    key_replaced = true;
                    self.job.add_log(&format!("{}: {m} - the new key is accepted, connecting again", self.ip));
                }
                Err(CErr::Legacy(m)) => {
                    if self.legacy {
                        if self.telnet_fallback && !self.telnet {
                            self.telnet = true;
                            self.job.add_log(&format!("{}: SSH failed ({m}) - trying telnet (unencrypted)", self.ip));
                            continue;
                        }
                        self.status("failed", &m);
                        self.job.add_log(&format!("{}: {m}", self.ip));
                        return;
                    }
                    self.legacy = true;
                    self.job.add_log(&format!("{}: {m} - retrying with legacy SSH algorithms", self.ip));
                }
                Err(CErr::Cancelled) => { self.status("cancelled", ""); return; }
                Err(e) => {
                    let (m, failed) = match e { CErr::Failed(m) | CErr::KeyChanged(m) => (m, true), CErr::Other(m) => (m, false), _ => unreachable!() };
                    if self.telnet_fallback && !self.telnet && failed && ssh_unreachable(&m) {
                        self.telnet = true;
                        self.job.add_log(&format!("{}: SSH failed ({m}) - trying telnet (unencrypted)", self.ip));
                        continue;
                    }
                    self.status("failed", &format!("{}{m}", if self.telnet { "telnet: " } else { "" }));
                    self.job.add_log(&format!("{}: FAILED - {m}", self.ip));
                    if !failed { log::error(&format!("{}: {m}", self.ip)); }
                    return;
                }
            }
        }
    }

    fn run_once(&mut self) -> R<()> {
        let r = self.run_session();
        if let Some(g) = self.gated.take() { g.release(); }
        self.s = None; // closes the connection
        r
    }

    /// logged in: wait for a free command slot. An Enter every 45 s keeps the switch's exec-timeout from closing the session.
    fn wait_for_slot(&mut self, hostname: &str) -> R<()> {
        let gate = self.job.gate.lock().unwrap().clone();
        let Some(gate) = gate else { return Ok(()) };
        if self.gated.is_some() { return Ok(()); }
        if !gate.wait_ms(0) {
            self.status("logged in", "waiting in the queue for a free session");
            self.job.add_log(&format!("{} {hostname} \u{203a} logged in, waiting in the queue", self.ip));
            let w = Instant::now();
            let mut last = 0u128;
            while !gate.wait_ms(500) {
                self.check_cancel()?;
                if self.s().exited() { return Err(CErr::Failed("ssh ended while waiting in the queue".into())); }
                if w.elapsed().as_millis() - last > 45000 {
                    last = w.elapsed().as_millis();
                    self.s().send_key('\r')?;
                    std::thread::sleep(Duration::from_millis(300));
                }
            }
        }
        self.gated = Some(gate);
        Ok(())
    }

    fn run_session(&mut self) -> R<()> {
        let (ip, user) = (self.ip.clone(), self.user.clone());
        self.status("connecting", &if self.telnet { format!("telnet {ip}") } else { format!("ssh {user}@{ip}") });
        self.job.add_log(&format!("{ip} \u{203a} {} \u{2026}", if self.telnet { "connecting with TELNET (unencrypted) - username only if the device asks".to_string() } else { format!("connecting as {user}") }));
        let session: Box<dyn CliSession> = if self.telnet {
            log::warn(&format!("{ip}: telnet to port 23 (SSH failed, telnet fallback allowed for this site)"));
            Box::new(TelnetSession::new(&ip, 23, 10000).map_err(CErr::Failed)?)
        } else {
            let ssh = app().ssh_path.clone().ok_or_else(|| CErr::Failed("OpenSSH client (ssh) not found".into()))?;
            let args = self.ssh_args(false);
            log::info(&format!("{ip}: \"{}\" {}", ssh.display(), args.join(" ")));
            #[cfg(windows)]
            let sess: Box<dyn CliSession> = Box::new(crate::conpty::ConPty::new(&ssh, &args, 1000, 60).map_err(CErr::Failed)?);
            #[cfg(not(windows))]
            let sess: Box<dyn CliSession> = Box::new(PtySession::new(&ssh, &args, &[], 1000, 60).map_err(CErr::Failed)?);
            sess
        };
        self.s = Some(session);

        let lw = Instant::now();
        self.login()?;
        let login_ms = lw.elapsed().as_millis();
        // prompts that settle the vendor whatever the list says
        if is_junos_prompt(&self.prompt) { self.vendor = "juniper".into(); }
        else if self.vendor == "juniper" { self.vendor.clear(); }
        // EXOS and Fabric Engine share the vendor name and MAC addresses: only a matching prompt keeps the guess
        if self.vendor == "extreme" && !is_exos_prompt(&self.prompt) || self.vendor == "voss" && !is_voss_prompt(&self.prompt) { self.vendor.clear(); }
        let mut hostname = prompt_host(&self.prompt);
        if hostname.is_empty() { hostname = ip.clone(); }
        self.item.lock().unwrap().insert("hostname".into(), json!(hostname));
        // "<name>" is Comware's user view - there is no "enable" (the user role decides what can be read)
        let comware = is_comware_prompt(&self.prompt);
        if comware { self.vendor = "comware".into(); }
        // no "enable" on Junos and EXOS either: what can be read depends on the account
        let no_enable = comware || self.vendor == "juniper" || self.vendor == "fortinet" || is_exos_prompt(&self.prompt);
        if self.prompt.trim_end().ends_with('>') && !no_enable { self.enable()?; }
        if guard::commands(&self.vendor).is_none() {
            self.status("detecting", "show version");
            self.vendor = self.detect()?;
        }
        // "cisco" is three systems: IOS / IOS-XE, NX-OS (other command names) and Small Business (another CLI altogether)
        let (mut os, mut version_out) = ("", None);
        if self.vendor == "cisco" {
            let v = self.run_cmd("show version", 60000)?;
            os = cisco_os(&v);
            if os == "smb" { self.vendor = "ciscosb".into(); } else { version_out = Some(v); }
        }
        let vendor = self.vendor.clone();
        if vendor == "extreme" || vendor == "voss" {
            if let Some(m) = EXOS.captures(self.prompt.trim()) { hostname = m[2].to_string(); }
            else { hostname = re!(r":\d+$").replace(&hostname, "").into_owned(); }
            self.host = hostname.clone();
            self.item.lock().unwrap().insert("hostname".into(), json!(hostname));
        }
        self.item.lock().unwrap().insert("vendor".into(), json!(vendor));
        self.job.add_log(&format!("{ip} {hostname} \u{203a} logged in {} ({vendor}, {} s){}",
            if self.telnet { format!("with telnet{}", if self.user_prompts > 0 { format!(" as {user}") } else { " (password only)".into() }) } else { format!("as {user}") },
            util::fmt_secs(login_ms), if self.legacy && !self.telnet { " using legacy SSH algorithms" } else { "" }));
        for c in guard::paging(&vendor) { self.run_cmd(c, 20000)?; }
        self.wait_for_slot(&hostname)?;

        let mut sb = format!(
            "#STPCOLLECT vendor={vendor}\n#STPCOLLECT hostname={hostname}\n#STPCOLLECT target={ip}\n#STPCOLLECT site={}\n#STPCOLLECT collected={}\n#STPCOLLECT tool=NETCOLLECT Desktop {} (read-only){}\n\n",
            self.job.site_name, util::now_s(), crate::VERSION, if self.telnet { "\n#STPCOLLECT via=telnet" } else { "" });
        // EXOS shows unsaved changes as "*" in the prompt
        if vendor == "extreme" { sb.insert_str(sb.len() - 1, &format!("#STPCOLLECT unsaved={}\n", if self.prompt.trim().starts_with('*') { "yes" } else { "no" })); }
        let mut failed: Option<String> = None;
        let list = if os == "nxos" { guard::NXOS_COMMANDS } else { guard::commands(&vendor).unwrap() };
        let mut todo: Vec<String> = list.iter().map(|x| x.to_string()).collect();
        let mut timing = String::new();
        let mut i = 0;
        while i < todo.len() {
            let c = todo[i].clone();
            self.status("collecting", &format!("{}/{}  {c}", i + 1, todo.len()));
            let cw = Instant::now();
            let who = format!("{ip} {hostname}");
            let sent = chrono::Local::now();
            let done = if c == "show version" { version_out.take() } else { None };   // already read to tell the system
            match done.map(Ok).unwrap_or_else(|| self.run_cmd(&c, 150000)) {
                Ok(o) => {
                    sb.push_str(&format!("{} {c}\n{o}\n", self.prompt.trim_end()));
                    // clock check: remember this PC's time half-way through the command, to compare with the device clock
                    if c == "show clock" || c == "show time" || c == "get system status" || c == "display clock" || c == "show system uptime" || c == "show switch" {
                        let mid = sent + chrono::Duration::milliseconds((cw.elapsed().as_millis() / 2) as i64);
                        sb.push_str(&format!("#STPCOLLECT pctime={}\n", mid.format("%Y-%m-%dT%H:%M:%S%:z")));
                    }
                    timing.push_str(&format!("{c}={}ms/{}b; ", cw.elapsed().as_millis(), o.chars().count()));
                    // ProVision: "show spanning-tree" only shows the CIST - add one command per configured MST instance (max 16)
                    if vendor == "aruba" && c == "show spanning-tree mst-config" {
                        let mut ids: Vec<u32> = vec![];
                        for m in re!(r"(?m)^\s*(\d{1,2})\s+\d[\d,\- ]*\s*$").captures_iter(&o) {
                            let id: u32 = m[1].parse().unwrap_or(0);
                            if (1..=64).contains(&id) && !ids.contains(&id) { ids.push(id); }
                        }
                        for id in ids.iter().take(16) { todo.insert(i + 1, format!("show spanning-tree instance {id}")); }
                    }
                    let len = o.chars().count();
                    self.job.add_log(&format!("{who} \u{203a} {c} \u{2026} done ({} s, {})", util::fmt_secs(cw.elapsed().as_millis()),
                        if len >= 1024 { format!("{} KB", len / 1024) } else { format!("{len} B") }));
                    // ProVision: the summary truncates names - ask for details (names, management IPs) of the ports that have neighbours
                    if vendor == "aruba" && c == "show lldp info remote-device" {
                        let mut ports: Vec<String> = vec![];
                        for m in re!(r"(?m)^\s*([A-Za-z]?\d+[\w/]*)\s+\|").captures_iter(&o) {
                            if !ports.contains(&m[1].to_string()) { ports.push(m[1].to_string()); }
                        }
                        for (k, ch) in ports.chunks(24).enumerate() { todo.insert(i + 1 + k, format!("show lldp info remote-device {}", ch.join(","))); }
                    }
                    // names from the switch's own output go into these commands: plain characters only, and the read-only guard
                    // is asked first (a refused command would end the collect)
                    let mut extra: Vec<String> = vec![];
                    // Junos: details (management address, port description) of the ports that have neighbours
                    if vendor == "juniper" && c == "show lldp neighbors" {
                        for m in re!(r"(?m)^((?:ge|xe|et|mge|me|em|fxp)-?\d[\d/:]*)(?:\.\d+)?\s").captures_iter(&o) { extra.push(format!("show lldp neighbors interface {}", &m[1])); }
                    }
                    // EXOS: every spanning-tree domain ("s0   0000   ..." / "s1 ...") with its ports
                    if vendor == "extreme" && c == "show stpd" {
                        for m in re!(r"(?m)^\s*([A-Za-z][A-Za-z0-9_\-]{0,31})\s+(?:\d{1,4}|\(none\)|none|-+)\s+[A-Z\-]{2,12}\s+\d+\b").captures_iter(&o) { extra.push(format!("show stpd {}", &m[1])); extra.push(format!("show stpd {} ports", &m[1])); }
                    }
                    let mut at = i + 1;
                    for e in extra.into_iter().take(128) { if guard::is_allowed(&e) && !todo.contains(&e) { todo.insert(at, e); at += 1; } }
                    // ProVision: counters (bytes, FCS, drops) per port that is up
                    if vendor == "aruba" && c == "show interfaces brief" {
                        let mut up: Vec<String> = vec![];
                        for m in re!(r"(?mi)^\s*([A-Za-z]?\d+[\w/]*)\s+\S+\s*\|\s*\S+\s+\S+\s+Up\b").captures_iter(&o) {
                            if !up.contains(&m[1].to_string()) { up.push(m[1].to_string()); }
                        }
                        for (k, ch) in up.chunks(24).enumerate() { todo.insert(i + 1 + k, format!("show interfaces {}", ch.join(","))); }
                    }
                }
                Err(CErr::Failed(e)) => {
                    self.job.add_log(&format!("{who} \u{203a} {c} \u{2026} FAILED: {e}"));
                    sb.push_str(&format!("{} {c}\n[collector: {e}]\n", self.prompt.trim_end()));
                    failed = Some(e);
                    break;
                }
                Err(e) => return Err(e),
            }
            i += 1;
        }
        log::info(&format!("{ip} timing: login={login_ms}ms; {timing}"));
        let text = self.scrub(&sb);
        let file = self.run_dir.join(format!("{}.txt", util::safe_name(&format!("{hostname}_{ip}"))));
        vault::write_text(&file, &text)?; // contains the running-config - sealed, see vault
        let fname = file.file_name().unwrap().to_string_lossy().to_string();
        self.item.lock().unwrap().insert("file".into(), json!(file.display().to_string()));
        // a scheduled run is imported from its files later - its texts are not kept in memory
        if !self.job.scheduled.load(std::sync::atomic::Ordering::SeqCst) {
            self.job.d.lock().unwrap().outputs.push(json!({ "ip": ip, "hostname": hostname, "file": fname, "text": text }));
        }
        // still at '>' after enable: the switch refused the privileged commands (running-config and others) - not a complete collect
        if failed.is_none() && self.prompt.trim_end().ends_with('>') && !is_comware_prompt(&self.prompt) && vendor != "fortinet" && vendor != "juniper" {
            failed = Some(if vendor == "extreme" { "this login is a user-level EXOS account ('>' prompt): the configuration is missing - use an administrator account" } else { "not in privileged mode - the enable password is wrong or missing, so the running-config and other output are missing" }.into());
        }
        match failed {
            Some(f) => {
                self.status("partial", &f);
                self.job.add_log(&format!("{ip} {hostname} \u{203a} PARTIAL - {f} - saved {fname}"));
            }
            None => {
                self.status("done", &format!("{vendor}, {} commands{}", todo.len(), if self.telnet { " (via telnet)" } else { "" }));
                self.job.add_log(&format!("{ip} {hostname} \u{203a} all {} commands done - saved {fname}", todo.len()));
            }
        }
        Ok(())
    }

    /// For an approved change (change.rs): SSH only (never telnet), log in, enable, paging off. Legacy algorithms are tried once if needed.
    pub(crate) fn open_ssh(&mut self) -> Result<(), String> {
        let mut key_replaced = false;
        for attempt in 0..3 {
            let ssh = app().ssh_path.clone().ok_or("OpenSSH client (ssh) not found")?;
            let args = self.ssh_args(false);
            log::info(&format!("{}: change session: \"{}\" {}", self.ip, ssh.display(), args.join(" ")));
            #[cfg(windows)]
            let sess: Box<dyn CliSession> = Box::new(crate::conpty::ConPty::new(&ssh, &args, 1000, 60)?);
            #[cfg(not(windows))]
            let sess: Box<dyn CliSession> = Box::new(PtySession::new(&ssh, &args, &[], 1000, 60)?);
            self.s = Some(sess);
            match self.login() {
                Ok(()) => break,
                Err(CErr::Legacy(m)) if attempt < 2 && !self.legacy => { self.s = None; self.legacy = true; self.job.add_log(&format!("{}: {m} - retrying with legacy SSH algorithms", self.ip)); }
                Err(CErr::KeyChanged(m)) if !key_replaced => { self.s = None; key_replaced = true; self.job.add_log(&format!("{}: {m} - the new key is accepted, connecting again", self.ip)); }
                Err(CErr::Legacy(m)) | Err(CErr::Failed(m)) | Err(CErr::Other(m)) | Err(CErr::KeyChanged(m)) => { self.s = None; return Err(m); }
                Err(CErr::Cancelled) => { self.s = None; return Err("cancelled".into()); }
            }
        }
        if is_comware_prompt(&self.prompt) {
            // Comware: user view "<name>" - what the session may do depends on the user role (network-admin / level-15)
            if !self.vendor.is_empty() && self.vendor != "comware" { return Err(format!("the switch answers with a Comware prompt ('{}') but is listed as {} - correct the vendor and collect again", self.prompt.trim(), self.vendor)); }
        } else {
            if self.vendor == "comware" { return Err(format!("not a Comware prompt ('{}') - is this the right switch?", self.prompt.trim())); }
            if self.prompt.trim_end().ends_with('>') { self.enable().map_err(cerr)?; }
            if !self.prompt.trim_end().ends_with('#') { return Err(format!("not in privileged mode (prompt '{}') - an enable password is needed", self.prompt.trim())); }
        }
        for c in guard::paging(&self.vendor) { self.run_cmd(c, 20000).map_err(cerr)?; }
        Ok(())
    }

    pub(crate) fn scrub(&self, t: &str) -> String {
        let mut t = t.to_string();
        if self.pw.chars().count() >= 3 { t = t.replace(&self.pw, "********"); }
        if self.enable_pw.chars().count() >= 3 { t = t.replace(&self.enable_pw, "********"); }
        t
    }

    pub(crate) fn login(&mut self) -> R<()> {
        let total = Instant::now();
        let mut quiet = Instant::now();
        let (mut handled, mut last_len, mut secrets, mut pokes) = (0usize, 0usize, 0, 0);
        self.user_prompts = 0;
        let mut authed = false;
        let (pw, user) = (self.pw.clone(), self.user.clone());
        loop {
            self.check_cancel()?;
            std::thread::sleep(Duration::from_millis(40));
            let len = self.s().len();
            if len != last_len { last_len = len; quiet = Instant::now(); }
            let fresh = vt::clean(&self.s().text_from(handled));
            let all = vt::clean(&self.s().text_from(0));

            if re!(r"(?i)no matching (key exchange|host key type|cipher|MAC)|Unable to negotiate").is_match(&fresh) {
                return Err(CErr::Legacy(first_line(&fresh, re!(r"(?i)no matching|Unable to negotiate"))));
            }
            if re!(r"(?im)^\s*(\S+: )?(Permission denied|Authentication failed|Access denied|Login incorrect|Received disconnect.*Too many authentication failures)").is_match(&fresh) {
                return Err(CErr::Failed("authentication failed - check username/password".into()));
            }
            if re!(r"(?i)REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed").is_match(&fresh) {
                // always accept a switch's new key (keys are regenerated with "crypto key generate rsa" and after upgrades)
                if forget_host_key(&self.ip) { return Err(CErr::KeyChanged("SSH host key changed".into())); }
                return Err(CErr::Failed(format!("host key changed - remove the old key with: ssh-keygen -R {} -f \"{}\"", self.ip, self.known_hosts)));
            }
            if re!(r"(?im)^\s*(ssh: )?(connect to host .*|Connection (timed out|refused|reset|closed).*|Connection to \S+ closed.*|Could not resolve.*|kex_exchange_identification.*|Bad SSH2.*|Bad key types.*|Bad protocol.*)$").is_match(&fresh) {
                return Err(CErr::Failed(first_line(&fresh, re!(r"(?i)Connection|Could not|No route|Network|kex_|Bad "))));
            }
            if re!(r"(?i)\(yes/no").is_match(&fresh) {
                return Err(CErr::Failed("unexpected host-key question".into()));
            }

            // FortiOS / FortiSwitchOS forces a new admin password on first login - never answered here
            // (Comware 7 does the same on the first login with a default password)
            if re!(r"(?i)forced to change your password|need to change your password|new password\s*:\s*$").is_match(&fresh) {
                return Err(CErr::Failed("the switch asks for a new admin password (first login) - log in once by hand and set it".into()));
            }
            let tail = vt::last_line(&fresh);
            if authed && is_shell_prompt(&tail) {
                return Err(CErr::Failed("this login opens a UNIX shell, not the switch CLI (Junos does this for root) - use a normal, preferably read-only, user".into()));
            }
            if re!(r"(?i)pass(word|code)[^:\n]*:\s*$").is_match(&tail) {
                if secrets >= 2 { return Err(CErr::Failed("authentication failed - password asked again".into())); }
                self.status("authenticating", "");
                self.s().send_secret(&pw)?;
                secrets += 1;
                authed = true;
                handled = self.s().len();
                continue;
            }
            if re!(r"(?i)(user ?name|login)\s*:\s*$").is_match(&tail) {
                // the username is only sent when the device asks for it (telnet often asks for the password only)
                self.user_prompts += 1;
                if self.user_prompts > 3 { return Err(CErr::Failed("username asked again - check the username".into())); }
                self.s().send_secret(&user)?;
                handled = self.s().len();
                continue;
            }
            // FortiSwitch pre-/post-login disclaimer (set pre-login-banner / post-login-banner enable)
            if re!(r"(?i)press 'a' to accept").is_match(&tail) {
                self.s().send_key('a')?;
                handled = self.s().len();
                authed = authed || secrets > 0;
                continue;
            }
            if re!(r"(?i)press any key|any key to continue").is_match(&fresh) {
                self.s().send_key(' ')?;
                handled = self.s().len();
                authed = true;
                continue;
            }
            if self.s().exited() {
                std::thread::sleep(Duration::from_millis(1200)); // let the pseudo console flush what ssh printed
                let tr = vt::clean(&self.s().text_from(0));
                let last = vt::last_line(&tr);
                let code = self.s().exit_code();
                let raw_len = self.s().len();
                let tail_t: String = { let c: Vec<char> = tr.chars().collect(); if c.len() > 3000 { c[c.len() - 3000..].iter().collect() } else { tr.clone() } };
                log::warn(&format!("{}: ssh exited with code {code} after {} ms. Raw bytes received: {raw_len}. Transcript:\n----\n{}\n----", self.ip, total.elapsed().as_millis(), self.scrub(&tail_t)));
                if self.telnet {
                    return Err(CErr::Failed(format!("telnet connection closed{}", if last.is_empty() { String::new() } else { format!(": {}", trunc(&last, 160)) })));
                }
                let diag = self.diagnose();
                let lrx = re!(r"(?i)no matching (key exchange|host key type|cipher|MAC)|Unable to negotiate");
                if lrx.is_match(&tr) || lrx.is_match(&diag) {
                    return Err(CErr::Legacy(trunc(if lrx.is_match(&diag) { &diag } else { &last }, 220)));
                }
                return Err(CErr::Failed(format!("ssh ended (exit {code}){}{}",
                    if last.is_empty() { ": no output".to_string() } else { format!(": {}", trunc(&last, 160)) },
                    if diag.is_empty() { String::new() } else { format!("  |  direct ssh test: {diag}") })));
            }
            if authed || total.elapsed().as_millis() > 8000 {
                let last_line = vt::last_line(&all);
                if quiet.elapsed().as_millis() > 500 && is_prompt(&last_line) && (authed || pokes > 0) {
                    // confirm: poke Enter and expect the same prompt again
                    let mark = self.s().len();
                    self.s().send_key('\r')?;
                    let w = Instant::now();
                    let mut again = String::new();
                    while w.elapsed().as_millis() < 4000 {
                        std::thread::sleep(Duration::from_millis(40));
                        again = vt::last_line(&vt::clean(&self.s().text_from(mark)));
                        if !again.is_empty() && is_prompt(&again) { break; }
                    }
                    if !again.is_empty() && is_prompt(&again) {
                        self.prompt = again.clone();
                        self.host = prompt_host(&again);
                        self.status("logged in", &again);
                        return Ok(());
                    }
                    handled = mark;
                    pokes += 1;
                } else if quiet.elapsed().as_millis() > 2500 && pokes < 4 && authed {
                    self.s().send_key('\r')?;
                    pokes += 1;
                    quiet = Instant::now();
                }
            }
            if total.elapsed().as_millis() > 45000 {
                let l = vt::last_line(&all);
                return Err(CErr::Failed(format!("no CLI prompt within 45 s{}", if l.is_empty() { String::new() } else { format!(" (last: {})", trunc(&l, 80)) })));
            }
        }
    }

    /// Run ssh once more without the pseudo console, in batch mode (no password, cannot log in),
    /// only to capture ssh's own error text for the log.
    fn diagnose(&self) -> String {
        let Some(ssh) = app().ssh_path.clone() else { return String::new() };
        let child = crate::sys::hidden(&ssh).args(self.ssh_args(true))
            .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::piped()).spawn();
        let mut child = match child { Ok(c) => c, Err(e) => return format!("could not run: {e}") };
        let mut err = child.stderr.take().unwrap();
        let reader = std::thread::spawn(move || { let mut s = String::new(); let _ = std::io::Read::read_to_string(&mut err, &mut s); s });
        let w = Instant::now();
        let code = loop {
            match child.try_wait() {
                Ok(Some(st)) => break st.code().map(|c| c.to_string()).unwrap_or_else(|| "?".into()),
                _ if w.elapsed() > Duration::from_secs(20) => { let _ = child.kill(); let _ = child.wait(); break "killed".into(); }
                _ => std::thread::sleep(Duration::from_millis(100)),
            }
        };
        let e2 = reader.join().unwrap_or_default().trim().to_string();
        log::warn(&format!("{}: direct ssh test (BatchMode, exit {code}): {e2}", self.ip));
        let lines: Vec<&str> = e2.split('\n').map(str::trim).filter(|l| !l.is_empty()).collect();
        if lines.is_empty() { "no message".into() } else { trunc(&lines[lines.len().saturating_sub(2)..].join(" / "), 220) }
    }

    pub(crate) fn enable(&mut self) -> R<()> {
        self.status("enable", "");
        let start = self.s().len();
        self.s().send_command("enable")?;
        let w = Instant::now();
        let (mut secrets, mut handled) = (0, start);
        let secret = if self.enable_pw.is_empty() { self.pw.clone() } else { self.enable_pw.clone() };
        let user = self.user.clone();
        while w.elapsed().as_millis() < 15000 {
            self.check_cancel()?;
            std::thread::sleep(Duration::from_millis(150));
            let tail = vt::last_line(&vt::clean(&self.s().text_from(handled)));
            if re!(r"(?i)pass(word|code)[^:\n]*:\s*$").is_match(&tail) {
                secrets += 1;
                if secrets > 1 { break; }
                self.s().send_secret(&secret)?;
                handled = self.s().len();
                continue;
            }
            if re!(r"(?i)(user ?name|login)\s*:\s*$").is_match(&tail) { self.s().send_secret(&user)?; handled = self.s().len(); continue; }
            if is_prompt(&tail) && tail.ends_with('#') { self.prompt = tail; return Ok(()); }
            if is_prompt(&tail) && tail.ends_with('>') && w.elapsed().as_millis() > 3000 { break; }
        }
        self.job.add_log(&format!("{}: enable did not reach privileged mode - continuing at '>' (some output may be missing)", self.ip));
        let t2 = vt::last_line(&vt::clean(&self.s().text_from(start)));
        if is_prompt(&t2) { self.prompt = t2; }
        Ok(())
    }

    fn detect(&mut self) -> R<String> {
        if is_comware_prompt(&self.prompt) { return Ok("comware".into()); }
        if is_voss_prompt(&self.prompt) {
            let o = self.run_cmd("show sys-info", 40000)?.to_lowercase();
            if re!(r"\bvsp\b|vsp-|voss|fabric ?engine|extreme networks").is_match(&o) { return Ok("voss".into()); }
        }
        let raw = self.run_cmd("show version", 40000)?;
        let o = raw.to_lowercase();
        if re!(r"extremexos|\bexos\b|switch engine").is_match(&o) { return Ok("extreme".into()); }
        if cisco_os(&raw) == "smb" { return Ok("ciscosb".into()); }
        // Comware has no "show": "% Unrecognized command found at '^' position."
        if re!(r"comware|\bh3c\b|unrecognized command found at").is_match(&o) {
            let d = self.run_cmd("display version", 40000)?.to_lowercase();
            if d.contains("comware") { return Ok("comware".into()); }
        }
        if re!(r"arubaos-cx|aos-cx|\b(pl|fl|ll|gl|xl|tl|dl|ml|rl)\.10\.").is_match(&o) { return Ok("arubacx".into()); }
        if o.contains("cisco") { return Ok("cisco".into()); }
        if re!(r"image stamp|procurve|\b(wc|kb|ya|yb|wb|ra|ka|yc)\.1\d\.").is_match(&o) { return Ok("aruba".into()); }
        if re!(r"fortiswitch|unknown action|command parse error|command fail").is_match(&o) { return Ok("fortinet".into()); }
        let st = self.run_cmd("get system status", 30000)?.to_lowercase();
        if st.contains("forti") { return Ok("fortinet".into()); }
        Ok("cisco".into())
    }

    pub(crate) fn run_cmd(&mut self, cmd: &str, timeout_ms: u128) -> R<String> {
        self.check_cancel()?;
        let start = self.s().len();
        self.s().send_command(cmd).map_err(CErr::Failed)?; // read-only guard is enforced inside
        let p = prompt_key(&self.prompt);
        let mut pager_from = start;
        let mut w = Instant::now();
        let mut seen: Option<usize> = None;
        let more = re!(r"(?i)-+ ?more ?-+|<-+ more -+>|press any key|press <space> to continue");
        loop {
            self.check_cancel()?;
            std::thread::sleep(Duration::from_millis(25));
            let now_len = self.s().len();
            if seen == Some(now_len) {
                if self.s().exited() { return Err(CErr::Failed(format!("connection closed during '{cmd}'"))); }
                if w.elapsed().as_millis() > timeout_ms { return Err(CErr::Failed(format!("timeout waiting for '{cmd}'"))); }
                continue;
            }
            seen = Some(now_len);
            let tail_raw = self.s().text_from(start.max(now_len.saturating_sub(400)));
            let tail_clean = vt::last_line(&vt::clean(&tail_raw));
            let maybe_done = prompt_key(&tail_clean) == p || more.is_match(&tail_clean);
            if !maybe_done {
                if w.elapsed().as_millis() > timeout_ms { return Err(CErr::Failed(format!("timeout waiting for '{cmd}'"))); }
                continue;
            }
            // the pager is answered from the newest page alone: cleaning everything received so far for each page made a
            // long configuration on a switch without "paging off" (FortiSwitch, EXOS) slower with every page
            if more.is_match(&vt::last_line(&vt::clean(&self.s().text_from(pager_from)))) {
                self.s().send_key(' ')?;
                pager_from = self.s().len();
                w = Instant::now();
                continue;
            }
            let t = vt::clean(&self.s().text_from(start));
            let lines: Vec<&str> = t.split('\n').map(str::trim_end).collect();
            let last_idx = lines.iter().rposition(|l| !l.trim().is_empty());
            if let Some(li) = last_idx {
                if li > 0 && prompt_key(lines[li]) == p {
                    let body = lines[1..li].join("\n");
                    return Ok(format!("{}\n", vt::strip_pager(&body).trim_end_matches('\n')));
                }
            }
            if self.s().exited() { return Err(CErr::Failed(format!("connection closed during '{cmd}'"))); }
            if w.elapsed().as_millis() > timeout_ms { return Err(CErr::Failed(format!("timeout waiting for '{cmd}'"))); }
        }
    }
}

/// FortiSwitch management mode from "get system global" ("switch-mgmt-mode : fortilink") or the config
/// ("set switch-mgmt-mode local"). "fortilink" = managed by a FortiGate: its configuration comes from the FortiGate.
pub(crate) fn forti_flan_up(text: &str) -> bool { re!(r"(?i)FLAN_MGR_STATE_READY").is_match(text) }

pub(crate) fn forti_mgmt_mode(text: &str) -> Option<String> {
    re!(r"(?mi)^\s*(?:set\s+)?switch-mgmt-mode\s*:?\s*([a-z\-]+)").captures(text).map(|m| m[1].to_lowercase())
}

/// A change may only be sent to a FortiSwitch that says it is standalone (switch-mgmt-mode local). A switch managed
/// by a FortiGate (FortiLink) gets its configuration from the FortiGate, which would overwrite a change made here.
pub(crate) fn forti_change_allowed(c: &mut Collector) -> Result<(), String> {
    let g = c.run_cmd("get system global", 60000).map_err(cerr)?;
    match forti_mgmt_mode(&g).as_deref() {
        Some("local") => {
            // standalone by its setting - but a live FortiLink / FortiLAN cloud connection still means a manager
            let f = c.run_cmd("get system flan-cloud-mgr connection-info", 60000).unwrap_or_default();
            if forti_flan_up(&f) { return Err("FortiSwitch has a live FortiLink / FortiLAN Cloud management connection - make the change there, nothing was changed".into()); }
            Ok(())
        }
        Some(m) => Err(format!("FortiSwitch is managed by a FortiGate (switch-mgmt-mode {m}) - make the change on the FortiGate, nothing was changed")),
        None => Err("could not read switch-mgmt-mode from 'get system global' - not changing a FortiSwitch that may be managed by a FortiGate".into()),
    }
}

pub struct Login {
    pub user: String,
    pub pw: String,
    pub enable: String,
    pub legacy: bool,
    pub parallel: usize,
    pub site_key: String,
    pub telnet: bool,
}

fn new_run_dir(job: &Job) -> Result<PathBuf, String> {
    let d = app().data_dir.join("collected").join(util::safe_name(&job.site_name)).join(chrono::Local::now().format("%Y-%m-%d_%H%M%S").to_string());
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    job.d.lock().unwrap().result_file = d.display().to_string();
    Ok(d)
}

pub fn run_job(job: &Arc<Job>, hosts: Vec<Arc<Mutex<Obj>>>, l: &Login) -> Result<(), String> {
    let run_dir = new_run_dir(job)?;
    job.d.lock().unwrap().total = hosts.len() as i64;
    *job.gate.lock().unwrap() = Some(Arc::new(Gate::new(l.parallel.max(1))));
    job.add_log(&format!("Collecting from {} switch(es): all log in at once, commands run on {} at a time. Output: {}", hosts.len(), l.parallel, run_dir.display()));
    jobs::parallel(&hosts, l.parallel.max(MAX_LOGINS), |h| collect_one(job, h, l, &run_dir), job);
    write_summary(job, &run_dir);
    Ok(())
}

/// per-switch login > login typed for this run > saved default login of the site
pub(crate) fn resolve_login(ip: &str, l: &Login) -> (String, String, String) {
    let (mut u, mut p, mut e) = (l.user.clone(), l.pw.clone(), l.enable.clone());
    match creds::get(ip) {
        Some((hu, hp, he)) if !hp.is_empty() => { u = hu; p = hp; e = he; }
        _ => {
            if p.is_empty() {
                if let Some((hu, hp, he)) = creds::get(&l.site_key) { u = hu; p = hp; e = he; }
            }
        }
    }
    (u, p, e)
}

fn collect_one(job: &Arc<Job>, h: &Arc<Mutex<Obj>>, l: &Login, run_dir: &Path) {
    let ip = util::s(&h.lock().unwrap(), "ip");
    let (u, p, e) = resolve_login(&ip, l);
    if u.is_empty() || p.is_empty() {
        job.set(h, "failed", "no login - enter one on the Collect tab or set a login for this switch");
        job.inc_done();
        return;
    }
    let vendor = { let x = util::s(&h.lock().unwrap(), "vendor"); if x == "unknown" { String::new() } else { x } };
    let mut c = Collector {
        job: job.clone(), item: h.clone(), ip, user: u, pw: p, enable_pw: e, run_dir: run_dir.to_path_buf(),
        known_hosts: known_hosts_path(), vendor, prompt: String::new(), legacy: l.legacy, telnet: false,
        telnet_fallback: l.telnet, user_prompts: 0, gated: None, s: None, host: String::new(),
    };
    c.run();
    job.inc_done();
}

/// Scan & collect: switches are collected while the scan is still running - each one as soon as it
/// has been found and identified. The job ends when the scan has finished and every switch is done.
pub fn run_streaming(job: &Arc<Job>, scan_job: &Arc<Job>, queue: Receiver<Arc<Mutex<Obj>>>, l: &Login) -> Result<(), String> {
    let run_dir = new_run_dir(job)?;
    *job.gate.lock().unwrap() = Some(Arc::new(Gate::new(l.parallel.max(1))));
    job.add_log(&format!("Scan & collect: each switch logs in as soon as the scan finds it, commands run on {} at a time. Output: {}", l.parallel, run_dir.display()));
    // cancelling the collection also stops the scan
    {
        let (job, scan_job) = (job.clone(), scan_job.clone());
        std::thread::spawn(move || {
            while scan_job.state() == "running" {
                if job.cancelled() { scan_job.cancel.store(true, std::sync::atomic::Ordering::SeqCst); }
                std::thread::sleep(Duration::from_millis(300));
            }
        });
    }
    std::thread::scope(|sc| {
        for _ in 0..l.parallel.max(MAX_LOGINS) {
            let q = queue.clone();
            let rd = &run_dir;
            let r = std::thread::Builder::new().stack_size(jobs::STACK).spawn_scoped(sc, move || {
                for h in q.iter() {
                    if job.cancelled() { job.set(&h, "cancelled", ""); job.inc_done(); continue; }
                    if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| collect_one(job, &h, l, rd))).is_err() {
                        log::error("collect worker panicked");
                    }
                }
            });
            if let Err(e) = r { log::error(&format!("could not start a collect thread: {e}")); break; }
        }
    });
    write_summary(job, &run_dir);
    Ok(())
}

fn write_summary(job: &Job, run_dir: &Path) {
    let items = job.items_copy();
    let mut sb = String::from("ip,hostname,vendor,status,message,file\r\n");
    for h in &items {
        sb.push_str(&["ip", "hostname", "vendor", "status", "msg", "file"].iter().map(|k| util::csv(&util::s(h, k))).collect::<Vec<_>>().join(","));
        sb.push_str("\r\n");
    }
    let _ = vault::write_text(&run_dir.join("_summary.csv"), &sb);
    let ok = items.iter().filter(|i| util::s(i, "status") == "done").count();
    job.add_log(&format!("Finished: {ok} ok, {} not ok.", items.len() - ok));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn forti_mode() {
        assert_eq!(forti_mgmt_mode("admintimeout        : 5\nswitch-mgmt-mode    : fortilink\ntimezone : 28").as_deref(), Some("fortilink"));
        assert_eq!(forti_mgmt_mode("config system global\n    set hostname \"FS1\"\n    set switch-mgmt-mode local\nend").as_deref(), Some("local"));
        assert_eq!(forti_mgmt_mode("command parse error before 'global'"), None);
    }
    #[test]
    fn comware_prompts() {
        assert!(is_prompt("<H3C-S5560X>"));
        assert!(is_prompt("<HPE-5940-CORE>"));
        assert!(!is_prompt("[OK]"));
        assert!(!is_prompt("<-- More -->"));
        assert_eq!(prompt_host("<SW-5940-1>"), "SW-5940-1");
        assert_eq!(prompt_host("[SW-5940-1]"), "SW-5940-1");
        assert_eq!(prompt_host("SW1(config-if)#"), "SW1");
        let r = prompt_rx(&regex::escape("SW-5940-1"), true);
        for p in ["<SW-5940-1>", "[SW-5940-1]", "[SW-5940-1-vlan10]", "[SW-5940-1-Ten-GigabitEthernet1/0/49]", "SW-5940-1#", "SW-5940-1(config)#"] { assert!(r.is_match(p), "{p}"); }
        for p in ["<SW-5940-2>", "[SW-5940-2]", "SW-5940-2#"] { assert!(!r.is_match(p), "{p}"); }
        assert!(in_config("[SW1-vlan10]") && in_config("SW1(config)#") && !in_config("<SW1>") && !in_config("SW1#"));
        assert_eq!(end_cmd("comware"), "return");
    }
    #[test]
    fn new_vendor_prompts() {
        assert!(is_prompt("admin@EX3400-1>") && is_junos_prompt("admin@EX3400-1> "));
        assert_eq!(prompt_host("admin@EX3400-1>"), "EX3400-1");
        assert!(!is_junos_prompt("admin@EX3400-1#"), "Junos configuration mode is not accepted");
        for p in ["root@EX1:RE:0%", "root@EX1%", "root@:~ #", "root@EX1:~ #", "%"] { assert!(is_shell_prompt(p), "{p}"); }
        for p in ["SW1#", "admin@EX1>", "FS-1 #", "X450.1 #", "root@EX1>"] { assert!(!is_shell_prompt(p), "{p}"); }
        for p in ["X450G2-48p.1 #", "* X450G2-48p.12 #", "Slot-1 STACK.3 #", "* Slot-1 STACK.3 >"] { assert!(is_prompt(p) && is_exos_prompt(p), "{p}"); }
        assert_eq!(prompt_key("X450.1 #"), prompt_key("* X450.27 # "));
        assert_ne!(prompt_key("X450.1 #"), prompt_key("X460.1 #"));
        assert_ne!(prompt_key("SW1#"), prompt_key("SW2#"));
        assert!(is_prompt("VSP-8284:1>") && is_voss_prompt("VSP-8284:1#") && !is_voss_prompt("SW1#"));
        assert_eq!(cisco_os("Cisco Nexus Operating System (NX-OS) Software"), "nxos");
        assert_eq!(cisco_os("Active-image: flash://system/images/image1.bin\n  Version: 3.1.0.57"), "smb");
        assert_eq!(cisco_os("SW version    1.4.8.6 ( date  02-Jul-2017 time  17:22:14 )"), "smb");
        assert_eq!(cisco_os("Cisco IOS Software\nSwitch Ports Model   SW Version   SW Image\n*    1 28 WS-C2960X  15.2(4)E7"), "");
    }
    #[test]
    fn fortiswitch_prompt() {
        assert!(is_prompt("S248DF3X15000001 # "));
        assert!(is_prompt("FS-ACC-01 #"));
    }
}
