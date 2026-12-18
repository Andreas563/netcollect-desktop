//! Switch firmware updates ("Update switch" on the Devices page) - ArubaOS-Switch, AOS-CX, Cisco IOS / IOS-XE and
//! H3C / HPE Comware 5 / 7 (.bin / .ipe, set as main startup image on every IRF member).
//! FortiSwitch, NX-OS and anything else are refused.
//!
//! Safety model - the same idea as the VLAN / config push (change.rs), plus checks that only firmware needs:
//!
//! * The image is inspected on this PC first: size, MD5 and SHA-256, and what it is for. The platform comes from the
//!   original file name (and, for Aruba, from the version string inside the image). A renamed file whose platform
//!   cannot be told is refused.
//! * "Check" logs in to every selected switch READ-ONLY (show commands only) and reads its running version, model,
//!   boot bank / boot image, free flash, stack members and VRF. The image is only accepted when it is for exactly that
//!   platform: ArubaOS-Switch / AOS-CX platform code (WC, KB, FL, ...), AOS-CX model series, Cisco image family
//!   (c2960x-universalk9-mz, cat9k_iosxe, ...). Same version, downgrades (unless allowed), too little flash, a switch
//!   that is not booted from its default image, stack members that are not ready, ... block the switch.
//! * Every command is generated here, never taken from the page, and each one must match the exact forms in
//!   [`guard::check_firmware`] for the switch's OS.
//! * The image always goes to the bank / file the switch is NOT running from (Aruba: the other flash bank; Cisco: a
//!   new file next to the running one, which stays as fallback). It is verified on the switch (Cisco `verify /md5`,
//!   AOS-CX SHA-256 in `show images`, ArubaOS-Switch version and size in `show flash`) before the boot setting is
//!   changed. A failed copy or verification stops before the boot setting is touched.
//! * At run time every switch is read again and the commands are generated again: if they are not exactly the ones
//!   the user approved (the switch changed in the meantime), nothing is done.
//! * A reboot only happens when the user asked for it. NETCOLLECT never saves the configuration on its own when the
//!   switch asks before a reboot: it aborts the reboot instead. One switch at a time; after a reboot NETCOLLECT waits
//!   until the switch answers again, checks the new version (Cisco IOS-XE: then `install commit`) and only then goes
//!   on. Any failure stops the run - the remaining switches are not touched.
//! * Every command and the switch's answer go to an audit log in <data>/changes/.

use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::collector::{self, cerr, Collector, Login};
use crate::util::{self, Obj};
use crate::{app, guard, jobs, log, tftp, vt};

fn rx(p: &str) -> Regex { Regex::new(p).unwrap() }
macro_rules! re { ($p:expr) => {{ static R: Lazy<Regex> = Lazy::new(|| rx($p)); &*R }}; }

pub const MIN_SIZE: u64 = 1024 * 1024;
pub const MAX_SIZE: u64 = 2 * 1024 * 1024 * 1024;

// ================================================================== the image file

#[derive(Clone, Debug, Default)]
pub struct Image {
    pub path: PathBuf,
    pub name: String,
    pub size: u64,
    pub md5: String,
    pub sha256: String,
    /// "aruba" (ArubaOS-Switch / ProVision), "arubacx", "ios" (Cisco IOS bundle .bin), "iosxe" (Cisco IOS-XE .SPA.bin),
    /// "comware" (H3C / HPE Comware .ipe / .bin: platform = file name prefix, models = [Comware generation "5" / "7"])
    pub kind: String,
    /// ArubaOS-Switch platform code (WC, KB, ...); AOS-CX: platform code found inside the image (FL, ...) or ""; Cisco: image family
    pub platform: String,
    /// AOS-CX: model series the image is for (6300, 6400, ...)
    pub models: Vec<String>,
    /// version without platform code: 16.11.0013 / 10.13.1000 / 15.2(7)E9 / 17.09.05
    pub version: String,
    /// version string found inside the image (Aruba), e.g. WC.16.11.0013
    pub embedded: String,
}

impl Image {
    pub fn json(&self) -> Value {
        json!({ "path": self.path.display().to_string(), "name": self.name, "size": self.size, "md5": self.md5, "sha256": self.sha256,
            "kind": self.kind, "platform": self.platform, "models": self.models, "version": self.version, "embedded": self.embedded,
            "label": self.label() })
    }
    pub fn label(&self) -> String {
        match self.kind.as_str() {
            "aruba" => format!("ArubaOS-Switch {}.{} (platform {})", self.platform, self.version, self.platform),
            "arubacx" => format!("AOS-CX {} for {}", self.version, self.models.join(" / ")),
            "ios" => format!("Cisco IOS {} ({})", self.version, self.platform),
            "iosxe" => format!("Cisco IOS-XE {} ({})", self.version, self.platform),
            "comware" => format!("Comware {} release {} for {}", self.models.first().map(String::as_str).unwrap_or("?"), self.version, self.platform),
            _ => "unknown".into(),
        }
    }
}

/// Cisco IOS-XE images that are installed with `install add` (install mode) when the switch runs in install mode
pub const IOSXE_FAMILIES: &[&str] = &["cat9k_iosxe", "cat9k_lite_iosxe", "cat3k_caa-universalk9"];

/// What the file name says the image is (without reading the file). Err = not an image NETCOLLECT can install.
pub fn classify(name: &str) -> Result<Image, String> {
    let mut im = Image { name: name.to_string(), ..Default::default() };
    if let Some(m) = re!(r"^([A-Z]{1,2})_(\d{2})_(\d{2})_(\d{4})(?:_\d+)?\.swi$").captures(name) {
        im.kind = "aruba".into();
        im.platform = m[1].to_string();
        im.version = format!("{}.{}.{}", &m[2], &m[3], &m[4]);
        return Ok(im);
    }
    if let Some(m) = re!(r"(?i)^(?:ArubaOS|AOS)-CX_([0-9A-Za-z_\-]+?)_(\d{2})_(\d{2})_(\d{4})\.swi$").captures(name) {
        im.kind = "arubacx".into();
        im.models = m[1].split(['_', '-']).filter(|x| re!(r"^\d{4,5}[a-z]?$").is_match(x)).map(String::from).collect();
        im.version = format!("{}.{}.{}", &m[2], &m[3], &m[4]);
        if im.models.is_empty() { return Err(format!("'{name}': the AOS-CX model series is not in the file name - use the original file name from HPE (e.g. ArubaOS-CX_6300_6400_10_13_1000.swi)")); }
        return Ok(im);
    }
    // H3C / HPE Comware: <platform>-CMW<gen><rel>-<R|F|E><release>.ipe|.bin, e.g. 5940-CMW710-R2612P07.ipe,
    // S5560X_EI-CMW710-R3208P05.ipe, A5800-CMW520-R1810P16.bin (the BOOT / SYSTEM parts of an .ipe are not installed on their own)
    if let Some(m) = re!(r"(?i)^([A-Za-z0-9_]+)-CMW(\d)(\d{2})-([RFE])(\d{3,4}[A-Za-z0-9]*)\.(ipe|bin)$").captures(name) {
        im.kind = "comware".into();
        im.platform = comware_platform(&m[1]);
        im.models = vec![m[2].to_string()];
        im.version = m[5].to_uppercase();
        return Ok(im);
    }
    if re!(r"(?i)-CMW\d{3}-(BOOT|SYSTEM|FEATURE)-").is_match(name) { return Err(format!("'{name}': this is one part of a Comware release - use the complete .ipe file (e.g. 5940-CMW710-R2612P07.ipe)")); }
    let lower = name.to_lowercase();
    if lower.ends_with(".tar") { return Err(format!("'{name}': .tar images (archive download-sw) are not supported - use the .bin image")); }
    if let Some(m) = re!(r"^([a-z0-9_]+(?:-[a-z0-9]+)*)\.(\d{2}\.\d{2}\.\d{2}[a-z]?)\.SPA\.bin$").captures(name) {
        im.kind = "iosxe".into();
        im.platform = m[1].to_string();
        im.version = m[2].to_string();
        return Ok(im);
    }
    if let Some(m) = re!(r"^(c\d{3,4}[a-z0-9]*-[a-z0-9]+-[a-z0-9]+)\.(\d{3})-(\d{1,3})\.([A-Za-z]{1,4}\d{0,3}[a-z]?)\.bin$").captures(name) {
        // c2960x-universalk9-mz.152-7.E9.bin -> 15.2(7)E9
        im.kind = "ios".into();
        im.platform = m[1].to_string();
        let maj = &m[2];
        im.version = format!("{}.{}({}){}", &maj[..2], &maj[2..], &m[3], &m[4]);
        return Ok(im);
    }
    if lower.contains("fortiswitch") || lower.starts_with("fsw") || lower.ends_with(".out") { return Err(format!("'{name}': FortiSwitch firmware is not updated from NETCOLLECT")); }
    if lower.starts_with("nxos") { return Err(format!("'{name}': NX-OS (Nexus) upgrades are not done from NETCOLLECT")); }
    Err(format!("'{name}': NETCOLLECT cannot tell which switches this image is for. Use the original file name, e.g. WC_16_11_0013.swi, ArubaOS-CX_6300_6400_10_13_1000.swi, c2960x-universalk9-mz.152-7.E9.bin or cat9k_iosxe.17.09.05.SPA.bin"))
}

/// Reads the whole file: MD5 / SHA-256, and (Aruba) the version string inside the image.
pub fn inspect(path: &Path) -> Result<Image, String> {
    let md = std::fs::metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if !md.is_file() { return Err(format!("{} is not a file", path.display())); }
    let name = path.file_name().and_then(|x| x.to_str()).ok_or("invalid file name")?.to_string();
    if !re!(r"^[A-Za-z0-9._\-]{1,120}$").is_match(&name) { return Err(format!("'{name}': rename the file to plain letters, digits, '.', '_' and '-' (no spaces) - switches do not accept other characters")); }
    let mut im = classify(&name)?;
    im.path = path.to_path_buf();
    im.size = md.len();
    if im.size < MIN_SIZE { return Err(format!("'{name}' is only {} bytes - that is not a switch image", im.size)); }
    if im.size > MAX_SIZE { return Err(format!("'{name}' is larger than 2 GB - that is not a switch image")); }
    use md5::Digest as _;
    let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let (mut m5, mut s2) = (md5::Md5::new(), sha2::Sha256::new());
    let mut buf = vec![0u8; 1 << 20];
    let mut head: Vec<u8> = vec![];
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 { break; }
        m5.update(&buf[..n]);
        sha2::Digest::update(&mut s2, &buf[..n]);
        if head.len() < 16 << 20 { head.extend_from_slice(&buf[..n.min((16 << 20) - head.len())]); }
    }
    im.md5 = hex(&m5.finalize());
    im.sha256 = hex(&sha2::Digest::finalize(s2));
    if im.kind == "aruba" || im.kind == "arubacx" {
        let pat = if im.kind == "aruba" { regex::bytes::Regex::new(r"\b([A-Z]{1,2})\.(\d{2})\.(\d{2})\.(\d{4})\b").unwrap() } else { regex::bytes::Regex::new(r"\b([A-Z]{2})\.(10)\.(\d{2})\.(\d{4})\b").unwrap() };
        for c in pat.captures_iter(&head) {
            let full = String::from_utf8_lossy(&c[0]).to_string();
            let ver = format!("{}.{}.{}", String::from_utf8_lossy(&c[2]), String::from_utf8_lossy(&c[3]), String::from_utf8_lossy(&c[4]));
            if ver == im.version { im.embedded = full; break; }
        }
        if im.kind == "aruba" && !im.embedded.is_empty() && !im.embedded.starts_with(&format!("{}.", im.platform)) {
            return Err(format!("'{name}': the file name says platform {} but the image contains {} - the file was renamed, use the original", im.platform, im.embedded));
        }
        if im.kind == "arubacx" && !im.embedded.is_empty() { im.platform = im.embedded[..2].to_string(); }
    }
    Ok(im)
}

fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }

/// Comware platform from a file name prefix: "A5800" and "5800" are the same switch family (HP renamed the A-series)
fn comware_platform(p: &str) -> String {
    let u = p.to_uppercase();
    if u.len() > 1 && u.starts_with('A') && u.as_bytes()[1].is_ascii_digit() { u[1..].to_string() } else { u }
}

// ================================================================== versions

/// "15.2(7)E9" -> [15, 2, 7, "E", 9]; numbers compare as numbers, letters as text
fn tokens(v: &str) -> Vec<(u64, String)> {
    re!(r"\d+|[A-Za-z]+").find_iter(v).map(|m| { let s = m.as_str(); match s.parse::<u64>() { Ok(n) => (n, String::new()), Err(_) => (u64::MAX, s.to_uppercase()) } }).collect()
}
pub fn cmp_version(a: &str, b: &str) -> std::cmp::Ordering {
    let (x, y) = (tokens(a), tokens(b));
    for i in 0..x.len().max(y.len()) {
        match (x.get(i), y.get(i)) {
            (Some(p), Some(q)) => { let o = p.0.cmp(&q.0).then_with(|| p.1.cmp(&q.1)); if o != std::cmp::Ordering::Equal { return o; } }
            (Some(p), None) => return if p.0 == u64::MAX { std::cmp::Ordering::Greater } else if p.0 == 0 { continue } else { std::cmp::Ordering::Greater },
            (None, Some(q)) => return if q.0 == 0 { continue } else { std::cmp::Ordering::Less },
            (None, None) => break,
        }
    }
    std::cmp::Ordering::Equal
}
fn nums(v: &str) -> Vec<u64> { re!(r"\d+").find_iter(v).filter_map(|m| m.as_str().parse().ok()).collect() }
/// "WC.16.11.0013" -> "16.11.0013"
fn strip_code(v: &str) -> String { re!(r"^[A-Z]{1,2}\.").replace(v.trim(), "").to_string() }

// ================================================================== what a switch says about itself

#[derive(Clone, Debug, Default)]
pub struct Facts {
    pub hostname: String,
    /// ios, iosxe, nxos, aruba, arubacx
    pub os: String,
    /// running version without platform code
    pub version: String,
    /// Aruba platform code (WC, FL, ...) / Cisco running image family
    pub platform: String,
    pub model: String,
    /// AOS-CX model series (6300, ...)
    pub series: String,
    /// Cisco
    pub install_mode: bool,
    pub running_image: String,
    pub members: Vec<u32>,
    pub active_member: u32,
    pub members_not_ready: Vec<u32>,
    /// file system ("flash:", "flash2:") -> free bytes
    pub free: HashMap<String, u64>,
    /// file system -> listing (to see whether a file exists)
    pub listing: HashMap<String, String>,
    pub boot: String,
    /// Aruba
    pub booted_bank: String,
    pub default_bank: String,
    /// bank -> (version, size bytes, sha256)
    pub banks: HashMap<String, (String, u64, String)>,
    pub vrf: String,
    pub vsx: bool,
    pub stacked: bool,
    /// push method: SCP / file transfer enabled on the switch
    pub scp_server: Option<bool>,
}

impl Facts {
    pub fn json(&self) -> Value {
        json!({ "hostname": self.hostname, "os": self.os, "version": self.version, "platform": self.platform, "model": self.model, "series": self.series,
            "installMode": self.install_mode, "runningImage": self.running_image, "members": self.members, "free": self.free.get("flash:"),
            "bootedBank": self.booted_bank, "defaultBank": self.default_bank, "vrf": self.vrf, "vsx": self.vsx, "stacked": self.stacked,
            "banks": self.banks.iter().map(|(k, v)| (k.clone(), json!({ "version": v.0, "size": v.1 }))).collect::<serde_json::Map<String, Value>>() })
    }
}

pub fn os_of(vendor: &str, ver: &str) -> String {
    let v = ver.to_lowercase();
    match vendor {
        "cisco" if v.contains("nx-os") || v.contains("nexus") => "nxos".into(),
        "cisco" if v.contains("ios xe") || v.contains("ios-xe") || v.contains("iosxe") => "iosxe".into(),
        "cisco" => "ios".into(),
        x => x.into(),
    }
}

/// H3C / HPE Comware: "display version", "display boot-loader", "dir", "display irf"
pub fn parse_comware(f: &mut Facts, out: &HashMap<String, String>) {
    f.os = "comware".into();
    let ver = out.get("display version").map(String::as_str).unwrap_or("");
    if let Some(m) = re!(r"(?i)Comware Software,?\s+Version\s+(\d)[\d.]*,\s*(?:ESS|Feature|Release)\s+(\d{3,4}[A-Za-z0-9]*)").captures(ver) {
        f.series = m[1].to_string();
        f.version = m[2].to_uppercase();
    }
    f.model = re!(r"(?im)^\s*(?:H3C|HPE?|HP)\s+(.+?)\s+uptime is").captures(ver).map(|m| m[1].trim().to_string()).unwrap_or_default();
    let bl = out.get("display boot-loader").map(String::as_str).unwrap_or("").to_string();
    // the running image: Comware 7 "Current software images:" + file lines, Comware 5 "The current boot app is: flash:/x.bin"
    let mut section = String::new();
    let (mut cur, mut main): (Vec<String>, Vec<String>) = (vec![], vec![]);
    for line in bl.lines() {
        let t = line.trim();
        if let Some(m) = re!(r"(?i)^The (current|main|backup) boot app is\s*:\s*(\S*)").captures(t) {
            let v = m[2].to_string();
            if !v.is_empty() && !v.ends_with('/') && !v.ends_with(':') { if &m[1].to_lowercase() == "current" { cur.push(v) } else if &m[1].to_lowercase() == "main" { main.push(v) } }
            continue;
        }
        if re!(r"(?i)^Current software images").is_match(t) { section = "cur".into(); continue; }
        if re!(r"(?i)^Main startup software images").is_match(t) { section = "main".into(); continue; }
        if re!(r"(?i)^(Backup startup software images|Software images on)").is_match(t) { section.clear(); continue; }
        if re!(r"(?i)^[a-z0-9]+:/\S+$").is_match(t) { if section == "cur" { cur.push(t.to_string()) } else if section == "main" { main.push(t.to_string()) } }
    }
    let file_of = |p: &str| p.rsplit(['/', ':']).next().unwrap_or("").to_string();
    f.running_image = cur.first().cloned().or_else(|| re!(r"(?i)Boot image:\s*(\S+)").captures(ver).map(|m| m[1].to_string())).unwrap_or_default();
    f.platform = re!(r"(?i)^([A-Za-z0-9_]+)-CMW\d{3}").captures(&file_of(&f.running_image)).map(|m| comware_platform(&m[1])).unwrap_or_default();
    // the images the switch boots next: the same as the running ones, or something is staged already
    let lc = |v: &Vec<String>| { let mut x: Vec<String> = v.iter().map(|p| file_of(p).to_lowercase()).collect(); x.sort(); x.dedup(); x };
    f.booted_bank = lc(&cur).join(" ");
    f.default_bank = lc(&main).join(" ");
    f.boot = bl;
    let dir = out.get("dir").cloned().unwrap_or_default();
    if let Some(m) = re!(r"(?i)\((\d+) KB free").captures(&dir) { f.free.insert("flash:".into(), m[1].parse::<u64>().unwrap_or(0) * 1024); }
    f.listing.insert("flash:".into(), dir);
    let irf = out.get("display irf").map(String::as_str).unwrap_or("");
    for m in re!(r"(?im)^\s*(\*?)\+?\s*(\d{1,2})\s+(?:\d{1,2}\s+)?(Master|Standby|Slave|Loading)\b").captures_iter(irf) {
        let n: u32 = m[2].parse().unwrap_or(0);
        if n == 0 || f.members.contains(&n) { continue; }
        f.members.push(n);
        if &m[1] == "*" || m[3].eq_ignore_ascii_case("master") { if f.active_member == 0 { f.active_member = n; } }
        if m[3].eq_ignore_ascii_case("loading") { f.members_not_ready.push(n); }
    }
    if f.members.is_empty() { f.members.push(1); }
    if f.active_member == 0 { f.active_member = f.members[0]; }
    f.stacked = f.members.len() > 1;
}

/// Cisco: the read-only commands and what they say. `out` = command -> output.
pub fn parse_cisco(f: &mut Facts, out: &HashMap<String, String>) {
    let ver = out.get("show version").map(String::as_str).unwrap_or("");
    f.os = os_of("cisco", ver);
    f.version = re!(r"(?m)Cisco IOS[ -]XE Software,\s*Version\s+([0-9][0-9A-Za-z.()]*)").captures(ver)
        .or_else(|| re!(r"(?i)\bVersion\s+([0-9][0-9A-Za-z.()]*)").captures(ver)).map(|m| m[1].to_string()).unwrap_or_default();
    f.running_image = re!(r#"(?i)System image file is "([^"]+)""#).captures(ver).map(|m| m[1].to_string()).unwrap_or_default();
    let base = f.running_image.rsplit(['/', ':']).next().unwrap_or("").to_string();
    f.install_mode = base.eq_ignore_ascii_case("packages.conf");
    f.model = re!(r"(?im)^\s*Model Number\s*:\s*(\S+)").captures(ver).map(|m| m[1].to_string())
        .or_else(|| re!(r"(?i)\bcisco\s+((?:WS-)?C\d{4}[A-Z0-9\-+]*)").captures(ver).map(|m| m[1].to_string())).unwrap_or_default();
    f.platform = if f.install_mode { iosxe_family_for_model(&f.model).unwrap_or("").to_string() } else { base.split('.').next().unwrap_or("").to_string() };
    let sw = out.get("show switch").map(String::as_str).unwrap_or("");
    for m in re!(r"(?m)^\s*(\*?)\s*(\d{1,2})\s+(Active|Standby|Member|Master|Slave)\b[^\n]*").captures_iter(sw) {
        let n: u32 = m[2].parse().unwrap_or(0);
        if n == 0 { continue; }
        f.members.push(n);
        if &m[1] == "*" { f.active_member = n; }
        if !re!(r"(?i)\bReady\b").is_match(&m[0]) { f.members_not_ready.push(n); }
    }
    if f.members.is_empty() { f.members.push(1); }
    if f.active_member == 0 { f.active_member = f.members[0]; }
    f.stacked = f.members.len() > 1;
    for (k, v) in out {
        if let Some(fs) = k.strip_prefix("show ").filter(|x| re!(r"^flash\d{0,2}:$").is_match(x)) {
            if let Some(m) = re!(r"(?i)\((\d+) bytes free\)|(\d+) bytes (?:available|free)").captures(v) {
                let n = m.get(1).or(m.get(2)).and_then(|x| x.as_str().parse().ok()).unwrap_or(0);
                f.free.insert(fs.to_string(), n);
            }
            f.listing.insert(fs.to_string(), v.clone());
        }
    }
    f.boot = out.get("show boot").cloned().unwrap_or_default();
    if let Some(rc) = out.get("show running-config") { f.scp_server = Some(re!(r"(?m)^\s*ip scp server enable").is_match(rc)); }
}

pub fn iosxe_family_for_model(model: &str) -> Option<&'static str> {
    let m = model.to_uppercase();
    if m.starts_with("C9200") { Some("cat9k_lite_iosxe") }
    else if ["C9300", "C9400", "C9500", "C9600"].iter().any(|p| m.starts_with(p)) { Some("cat9k_iosxe") }
    else if m.starts_with("WS-C3650") || m.starts_with("WS-C3850") { Some("cat3k_caa-universalk9") }
    else { None }
}

pub fn parse_aruba(f: &mut Facts, out: &HashMap<String, String>) {
    f.os = "aruba".into();
    let ver = out.get("show version").map(String::as_str).unwrap_or("");
    if let Some(m) = re!(r"\b([A-Z]{1,2})\.(\d{2}\.\d{2}\.\d{4})\b").captures(ver) { f.platform = m[1].to_string(); f.version = m[2].to_string(); }
    f.booted_bank = re!(r"(?im)^\s*Boot Image:\s*(Primary|Secondary)").captures(ver).map(|m| m[1].to_lowercase()).unwrap_or_default();
    let fl = out.get("show flash").map(String::as_str).unwrap_or("");
    for bank in ["primary", "secondary"] {
        let p = format!(r"(?im)^\s*{bank} Image\s*:\s*(\d+)\s+(?:\S+\s+)?([A-Z]{{1,2}}\.\d{{2}}\.\d{{2}}\.\d{{4}})?");
        if let Some(m) = rx(&p).captures(fl) {
            f.banks.insert(bank.into(), (m.get(2).map(|x| x.as_str().to_string()).unwrap_or_default(), m[1].parse().unwrap_or(0), String::new()));
        }
    }
    f.default_bank = re!(r"(?im)^\s*Default Boot(?: Image)?\s*:\s*(Primary|Secondary)").captures(fl).map(|m| m[1].to_lowercase()).unwrap_or_default();
    let sys = out.get("show system").map(String::as_str).unwrap_or("");
    f.model = re!(r"(?im)^\s*(?:Product Name|System Name)\s*:\s*(.+?)\s*$").captures(sys).map(|m| m[1].to_string()).unwrap_or_default();
    if let Some(rc) = out.get("show running-config") { f.scp_server = Some(re!(r"(?m)^\s*ip ssh filetransfer").is_match(rc)); }
}

pub fn parse_arubacx(f: &mut Facts, out: &HashMap<String, String>, target_ip: &str) {
    f.os = "arubacx".into();
    let ver = out.get("show version").map(String::as_str).unwrap_or("");
    if let Some(m) = re!(r"(?im)^\s*Version\s*:\s*([A-Z]{2})\.(10\.\d{2}\.\d{4})").captures(ver) { f.platform = m[1].to_string(); f.version = m[2].to_string(); }
    f.booted_bank = re!(r"(?im)^\s*Active Image\s*:\s*(primary|secondary)").captures(ver).map(|m| m[1].to_lowercase()).unwrap_or_default();
    let im = out.get("show images").map(String::as_str).unwrap_or("");
    let mut cur = String::new();
    for line in im.lines() {
        if let Some(m) = re!(r"(?i)\b(Primary|Secondary) Image\s*$").captures(line.trim()) { cur = m[1].to_lowercase(); f.banks.entry(cur.clone()).or_default(); continue; }
        if cur.is_empty() { continue; }
        let e = f.banks.entry(cur.clone()).or_default();
        if let Some(m) = re!(r"(?i)^\s*Version\s*:\s*(\S+)").captures(line) { e.0 = m[1].to_string(); }
        if let Some(m) = re!(r"(?i)^\s*Size\s*:\s*(\d+)\s*MB").captures(line) { e.1 = m[1].parse::<u64>().unwrap_or(0) * 1024 * 1024; }
        if let Some(m) = re!(r"(?i)^\s*SHA-?256\s*:\s*([0-9a-f]{64})").captures(line) { e.2 = m[1].to_lowercase(); }
    }
    f.default_bank = re!(r"(?im)^\s*Default Image\s*:\s*(primary|secondary)").captures(im).map(|m| m[1].to_lowercase()).unwrap_or_default();
    let sys = out.get("show system").map(String::as_str).unwrap_or("");
    f.model = re!(r"(?im)^\s*Product Name\s*:\s*(.+?)\s*$").captures(sys).map(|m| m[1].to_string()).unwrap_or_default();
    f.series = re!(r"\b(4100i|6000|6100|6200|6300|6400|8100|8320|8325|8360|8400|9300|10000)[A-Z]?\b").captures(&f.model).map(|m| m[1].to_string()).unwrap_or_default();
    let mgmt = out.get("show interface mgmt").map(String::as_str).unwrap_or("");
    f.vrf = if !target_ip.is_empty() && rx(&format!(r"\b{}(/\d+)?\b", regex::escape(target_ip))).is_match(mgmt) { "mgmt".into() } else { "default".into() };
    let vsx = out.get("show vsx status").map(String::as_str).unwrap_or("");
    f.vsx = re!(r"(?i)\bISL\b").is_match(vsx) && !re!(r"(?i)not (configured|enabled)|invalid|unknown command").is_match(vsx);
    f.stacked = out.get("show vsf").map(|v| re!(r"(?m)^\s*[2-9]\s+\S+").is_match(v) && !re!(r"(?i)not (configured|enabled)|invalid|unknown command").is_match(v)).unwrap_or(false);
}

/// the read-only commands that are run to learn the facts above
pub fn fact_cmds(vendor: &str, push: bool) -> Vec<&'static str> {
    let mut v = match vendor {
        "cisco" => vec!["show version", "show switch", "show flash:", "show boot"],
        "aruba" => vec!["show version", "show flash", "show system"],
        "arubacx" => vec!["show version", "show images", "show system", "show interface mgmt", "show vsx status", "show vsf"],
        "comware" => vec!["display version", "display boot-loader", "dir", "display irf"],
        _ => vec![],
    };
    if push && vendor != "arubacx" && vendor != "comware" { v.push("show running-config"); }
    v
}

// ================================================================== the plan for one switch

/// how the image gets onto the switch
#[derive(Clone, Debug, Default)]
pub struct Source {
    /// "tftp" (NETCOLLECT's TFTP server), "push" (scp from this PC), "ext" (the user's own server)
    pub method: String,
    /// ext: tftp, ftp, sftp, scp
    pub proto: String,
    pub host: String,
    pub user: String,
    /// ext: path of the file on the server
    pub path: String,
}

#[derive(Clone, Debug, Default, serde::Serialize)]
pub struct Cmd {
    /// clean, transfer, push, member, verify, boot, reload, commit
    pub phase: String,
    pub cmd: String,
    pub note: String,
}

#[derive(Clone, Debug, Default)]
pub struct Opts {
    pub allow_downgrade: bool,
    pub clean_inactive: bool,
    pub reboot: bool,
}

#[derive(Clone, Debug, Default)]
pub struct SwPlan {
    pub cmds: Vec<Cmd>,
    pub blockers: Vec<String>,
    pub warnings: Vec<String>,
    /// Aruba: the bank the image goes to
    pub bank: String,
    /// the TFTP server address this switch is given
    pub server_ip: String,
}

const PW: &str = "<password>";

fn c(phase: &str, cmd: String, note: &str) -> Cmd { Cmd { phase: phase.into(), cmd, note: note.into() } }

/// What to do on a switch, or why not. Pure: the same inputs always give the same commands.
pub fn plan(im: &Image, f: &Facts, vendor: &str, src: &Source, server_ip: &str, o: &Opts) -> SwPlan {
    let mut p = SwPlan { server_ip: server_ip.to_string(), ..Default::default() };
    let b = &mut p.blockers;
    let w = &mut p.warnings;
    if !["cisco", "aruba", "arubacx", "comware"].contains(&vendor) { b.push(format!("firmware updates are only done for Cisco, ArubaOS-Switch, AOS-CX and Comware - not '{vendor}'")); return p; }
    if f.os == "nxos" { b.push("NX-OS (Nexus) is not updated from NETCOLLECT".into()); return p; }
    let os_ok = match im.kind.as_str() { "aruba" => f.os == "aruba", "arubacx" => f.os == "arubacx", "ios" => f.os == "ios" || f.os == "iosxe", "iosxe" => f.os == "iosxe", "comware" => f.os == "comware", _ => false };
    if !os_ok { b.push(format!("this is {} - the switch runs {}", im.label(), os_name(&f.os))); return p; }
    if f.version.is_empty() { b.push("could not read the running version from the switch".into()); return p; }

    // ---- is the image for this platform?
    match im.kind.as_str() {
        "aruba" => {
            if f.platform.is_empty() { b.push("could not read the platform code (e.g. WC, KB) from 'show version'".into()); }
            else if f.platform != im.platform { b.push(format!("the image is for platform {} - this switch runs {}.{} (platform {}). Pick the {}_xx_xx_xxxx.swi image", im.platform, f.platform, f.version, f.platform, f.platform)); }
        }
        "comware" => {
            let gen = im.models.first().cloned().unwrap_or_default();
            if !f.series.is_empty() && f.series != gen { b.push(format!("the image is for Comware {gen} - this switch runs Comware {}", f.series)); }
            if f.platform.is_empty() { b.push(format!("could not tell the platform from the running image '{}' ('display boot-loader') - its file name does not have the form <platform>-CMWxxx-...", f.running_image)); }
            else if f.platform != im.platform { b.push(format!("the image is for {} - this switch runs {} images ({}). Pick the {}-CMW...ipe / .bin release", im.platform, f.platform, f.running_image, f.platform)); }
        }
        "arubacx" => {
            if f.series.is_empty() { b.push(format!("could not read the model series from 'show system' ('{}')", f.model)); }
            else if !im.models.iter().any(|m| m.eq_ignore_ascii_case(&f.series)) { b.push(format!("the image is for AOS-CX {} - this switch is a {} ({})", im.models.join(" / "), f.series, f.model)); }
            if !im.platform.is_empty() && !f.platform.is_empty() && im.platform != f.platform { b.push(format!("the image contains platform code {} - this switch runs {}.{}", im.platform, f.platform, f.version)); }
        }
        _ => {
            if f.install_mode {
                if f.platform.is_empty() { b.push(format!("the switch runs in install mode (packages.conf) but its model '{}' is not one NETCOLLECT knows the image family of", f.model)); }
                else if im.platform != f.platform { b.push(format!("the image family is {} - this {} needs {}", im.platform, f.model, f.platform)); }
            } else if f.platform.is_empty() {
                b.push(format!("could not read the running image file from 'show version' ('{}')", f.running_image));
            } else if !im.platform.eq_ignore_ascii_case(&f.platform) {
                b.push(format!("the image family is {} - the switch runs {} ({}). The family (model and feature set, e.g. universalk9 / lanbasek9) must be the same", im.platform, f.platform, f.running_image));
            }
        }
    }

    // ---- version
    let run_v = strip_code(&f.version);
    match cmp_version(&im.version, &run_v) {
        std::cmp::Ordering::Equal => b.push(format!("the switch already runs {run_v}")),
        std::cmp::Ordering::Less if !o.allow_downgrade => b.push(format!("{} is older than the running {run_v} - tick 'Allow downgrade' if you really want that", im.version)),
        std::cmp::Ordering::Less => w.push(format!("DOWNGRADE from {run_v} to {}: check the release notes - a downgrade may drop configuration the old release does not know", im.version)),
        std::cmp::Ordering::Greater if im.kind == "comware" => w.push(format!("release {run_v} -> {}: check the release notes for the upgrade path and whether the Boot ROM is updated on the first boot (do not power off)", im.version)),
        std::cmp::Ordering::Greater => {
            let (a, n) = (nums(&run_v), nums(&im.version));
            if a.first() != n.first() { w.push(format!("major version change {run_v} -> {}: read the release notes for the upgrade path; the boot ROM / ROMMON may be updated on the first boot (do not power off, it can take 10+ minutes)", im.version)); }
            else if a.len() > 1 && n.len() > 1 && n[1] > a[1] + 3 { w.push(format!("big jump {run_v} -> {}: check the release notes whether an intermediate version is needed", im.version)); }
        }
    }

    // ---- method support
    let (method, proto) = (src.method.as_str(), src.proto.as_str());
    match (method, vendor) {
        ("push", "arubacx") => b.push("uploading from this PC (SCP) is not offered for AOS-CX - use the NETCOLLECT TFTP server or your own SFTP / TFTP server".into()),
        ("push", "comware") => b.push("uploading from this PC (SCP) is not offered for Comware - use the NETCOLLECT TFTP server or your own TFTP server".into()),
        ("ext", "comware") => {
            if proto != "tftp" { b.push(format!("Comware downloads with TFTP here, not {} - use your TFTP server or NETCOLLECT's", proto.to_uppercase())); }
            if !util::is_ipv4(&src.host) { b.push("enter the IP address of your server".into()); }
            if src.path.is_empty() || !re!(r"^[A-Za-z0-9._\-/]{1,200}$").is_match(&src.path) || src.path.contains("..") { b.push("enter the path of the file on your server (letters, digits, . _ - /)".into()); }
        }
        ("push", _) => match f.scp_server {
            Some(false) if vendor == "cisco" => b.push("SCP upload needs 'ip scp server enable' on the switch (and 'aaa authorization exec' for the user) - enable it, or use the TFTP server".into()),
            Some(false) => b.push("SCP upload needs 'ip ssh filetransfer' on the switch - enable it, or use the TFTP server".into()),
            _ => {}
        },
        ("ext", v) => {
            let ok = match v { "cisco" => ["tftp", "ftp", "scp"].contains(&proto), _ => ["tftp", "sftp"].contains(&proto) };
            if !ok { b.push(format!("{} cannot download with {} - use {}", vendor_name(v), proto.to_uppercase(), if v == "cisco" { "TFTP, FTP or SCP" } else { "TFTP or SFTP" })); }
            if !util::is_ipv4(&src.host) { b.push("enter the IP address of your server".into()); }
            if proto != "tftp" && src.user.is_empty() { b.push("enter the user name for your server".into()); }
            if src.path.is_empty() || !re!(r"^[A-Za-z0-9._\-/]{1,200}$").is_match(&src.path) || src.path.contains("..") { b.push("enter the path of the file on your server (letters, digits, . _ - /)".into()); }
        }
        ("tftp", _) => if server_ip.is_empty() { b.push("this PC has no route to the switch (no address to give it for the TFTP server)".into()); },
        _ => b.push(format!("unknown transfer method '{method}'")),
    }
    if !b.is_empty() { return p; }

    let name = &im.name;
    let rpath = if method == "ext" { src.path.trim_start_matches('/').to_string() } else { name.clone() };
    match vendor {
        "comware" => {
            if !f.members_not_ready.is_empty() { b.push(format!("IRF member(s) {:?} are still loading", f.members_not_ready)); return p; }
            if f.booted_bank.is_empty() { b.push("could not read the running images from 'display boot-loader'".into()); return p; }
            if !f.default_bank.is_empty() && f.default_bank != f.booted_bank { b.push(format!("the main startup images ({}) are not the running ones ({}) - an update is staged already; sort that out first", f.default_bank, f.booted_bank)); return p; }
            let lname = name.to_lowercase();
            if f.running_image.to_lowercase().ends_with(&lname) { b.push(format!("{name} is the image the switch runs now")); return p; }
            if f.listing.get("flash:").map(|l| l.to_lowercase().lines().any(|x| x.trim_end().ends_with(&format!(" {lname}")))).unwrap_or(false) {
                b.push(format!("flash: already has a file named {name} - delete it on the switch first ('delete /unreserved flash:/{name}')")); return p;
            }
            // an .ipe is unpacked into its .bin files next to it
            let ipe = lname.ends_with(".ipe");
            let need = if ipe { im.size * 2 + im.size / 10 } else { im.size + im.size / 20 };
            match f.free.get("flash:").copied() {
                None => b.push("could not read the free space of flash: ('dir')".into()),
                Some(fr) if fr < need => b.push(format!("not enough room in flash: {} MB free, {} MB needed{} - delete an old release on the switch first", fr >> 20, need >> 20, if ipe { " (the .ipe and the files unpacked from it)" } else { "" })),
                _ => {}
            }
            if f.stacked { w.push(format!("IRF ({} members): 'boot-loader ... slot all' copies the release to every member, and all members reboot together - each member needs the same free flash", f.members.len())); }
            if !b.is_empty() { return p; }
            match method {
                "tftp" => p.cmds.push(c("transfer", format!("tftp {server_ip} get {name} flash:/{name}"), "the switch downloads the image from NETCOLLECT's TFTP server")),
                _ => p.cmds.push(c("transfer", format!("tftp {} get {rpath} flash:/{name}", src.host), "the switch downloads the image from your TFTP server")),
            }
            p.cmds.push(c("verify", format!("dir flash:/{name}"), &format!("the file must have {} bytes", im.size)));
            if f.series == "7" { p.cmds.push(c("verify", format!("md5sum flash:/{name}"), &format!("the MD5 must be {}", im.md5))); }
            p.cmds.push(c("boot", format!("boot-loader file flash:/{name} slot all main"), if ipe { "unpacks the release and sets it as main startup image on every member (asks [Y/N] - answered Y; no reboot)" } else { "sets the image as main startup image on every member (asks [Y/N] - answered Y; no reboot)" }));
            p.cmds.push(c("verify", "display boot-loader".into(), &format!("the main startup images must be release {}", im.version)));
            if o.reboot { p.cmds.push(c("reload", "reboot".into(), "reboot into the new release (asks [Y/N] - answered Y; a 'save current configuration' question stops NETCOLLECT instead)")); }
        }
        "aruba" | "arubacx" => {
            if f.booted_bank.is_empty() { b.push("could not read which flash bank the switch booted from".into()); return p; }
            if !f.default_bank.is_empty() && f.default_bank != f.booted_bank { b.push(format!("the switch runs from {} but its default boot image is {} - sort that out first (NETCOLLECT always writes the bank the switch is not running from)", f.booted_bank, f.default_bank)); return p; }
            let bank = if f.booted_bank == "primary" { "secondary" } else { "primary" };
            p.bank = bank.into();
            if let Some((v, _, _)) = f.banks.get(bank) { if !v.is_empty() { w.push(format!("the {bank} bank holds {v} now - it is overwritten (the running {} in {} stays as fallback)", f.version, f.booted_bank)); } }
            if f.stacked { w.push("stack: the image is copied to all members, and all members reboot together".into()); }
            if f.vsx { w.push("VSX pair: update and reboot one VSX member at a time, and wait until the pair is in sync before the second (or use 'vsx update-software' on the switch)".into()); }
            if vendor == "aruba" {
                match method {
                    "tftp" => p.cmds.push(c("transfer", format!("copy tftp flash {server_ip} {name} {bank}"), "the switch downloads the image from NETCOLLECT's TFTP server; it asks to overwrite the bank - answered y")),
                    "push" => p.cmds.push(c("push", format!("scp {name} {{user}}@{{switch}}:/os/{bank}"), "NETCOLLECT uploads the image with SCP (no CLI command)")),
                    _ if proto == "tftp" => p.cmds.push(c("transfer", format!("copy tftp flash {} {rpath} {bank}", src.host), "the switch downloads the image from your TFTP server")),
                    _ => p.cmds.push(c("transfer", format!("copy sftp flash {}@{} {rpath} {bank}", src.user, src.host), "the switch downloads the image from your SFTP server; the password is typed when asked")),
                }
                p.cmds.push(c("verify", "show flash".into(), &format!("the {bank} image must now be {}.{} with {} bytes", im.platform, im.version, im.size)));
                p.cmds.push(c("boot", format!("boot set-default flash {bank}"), "boot from the new image at the next reboot (no reboot now)"));
                p.cmds.push(c("verify", "show flash".into(), &format!("'Default Boot Image' must be {bank}")));
                if o.reboot { p.cmds.push(c("reload", "reload".into(), "reboot into the new image - if the switch asks to save the configuration, NETCOLLECT stops instead (nothing is saved)")); }
            } else {
                let vrf = &f.vrf;
                match method {
                    "tftp" => p.cmds.push(c("transfer", format!("copy tftp://{server_ip}/{name} {bank} vrf {vrf}"), "the switch downloads the image from NETCOLLECT's TFTP server")),
                    _ if proto == "tftp" => p.cmds.push(c("transfer", format!("copy tftp://{}/{rpath} {bank} vrf {vrf}", src.host), "the switch downloads the image from your TFTP server")),
                    _ => p.cmds.push(c("transfer", format!("copy sftp://{}@{}/{rpath} {bank} vrf {vrf}", src.user, src.host), "the switch downloads the image from your SFTP server; the password is typed when asked")),
                }
                p.cmds.push(c("verify", "show images".into(), &format!("the {bank} image must now be {} with SHA-256 {}", im.version, &im.sha256[..16.min(im.sha256.len())])));
                p.cmds.push(c("boot", format!("boot set-default {bank}"), "boot from the new image at the next reboot (no reboot now)"));
                p.cmds.push(c("verify", "show images".into(), &format!("'Default Image' must be {bank}")));
                if o.reboot { p.cmds.push(c("reload", format!("boot system {bank}"), "reboot into the new image - if the switch asks to save the configuration, NETCOLLECT stops instead (nothing is saved)")); }
            }
        }
        _ => {
            let other: Vec<u32> = f.members.iter().copied().filter(|n| *n != f.active_member).collect();
            if !f.members_not_ready.is_empty() { b.push(format!("stack member(s) {:?} are not 'Ready'", f.members_not_ready)); return p; }
            let need = im.size + im.size / 20;
            let free = f.free.get("flash:").copied();
            let exists = f.listing.get("flash:").map(|l| rx(&format!(r"(?m)\s{}\s*$", regex::escape(name))).is_match(l)).unwrap_or(false);
            if f.running_image.ends_with(name.as_str()) { b.push(format!("{name} is the image the switch runs now")); return p; }
            if exists { b.push(format!("flash: already has a file named {name} - delete it on the switch first (or check it with 'verify /md5 flash:{name}' and boot it by hand)")); return p; }
            match free {
                None => b.push("could not read the free space of flash: ('show flash:')".into()),
                Some(fr) if fr < need && !(f.install_mode && o.clean_inactive) => b.push(format!("not enough room in flash: {} MB free, {} MB needed{}", fr >> 20, need >> 20, if f.install_mode { " - tick 'Free flash first (install remove inactive)'" } else { " - delete an old image on the switch first" })),
                Some(fr) if f.install_mode && fr < im.size * 2 + im.size / 5 => w.push(format!("flash: {} MB free - 'install add' needs room for the image and the packages extracted from it (about {} MB){}", fr >> 20, (im.size * 22 / 10) >> 20, if o.clean_inactive { "; 'install remove inactive' runs first" } else { "; tick 'Free flash first' if it fails" })),
                _ => {}
            }
            if !f.install_mode && f.stacked {
                for n in &other {
                    let fs = format!("flash{n}:");
                    match f.free.get(&fs) { Some(fr) if *fr < need => b.push(format!("not enough room in {fs} (member {n}): {} MB free, {} MB needed", fr >> 20, need >> 20)), None => b.push(format!("could not read the free space of {fs} (stack member {n})")), _ => {} }
                    if f.listing.get(&fs).map(|l| rx(&format!(r"(?m)\s{}\s*$", regex::escape(name))).is_match(l)).unwrap_or(false) { b.push(format!("{fs} already has a file named {name} - delete it first")); }
                }
            }
            if f.install_mode && !re!(r"(?i)packages\.conf").is_match(&f.boot) { w.push("install mode, but 'show boot' does not point to packages.conf - check the boot variable after the update".into()); }
            if !b.is_empty() { return p; }
            if f.install_mode && o.clean_inactive { p.cmds.push(c("clean", "install remove inactive".into(), "removes old, unused install packages from flash (asks [y/n] - answered y)")); }
            match method {
                "tftp" => p.cmds.push(c("transfer", format!("copy tftp://{server_ip}/{name} flash:{name}"), "the switch downloads the image from NETCOLLECT's TFTP server")),
                "push" => p.cmds.push(c("push", format!("scp {name} {{user}}@{{switch}}:flash:/{name}"), "NETCOLLECT uploads the image with SCP (no CLI command)")),
                _ if proto == "tftp" => p.cmds.push(c("transfer", format!("copy tftp://{}/{rpath} flash:{name}", src.host), "the switch downloads the image from your TFTP server")),
                _ if proto == "ftp" => p.cmds.push(c("transfer", format!("copy ftp://{}:{PW}@{}/{rpath} flash:{name}", src.user, src.host), "the switch downloads the image from your FTP server (the password is part of the URL; it is not written to the logs)")),
                _ => p.cmds.push(c("transfer", format!("copy scp://{}@{}/{rpath} flash:{name}", src.user, src.host), "the switch downloads the image from your SCP server; the password is typed when asked")),
            }
            p.cmds.push(c("verify", format!("verify /md5 flash:{name}"), &format!("the MD5 must be {}", im.md5)));
            if f.install_mode {
                p.cmds.push(c("boot", format!("install add file flash:{name}"), "stages the new packages for all stack members (no reboot)"));
                if o.reboot {
                    p.cmds.push(c("reload", "install activate".into(), "reboots into the new release (asks [y/n] - answered y; a 'save configuration' question stops NETCOLLECT instead). Until it is committed, IOS-XE rolls back by itself when its auto-abort timer runs out"));
                    p.cmds.push(c("commit", "install commit".into(), "only after the switch is back and runs the new version"));
                }
            } else {
                for n in &other {
                    p.cmds.push(c("member", format!("copy flash:{name} flash{n}:{name}"), &format!("copy to stack member {n}")));
                    p.cmds.push(c("verify", format!("verify /md5 flash{n}:{name}"), &format!("the MD5 on member {n} must be {}", im.md5)));
                }
                p.cmds.push(c("boot", "configure terminal".into(), ""));
                p.cmds.push(c("boot", "no boot system".into(), "the old image file stays in flash"));
                p.cmds.push(c("boot", if f.stacked { format!("boot system switch all flash:{name}") } else { format!("boot system flash:{name}") }, "boot the new image at the next reboot"));
                p.cmds.push(c("boot", "end".into(), ""));
                p.cmds.push(c("boot", "write memory".into(), "saves the boot setting (this also saves any other unsaved change in the running-config)"));
                p.cmds.push(c("verify", "show boot".into(), &format!("the boot path must be flash:{name}")));
                if o.reboot { p.cmds.push(c("reload", "reload".into(), "reboot into the new image (asks [confirm] - answered Enter; a 'save configuration' question stops NETCOLLECT instead)")); }
            }
        }
    }
    p
}

pub fn os_name(os: &str) -> &'static str {
    match os { "ios" => "Cisco IOS", "iosxe" => "Cisco IOS-XE", "nxos" => "Cisco NX-OS", "aruba" => "ArubaOS-Switch", "arubacx" => "AOS-CX", "fortinet" => "FortiSwitchOS", "comware" => "Comware", _ => "an unknown OS" }
}
fn vendor_name(v: &str) -> &'static str { match v { "cisco" => "Cisco", "aruba" => "ArubaOS-Switch", "arubacx" => "AOS-CX", "comware" => "Comware", _ => "this switch" } }

// ================================================================== check (read-only) and run

#[derive(Clone)]
struct Sw {
    id: String,
    ip: String,
    hostname: String,
    vendor: String,
    facts: Facts,
    plan: SwPlan,
    error: String,
}

struct FwPlan {
    id: String,
    site: String,
    site_id: String,
    image: Image,
    src: Source,
    opts: Opts,
    login: Login,
    sws: Vec<Sw>,
    created: Instant,
    checked: bool,
    running: bool,
}

static PLANS: Lazy<Mutex<HashMap<String, Arc<Mutex<FwPlan>>>>> = Lazy::new(|| Mutex::new(HashMap::new()));

fn source_from(b: &Obj) -> Result<Source, String> {
    let s = Source { method: util::s(b, "method"), proto: util::s(b, "proto").to_lowercase(), host: util::s(b, "host").trim().to_string(), user: util::s(b, "user").trim().to_string(), path: util::s(b, "srvPath").trim().to_string() };
    if !["tftp", "push", "ext"].contains(&s.method.as_str()) { return Err("choose how the image gets onto the switch".into()); }
    if s.method == "ext" && !["tftp", "ftp", "sftp", "scp"].contains(&s.proto.as_str()) { return Err("choose the protocol of your server".into()); }
    if !s.user.is_empty() && !re!(r"^[A-Za-z0-9._\-]{1,64}$").is_match(&s.user) { return Err("the server user name may only contain letters, digits, '.', '_' and '-'".into()); }
    Ok(s)
}

/// POST /api/fw/check: read every switch (read-only) and plan the update. Runs as a job; returns the plan and job id.
pub fn check(b: &Obj, login: Login) -> Result<Value, String> {
    if !crate::vault::unlocked() { return Err("The vault is locked - unlock it with your passphrase first (Settings).".into()); }
    let im = inspect(Path::new(&util::s(b, "path")))?;
    let src = source_from(b)?;
    let opts = Opts { allow_downgrade: util::b(b, "allowDowngrade"), clean_inactive: util::b(b, "cleanInactive"), reboot: util::b(b, "reboot") };
    let mut sws = vec![];
    for s in util::l(b, "switches") {
        let (id, ip, hostname, vendor) = (util::s(&s, "id"), util::s(&s, "ip").trim().to_string(), util::s(&s, "hostname").trim().to_string(), util::s(&s, "vendor"));
        if id.is_empty() || hostname.is_empty() { return Err("switch without id or hostname".into()); }
        if !util::is_ipv4(&ip) { return Err(format!("{hostname}: the management IP must be an IPv4 address ('{ip}')")); }
        sws.push(Sw { id, ip, hostname, vendor, facts: Facts::default(), plan: SwPlan::default(), error: String::new() });
    }
    if sws.is_empty() { return Err("no switches selected".into()); }
    if sws.len() > 100 { return Err("at most 100 switches at a time".into()); }
    if src.method == "tftp" { tftp::port_free(tftp::PORT)?; }
    let id = util::random_hex(6);
    let job = jobs::create("fwcheck", &util::s(b, "siteId"), &util::s(b, "siteName"));
    let fp = Arc::new(Mutex::new(FwPlan { id: id.clone(), site: util::s(b, "siteName"), site_id: util::s(b, "siteId"), image: im, src, opts, login, sws, created: Instant::now(), checked: false, running: false }));
    {
        let mut all = PLANS.lock().unwrap();
        all.retain(|_, p| p.lock().map(|p| p.running || p.created.elapsed() < Duration::from_secs(4 * 3600)).unwrap_or(false));
        all.insert(id.clone(), fp.clone());
    }
    let (j, pl) = (job.clone(), fp.clone());
    jobs::start(&job, move || {
        let (sws, login, im, src, opts) = { let p = pl.lock().unwrap(); (p.sws.clone(), clone_login(&p.login), p.image.clone(), p.src.clone(), p.opts.clone()) };
        j.d.lock().unwrap().total = sws.len() as i64;
        let items: Vec<Arc<Mutex<Obj>>> = sws.iter().map(|s| j.add_item(crate::obj! { "ip" => s.ip.clone(), "hostname" => s.hostname.clone(), "vendor" => s.vendor.clone(), "status" => "queued", "msg" => "" })).collect();
        let idx: Vec<usize> = (0..sws.len()).collect();
        let results: Mutex<HashMap<usize, Sw>> = Mutex::new(HashMap::new());
        jobs::parallel(&idx, 6, |i| {
            let mut s = sws[*i].clone();
            j.set(&items[*i], "connecting", "");
            match read_switch(&j, &items[*i], &s, &login, src.method == "push", None) {
                Ok((f, _c)) => {
                    s.plan = plan(&im, &f, &s.vendor, &src, &tftp_ip(&src, &s.ip), &opts);
                    s.facts = f;
                    let st = if !s.plan.blockers.is_empty() { "blocked" } else if !s.plan.warnings.is_empty() { "warning" } else { "ok" };
                    j.set(&items[*i], st, &s.plan.blockers.first().cloned().unwrap_or_default());
                }
                Err(e) => { s.error = e.clone(); j.set(&items[*i], "failed", &e); }
            }
            j.inc_done();
            results.lock().unwrap().insert(*i, s);
        }, &j);
        let mut p = pl.lock().unwrap();
        let mut r = results.into_inner().unwrap();
        p.sws = (0..sws.len()).map(|i| r.remove(&i).unwrap_or_else(|| sws[i].clone())).collect();
        p.checked = true;
        Ok(())
    });
    Ok(json!({ "id": id, "job": job.id }))
}

fn clone_login(l: &Login) -> Login { Login { user: l.user.clone(), pw: l.pw.clone(), enable: l.enable.clone(), legacy: l.legacy, parallel: 1, site_key: l.site_key.clone(), telnet: false } }

fn tftp_ip(src: &Source, switch_ip: &str) -> String {
    if src.method == "tftp" { tftp::local_ip_towards(switch_ip).unwrap_or_default() } else { String::new() }
}

/// log in (ssh) and read the facts with read-only commands. `expect_host`: the hostname the prompt must show.
fn read_switch(job: &Arc<jobs::Job>, item: &Arc<Mutex<Obj>>, s: &Sw, login: &Login, push: bool, run_dir: Option<&Path>) -> Result<(Facts, Collector), String> {
    if !["cisco", "aruba", "arubacx", "comware"].contains(&s.vendor.as_str()) { return Err(format!("firmware updates are not done for '{}' switches", if s.vendor.is_empty() { "unknown" } else { &s.vendor })); }
    let (u, p, e) = collector::resolve_login(&s.ip, login);
    if u.is_empty() || p.is_empty() { return Err("no login for this switch - enter one on the Collect page or set a login for the switch".into()); }
    let mut c = Collector {
        job: job.clone(), item: item.clone(), ip: s.ip.clone(), user: u, pw: p, enable_pw: e, run_dir: run_dir.map(Path::to_path_buf).unwrap_or_else(|| app().data_dir.join("changes")),
        known_hosts: collector::known_hosts_path(), vendor: s.vendor.clone(), prompt: String::new(), legacy: login.legacy, telnet: false,
        telnet_fallback: false, user_prompts: 0, gated: None, s: None, host: String::new(),
    };
    c.open_ssh()?;
    let ph = base_host(&c.prompt).to_lowercase();
    let h = s.hostname.to_lowercase();
    if !(ph == h || (ph.len() >= 10 && h.starts_with(&ph))) {
        return Err(format!("{} answers as '{}', not '{}' - wrong device, nothing was done", s.ip, base_host(&c.prompt), s.hostname));
    }
    let mut out: HashMap<String, String> = HashMap::new();
    for cmd in fact_cmds(&s.vendor, push) {
        guard::check(cmd)?;
        let o = c.run_cmd(cmd, 120000).map_err(cerr)?;
        out.insert(cmd.to_string(), o);
    }
    let mut f = Facts { hostname: s.hostname.clone(), ..Default::default() };
    match s.vendor.as_str() {
        "cisco" => {
            parse_cisco(&mut f, &out);
            // stack members' flash (bundle mode copies the image to every member)
            if f.os != "nxos" && !f.install_mode && f.stacked {
                for n in f.members.clone().into_iter().filter(|n| *n != f.active_member) {
                    let cmd = format!("show flash{n}:");
                    guard::check(&cmd)?;
                    let o = c.run_cmd(&cmd, 60000).map_err(cerr)?;
                    out.insert(cmd, o);
                }
                parse_cisco(&mut f, &out);
            }
        }
        "aruba" => parse_aruba(&mut f, &out),
        "comware" => parse_comware(&mut f, &out),
        _ => parse_arubacx(&mut f, &out, &s.ip),
    }
    Ok((f, c))
}

/// GET plan results (after the check job)
pub fn get(id: &str) -> Result<Value, String> {
    let p = PLANS.lock().unwrap().get(id).cloned().ok_or("unknown or expired firmware plan - check the switches again")?;
    let p = p.lock().unwrap();
    Ok(json!({
        "id": p.id, "checked": p.checked, "image": p.image.json(), "method": p.src.method, "proto": p.src.proto, "reboot": p.opts.reboot,
        "switches": p.sws.iter().map(|s| json!({ "id": s.id, "ip": s.ip, "hostname": s.hostname, "vendor": s.vendor, "error": s.error,
            "facts": s.facts.json(), "osName": os_name(&s.facts.os), "bank": s.plan.bank, "serverIp": s.plan.server_ip,
            "blockers": s.plan.blockers, "warnings": s.plan.warnings, "commands": s.plan.cmds,
            "ready": s.error.is_empty() && s.plan.blockers.is_empty() && !s.plan.cmds.is_empty() })).collect::<Vec<_>>(),
    }))
}

/// POST /api/fw/run: the user approved the reviewed commands. Runs the ready switches one after the other.
pub fn run(b: &Obj) -> Result<Value, String> {
    let plan = PLANS.lock().unwrap().get(&util::s(b, "id")).cloned().ok_or("unknown or expired firmware plan - check the switches again")?;
    let ids: Vec<String> = util::l2(b, "switches");
    let (job, n) = {
        let mut p = plan.lock().unwrap();
        if !p.checked { return Err("the check has not finished yet".into()); }
        if p.running { return Err("this update is already running".into()); }
        if p.created.elapsed() > Duration::from_secs(3600) { return Err("the check is older than an hour - check the switches again".into()); }
        let ready: Vec<&Sw> = p.sws.iter().filter(|s| ids.contains(&s.id) && s.error.is_empty() && s.plan.blockers.is_empty() && !s.plan.cmds.is_empty()).collect();
        if ready.is_empty() { return Err("no switch is ready for the update".into()); }
        if ready.len() != ids.len() { return Err("a switch you approved is not ready any more - check again".into()); }
        let n = ready.len();
        if util::s(b, "confirm").trim() != n.to_string() { return Err(format!("type {n} to confirm the update")); }
        if p.src.method == "ext" && p.src.proto != "tftp" && util::s(b, "password").is_empty() { return Err("enter the password for your server".into()); }
        if p.src.method == "ext" && p.src.proto == "ftp" && !re!(r"^[A-Za-z0-9!#%^*()_+=.,~\-]{1,64}$").is_match(&util::s(b, "password")) {
            return Err("this FTP password has characters that cannot go into an FTP URL on the switch - use SCP or TFTP instead".into());
        }
        if jobs::any_running("firmware") { return Err("a firmware update is already running".into()); }
        p.running = true;
        let job = jobs::create("firmware", &p.site_id, &p.site);
        (job, n)
    };
    // the order the user approved (the page puts edge switches first when rebooting)
    let order = ids.clone();
    let password = util::s(b, "password");
    let (j, pl) = (job.clone(), plan.clone());
    jobs::start(&job, move || {
        let r = run_all(&j, &pl, &order, &password);
        if let Some(s) = tftp::current() { if s.file == pl.lock().unwrap().image.path { tftp::stop(); } }
        pl.lock().unwrap().running = false;
        r
    });
    log::info(&format!("firmware update approved: {n} switch(es), job {}", job.id));
    Ok(json!({ "job": job.id }))
}

fn audit(dir: &Path, job: &jobs::Job, host: &str, line: &str, secret: &str) {
    let line = if secret.chars().count() >= 3 { line.replace(secret, "********") } else { line.to_string() };
    let f = dir.join(format!("{}.log", util::safe_name(host)));
    crate::vault::append_line(&f, &format!("{}  {}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"), line.replace('\n', "\n                     ")));
    job.add_log(&format!("{host} \u{203a} {}", line.lines().next().unwrap_or("")));
}

fn run_all(job: &Arc<jobs::Job>, plan: &Arc<Mutex<FwPlan>>, order: &[String], password: &str) -> Result<(), String> {
    let (im, src, opts, login, site, sws) = { let p = plan.lock().unwrap(); (p.image.clone(), p.src.clone(), p.opts.clone(), clone_login(&p.login), p.site.clone(), p.sws.clone()) };
    let dir = app().data_dir.join("changes").join(format!("{}_{}_firmware", chrono::Local::now().format("%Y-%m-%d_%H%M%S"), util::safe_name(&site)));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let todo: Vec<Sw> = order.iter().filter_map(|id| sws.iter().find(|s| &s.id == id).cloned()).collect();
    let summary = json!({ "tool": format!("NETCOLLECT Desktop {}", crate::VERSION), "approved": util::now_s(), "site": site, "image": im.json(), "method": src.method, "proto": src.proto,
        "server": src.host, "reboot": opts.reboot, "switches": todo.iter().map(|s| json!({ "hostname": s.hostname, "ip": s.ip, "from": s.facts.version, "commands": s.plan.cmds })).collect::<Vec<_>>() });
    crate::vault::write_sealed(&dir.join("plan.json"), serde_json::to_string_pretty(&summary).unwrap().as_bytes())?;
    job.d.lock().unwrap().total = todo.len() as i64;
    job.add_log(&format!("Firmware update: {} on {} switch(es), one after the other{}. Audit log: {}", im.name, todo.len(), if opts.reboot { ", each rebooted and checked before the next" } else { ", staged only (no reboot)" }, dir.display()));
    if src.method == "tftp" {
        let ips: Vec<std::net::IpAddr> = todo.iter().filter_map(|s| s.ip.parse().ok()).collect();
        let srv = tftp::start(im.path.clone(), &im.name, ips, tftp::PORT)?;
        job.add_log(&format!("TFTP server started on UDP {} - it only serves {} and only to these switches", srv.port, im.name));
    }
    let items: Vec<Arc<Mutex<Obj>>> = todo.iter().map(|s| job.add_item(crate::obj! { "ip" => s.ip.clone(), "hostname" => s.hostname.clone(), "vendor" => s.vendor.clone(), "status" => "queued", "msg" => "", "from" => s.facts.version.clone(), "to" => im.version.clone() })).collect();
    let mut failed = 0;
    for (i, s) in todo.iter().enumerate() {
        if job.cancelled() {
            for it in &items[i..] { job.set(it, "skipped", "stopped before this switch - nothing was done"); }
            job.add_log("Stopped by you - the remaining switches were not touched.");
            break;
        }
        let it = &items[i];
        match run_one(job, it, s, &im, &src, &opts, &login, password, &dir) {
            Ok(msg) => { job.set(it, "done", &msg); audit(&dir, job, &s.hostname, &format!("DONE: {msg}"), password); }
            Err(e) => {
                failed += 1;
                job.set(it, "failed", &e);
                audit(&dir, job, &s.hostname, &format!("STOPPED: {e}"), password);
                for x in &items[i + 1..] { job.set(x, "skipped", "not started because the previous switch failed"); }
                job.add_log("Stopped: the remaining switches were not touched.");
                break;
            }
        }
        job.inc_done();
    }
    job.add_log(&format!("Firmware update finished{}.", if failed > 0 { " with an error" } else { "" }));
    Ok(())
}

fn run_one(job: &Arc<jobs::Job>, it: &Arc<Mutex<Obj>>, s: &Sw, im: &Image, src: &Source, opts: &Opts, login: &Login, password: &str, dir: &Path) -> Result<String, String> {
    let aud = |l: &str| audit(dir, job, &s.hostname, l, password);
    job.set(it, "connecting", "reading the switch again");
    // read the switch again and plan again: it must give exactly the approved commands
    let (f, mut c) = read_switch(job, it, s, login, src.method == "push", Some(dir))?;
    let server_ip = tftp_ip(src, &s.ip);
    let now = plan(im, &f, &s.vendor, src, &server_ip, opts);
    let same = now.blockers.is_empty() && now.cmds.iter().map(|x| &x.cmd).eq(s.plan.cmds.iter().map(|x| &x.cmd));
    if !same {
        aud(&format!("REFUSED: the switch is not as it was when checked ({}). Nothing was done.", now.blockers.first().cloned().unwrap_or_else(|| "other commands".into())));
        return Err(format!("the switch changed since the check ({}) - nothing was done, check again", now.blockers.first().cloned().unwrap_or_else(|| "the commands would differ".into())));
    }
    aud(&format!("connected as {} - {} {} ({}), plan unchanged", c.user, os_name(&f.os), f.version, if f.install_mode { "install mode" } else if !f.booted_bank.is_empty() { &f.booted_bank } else { "bundle mode" }));
    let os = f.os.clone();
    let real = |cmd: &str| cmd.replace(PW, password);
    let yn = rx(r"(?i)(\[y/n\]|\(y/n\))\??:?\s*$");
    let confirm = rx(r"(?i)\[confirm\]\s*$");
    let dest = rx(r"(?i)destination filename \[[^\]]*\]\?\s*$");
    let pwq = rx(r"(?i)password\s*:\s*$");
    // (Comware 5: "Current configuration will be lost in next startup if you continue. Continue? [Y/N]")
    let save_q = rx(r"(?i)(save|modified|configuration (will|may) be lost).{0,80}(\[(yes/no|y/n)[^\]]*\]|\(y/n\))\??:?\s*$");
    let mut i = 0;
    let mut boot_cleared = false;
    let cmds = s.plan.cmds.clone();
    while i < cmds.len() {
        let x = &cmds[i];
        let cmd = real(&x.cmd);
        match x.phase.as_str() {
            "push" => {
                job.set(it, "uploading", "0%");
                let remote = if s.vendor == "cisco" { format!("flash:/{}", im.name) } else { format!("/os/{}", now.bank) };
                aud(&format!("scp {} -> {}@{}:{remote}", im.name, c.user, s.ip));
                scp_push(job, it, &c.user, &c.pw, &s.ip, &im.path, &remote, login.legacy, im.size)?;
                aud("upload finished (scp exit code 0)");
            }
            "transfer" | "clean" | "member" | "boot" | "commit" => {
                guard::check_firmware(&os, &cmd)?;
                let at = c.prompt.clone();
                let (status, timeout): (&str, u128) = match x.phase.as_str() { "transfer" => ("transferring", 90 * 60_000), "member" => ("copying to stack member", 30 * 60_000), "clean" => ("cleaning flash", 20 * 60_000), "commit" => ("committing", 10 * 60_000), _ if cmd.starts_with("install add") => ("install add", 45 * 60_000), _ if cmd.starts_with("boot-loader file") => ("setting boot (unpacking, copying to members)", 45 * 60_000), _ => ("setting boot", 3 * 60_000) };
                job.set(it, status, "");
                let started = Instant::now();
                let tick = |_c: &Collector| {
                    if x.phase == "transfer" && src.method == "tftp" {
                        if let Some(t) = tftp::current().and_then(|srv| srv.transfer(&s.ip)) {
                            job.set(it, status, &format!("{}% ({} of {} MB)", if t.total > 0 { t.bytes * 100 / t.total } else { 0 }, t.bytes >> 20, t.total >> 20));
                        } else if started.elapsed() > Duration::from_secs(40) {
                            job.set(it, status, "waiting - no request from the switch has reached this PC yet (firewall?)");
                        }
                    } else {
                        job.set(it, status, &format!("{} s", started.elapsed().as_secs()));
                    }
                };
                let answers: Vec<(&Regex, &str)> = vec![(&save_q, "\x03"), (&dest, "\r"), (&confirm, if x.phase == "transfer" || x.phase == "member" { "n\r" } else { "\r" }), (&pwq, ""), (&yn, "y\r")];
                let o = run_fw(&mut c, &cmd, &answers, timeout, password, &tick);
                let o = match o {
                    Ok(o) => o,
                    Err(e) => {
                        aud(&format!("{} {}\n{e}", at.trim_end(), x.cmd));
                        let hint = if x.phase == "transfer" && src.method == "tftp" && tftp::current().and_then(|srv| srv.transfer(&s.ip)).is_none() { " - no request from the switch reached NETCOLLECT's TFTP server: check the Windows firewall (UDP 69) and the route / ACLs between the switch and this PC" } else { "" };
                        let restored = if x.phase == "boot" { restore_boot(&mut c, &f, boot_cleared, password, &aud) } else { String::new() };
                        return Err(format!("'{}': {e}{hint}{restored}", x.cmd));
                    }
                };
                aud(&format!("{} {}{}", at.trim_end(), x.cmd, if o.trim().is_empty() { String::new() } else { format!("\n{}", tail(&o, 4000)) }));
                if save_q.is_match(&o) { return Err(format!("'{}': the switch asked to save the configuration - aborted, nothing saved", x.cmd)); }
                let err = fw_error(&o);
                if let Some(e) = err {
                    let hint = if x.phase == "transfer" && src.method == "tftp" && tftp::current().and_then(|srv| srv.transfer(&s.ip)).is_none() { " - no request from the switch reached NETCOLLECT's TFTP server: check the Windows firewall (UDP 69) and the route / ACLs between the switch and this PC" } else { "" };
                    let restored = if x.phase == "boot" { restore_boot(&mut c, &f, boot_cleared, password, &aud) } else { String::new() };
                    return Err(format!("'{}' failed: {e}{hint}{restored}", x.cmd));
                }
                if cmd == "no boot system" { boot_cleared = true; }
                if x.phase == "transfer" && s.vendor == "cisco" {
                    if let Some(m) = re!(r"(\d+) bytes copied").captures(&o) { if m[1].parse::<u64>().unwrap_or(0) != im.size { return Err(format!("the switch received {} bytes, the image has {} - stopped before the boot setting", &m[1], im.size)); } }
                }
                if x.phase == "transfer" && src.method == "tftp" {
                    if let Some(t) = tftp::current().and_then(|srv| srv.transfer(&s.ip)) { if t.state == "failed" { return Err(format!("the TFTP transfer failed: {}", t.msg)); } }
                }
                if cmd.starts_with("install add") && !re!(r"(?i)SUCCESS").is_match(&o) { return Err("'install add' did not report SUCCESS - stopped, nothing activated".into()); }
                if cmd == "install commit" && !re!(r"(?i)SUCCESS").is_match(&o) { return Err("'install commit' did not report SUCCESS - commit it by hand ('install commit'), or IOS-XE rolls back when its auto-abort timer runs out".into()); }
                if cmd == "write memory" && !re!(r"(?i)\[OK\]|copy complete|building configuration").is_match(&o) { return Err(format!("saving the boot setting was not confirmed: {}", util::trunc(o.trim(), 160))); }
            }
            "verify" => {
                job.set(it, "verifying", "");
                let o = if cmd.starts_with("verify ") || cmd.starts_with("md5sum ") {
                    guard::check_firmware(&os, &cmd)?;
                    let started = Instant::now();
                    run_fw(&mut c, &cmd, &[], 30 * 60_000, password, &|_: &Collector| job.set(it, "verifying", &format!("MD5 {} s", started.elapsed().as_secs())))?
                } else {
                    guard::check(&cmd)?;
                    c.run_cmd(&cmd, 120000).map_err(cerr)?
                };
                aud(&format!("{} {cmd}\n{}", c.prompt.trim_end(), tail(&o, 3000)));
                verify(&os, &cmd, &o, im, &now.bank, i > 0 && cmds[..i].iter().any(|y| y.phase == "boot"))?;
            }
            "reload" => {
                if job.cancelled() { return Err("stopped by you before the reboot - the new image is staged and set as boot image; it starts at the next reboot".into()); }
                guard::check_firmware(&os, &cmd)?;
                job.set(it, "rebooting", "");
                aud(&format!("{} {cmd}", c.prompt.trim_end()));
                reload(&mut c, &cmd, &save_q, &yn, &confirm, password)?;
                aud("the switch is rebooting");
                job.set(it, "rebooting", "waiting for the switch to come back (up to 30 minutes)");
                drop(c);
                wait_back(job, it, &s.ip)?;
                // log in again and check the new version
                let (f2, c2) = (|| -> Result<(Facts, Collector), String> {
                    let mut last = String::new();
                    for attempt in 0..6 {
                        if attempt > 0 { std::thread::sleep(Duration::from_secs(30)); }
                        match read_switch(job, it, s, login, false, Some(dir)) { Ok(x) => return Ok(x), Err(e) => { last = e; } }
                    }
                    Err(format!("the switch answers ping / SSH again but NETCOLLECT cannot log in: {last}"))
                })()?;
                c = c2;
                aud(&format!("back after the reboot: {} {}", os_name(&f2.os), f2.version));
                if cmp_version(&strip_code(&f2.version), &im.version) != std::cmp::Ordering::Equal {
                    return Err(format!("the switch came back with {} instead of {} - check it (Aruba: it may have fallen back to the other bank; IOS-XE: the auto-abort timer restores the old release if not committed)", f2.version, im.version));
                }
                job.set(it, "verifying", &format!("runs {}", f2.version));
            }
            _ => {}
        }
        i += 1;
    }
    Ok(if opts.reboot { format!("{} -> {} (rebooted and checked)", f.version, im.version) } else { format!("{} staged{} - starts at the next reboot", im.version, if now.bank.is_empty() { String::new() } else { format!(" in {}", now.bank) }) })
}

/// Cisco bundle mode: a boot line failed after "no boot system" - put the running image back as boot image,
/// and always leave configuration mode. Returns a note for the error message.
fn restore_boot(c: &mut Collector, f: &Facts, cleared: bool, password: &str, aud: &dyn Fn(&str)) -> String {
    let none = |_: &Collector| {};
    let mut note = String::new();
    if cleared {
        let base = f.running_image.rsplit(['/', ':']).next().unwrap_or("").to_string();
        let in_root = re!(r"^flash:/?[A-Za-z0-9._\-]+$").is_match(&f.running_image);
        let line = if f.stacked { format!("boot system switch all flash:{base}") } else { format!("boot system flash:{base}") };
        if in_root && guard::check_firmware(&f.os, &line).is_ok() {
            if !collector::in_config(&c.prompt) { let _ = run_fw(c, "configure terminal", &[], 20000, password, &none); }
            match run_fw(c, &line, &[], 30000, password, &none) {
                Ok(o) if fw_error(&o).is_none() => { aud(&format!("{line}   (restored the boot image after the error)")); note = format!(" - the boot setting was put back to {base}"); }
                _ => { note = format!(" - WARNING: the boot variable is empty now; set it on the switch with '{line}' and 'write memory' before any reboot"); }
            }
        } else {
            note = format!(" - WARNING: the boot variable is empty now; set it back to {} on the switch before any reboot", f.running_image);
        }
    }
    if collector::in_config(&c.prompt) { let _ = run_fw(c, collector::end_cmd(&f.os), &[], 20000, password, &none); }
    if cleared && note.contains("put back") { let _ = run_fw(c, "write memory", &[], 120000, password, &none); }
    note
}

fn tail(s: &str, n: usize) -> String {
    // copy progress ("!!!!!" / dots) can be long - keep the end
    let s = re!(r"[!.]{40,}").replace_all(s, "!!!…").to_string();
    if s.len() <= n { return s; }
    let mut i = s.len() - n;
    while !s.is_char_boundary(i) { i += 1; }
    format!("…{}", &s[i..])
}

static FW_ERR: Lazy<Regex> = Lazy::new(|| rx(r"(?im)^\s*(%\s*\S.*|.*%error.*|.*invalid input.*|.*incomplete command.*|.*ambiguous command.*|error\b.*|.*\bfailed\b.*|.*\bfailure\b.*|.*unknown command.*|.*not supported.*|.*timed out.*|.*no such file.*|.*permission denied.*|.*not enough (space|memory).*|.*insufficient.*|.*invalid image.*|.*signature (verification )?fail.*|.*aborted.*|.*transfer (did not complete|incomplete).*|.*cannot .*)$"));

pub fn fw_error(out: &str) -> Option<String> {
    FW_ERR.find_iter(out).map(|m| m.as_str().trim().to_string())
        // IOS-XE install prints "... FAILED" for real failures; some harmless lines contain words we look for
        // (Comware 7's TFTP client prints a curl progress table: "% Total    % Received % Xferd ...")
        .find(|l| !re!(r"(?i)^%?\s*(warning|info)\b|0 failed|failed: 0|SUCCESS|^%\s*Total\s+%\s*Received").is_match(l))
}

/// checks the output of a verification command
pub fn verify(os: &str, cmd: &str, out: &str, im: &Image, bank: &str, after_boot: bool) -> Result<(), String> {
    if cmd.starts_with("verify /md5") || cmd.starts_with("md5sum ") {
        if !out.to_lowercase().contains(&im.md5) { return Err(format!("MD5 check failed on the switch ('{cmd}'): expected {} - stopped before the boot setting", im.md5)); }
        return Ok(());
    }
    match os {
        "aruba" if cmd == "show flash" => {
            let mut f = Facts::default();
            parse_aruba(&mut f, &HashMap::from([("show flash".to_string(), out.to_string())]));
            if after_boot {
                if f.default_bank != bank { return Err(format!("'Default Boot Image' is '{}', not {bank} - the boot setting did not take", f.default_bank)); }
            } else {
                let (v, size, _) = f.banks.get(bank).cloned().unwrap_or_default();
                if v != format!("{}.{}", im.platform, im.version) { return Err(format!("the {bank} image is '{v}', not {}.{} - the copy did not work; the boot setting was not changed", im.platform, im.version)); }
                if size != 0 && size != im.size { return Err(format!("the {bank} image has {size} bytes, the file {} - stopped before the boot setting", im.size)); }
            }
            Ok(())
        }
        "arubacx" if cmd == "show images" => {
            let mut f = Facts::default();
            parse_arubacx(&mut f, &HashMap::from([("show images".to_string(), out.to_string())]), "");
            if after_boot {
                if f.default_bank != bank { return Err(format!("'Default Image' is '{}', not {bank} - the boot setting did not take", f.default_bank)); }
            } else {
                let (v, _, sha) = f.banks.get(bank).cloned().unwrap_or_default();
                if strip_code(&v) != im.version { return Err(format!("the {bank} image is '{v}', not {} - the copy did not work; the boot setting was not changed", im.version)); }
                if !sha.is_empty() && sha != im.sha256 { return Err(format!("the SHA-256 of the {bank} image on the switch does not match the file - stopped before the boot setting")); }
            }
            Ok(())
        }
        "comware" if cmd.starts_with("dir flash:/") => {
            let lname = im.name.to_lowercase();
            let size = out.lines().find(|l| l.to_lowercase().trim_end().ends_with(&lname)).and_then(|l| re!(r"(?i)\s-?[r-][w-]\S*\s+(\d+)\s").captures(&format!(" {l}")).and_then(|m| m[1].parse::<u64>().ok()));
            match size {
                Some(n) if n == im.size => Ok(()),
                Some(n) => Err(format!("{} has {n} bytes on the switch, the file {} - the download did not complete; the boot setting was not changed", im.name, im.size)),
                None => Err(format!("{} is not in flash: after the download - the boot setting was not changed", im.name)),
            }
        }
        "comware" if cmd == "display boot-loader" => {
            let mut f = Facts::default();
            parse_comware(&mut f, &HashMap::from([("display boot-loader".to_string(), out.to_string())]));
            let rel = im.version.to_lowercase();
            let lname = im.name.to_lowercase();
            let ok = !f.default_bank.is_empty() && f.default_bank.split(' ').all(|x| x.contains(&rel) || x == lname);
            if !ok { return Err(format!("the main startup images are '{}', not release {} - the boot setting did not take; check 'display boot-loader' on the switch", f.default_bank, im.version)); }
            Ok(())
        }
        "ios" | "iosxe" if cmd == "show boot" => {
            if !out.contains(&im.name) { return Err(format!("'show boot' does not point to {} - the boot setting did not take; check it on the switch", im.name)); }
            Ok(())
        }
        _ => Err(format!("no check known for '{cmd}' on {os}")),
    }
}

/// the host part of a prompt (without mode and # / >, or Comware's < > / [ ])
fn base_host(prompt: &str) -> String { collector::prompt_host(prompt) }

/// Send one generated line and wait for this switch's prompt, answering the questions in `answers`
/// (an empty answer = the password). `tick` runs about once a second (progress).
fn run_fw(c: &mut Collector, cmd: &str, answers: &[(&Regex, &str)], timeout_ms: u128, password: &str, tick: &dyn Fn(&Collector)) -> Result<String, String> {
    let host = c.host_name();
    let prx = collector::prompt_rx(&regex::escape(&host), true);
    let start = c.s().len();
    let nl = c.s().newline();
    c.s().write_raw(&format!("{cmd}{nl}"))?;
    let w = Instant::now();
    let mut handled = start;
    let mut last_tick = Instant::now();
    let mut asked = 0;
    let mut last_len = start;
    let mut quiet = Instant::now();
    loop {
        std::thread::sleep(Duration::from_millis(60));
        if last_tick.elapsed() > Duration::from_secs(1) { tick(c); last_tick = Instant::now(); }
        let len = c.s().len();
        if len != last_len { last_len = len; quiet = Instant::now(); }
        let fresh = vt::clean(&c.s().text_from(handled));
        let last = vt::last_line(&fresh);
        if let Some((r, a)) = answers.iter().find(|(r, _)| r.is_match(&last)) {
            asked += 1;
            if asked > 6 { return Err(format!("the switch keeps asking questions ('{}')", util::trunc(&last, 80))); }
            let _ = r;
            if a.is_empty() {
                if password.is_empty() || password.contains(['\r', '\n']) { return Err("the switch asks for the server password, but none was given".into()); }
                c.s().write_raw(&format!("{password}{nl}"))?;
            } else {
                c.s().write_raw(a)?;
            }
            handled = c.s().len();
            continue;
        }
        let all = vt::clean(&c.s().text_from(start));
        let lines: Vec<&str> = all.split('\n').map(str::trim_end).collect();
        if let Some(li) = lines.iter().rposition(|l| !l.trim().is_empty()) {
            if li > 0 && prx.is_match(lines[li].trim()) && quiet.elapsed() > Duration::from_millis(300) {
                c.prompt = lines[li].trim().to_string();
                return Ok(lines[1..li].join("\n"));
            }
        }
        if c.s().exited() { return Err(format!("connection closed during '{}'", if password.chars().count() >= 3 { cmd.replace(password, "********") } else { cmd.to_string() })); }
        if w.elapsed().as_millis() > timeout_ms { return Err(format!("no prompt within {} minutes (last: {})", timeout_ms / 60000, util::trunc(&last, 80))); }
    }
}

/// start the reboot; Ok once the connection is gone
fn reload(c: &mut Collector, cmd: &str, save_q: &Regex, yn: &Regex, confirm: &Regex, password: &str) -> Result<(), String> {
    let start = c.s().len();
    let nl = c.s().newline();
    c.s().write_raw(&format!("{cmd}{nl}"))?;
    let w = Instant::now();
    let mut handled = start;
    let mut answered = 0;
    loop {
        std::thread::sleep(Duration::from_millis(80));
        if c.s().exited() { return Ok(()); }
        let fresh = vt::clean(&c.s().text_from(handled));
        let last = vt::last_line(&fresh);
        if save_q.is_match(&last) {
            c.s().write_raw("\x03")?;
            std::thread::sleep(Duration::from_millis(800));
            let _ = c.s().write_raw(nl);
            return Err("the switch asked to save the configuration before rebooting - NETCOLLECT never saves on its own, so the reboot was aborted. Save or discard the change on the switch, then reboot it (the new image is staged and set to boot)".into());
        }
        if yn.is_match(&last) || confirm.is_match(&last) {
            answered += 1;
            if answered > 3 { return Err(format!("the switch keeps asking before the reboot ('{}')", util::trunc(&last, 80))); }
            c.s().write_raw(if confirm.is_match(&last) { "\r" } else { "y\r" })?;
            handled = c.s().len();
            continue;
        }
        if let Some(e) = fw_error(&fresh) { return Err(format!("'{cmd}': {e}")); }
        if w.elapsed() > Duration::from_secs(180) {
            let _ = password;
            return Err(format!("the switch did not reboot within 3 minutes after '{cmd}' (last: {})", util::trunc(&last, 80)));
        }
    }
}

/// wait until the switch is gone (if it is not yet), then until SSH answers again
fn wait_back(job: &Arc<jobs::Job>, it: &Arc<Mutex<Obj>>, ip: &str) -> Result<(), String> {
    let addr: std::net::SocketAddr = format!("{ip}:22").parse().map_err(|_| "invalid IP".to_string())?;
    let up = || std::net::TcpStream::connect_timeout(&addr, Duration::from_secs(3)).is_ok();
    let t = Instant::now();
    // give it time to go down (an SSH port that still answers right after the reload command is the old system)
    while t.elapsed() < Duration::from_secs(240) && up() { std::thread::sleep(Duration::from_secs(5)); }
    std::thread::sleep(Duration::from_secs(30));
    while t.elapsed() < Duration::from_secs(30 * 60) {
        if up() {
            job.set(it, "rebooting", "SSH answers again - waiting 30 s for the switch to finish starting");
            std::thread::sleep(Duration::from_secs(30));
            return Ok(());
        }
        job.set(it, "rebooting", &format!("waiting for the switch to come back ({} min)", t.elapsed().as_secs() / 60));
        std::thread::sleep(Duration::from_secs(10));
    }
    Err("the switch did not come back within 30 minutes - check it on the console. The remaining switches were not touched".into())
}

/// upload the image with OpenSSH scp (legacy SCP protocol: switches have no SFTP subsystem for this)
#[allow(clippy::too_many_arguments)]
fn scp_push(job: &Arc<jobs::Job>, it: &Arc<Mutex<Obj>>, user: &str, pw: &str, ip: &str, file: &Path, remote: &str, legacy: bool, size: u64) -> Result<(), String> {
    let ssh = app().ssh_path.clone().ok_or("OpenSSH client not found")?;
    let scp = ssh.with_file_name(if cfg!(windows) { "scp.exe" } else { "scp" });
    if !scp.is_file() { return Err(format!("scp not found next to {}", ssh.display())); }
    let kh = collector::known_hosts_path();
    let mut a: Vec<String> = ["-F", "none", "-o", "StrictHostKeyChecking=accept-new"].iter().map(|x| x.to_string()).collect();
    a.push("-o".into()); a.push(collector::known_hosts_arg(&kh));
    for x in ["-o", "HashKnownHosts=yes", "-o", "PubkeyAuthentication=no", "-o", "GSSAPIAuthentication=no", "-o", "PreferredAuthentications=keyboard-interactive,password", "-o", "NumberOfPasswordPrompts=1", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=12"] { a.push(x.into()); }
    if scp_has_legacy_flag(&app().ssh_version.read().unwrap()) { a.push("-O".into()); }
    if legacy { a.extend(collector::legacy_args()); }
    a.push(file.display().to_string());
    a.push(format!("{user}@{ip}:{remote}"));
    log::info(&format!("{ip}: firmware upload: \"{}\" {}", scp.display(), a.join(" ")));
    #[cfg(windows)]
    let mut sess: Box<dyn crate::session::CliSession> = Box::new(crate::conpty::ConPty::new(&scp, &a, 200, 40)?);
    #[cfg(not(windows))]
    let mut sess: Box<dyn crate::session::CliSession> = Box::new(crate::session::PtySession::new(&scp, &a, &[], 200, 40)?);
    let t = Instant::now();
    let mut handled = 0;
    let mut secrets = 0;
    let _ = size;
    loop {
        std::thread::sleep(Duration::from_millis(200));
        let fresh = vt::clean(&sess.text_from(handled));
        let all = vt::clean(&sess.text_from(0));
        if re!(r"(?i)pass(word|code)[^:\n]*:\s*$").is_match(&vt::last_line(&fresh)) {
            if secrets >= 1 { return Err("scp: authentication failed".into()); }
            sess.send_secret(pw)?;
            secrets += 1;
            handled = sess.len();
            continue;
        }
        if let Some(m) = re!(r"(\d{1,3})%").captures_iter(&all).last() { job.set(it, "uploading", &format!("{}%", &m[1])); }
        if sess.exited() {
            std::thread::sleep(Duration::from_millis(300));
            let code = sess.exit_code();
            let all = vt::clean(&sess.text_from(0));
            if code == "0" { return Ok(()); }
            let why = all.lines().map(str::trim).filter(|l| !l.is_empty() && !l.contains('%')).last().unwrap_or("").to_string();
            return Err(format!("scp failed (exit {code}): {}", util::trunc(&why, 200)));
        }
        if job.cancelled() && t.elapsed() > Duration::from_secs(1) { return Err("upload cancelled - the boot setting was not changed".into()); }
        if t.elapsed() > Duration::from_secs(90 * 60) { return Err("upload did not finish within 90 minutes".into()); }
    }
}

/// OpenSSH 8.7+ (Windows: 9.x) needs -O for the legacy SCP protocol; older versions do not know the option
pub fn scp_has_legacy_flag(ver: &str) -> bool {
    re!(r"OpenSSH[_a-zA-Z]*_(\d+)\.(\d+)").captures(ver).map(|m| { let (a, b): (u32, u32) = (m[1].parse().unwrap_or(0), m[2].parse().unwrap_or(0)); a > 8 || (a == 8 && b >= 7) }).unwrap_or(false)
}

// ================================================================== Windows firewall (UDP 69 for the TFTP server)

pub const FW_RULE: &str = "NETCOLLECT TFTP (firmware updates)";

pub fn firewall_cmds() -> Value {
    let exe = app().exe.display().to_string();
    json!({
        "netsh": format!(r#"netsh advfirewall firewall add rule name="{FW_RULE}" dir=in action=allow protocol=UDP localport=69 program="{exe}" profile=any"#),
        "powershell": format!(r#"New-NetFirewallRule -DisplayName "{FW_RULE}" -Direction Inbound -Action Allow -Protocol UDP -LocalPort 69 -Program "{exe}" -Profile Any"#),
        "remove": format!(r#"netsh advfirewall firewall delete rule name="{FW_RULE}""#),
        "exe": exe,
    })
}

/// is inbound UDP 69 allowed for NETCOLLECT? (Windows Defender Firewall; other firewalls cannot be seen from here)
pub fn firewall_status() -> Value {
    let port = match tftp::port_free(tftp::PORT) { Ok(()) => json!({ "free": true }), Err(e) => json!({ "free": false, "error": e }) };
    if !cfg!(windows) { return json!({ "windows": false, "port": port, "cmds": firewall_cmds() }); }
    let exe = app().exe.display().to_string().replace('\'', "''");
    let ps = format!(r#"$ErrorActionPreference='SilentlyContinue'
$p='{exe}'
Get-NetFirewallProfile | ForEach-Object {{ 'PROFILE|' + $_.Name + '|' + $_.Enabled + '|' + $_.DefaultInboundAction }}
Get-NetConnectionProfile | ForEach-Object {{ 'ACTIVE|' + $_.NetworkCategory }}
Get-NetFirewallApplicationFilter | Where-Object {{ $_.Program -eq $p }} | Get-NetFirewallRule | Where-Object {{ $_.Direction -eq 'Inbound' }} | ForEach-Object {{ $pf = $_ | Get-NetFirewallPortFilter; 'RULE|' + $_.DisplayName + '|' + $_.Action + '|' + $_.Enabled + '|' + $pf.Protocol + '|' + $pf.LocalPort + '|' + $_.Profile }}
Get-NetFirewallPortFilter -Protocol UDP | Where-Object {{ $_.LocalPort -eq '69' }} | Get-NetFirewallRule | Where-Object {{ $_.Direction -eq 'Inbound' }} | ForEach-Object {{ $af = $_ | Get-NetFirewallApplicationFilter; 'PORT|' + $_.DisplayName + '|' + $_.Action + '|' + $_.Enabled + '|' + $af.Program + '|' + $_.Profile }}
"#);
    let out = crate::sys::hidden("powershell").args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &ps]).output();
    let text = match out { Ok(o) => String::from_utf8_lossy(&o.stdout).to_string(), Err(e) => return json!({ "windows": true, "error": format!("could not ask Windows Firewall: {e}"), "port": port, "cmds": firewall_cmds() }) };
    let (mut profiles, mut active, mut allow, mut block) = (vec![], vec![], vec![], vec![]);
    for l in text.lines() {
        let f: Vec<&str> = l.trim().split('|').collect();
        match f.first().copied() {
            Some("PROFILE") if f.len() >= 4 => profiles.push(json!({ "name": f[1], "enabled": f[2].eq_ignore_ascii_case("true"), "inbound": f[3] })),
            Some("ACTIVE") if f.len() >= 2 => active.push(f[1].to_string()),
            Some("RULE") if f.len() >= 7 => {
                let udp69 = (f[4].eq_ignore_ascii_case("UDP") || f[4].eq_ignore_ascii_case("Any")) && (f[5] == "69" || f[5].eq_ignore_ascii_case("Any"));
                if !f[3].eq_ignore_ascii_case("true") || !udp69 { continue; }
                if f[2].eq_ignore_ascii_case("Block") { block.push(f[1].to_string()); } else { allow.push(f[1].to_string()); }
            }
            Some("PORT") if f.len() >= 6 => {
                if !f[3].eq_ignore_ascii_case("true") { continue; }
                let prog_ok = f[4].eq_ignore_ascii_case("Any") || f[4].is_empty() || f[4].eq_ignore_ascii_case(&app().exe.display().to_string());
                if !prog_ok { continue; }
                if f[2].eq_ignore_ascii_case("Block") { block.push(f[1].to_string()); } else { allow.push(f[1].to_string()); }
            }
            _ => {}
        }
    }
    allow.sort(); allow.dedup(); block.sort(); block.dedup();
    let enabled = profiles.iter().any(|p| p["enabled"].as_bool() == Some(true));
    json!({ "windows": true, "profiles": profiles, "active": active, "enabled": enabled, "allow": allow, "block": block,
        "ok": !enabled || (!allow.is_empty() && block.is_empty()), "port": port, "cmds": firewall_cmds() })
}

/// add the inbound rule (Windows asks for administrator rights - UAC)
pub fn firewall_open() -> Result<Value, String> {
    if !cfg!(windows) { return Err("only on Windows".into()); }
    let exe = app().exe.display().to_string();
    if exe.contains(['"', '\'']) { return Err("the program path contains quotes - add the rule by hand with the command shown".into()); }
    let args = format!(r#"advfirewall firewall add rule name="{FW_RULE}" dir=in action=allow protocol=UDP localport=69 program="{exe}" profile=any"#);
    let ps = format!("try {{ $p = Start-Process -FilePath netsh -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '{}'; exit $p.ExitCode }} catch {{ exit 1223 }}", args.replace('\'', "''"));
    let st = crate::sys::hidden("powershell").args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &ps]).status().map_err(|e| e.to_string())?;
    match st.code() {
        Some(0) => { log::info(&format!("firewall: rule '{FW_RULE}' added")); Ok(firewall_status()) }
        Some(1223) => Err("cancelled - Windows asked for administrator rights and that was declined".into()),
        c => Err(format!("netsh could not add the rule (exit {}) - add it by hand with the command shown", c.map(|x| x.to_string()).unwrap_or_else(|| "?".into()))),
    }
}

pub fn status() -> Value {
    tftp::current().map(|s| s.status()).unwrap_or_else(|| json!({ "running": false }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn img(name: &str, size: u64) -> Image {
        let mut i = classify(name).unwrap();
        i.size = size; i.md5 = "0123456789abcdef0123456789abcdef".into(); i.sha256 = "ab".repeat(32); i.path = PathBuf::from(name);
        i
    }
    fn tftp_src() -> Source { Source { method: "tftp".into(), ..Default::default() } }

    #[test]
    fn file_names() {
        let a = classify("WC_16_11_0013.swi").unwrap();
        assert_eq!((a.kind.as_str(), a.platform.as_str(), a.version.as_str()), ("aruba", "WC", "16.11.0013"));
        let x = classify("ArubaOS-CX_6300_6400_10_13_1000.swi").unwrap();
        assert_eq!((x.kind.as_str(), x.models.clone(), x.version.as_str()), ("arubacx", vec!["6300".to_string(), "6400".into()], "10.13.1000"));
        assert_eq!(classify("ArubaOS-CX_6100-6000_10_13_1000.swi").unwrap().models, vec!["6100".to_string(), "6000".into()]);
        let c = classify("c2960x-universalk9-mz.152-7.E9.bin").unwrap();
        assert_eq!((c.kind.as_str(), c.platform.as_str(), c.version.as_str()), ("ios", "c2960x-universalk9-mz", "15.2(7)E9"));
        assert_eq!(classify("c2960-lanbasek9-mz.150-2.SE11.bin").unwrap().version, "15.0(2)SE11");
        let e = classify("cat9k_iosxe.17.09.05.SPA.bin").unwrap();
        assert_eq!((e.kind.as_str(), e.platform.as_str(), e.version.as_str()), ("iosxe", "cat9k_iosxe", "17.09.05"));
        assert_eq!(classify("cat9k_lite_iosxe.17.12.04.SPA.bin").unwrap().platform, "cat9k_lite_iosxe");
        assert_eq!(classify("cat3k_caa-universalk9.16.12.10.SPA.bin").unwrap().platform, "cat3k_caa-universalk9");
        for bad in ["firmware.swi", "FSW_448E-v7-build0123.out", "c2960x-universalk9-tar.152-7.E9.tar", "nxos.9.3.10.bin", "ArubaOS-CX_10_13_1000.swi", "new-image.bin"] {
            assert!(classify(bad).is_err(), "{bad}");
        }
    }

    const CW7_VER: &str = "HPE Comware Software, Version 7.1.070, Release 2612P05\nCopyright (c) 2010-2021 Hewlett Packard Enterprise Development LP\nHPE FF 5940 48XGT 6QSFP+ Switch uptime is 0 weeks, 3 days, 4 hours, 5 minutes\nLast reboot reason : User reboot\n\nBoot image: flash:/5940-cmw710-boot-r2612p05.bin\n";
    const CW7_BL: &str = "Software images on slot 1:\nCurrent software images:\n  flash:/5940-cmw710-boot-r2612p05.bin\n  flash:/5940-cmw710-system-r2612p05.bin\nMain startup software images:\n  flash:/5940-cmw710-boot-r2612p05.bin\n  flash:/5940-cmw710-system-r2612p05.bin\nBackup startup software images:\n  None\n";
    const CW7_DIR: &str = "Directory of flash:\n   0 -rw-   20127744 Dec 01 2026 10:00:00   5940-cmw710-boot-r2612p05.bin\n   1 -rw-  110127744 Dec 01 2026 10:00:00   5940-cmw710-system-r2612p05.bin\n   2 -rw-       6013 Dec 18 2026 09:00:00   startup.cfg\n\n1046512 KB total (782340 KB free)\n";
    const CW7_IRF: &str = "MemberID    Role    Priority  CPU-Mac         Description\n *+1        Master  10        70ba-ef6a-1234  ---\n   2        Standby 1         70ba-ef6a-5678  ---\n--------------------------------------------------\n * indicates the device is the master.\n";
    fn cw_facts() -> Facts {
        let mut f = Facts::default();
        parse_comware(&mut f, &HashMap::from([("display version".to_string(), CW7_VER.to_string()), ("display boot-loader".into(), CW7_BL.into()), ("dir".into(), CW7_DIR.into()), ("display irf".into(), CW7_IRF.into())]));
        f
    }
    #[test]
    fn comware_plan() {
        let a = classify("5940-CMW710-R2612P07.ipe").unwrap();
        assert_eq!((a.kind.as_str(), a.platform.as_str(), a.version.as_str(), a.models.clone()), ("comware", "5940", "2612P07", vec!["7".to_string()]));
        assert_eq!(classify("A5800-CMW520-R1810P16.bin").unwrap().platform, "5800");
        assert_eq!(classify("S5560X_EI-CMW710-R3208P05.ipe").unwrap().platform, "S5560X_EI");
        assert!(classify("5940-CMW710-SYSTEM-R2612P07.bin").is_err());
        let f = cw_facts();
        assert_eq!((f.os.as_str(), f.series.as_str(), f.version.as_str(), f.platform.as_str()), ("comware", "7", "2612P05", "5940"));
        assert_eq!(f.model, "FF 5940 48XGT 6QSFP+ Switch");
        assert_eq!(f.members, vec![1, 2]);
        assert!(f.stacked);
        assert_eq!(f.free["flash:"], 782340 * 1024);
        assert_eq!(f.booted_bank, f.default_bank);
        let im = img("5940-CMW710-R2612P07.ipe", 130_000_000);
        let p = plan(&im, &f, "comware", &tftp_src(), "10.0.0.5", &Opts { reboot: true, ..Default::default() });
        assert!(p.blockers.is_empty(), "{:?}", p.blockers);
        let cmds: Vec<&str> = p.cmds.iter().map(|c| c.cmd.as_str()).collect();
        assert_eq!(cmds, vec!["tftp 10.0.0.5 get 5940-CMW710-R2612P07.ipe flash:/5940-CMW710-R2612P07.ipe", "dir flash:/5940-CMW710-R2612P07.ipe", "md5sum flash:/5940-CMW710-R2612P07.ipe",
            "boot-loader file flash:/5940-CMW710-R2612P07.ipe slot all main", "display boot-loader", "reboot"]);
        for c in &p.cmds { if c.phase != "verify" || c.cmd.starts_with("md5sum") { guard::check_firmware("comware", &c.cmd).unwrap(); } else { guard::check(&c.cmd).unwrap(); } }
        assert!(p.warnings.iter().any(|w| w.contains("IRF")));
        // wrong platform, Comware 5 image, same release, no room, staged already
        assert!(!plan(&img("5130EI-CMW710-R3507P02.ipe", 130_000_000), &f, "comware", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        assert!(!plan(&img("5940-CMW520-R2612P07.bin", 30_000_000), &f, "comware", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        assert!(!plan(&img("5940-CMW710-R2612P05.ipe", 130_000_000), &f, "comware", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        assert!(!plan(&img("5940-CMW710-R2612P07.ipe", 500_000_000), &f, "comware", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        assert!(!plan(&im, &f, "comware", &Source { method: "push".into(), ..Default::default() }, "", &Opts::default()).blockers.is_empty());
        let mut g = f.clone(); g.default_bank = "5940-cmw710-boot-r2612p07.bin 5940-cmw710-system-r2612p07.bin".into();
        assert!(!plan(&im, &g, "comware", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        // checks after the download and after boot-loader
        assert!(verify("comware", "dir flash:/5940-CMW710-R2612P07.ipe", "   3 -rw-  130000000 Dec 18 2026 10:00:00   5940-cmw710-r2612p07.ipe\n", &im, "", false).is_ok());
        assert!(verify("comware", "dir flash:/5940-CMW710-R2612P07.ipe", "   3 -rw-  129000000 Dec 18 2026 10:00:00   5940-cmw710-r2612p07.ipe\n", &im, "", false).is_err());
        assert!(verify("comware", "md5sum flash:/5940-CMW710-R2612P07.ipe", "MD5 digest:\n 0123456789abcdef0123456789abcdef\n", &im, "", false).is_ok());
        assert!(verify("comware", "display boot-loader", &CW7_BL.replace("Main startup software images:\n  flash:/5940-cmw710-boot-r2612p05.bin\n  flash:/5940-cmw710-system-r2612p05.bin", "Main startup software images:\n  flash:/5940-cmw710-boot-r2612p07.bin\n  flash:/5940-cmw710-system-r2612p07.bin"), &im, "", true).is_ok());
        assert!(verify("comware", "display boot-loader", CW7_BL, &im, "", true).is_err());
        assert!(fw_error("  % Total    % Received % Xferd  Average Speed   Time    Time     Time  Current\n100  124M  100  124M    0     0  3245k      0  0:00:39  0:00:39 --:--:-- 3600k").is_none());
        // Comware 5 (HP 5800)
        let mut f5 = Facts::default();
        parse_comware(&mut f5, &HashMap::from([("display version".to_string(), "HP Comware Platform Software\nComware Software, Version 5.20.99, Release 1810P16\nHP A5800-24G Switch with 1 Interface Slot uptime is 0 week, 1 day, 2 hours, 3 minutes\n".to_string()),
            ("display boot-loader".into(), " Slot 1\nThe current boot app is:  flash:/A5800-CMW520-R1810P16.bin\nThe main boot app is:     flash:/A5800-CMW520-R1810P16.bin\nThe backup boot app is:   flash:/\n".into()),
            ("dir".into(), "Directory of flash:/\n   0     -rw-  28451234  Apr 26 2025 12:00:00   a5800-cmw520-r1810p16.bin\n\n126464 KB total (69276 KB free)\n".into())]));
        assert_eq!((f5.series.as_str(), f5.version.as_str(), f5.platform.as_str(), f5.stacked), ("5", "1810P16", "5800", false));
        let p5 = plan(&img("5800-CMW520-R1810P18.bin", 28_500_000), &f5, "comware", &tftp_src(), "10.0.0.5", &Opts::default());
        assert!(p5.blockers.is_empty(), "{:?}", p5.blockers);
        assert!(!p5.cmds.iter().any(|c| c.cmd.starts_with("md5sum")), "no md5sum on Comware 5");
    }
    #[test]
    fn versions() {
        use std::cmp::Ordering::*;
        assert_eq!(cmp_version("16.11.0013", "16.11.0012"), Greater);
        assert_eq!(cmp_version("15.2(7)E9", "15.2(7)E4"), Greater);
        assert_eq!(cmp_version("15.2(7)E10", "15.2(7)E9"), Greater);
        assert_eq!(cmp_version("17.09.05", "17.9.5"), Equal);
        assert_eq!(cmp_version("17.09.04a", "17.09.05"), Less);
        assert_eq!(cmp_version("16.06.04", "16.6.4"), Equal);
        assert_eq!(cmp_version("10.13.1000", "10.12.1010"), Greater);
        assert_eq!(strip_code("FL.10.13.1000"), "10.13.1000");
        assert!(scp_has_legacy_flag("OpenSSH_for_Windows_9.5p1, LibreSSL 3.8.2"));
        assert!(!scp_has_legacy_flag("OpenSSH_for_Windows_8.1p1, LibreSSL 3.0.2"));
    }

    const PV_VER: &str = "Image stamp:    /ws/swbuildm/rel_xxx/code/build/lkm(swbuildm_rel_xxx)\n                Mar 15 2022 10:43:12\n                WC.16.10.0020\n                1234\nBoot Image:     Primary\n";
    const PV_FLASH: &str = "Image           Size (bytes) Date     Version\n--------------- ------------ -------- --------------\nPrimary Image   :   29361234 03/15/22 WC.16.10.0020\nSecondary Image :   29001234 01/11/21 WC.16.10.0012\n\nBoot ROM Version\n----------------\nPrimary Boot ROM Version   : WC.17.02.0006\n\nDefault Boot Image   : Primary\n";

    fn pv_facts() -> Facts {
        let mut f = Facts::default();
        parse_aruba(&mut f, &HashMap::from([("show version".into(), PV_VER.into()), ("show flash".into(), PV_FLASH.into()), ("show system".into(), " System Name        : SW-ACC-1\n".into())]));
        f
    }

    #[test]
    fn provision_plan() {
        let f = pv_facts();
        assert_eq!((f.platform.as_str(), f.version.as_str(), f.booted_bank.as_str(), f.default_bank.as_str()), ("WC", "16.10.0020", "primary", "primary"));
        assert_eq!(f.banks["secondary"].0, "WC.16.10.0012");
        let im = img("WC_16_11_0013.swi", 30_000_000);
        let p = plan(&im, &f, "aruba", &tftp_src(), "10.0.0.5", &Opts::default());
        assert!(p.blockers.is_empty(), "{:?}", p.blockers);
        let cmds: Vec<&str> = p.cmds.iter().map(|c| c.cmd.as_str()).collect();
        assert_eq!(cmds, vec!["copy tftp flash 10.0.0.5 WC_16_11_0013.swi secondary", "show flash", "boot set-default flash secondary", "show flash"]);
        for c in &p.cmds { if c.phase != "verify" { guard::check_firmware("aruba", &c.cmd).unwrap(); } else { guard::check(&c.cmd).unwrap(); } }
        let p = plan(&im, &f, "aruba", &tftp_src(), "10.0.0.5", &Opts { reboot: true, ..Default::default() });
        assert_eq!(p.cmds.last().unwrap().cmd, "reload");
        // wrong platform, same version, downgrade
        assert!(!plan(&img("KB_16_11_0013.swi", 30_000_000), &f, "aruba", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        assert!(!plan(&img("WC_16_10_0020.swi", 30_000_000), &f, "aruba", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        assert!(!plan(&img("WC_16_09_0020.swi", 30_000_000), &f, "aruba", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        let d = plan(&img("WC_16_09_0020.swi", 30_000_000), &f, "aruba", &tftp_src(), "10.0.0.5", &Opts { allow_downgrade: true, ..Default::default() });
        assert!(d.blockers.is_empty() && d.warnings.iter().any(|w| w.contains("DOWNGRADE")));
        // an AOS-CX image on a ProVision switch
        assert!(!plan(&img("ArubaOS-CX_6300_6400_10_13_1000.swi", 300_000_000), &f, "aruba", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        // booted from secondary -> writes primary; default boot differs from running -> blocked
        let mut g = f.clone(); g.booted_bank = "secondary".into(); g.default_bank = "secondary".into();
        assert!(plan(&im, &g, "aruba", &tftp_src(), "10.0.0.5", &Opts::default()).cmds[0].cmd.ends_with(" primary"));
        g.default_bank = "primary".into();
        assert!(!plan(&im, &g, "aruba", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        // verification of show flash after the copy
        let after = PV_FLASH.replace("29001234 01/11/21 WC.16.10.0012", "30000000 12/01/26 WC.16.11.0013");
        assert!(verify("aruba", "show flash", &after, &im, "secondary", false).is_ok());
        assert!(verify("aruba", "show flash", PV_FLASH, &im, "secondary", false).is_err());
        assert!(verify("aruba", "show flash", &after, &im, "secondary", true).is_err());
        assert!(verify("aruba", "show flash", &after.replace("Default Boot Image   : Primary", "Default Boot Image   : Secondary"), &im, "secondary", true).is_ok());
    }

    const CX_VER: &str = "-----------------------------------------------------------------------------\nArubaOS-CX\n(c) Copyright 2017-2023 Hewlett Packard Enterprise Development LP\n-----------------------------------------------------------------------------\nVersion      : FL.10.12.1010\nBuild Date   : 2023-08-01 10:00:00 UTC\nActive Image : primary\n\nService OS Version : FL.01.13.0002\n";
    const CX_IMAGES: &str = "---------------------------------------------------------------------------\nAOS-CX Primary Image\n---------------------------------------------------------------------------\nVersion : FL.10.12.1010\nSize    : 643 MB\nDate    : 2023-08-01 10:00:00 UTC\nSHA-256 : 1111111111111111111111111111111111111111111111111111111111111111\n\n---------------------------------------------------------------------------\nAOS-CX Secondary Image\n---------------------------------------------------------------------------\nVersion : FL.10.10.1040\nSize    : 600 MB\nDate    : 2022-08-01 10:00:00 UTC\nSHA-256 : 2222222222222222222222222222222222222222222222222222222222222222\n\nDefault Image : primary\nBoot Profile Timeout : 5 seconds\n";

    #[test]
    fn aoscx_plan() {
        let mut f = Facts::default();
        parse_arubacx(&mut f, &HashMap::from([("show version".into(), CX_VER.into()), ("show images".into(), CX_IMAGES.into()),
            ("show system".into(), "Hostname               : SW-CORE\nProduct Name           : JL658A 6300M 24SFP+ 4SFP56 Swch\n".into()),
            ("show interface mgmt".into(), "  Address Mode               : static\n  Admin State                : up\n  IPv4 address/subnet-mask   : 10.0.0.2/24\n".into()),
            ("show vsx status".into(), "VSX is not configured\n".into())]), "10.0.0.2");
        assert_eq!((f.platform.as_str(), f.version.as_str(), f.series.as_str(), f.vrf.as_str(), f.vsx), ("FL", "10.12.1010", "6300", "mgmt", false));
        let im = img("ArubaOS-CX_6300_6400_10_13_1000.swi", 400_000_000);
        let p = plan(&im, &f, "arubacx", &tftp_src(), "10.0.0.5", &Opts { reboot: true, ..Default::default() });
        assert!(p.blockers.is_empty(), "{:?}", p.blockers);
        let cmds: Vec<&str> = p.cmds.iter().map(|c| c.cmd.as_str()).collect();
        assert_eq!(cmds, vec!["copy tftp://10.0.0.5/ArubaOS-CX_6300_6400_10_13_1000.swi secondary vrf mgmt", "show images", "boot set-default secondary", "show images", "boot system secondary"]);
        for c in &p.cmds { if c.phase != "verify" { guard::check_firmware("arubacx", &c.cmd).unwrap(); } }
        assert!(!plan(&img("ArubaOS-CX_6100_10_13_1000.swi", 400_000_000), &f, "arubacx", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        assert!(!plan(&im, &f, "arubacx", &Source { method: "push".into(), ..Default::default() }, "", &Opts::default()).blockers.is_empty());
        let ext = Source { method: "ext".into(), proto: "sftp".into(), host: "10.9.9.9".into(), user: "fw".into(), path: "images/ArubaOS-CX_6300_6400_10_13_1000.swi".into() };
        assert_eq!(plan(&im, &f, "arubacx", &ext, "", &Opts::default()).cmds[0].cmd, "copy sftp://fw@10.9.9.9/images/ArubaOS-CX_6300_6400_10_13_1000.swi secondary vrf mgmt");
        let ftp = Source { proto: "ftp".into(), ..ext.clone() };
        assert!(!plan(&im, &f, "arubacx", &ftp, "", &Opts::default()).blockers.is_empty());
        // verification against SHA-256 in show images
        let mut im2 = im.clone(); im2.sha256 = "3".repeat(64);
        let after = CX_IMAGES.replace("FL.10.10.1040", "FL.10.13.1000").replace(&"2".repeat(64), &"3".repeat(64));
        assert!(verify("arubacx", "show images", &after, &im2, "secondary", false).is_ok());
        assert!(verify("arubacx", "show images", &after, &im, "secondary", false).is_err());
        assert!(verify("arubacx", "show images", CX_IMAGES, &im2, "secondary", false).is_err());
    }

    const IOS_VER: &str = "Cisco IOS Software, C2960X Software (C2960X-UNIVERSALK9-M), Version 15.2(7)E4, RELEASE SOFTWARE (fc2)\nROM: Bootstrap program is C2960X boot loader\nSW-ACC-2 uptime is 1 year\nSystem image file is \"flash:/c2960x-universalk9-mz.152-7.E4.bin\"\nModel number                    : WS-C2960X-48FPD-L\n";
    const IOS_FLASH: &str = "Directory of flash:/\n\n    2  -rwx    25165824  Mar 1 1993 00:05:12 +00:00  c2960x-universalk9-mz.152-7.E4.bin\n\n122185728 bytes total (80000000 bytes free)\n";
    const IOS_SWITCH: &str = "Switch/Stack Mac Address : 00aa.bbcc.dd00\n                                           H/W   Current\nSwitch#  Role   Mac Address     Priority Version  State \n----------------------------------------------------------\n*1       Master 00aa.bbcc.dd00     15     4       Ready               \n 2       Member 00aa.bbcc.dd80     1      4       Ready               \n";

    #[test]
    fn cisco_bundle_stack_plan() {
        let mut out: HashMap<String, String> = HashMap::from([("show version".into(), IOS_VER.into()), ("show switch".into(), IOS_SWITCH.into()), ("show flash:".into(), IOS_FLASH.into()),
            ("show boot".into(), "BOOT path-list      : flash:/c2960x-universalk9-mz.152-7.E4.bin\n".into())]);
        out.insert("show flash2:".into(), IOS_FLASH.replace("flash:", "flash2:"));
        let mut f = Facts::default();
        parse_cisco(&mut f, &out);
        assert_eq!((f.os.as_str(), f.version.as_str(), f.platform.as_str(), f.install_mode, f.members.clone(), f.active_member), ("ios", "15.2(7)E4", "c2960x-universalk9-mz", false, vec![1, 2], 1));
        assert_eq!(f.free["flash:"], 80000000);
        let im = img("c2960x-universalk9-mz.152-7.E9.bin", 26_000_000);
        let p = plan(&im, &f, "cisco", &tftp_src(), "10.0.0.5", &Opts::default());
        assert!(p.blockers.is_empty(), "{:?}", p.blockers);
        let cmds: Vec<&str> = p.cmds.iter().map(|c| c.cmd.as_str()).collect();
        assert_eq!(cmds, vec!["copy tftp://10.0.0.5/c2960x-universalk9-mz.152-7.E9.bin flash:c2960x-universalk9-mz.152-7.E9.bin",
            "verify /md5 flash:c2960x-universalk9-mz.152-7.E9.bin", "copy flash:c2960x-universalk9-mz.152-7.E9.bin flash2:c2960x-universalk9-mz.152-7.E9.bin",
            "verify /md5 flash2:c2960x-universalk9-mz.152-7.E9.bin", "configure terminal", "no boot system", "boot system switch all flash:c2960x-universalk9-mz.152-7.E9.bin", "end", "write memory", "show boot"]);
        for c in &p.cmds { if c.cmd != "show boot" { guard::check_firmware("ios", &c.cmd).unwrap(); } }
        // another feature set, not enough flash, file exists, member not ready
        assert!(!plan(&img("c2960x-lanbasek9-mz.152-7.E9.bin", 26_000_000), &f, "cisco", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        assert!(!plan(&img("c2960x-universalk9-mz.152-7.E9.bin", 90_000_000), &f, "cisco", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        let mut g = f.clone(); g.listing.insert("flash:".into(), format!("{IOS_FLASH}    3  -rwx    26000000  Mar 1 1993 00:05:12 +00:00  c2960x-universalk9-mz.152-7.E9.bin\n"));
        assert!(!plan(&im, &g, "cisco", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        let mut g = f.clone(); g.members_not_ready = vec![2];
        assert!(!plan(&im, &g, "cisco", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        assert!(verify("ios", "verify /md5 flash:x", "verify /md5 (flash:x) = 0123456789ABCDEF0123456789ABCDEF", &im, "", false).is_ok());
        assert!(verify("ios", "verify /md5 flash:x", "verify /md5 (flash:x) = ffff", &im, "", false).is_err());
        // FTP URL with the password placeholder (filled in at run time)
        let ftp = Source { method: "ext".into(), proto: "ftp".into(), host: "10.9.9.9".into(), user: "fw".into(), path: "c2960x-universalk9-mz.152-7.E9.bin".into() };
        let p = plan(&im, &f, "cisco", &ftp, "", &Opts::default());
        assert_eq!(p.cmds[0].cmd, "copy ftp://fw:<password>@10.9.9.9/c2960x-universalk9-mz.152-7.E9.bin flash:c2960x-universalk9-mz.152-7.E9.bin");
        assert!(guard::check_firmware("ios", &p.cmds[0].cmd.replace(PW, "S3cret.x")).is_ok());
    }

    #[test]
    fn cisco_install_mode_plan() {
        let ver = "Cisco IOS XE Software, Version 17.09.04a\nCisco IOS Software [Cupertino], Catalyst L3 Switch Software (CAT9K_IOSXE), Version 17.9.4a, RELEASE SOFTWARE (fc3)\nSystem image file is \"flash:packages.conf\"\ncisco C9300-48P (X86) processor with 1300000K bytes of memory.\nModel Number                       : C9300-48P\n";
        let out: HashMap<String, String> = HashMap::from([("show version".into(), ver.into()), ("show switch".into(), "*1       Active   0011.2233.4455     15     V02     Ready\n".into()),
            ("show flash:".into(), "11353194496 bytes total (8000000000 bytes free)\n".into()), ("show boot".into(), "BOOT variable = flash:packages.conf;\n".into())]);
        let mut f = Facts::default();
        parse_cisco(&mut f, &out);
        assert_eq!((f.os.as_str(), f.version.as_str(), f.platform.as_str(), f.install_mode), ("iosxe", "17.09.04a", "cat9k_iosxe", true));
        let im = img("cat9k_iosxe.17.09.05.SPA.bin", 1_200_000_000);
        let p = plan(&im, &f, "cisco", &tftp_src(), "10.0.0.5", &Opts { reboot: true, ..Default::default() });
        assert!(p.blockers.is_empty(), "{:?}", p.blockers);
        let cmds: Vec<&str> = p.cmds.iter().map(|c| c.cmd.as_str()).collect();
        assert_eq!(cmds, vec!["copy tftp://10.0.0.5/cat9k_iosxe.17.09.05.SPA.bin flash:cat9k_iosxe.17.09.05.SPA.bin", "verify /md5 flash:cat9k_iosxe.17.09.05.SPA.bin",
            "install add file flash:cat9k_iosxe.17.09.05.SPA.bin", "install activate", "install commit"]);
        for c in &p.cmds { guard::check_firmware("iosxe", &c.cmd).unwrap(); }
        // a C9200 image on a C9300, a classic IOS image on IOS-XE
        assert!(!plan(&img("cat9k_lite_iosxe.17.09.05.SPA.bin", 500_000_000), &f, "cisco", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        assert!(!plan(&img("c2960x-universalk9-mz.152-7.E9.bin", 26_000_000), &f, "cisco", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        // NX-OS and FortiSwitch are refused
        let mut n = f.clone(); n.os = "nxos".into();
        assert!(!plan(&im, &n, "cisco", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
        assert!(!plan(&im, &f, "fortinet", &tftp_src(), "10.0.0.5", &Opts::default()).blockers.is_empty());
    }

    #[test]
    fn errors_and_questions() {
        assert!(fw_error("%Error opening tftp://10.0.0.5/x.bin (Timed out)").is_some());
        assert!(fw_error("Accessing tftp://10.0.0.5/x.bin...\nLoading x.bin from 10.0.0.5 (via Vlan1): !!!!!!\n[OK - 26000000 bytes]\n26000000 bytes copied in 120.5 secs (215000 bytes/sec)").is_none());
        assert!(fw_error("install_add: START\ninstall_add: Adding PACKAGE\nSUCCESS: install_add  Thu Dec 17").is_none());
        assert!(fw_error("FAILED: install_add : Not enough space").is_some());
        let save_q = rx(r"(?i)(save|modified).{0,80}(\[(yes/no|y/n)[^\]]*\]|\(y/n\))\??:?\s*$");
        assert!(save_q.is_match("System configuration has been modified. Save? [yes/no]:"));
        assert!(save_q.is_match("Do you want to save current configuration [y/n/^C]?"));
        assert!(save_q.is_match("Do you want to save the current configuration (y/n)?"));
        assert!(!save_q.is_match("This will reboot the entire switch and render it unavailable until the process is complete. Continue (y/n)?"));
        assert!(!save_q.is_match("The Secondary OS Image will be deleted, continue [y/n]?"));
    }
}
