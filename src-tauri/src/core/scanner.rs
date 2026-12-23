//! Network scan: ping, SSH (and optionally telnet) port check, identification by SSH banner, SNMP, MAC vendor.
use std::collections::HashMap;
use std::io::Read;
use std::net::{SocketAddr, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use once_cell::sync::Lazy;
use regex::Regex;


use crate::jobs::{self, Job};
use crate::util::{self, Obj};
use crate::{app, log, sys};

pub type OnFound = Box<dyn Fn(Obj) + Send + Sync>;
const MAX_PROBES: usize = 254;

pub fn expand(spec: &str, notes: &mut Vec<String>) -> Vec<String> {
    static RANGE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(\d+\.\d+\.\d+\.)(\d+)-(\d+)$").unwrap());
    static CIDR: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(\d+\.\d+\.\d+\.\d+)/(\d+)$").unwrap());
    static IP: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\d+\.\d+\.\d+\.\d+$").unwrap());
    static SPLIT: Lazy<Regex> = Lazy::new(|| Regex::new(r"[\s,;]+").unwrap());
    let mut res: Vec<String> = vec![];
    for raw in SPLIT.split(spec) {
        let t = raw.trim();
        if t.is_empty() { continue; }
        if let Some(m) = RANGE.captures(t) {
            let (a, b): (u32, u32) = (m[2].parse().unwrap_or(0), m[3].parse().unwrap_or(0));
            for i in a..=b.min(255) { res.push(format!("{}{}", &m[1], i)); }
        } else if let Some(m) = CIDR.captures(t) {
            let bits: u32 = m[2].parse().unwrap_or(0);
            let Ok(ip) = m[1].parse::<std::net::Ipv4Addr>() else { notes.push(format!("skipped {t} (use /16 to /32)")); continue };
            if !(16..=32).contains(&bits) { notes.push(format!("skipped {t} (use /16 to /32)")); continue; }
            let n = u32::from(ip);
            let mask = if bits == 0 { 0 } else { u32::MAX << (32 - bits) };
            let net = n & mask;
            let count: u64 = 1u64 << (32 - bits);
            let (first, last) = if bits >= 31 { (0u64, count - 1) } else { (1, count - 2) };
            for i in first..=last { res.push(std::net::Ipv4Addr::from(net + i as u32).to_string()); }
        } else if IP.is_match(t) {
            res.push(t.to_string());
        } else {
            notes.push(format!("not understood: {t}"));
        }
    }
    let mut seen = std::collections::HashSet::new();
    res.retain(|x| seen.insert(x.clone()));
    res
}

/// 1 = port open, -1 = refused (host is there, port closed), 0 = no answer in time
fn tcp1(ip: &str, port: u16, ms: u64) -> i32 {
    let Ok(addr) = format!("{ip}:{port}").parse::<SocketAddr>() else { return 0 };
    match TcpStream::connect_timeout(&addr, Duration::from_millis(ms)) {
        Ok(_) => 1,
        Err(e) if e.kind() == std::io::ErrorKind::ConnectionRefused => -1,
        Err(_) => 0,
    }
}

fn banner(ip: &str) -> String {
    let Ok(addr) = format!("{ip}:22").parse::<SocketAddr>() else { return String::new() };
    let Ok(mut c) = TcpStream::connect_timeout(&addr, Duration::from_millis(1500)) else { return String::new() };
    let _ = c.set_read_timeout(Some(Duration::from_millis(2500)));
    let mut buf = [0u8; 256];
    match c.read(&mut buf) {
        Ok(n) => String::from_utf8_lossy(&buf[..n]).trim().to_string(),
        Err(_) => String::new(),
    }
}

fn tlv(l: &mut Vec<u8>, t: u8, v: &[u8]) {
    l.push(t);
    let n = v.len();
    if n < 128 { l.push(n as u8); } else if n < 256 { l.push(0x81); l.push(n as u8); } else { l.push(0x82); l.push((n >> 8) as u8); l.push((n & 255) as u8); }
    l.extend_from_slice(v);
}

/// SNMP v2c GET sysDescr.0 and sysName.0 (read-only)
fn snmp(ip: &str, community: &str) -> HashMap<&'static str, String> {
    let mut res = HashMap::new();
    if community.is_empty() { return res; }
    let oids: [&[u8]; 2] = [&[0x2B, 6, 1, 2, 1, 1, 1, 0], &[0x2B, 6, 1, 2, 1, 1, 5, 0]];
    let keys = ["descr", "name"];
    let mut vbl = vec![];
    for o in oids { let mut vb = vec![]; tlv(&mut vb, 0x06, o); vb.extend_from_slice(&[0x05, 0x00]); tlv(&mut vbl, 0x30, &vb); }
    let mut pdu = vec![];
    tlv(&mut pdu, 0x02, &[0x12, 0x34]); tlv(&mut pdu, 0x02, &[0]); tlv(&mut pdu, 0x02, &[0]); tlv(&mut pdu, 0x30, &vbl);
    let mut msg = vec![];
    tlv(&mut msg, 0x02, &[1]); tlv(&mut msg, 0x04, community.as_bytes()); tlv(&mut msg, 0xA0, &pdu);
    let mut pkt = vec![]; tlv(&mut pkt, 0x30, &msg);
    let r = (|| -> std::io::Result<Vec<u8>> {
        let u = std::net::UdpSocket::bind("0.0.0.0:0")?;
        u.set_read_timeout(Some(Duration::from_millis(1500)))?;
        u.send_to(&pkt, format!("{ip}:161"))?;
        let mut b = vec![0u8; 4096];
        let (n, _) = u.recv_from(&mut b)?;
        b.truncate(n);
        Ok(b)
    })();
    let Ok(r) = r else { return res };
    for (k, o) in oids.iter().enumerate() {
        let mut i = 0;
        while i + o.len() + 3 < r.len() {
            if r[i] == 0x06 && r[i + 1] as usize == o.len() && &r[i + 2..i + 2 + o.len()] == *o {
                let q = i + 2 + o.len();
                if r[q] == 0x04 {
                    let (mut len, mut st) = (r[q + 1] as usize, q + 2);
                    if len == 0x81 && q + 2 < r.len() { len = r[q + 2] as usize; st = q + 3; } else if len == 0x82 && q + 3 < r.len() { len = r[q + 2] as usize * 256 + r[q + 3] as usize; st = q + 4; }
                    if st + len <= r.len() {
                        res.insert(keys[k], String::from_utf8_lossy(&r[st..st + len]).replace(['\r', '\n'], " ").trim().to_string());
                    }
                }
                break;
            }
            i += 1;
        }
    }
    res
}

const HPE_OUI: &[&str] = &["00:0B:86", "00:1A:1E", "00:24:6C", "04:BD:88", "18:64:72", "20:4C:03", "24:DE:C6", "34:FC:B9", "40:E3:D6", "6C:F3:7F",
    "70:3A:0E", "84:D4:7E", "88:3A:30", "94:B4:0F", "9C:1C:12", "AC:A3:1E", "B4:5D:50", "D0:15:A6", "F0:5C:19", "00:1C:2E", "00:21:F7", "00:26:F1",
    "10:4F:58", "1C:98:EC", "38:21:C7", "3C:A8:2A", "40:B9:3C", "54:80:28", "64:E8:81", "68:CC:AE", "7C:A8:EC", "98:F2:B3", "B0:B8:67", "B8:D4:E7",
    "E0:07:1B", "EC:EB:B8", "EC:9B:8B", "F4:03:43", "F8:60:F0", "08:F1:EA", "3C:4A:92", "94:57:A5", "A0:D3:C1", "D4:C9:EF"];
/// New H3C / Hangzhou H3C (Comware). HPE-branded Comware switches (FlexFabric 5940, 5510 ...) carry HPE addresses and are
/// told apart by their SSH banner ("SSH-2.0-Comware-7.1.070") or SNMP sysDescr; the "<name>" prompt settles it at login.
const H3C_OUI: &[&str] = &["00:0F:E2", "00:23:89", "3C:E5:A6", "5C:DD:70", "70:BA:EF"];
/// Juniper and Extreme (a part of their IEEE blocks; EXOS or Fabric Engine is settled at login)
const JUNIPER_OUI: &[&str] = &["00:05:85", "00:10:DB", "00:12:1E", "00:14:F6", "00:17:CB", "00:19:E2", "00:1B:C0", "00:1D:B5", "00:1F:12", "00:21:59", "00:22:83", "00:23:9C", "00:24:DC", "00:26:88",
    "00:31:46", "00:90:69", "00:C5:2C", "00:CC:34", "04:5C:6C", "08:05:E2", "08:81:F4", "08:B2:58", "0C:59:9C", "0C:81:26", "0C:86:10", "10:0E:7E", "10:39:E9", "18:2A:D3",
    "1C:9C:8C", "20:1B:C9", "20:4E:71", "20:D8:0B", "24:FC:4E", "28:8A:1C", "28:A2:4B", "28:C0:DA", "2C:21:31", "2C:21:72", "2C:6B:F5", "30:7C:5E", "30:B6:4F", "38:4F:49",
    "3C:61:04", "3C:8A:B0", "3C:8C:93", "3C:94:D5", "40:71:83", "40:8F:9D", "40:A6:77", "40:B4:F0", "40:DE:AD", "44:AA:50", "44:EC:CE", "44:F4:77", "4C:16:FC", "4C:6D:58",
    "4C:96:14", "50:C5:8D", "50:C7:09", "54:1E:56", "54:4B:8C", "54:E0:32", "58:00:BB", "5C:45:27", "5C:5E:AB", "64:64:9B", "64:87:88", "64:C3:D6", "68:22:8E", "68:F3:8E",
    "78:19:F7", "78:4F:9B", "78:50:7C", "78:FE:3D", "7C:25:86", "7C:E2:CA", "80:71:1F", "80:7F:F8", "80:AC:AC", "84:03:28", "84:18:88", "84:B5:9C", "84:C1:C1", "88:90:09",
    "88:A2:5E", "88:D9:8F", "88:E0:F3", "88:E6:4B", "94:BF:94", "94:F7:AD", "9C:8A:CB", "9C:CC:83", "A4:E1:1A", "A8:D0:E5", "AC:4B:C8", "AC:78:D1", "B0:33:A6", "B0:A8:6E",
    "B0:C6:9A", "B4:8A:5F", "B8:C2:53", "C0:03:80", "C0:42:D0", "C0:BF:A7", "C4:09:B7", "C8:E7:F0", "C8:FE:6A", "CC:E1:7F", "CC:E1:94", "D0:07:CA", "D0:DD:49", "D4:04:FF",
    "D8:18:D3", "D8:53:9A", "D8:B1:22", "DC:38:E1", "E0:30:F9", "E0:F6:2D", "E4:5D:37", "E4:FC:82", "E8:A2:45", "E8:B6:C2", "EC:13:DB", "EC:38:73", "EC:3E:F7", "EC:7C:5C",
    "EC:94:D5", "F0:1C:2D", "F0:4B:3A", "F0:7C:C7", "F4:A7:39", "F4:B5:2F", "F4:BF:A8", "F4:CC:55", "F8:C0:01", "F8:C1:16", "FC:33:42", "FC:96:43"];
const EXTREME_OUI: &[&str] = &["00:01:30", "00:04:96", "00:DC:B2", "00:E0:2B", "20:9E:F7", "40:88:2F", "B4:2D:56", "D8:84:66", "DC:B8:08", "E4:44:E5", "F0:64:26", "F4:6E:95"];
const FORTI_OUI: &[&str] = &["00:09:0F", "04:D5:90", "08:5B:0E", "70:4C:A5", "90:6C:AC", "94:F3:92", "E0:23:FF", "E8:1C:BA", "00:0E:B6"];

/// vendor guess, and how it was found
pub fn guess(banner: &str, descr: &str, mac: &str) -> (String, String) {
    static COMWARE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)Comware|\bH3C\b|FlexFabric|\bHPE? FF \d|\bHPE? A?5[1589]\d0\b").unwrap());
    static CX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)ArubaOS-CX|AOS-CX|\b(PL|FL|LL|GL|XL|TL|DL|ML|RL)\.10\.").unwrap());
    static CISCO: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)Cisco").unwrap());
    static FORTI: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)FortiSwitch|FortiSSH|Fortinet|FortiGate").unwrap());
    static PV: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)ProCurve|ArubaOS|Aruba JL|HP J\d|Mocana|\b(WC|KB|YA|YB|WB|RA|KA|YC)\.1\d\.").unwrap());
    static OPENSSH: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)OpenSSH").unwrap());
    static JUNIPER: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)Juniper Networks|\bJUNOS\b").unwrap());
    static VOSS: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)Fabric ?Engine|\bVOSS\b|\bVSP-?\d{4}").unwrap());
    static EXOS: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)ExtremeXOS|\bEXOS\b|Switch ?Engine").unwrap());
    // Cisco Small Business says neither "Cisco" nor "IOS" in its sysDescr: "CBS350-24P-4G 24-Port Gigabit PoE Managed Switch"
    static CISCOSB: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\b(CBS[23]\d0|S[GFX][2-5]\d0X?)-?\w*.*(Managed|Smart|Switch)").unwrap());
    let t = format!("{banner} {descr}");
    let how = if !descr.is_empty() { "SNMP" } else { "SSH banner" };
    for (rx, v) in [(&*JUNIPER, "juniper"), (&*VOSS, "voss"), (&*EXOS, "extreme"), (&*CISCOSB, "ciscosb"), (&*COMWARE, "comware"), (&*CX, "arubacx"), (&*CISCO, "cisco"), (&*FORTI, "fortinet"), (&*PV, "aruba")] {
        if rx.is_match(&t) { return (v.into(), how.into()); }
    }
    let oui = if mac.len() >= 8 { &mac[..8] } else { "" };
    if !oui.is_empty() {
        if FORTI_OUI.contains(&oui) { return ("fortinet".into(), "MAC vendor".into()); }
        if JUNIPER_OUI.contains(&oui) { return ("juniper".into(), "MAC vendor".into()); }
        if EXTREME_OUI.contains(&oui) { return ("extreme".into(), "MAC vendor".into()); }
        if H3C_OUI.contains(&oui) { return ("comware".into(), "MAC vendor".into()); }
        if HPE_OUI.contains(&oui) { return (if OPENSSH.is_match(banner) { "arubacx" } else { "aruba" }.into(), "MAC vendor".into()); }
    }
    (String::new(), String::new())
}

pub fn run(job: &Job, subnets: &str, community: &str, on_found: Option<OnFound>, telnet_too: bool) {
    let mut notes = vec![];
    let ips = expand(subnets, &mut notes);
    for n in &notes { job.add_log(&format!("Note: {n}")); }
    if ips.len() > 65536 {
        job.add_log(&format!("Too many addresses ({}). Use smaller ranges.", ips.len()));
        job.set_state("failed");
        return;
    }
    job.d.lock().unwrap().total = ips.len() as i64;
    job.add_log(&format!("Sweeping {} address(es) for SSH on TCP/22{}: up to {MAX_PROBES} at a time - ping, then SSH (3 s) with a second try (6 s if it answers ping, else 4 s). A switch is collected as soon as it answers.",
        ips.len(), if telnet_too { " and telnet on TCP/23" } else { "" }));
    let arp = Mutex::new((sys::arp_table(), Instant::now()));
    let found = AtomicUsize::new(0);
    let launched = AtomicUsize::new(0);
    // every address is probed on its own (up to 254 at once); the first ones start 4 ms apart so ARP is not flooded
    jobs::parallel(&ips, MAX_PROBES, |ip: &String| {
        let n = launched.fetch_add(1, Ordering::SeqCst);
        if n < MAX_PROBES { std::thread::sleep(Duration::from_millis(n as u64 * 4)); }
        if job.cancelled() { return; }
        let alive = sys::ping(ip, 1000, 32).ok;
        let mut r = tcp1(ip, 22, 3000);
        if r == 0 && !job.cancelled() { r = tcp1(ip, 22, if alive { 6000 } else { 4000 }); } // timeout: one slower try (refused = no retry)
        let mut tel = false;
        if r != 1 && telnet_too && !job.cancelled() { tel = tcp1(ip, 23, 3000) == 1; }
        if r == 1 || tel {
            found.fetch_add(1, Ordering::SeqCst);
            let mac = {
                let mut a = arp.lock().unwrap();
                if !a.0.contains_key(ip) && a.1.elapsed() > Duration::from_millis(1500) {
                    let fresh = sys::arp_table();
                    a.0.extend(fresh);
                    a.1 = Instant::now();
                }
                a.0.get(ip).cloned().unwrap_or_default()
            };
            job.add_log(&format!("found {ip}{} - identifying{}", if tel { " (telnet)" } else { "" }, if on_found.is_some() { " and collecting" } else { "" }));
            identify(job, ip, community, &mac, tel, on_found.as_ref());
        }
        job.inc_done();
    }, job);
    let fnd = found.load(Ordering::SeqCst);
    job.add_log(&format!("{fnd} host(s) answer on SSH{}.", if telnet_too { " / telnet" } else { "" }));
    finish(job);
}

fn identify(job: &Job, ip: &str, community: &str, mac: &str, telnet_only: bool, on_found: Option<&OnFound>) {
    let banner = if telnet_only { String::new() } else { banner(ip) };
    let sn = snmp(ip, community);
    let dns = sys::reverse_dns(ip, 1500);
    let descr = sn.get("descr").cloned().unwrap_or_default();
    let name = match sn.get("name") {
        Some(n) if !n.is_empty() => n.clone(),
        _ => if dns.is_empty() { String::new() } else { dns.split('.').next().unwrap_or("").to_string() },
    };
    let (vendor, how) = guess(&banner, &descr, mac);
    let how = if telnet_only { format!("{how}{}telnet only", if how.is_empty() { "" } else { ", " }) } else { how };
    let item = crate::obj! { "ip" => ip, "hostname" => name, "vendor" => vendor, "how" => how, "banner" => banner, "sysdescr" => descr, "mac" => mac, "dns" => dns };
    job.add_item(item.clone());
    if let Some(f) = on_found {
        if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(item))).is_err() { log::error("onFound failed"); }
    }
}

fn finish(job: &Job) {
    let mut items = job.items_copy();
    items.sort_by_key(|i| util::ip_key(&util::s(i, "ip")));
    {
        let mut d = job.d.lock().unwrap();
        d.items = items.iter().map(|i| std::sync::Arc::new(Mutex::new(i.clone()))).collect();
    }
    let file = app().data_dir.join("scans").join(format!("scan-{}-{}.csv", util::safe_name(&job.site_name), chrono::Local::now().format("%Y%m%d-%H%M")));
    let mut sb = String::from("site,hostname,ip,vendor,how,banner,sysdescr,mac,dns\r\n");
    for i in &items {
        let mut row = vec![job.site_name.clone()];
        for k in ["hostname", "ip", "vendor", "how", "banner", "sysdescr", "mac", "dns"] { row.push(util::s(i, k)); }
        sb.push_str(&row.iter().map(|v| util::csv(v)).collect::<Vec<_>>().join(","));
        sb.push_str("\r\n");
    }
    // sealed like the rest of the data folder (it lists the customer's devices); Export on the page gives a plain CSV
    if let Err(e) = crate::vault::write_text(&file, &sb) { log::error(&format!("scan file: {e}")); }
    job.d.lock().unwrap().result_file = file.display().to_string();
    let sw = items.iter().filter(|i| !util::s(i, "vendor").is_empty()).count();
    job.add_log(&format!("Done. {sw} look like switches. Saved {}", file.file_name().unwrap().to_string_lossy()));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn expands() {
        let mut n = vec![];
        assert_eq!(expand("10.0.0.1-3, 10.0.0.2", &mut n), vec!["10.0.0.1", "10.0.0.2", "10.0.0.3"]);
        assert_eq!(expand("192.168.1.0/30", &mut n).len(), 2);
        assert_eq!(expand("192.168.1.0/24", &mut n).len(), 254);
        assert_eq!(expand("10.1.1.1/32", &mut n), vec!["10.1.1.1"]);
        assert!(expand("10.0.0.0/8 foo", &mut n).is_empty());
        assert_eq!(n.len(), 2);

    }
    #[test]
    fn guesses() {
        assert_eq!(guess("SSH-2.0-Cisco-1.25", "", "").0, "cisco");
        assert_eq!(guess("SSH-2.0-OpenSSH_8.0", "", "94:F3:92:11:22:33").0, "fortinet");
        assert_eq!(guess("SSH-2.0-OpenSSH_8.0", "", "88:3A:30:11:22:33").0, "arubacx");
        assert_eq!(guess("SSH-2.0-Mocana SSH 6.3", "", "").0, "aruba");
        assert_eq!(guess("SSH-2.0-Comware-7.1.070", "", "").0, "comware");
        assert_eq!(guess("SSH-2.0-OpenSSH_8.0", "H3C Comware Platform Software, Software Version 7.1.064", "").0, "comware");
        assert_eq!(guess("SSH-2.0-OpenSSH_8.0", "", "70:BA:EF:11:22:33").0, "comware");
        for (d, v) in [("Juniper Networks, Inc. ex3400-48p Ethernet Switch, kernel JUNOS 21.4R3", "juniper"), ("ExtremeXOS (X440G2-48p-10G4) version 30.7.1.1", "extreme"),
                       ("Extreme Networks Switch Engine (5320-24P-8XE) version 32.5", "extreme"), ("5520-24T-FabricEngine (8.10.1.0)", "voss"), ("VSP-8284XSQ (8.1.0.0)", "voss"),
                       ("CBS350-24P-4G 24-Port Gigabit PoE Managed Switch", "ciscosb"), ("SG350-28 28-Port Gigabit Managed Switch", "ciscosb"),
                       ("Cisco IOS Software, C2960X Software", "cisco"), ("Cisco NX-OS(tm) n9000, Software", "cisco")] {
            assert_eq!(guess("SSH-2.0-OpenSSH_8.0", d, "").0, v, "{d}");
        }
    }
}
