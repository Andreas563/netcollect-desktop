//! Platform helpers: folders, ssh discovery, ICMP ping, ARP, autostart, opening folders.
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

pub fn home_dir() -> PathBuf {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."))
}
pub fn local_appdata_dir() -> PathBuf {
    if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|| home_dir().join("AppData").join("Local"))
    } else {
        std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).unwrap_or_else(|| home_dir().join(".local").join("share"))
    }
}
pub fn user_name() -> String {
    std::env::var(if cfg!(windows) { "USERNAME" } else { "USER" }).unwrap_or_default()
}
pub fn machine_name() -> String {
    std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_default()
}

/// a command that never flashes a console window
pub fn hidden(exe: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(exe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}

pub fn find_ssh() -> Option<PathBuf> {
    let mut cands: Vec<PathBuf> = vec![];
    let exe = if cfg!(windows) { "ssh.exe" } else { "ssh" };
    if cfg!(windows) {
        let win = std::env::var("WINDIR").unwrap_or_else(|_| r"C:\Windows".into());
        cands.push(Path::new(&win).join(r"Sysnative\OpenSSH\ssh.exe"));
        cands.push(Path::new(&win).join(r"System32\OpenSSH\ssh.exe"));
    }
    if let Some(p) = std::env::var_os("PATH") {
        for d in std::env::split_paths(&p) {
            if !d.as_os_str().is_empty() { cands.push(d.join(exe)); }
        }
    }
    cands.into_iter().find(|c| c.is_file())
}

fn ssh_output(args: &[&str]) -> Option<String> {
    let ssh = crate::app().ssh_path.clone()?;
    let o = hidden(ssh).args(args).stdin(std::process::Stdio::null()).output().ok()?;
    Some(format!("{}{}", String::from_utf8_lossy(&o.stderr), String::from_utf8_lossy(&o.stdout)))
}
pub fn read_ssh_version() -> String {
    ssh_output(&["-V"]).map(|s| s.trim().to_string()).unwrap_or_default()
}
pub fn ssh_query(what: &str) -> Vec<String> {
    ssh_output(&["-Q", what])
        .map(|s| s.lines().map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect())
        .unwrap_or_default()
}

pub fn conpty_supported() -> bool {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
        let k: Vec<u16> = "kernel32.dll\0".encode_utf16().collect();
        let h = GetModuleHandleW(k.as_ptr());
        if h.is_null() { return false; }
        GetProcAddress(h, b"CreatePseudoConsole\0".as_ptr()).is_some()
    }
    #[cfg(not(windows))]
    true
}

pub fn open_folder(dir: &Path) {
    #[cfg(windows)]
    let r = Command::new("explorer.exe").arg(dir).spawn();
    #[cfg(target_os = "macos")]
    let r = Command::new("open").arg(dir).spawn();
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let r = Command::new("xdg-open").arg(dir).spawn();
    if let Err(e) = r { crate::log::warn(&format!("open folder: {e}")); }
}

// ------------------------------------------------------------------ ICMP echo
pub struct PingReply {
    pub ok: bool,
    pub ms: i64,
    pub ttl: i32,
    pub status: String,
}

#[cfg(windows)]
pub fn ping(ip: &str, timeout_ms: u32, size: usize) -> PingReply {
    use windows_sys::Win32::NetworkManagement::IpHelper::{IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY, IP_OPTION_INFORMATION};
    let fail = |s: &str| PingReply { ok: false, ms: -1, ttl: -1, status: s.to_string() };
    let Ok(addr) = ip.parse::<std::net::Ipv4Addr>() else { return fail("BadDestination") };
    let dest = u32::from_ne_bytes(addr.octets());
    let data: Vec<u8> = (0..size).map(|i| b'a' + (i % 23) as u8).collect();
    let mut reply = vec![0u8; std::mem::size_of::<ICMP_ECHO_REPLY>() + size + 64];
    unsafe {
        let h = IcmpCreateFile();
        if h.is_null() || h as isize == -1 { return fail("Error"); }
        let opts = IP_OPTION_INFORMATION { Ttl: 128, Tos: 0, Flags: 2 /* don't fragment */, OptionsSize: 0, OptionsData: std::ptr::null_mut() };
        let n = IcmpSendEcho(h, dest, data.as_ptr() as _, size as u16, &opts, reply.as_mut_ptr() as _, reply.len() as u32, timeout_ms);
        let err = windows_sys::Win32::Foundation::GetLastError();
        IcmpCloseHandle(h);
        if n == 0 { return fail(&ip_status(err)); }
        let r = &*(reply.as_ptr() as *const ICMP_ECHO_REPLY);
        if r.Status == 0 {
            PingReply { ok: true, ms: r.RoundTripTime as i64, ttl: r.Options.Ttl as i32, status: "Success".into() }
        } else {
            fail(&ip_status(r.Status))
        }
    }
}
#[cfg(windows)]
fn ip_status(code: u32) -> String {
    match code {
        11002 => "DestinationNetworkUnreachable",
        11003 => "DestinationHostUnreachable",
        11004 => "DestinationProtocolUnreachable",
        11005 => "DestinationPortUnreachable",
        11009 => "PacketTooBig",
        11010 => "TimedOut",
        11013 => "TtlExpired",
        11014 => "TtlReassemblyTimeExceeded",
        11018 => "BadDestination",
        _ => return format!("Error {code}"),
    }
    .into()
}

#[cfg(not(windows))]
pub fn ping(ip: &str, timeout_ms: u32, size: usize) -> PingReply {
    let fail = |s: &str| PingReply { ok: false, ms: -1, ttl: -1, status: s.to_string() };
    if !crate::util::is_ipv4(ip) { return fail("BadDestination"); }
    let secs = (timeout_ms as f64 / 1000.0).ceil().max(1.0).to_string();
    let Ok(o) = hidden("ping").args(["-n", "-c", "1", "-W", &secs, "-s", &size.to_string(), ip]).output() else { return fail("Error") };
    let t = String::from_utf8_lossy(&o.stdout);
    let rx = regex::Regex::new(r"ttl=(\d+).*time[=<]([\d.]+)").unwrap();
    match rx.captures(&t) {
        Some(c) if o.status.success() => PingReply { ok: true, ms: c[2].parse::<f64>().unwrap_or(0.0).round() as i64, ttl: c[1].parse().unwrap_or(-1), status: "Success".into() },
        _ => fail("TimedOut"),
    }
}

/// IP -> MAC (upper case, colons) from `arp -a`
pub fn arp_table() -> std::collections::HashMap<String, String> {
    let mut r = std::collections::HashMap::new();
    let args: &[&str] = if cfg!(windows) { &["-a"] } else { &["-an"] };
    if let Ok(o) = hidden("arp").args(args).output() {
        let t = String::from_utf8_lossy(&o.stdout);
        let rx = regex::Regex::new(r"(\d+\.\d+\.\d+\.\d+)\)?\s+(?:at\s+)?([0-9a-fA-F]{2}(?:[-:][0-9a-fA-F]{2}){5})").unwrap();
        for c in rx.captures_iter(&t) {
            r.insert(c[1].to_string(), c[2].replace('-', ":").to_uppercase());
        }
    }
    r
}

/// reverse DNS with a time limit
pub fn reverse_dns(ip: &str, ms: u64) -> String {
    let Ok(addr) = ip.parse::<std::net::IpAddr>() else { return String::new() };
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || { let _ = tx.send(dns_lookup::lookup_addr(&addr).unwrap_or_default()); });
    match rx.recv_timeout(Duration::from_millis(ms)) {
        Ok(h) if h != ip => h,
        _ => String::new(),
    }
}

// ------------------------------------------------------------------ start with Windows
pub const RUN_VALUE: &str = "NETCOLLECT Desktop";
#[cfg(windows)]
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

pub fn get_autostart() -> bool {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        RegKey::predef(HKEY_CURRENT_USER).open_subkey(RUN_KEY).and_then(|k| k.get_value::<String, _>(RUN_VALUE)).is_ok()
    }
    #[cfg(not(windows))]
    false
}
pub fn set_autostart(on: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let (k, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(RUN_KEY).map_err(|e| e.to_string())?;
        if on {
            k.set_value(RUN_VALUE, &format!("\"{}\" --background", crate::app().exe.display())).map_err(|e| e.to_string())?;
        } else if k.get_value::<String, _>(RUN_VALUE).is_ok() {
            k.delete_value(RUN_VALUE).map_err(|e| e.to_string())?;
        }
    }
    #[cfg(not(windows))]
    if on { return Err("start at login is only available on Windows".into()); }
    crate::log::info(&format!("start with Windows: {on}"));
    Ok(())
}

// ------------------------------------------------------------------ first start: copy the data of NETCOLLECT 3.x
/// On the very first start the project, saved logins (vault), stored configs and collected output of
/// NETCOLLECT 3.x are COPIED (never moved) so the desktop app starts where 3.x is. Both keep working on their own copy.
/// The schedule is not copied, so the same site is not collected twice by two programs.
pub fn import_from_v3(app: &crate::App) {
    let old_data = home_dir().join("NETCOLLECT");
    let old_local = local_appdata_dir().join("NETCOLLECT");
    if !old_data.join("project.json").is_file() && !old_local.join("vault.key").is_file() { return; }
    let mut n = 0usize;
    for f in ["project.json"] {
        n += copy_file(&old_data.join(f), &app.data_dir.join(f));
    }
    for d in ["configs", "collected", "scans"] {
        n += copy_tree(&old_data.join(d), &app.data_dir.join(d));
    }
    for f in ["vault.key", "credentials.json", "known_hosts"] {
        n += copy_file(&old_local.join(f), &app.local_dir.join(f));
    }
    crate::log::info(&format!("first start: copied {n} file(s) from NETCOLLECT 3.x ({} and {})", old_data.display(), old_local.display()));
}
fn copy_file(from: &Path, to: &Path) -> usize {
    if from.is_file() && !to.exists() && std::fs::copy(from, to).is_ok() { 1 } else { 0 }
}
fn copy_tree(from: &Path, to: &Path) -> usize {
    let Ok(rd) = std::fs::read_dir(from) else { return 0 };
    let _ = std::fs::create_dir_all(to);
    let mut n = 0;
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() { n += copy_tree(&p, &to.join(e.file_name())); } else { n += copy_file(&p, &to.join(e.file_name())); }
    }
    n
}
