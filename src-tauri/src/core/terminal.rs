//! Interactive SSH (double-click on a switch): SecureCRT if installed, otherwise OpenSSH in a console window.
use std::path::PathBuf;

use base64::{engine::general_purpose::STANDARD as B64, Engine};

use crate::{app, creds, log, util};

pub fn find_securecrt() -> Option<PathBuf> {
    let mut roots = vec![];
    for v in ["ProgramFiles", "ProgramFiles(x86)"] { if let Some(p) = std::env::var_os(v) { roots.push(PathBuf::from(p)); } }
    roots.push(PathBuf::from(r"C:\Program Files"));
    roots.into_iter().map(|r| r.join(r"VanDyke Software\SecureCRT\SecureCRT.exe")).find(|f| cfg!(windows) && f.is_file())
}

/// Windows command-line quoting (backslashes before a quote are doubled, the quote escaped).
pub fn q(a: &str) -> String {
    let mut sb = String::from("\"");
    let mut bs = 0;
    for c in a.chars() {
        if c == '\\' { bs += 1; continue; }
        if c == '"' { sb.push_str(&"\\".repeat(bs * 2 + 1)); sb.push('"'); bs = 0; continue; }
        if bs > 0 { sb.push_str(&"\\".repeat(bs)); bs = 0; }
        sb.push(c);
    }
    sb.push_str(&"\\".repeat(bs * 2));
    sb.push('"');
    sb
}

/// Same order as collecting: the device's own login, otherwise the default login. (user, password, which)
pub fn login_for(ip: &str, site_key: &str) -> (String, String, String) {
    let (mut user, mut pw, mut which) = (String::new(), String::new(), "none".to_string());
    if let Some((hu, hp, _)) = creds::get(ip) { user = hu; pw = hp; which = "own".into(); }
    if pw.is_empty() {
        if let Some((hu, hp, _)) = creds::get(site_key) {
            if which == "own" && !user.is_empty() && hu != user { which = "own-user".into(); pw = String::new(); } // own username without a saved password: ask for it
            else { if user.is_empty() { user = hu; } pw = hp; which = if which == "own" { "own+default-password".into() } else { "default".into() }; }
        }
    }
    (user, pw, which)
}

/// returns (client, which login, user)
pub fn open(ip: &str, client: &str, site_key: &str) -> Result<(String, String, String), String> {
    if !util::is_host(ip) { return Err("invalid address".into()); }
    let site_key = if !site_key.is_empty() && !regex::Regex::new(r"^site-[A-Za-z0-9\-]+$").unwrap().is_match(site_key) { "" } else { site_key };
    let (user, pw, which) = login_for(ip, site_key);
    let crt = find_securecrt();
    if client == "securecrt" && crt.is_none() { return Err("SecureCRT was not found".into()); }
    #[cfg(windows)]
    use std::os::windows::process::CommandExt;
    if let Some(crt) = crt.filter(|_| client == "securecrt" || client == "auto" || client.is_empty()) {
        let mut a = String::from("/T /SSH2 /ACCEPTHOSTKEYS ");
        if !user.is_empty() { a.push_str(&format!("/L {} ", q(&user))); }
        if !pw.is_empty() { a.push_str(&format!("/PASSWORD {} /AUTH password,keyboard-interactive ", q(&pw))); }
        a.push_str(ip);
        let mut c = std::process::Command::new(crt);
        #[cfg(windows)]
        c.raw_arg(a);
        #[cfg(not(windows))]
        c.args(a.split(' '));
        c.spawn().map_err(|e| e.to_string())?;
        log::info(&format!("SSH session opened in SecureCRT to {ip} as {}", if user.is_empty() { "(ask)" } else { &user }));
        return Ok(("SecureCRT".into(), which, user));
    }
    let ssh = app().ssh_path.clone().ok_or("OpenSSH client not found")?;
    accept_changed_key(&ssh, ip, &user);
    let mut args: Vec<String> = vec!["-F".into(), "none".into(), "-o".into(), "StrictHostKeyChecking=accept-new".into(), "-o".into(),
        crate::collector::known_hosts_arg(&crate::collector::known_hosts_path()), "-o".into(), "HashKnownHosts=yes".into(), "-o".into(),
        format!("NumberOfPasswordPrompts={}", if pw.is_empty() { 3 } else { 1 }), "-o".into(), "ConnectTimeout=5".into()];
    args.extend(crate::collector::legacy_args());
    if !user.is_empty() { args.push("-l".into()); args.push(user.clone()); }
    args.push(ip.into());
    let mut c = std::process::Command::new(&ssh);
    c.args(&args);
    if !pw.is_empty() {
        // the password reaches ssh through SSH_ASKPASS: this program started in askpass mode decrypts it (DPAPI, current user)
        let blob = crate::dpapi::protect(pw.as_bytes(), creds::ASKPASS_ENTROPY)?;
        c.env("SSH_ASKPASS", &app().exe).env("SSH_ASKPASS_REQUIRE", "force").env("DISPLAY", "localhost:0").env("STP_ASKPASS", B64.encode(blob));
    }
    #[cfg(windows)]
    c.creation_flags(0x0000_0010); // CREATE_NEW_CONSOLE
    #[cfg(not(windows))]
    return Err("Opening an SSH console is only available on Windows".into());
    #[allow(unreachable_code)]
    {
        c.spawn().map_err(|e| e.to_string())?;
        log::info(&format!("SSH session opened in a console window to {ip} as {}", if user.is_empty() { "(ask)" } else { &user }));
        Ok(("OpenSSH".into(), which, user))
    }
}

/// A switch that got a new SSH key (e.g. after "crypto key generate rsa") would be refused by the console window.
/// A short batch-mode probe (no password, nothing is run) shows whether the saved key still matches; if not, the
/// old key is removed so the console accepts the new one.
fn accept_changed_key(ssh: &std::path::Path, ip: &str, user: &str) {
    let mut a: Vec<String> = vec!["-F".into(), "none".into(), "-o".into(), "StrictHostKeyChecking=accept-new".into(), "-o".into(),
        crate::collector::known_hosts_arg(&crate::collector::known_hosts_path()), "-o".into(), "BatchMode=yes".into(), "-o".into(), "PubkeyAuthentication=no".into(), "-o".into(), "GSSAPIAuthentication=no".into(),
        "-o".into(), "PreferredAuthentications=none".into(), "-o".into(), "ConnectTimeout=4".into()];
    a.extend(crate::collector::legacy_args());
    if !user.is_empty() { a.push("-l".into()); a.push(user.to_string()); }
    a.push(ip.into()); // cannot log in (no password, no keys): only the host key is checked
    let Ok(o) = crate::sys::hidden(ssh).args(&a).stdin(std::process::Stdio::null()).output() else { return };
    let err = String::from_utf8_lossy(&o.stderr);
    if regex::Regex::new(r"(?i)REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed").unwrap().is_match(&err) {
        crate::collector::forget_host_key(ip);
    }
}

/// askpass mode: ssh starts this program with SSH_ASKPASS; print the password and exit.
/// Returns Some(exit code) when the program was started for that.
pub fn askpass_main() -> Option<i32> {
    let blob = std::env::var("STP_ASKPASS").ok().filter(|b| !b.is_empty())?;
    if std::env::var_os("SSH_ASKPASS_REQUIRE").is_none() { return None; }
    let prompt = std::env::args().skip(1).collect::<Vec<_>>().join(" ");
    if prompt.to_lowercase().contains("yes/no") { println!("no"); return Some(0); }
    match B64.decode(blob).ok().and_then(|b| crate::dpapi::unprotect(&b, creds::ASKPASS_ENTROPY).ok()).and_then(|p| String::from_utf8(p).ok()) {
        Some(p) => { println!("{p}"); Some(0) }
        None => Some(1),
    }
}
