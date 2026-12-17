//! A small read-only TFTP server (RFC 1350 + options RFC 2347/2348/2349) for switch firmware updates.
//!
//! * Serves exactly ONE file (the firmware image the user picked), under one name, and only to the switch
//!   IP addresses of the approved update. Everything else gets a TFTP error and is logged.
//! * Read requests only: write requests (WRQ) are always refused, so nothing can be uploaded to this PC.
//! * Runs only while a firmware update needs it, and is stopped when the update ends.
//! * Large images (AOS-CX ~ 300-500 MB) need more than 65535 blocks: the block number rolls over to 0,
//!   as tftpd64 and the Cisco / Aruba TFTP clients expect. `blksize` is honoured up to 1468 bytes (one
//!   Ethernet frame, no IP fragmentation), `tsize` tells the switch the file size up front.
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use once_cell::sync::Lazy;
use serde_json::{json, Value};

pub const PORT: u16 = 69;
pub const MAX_BLKSIZE: usize = 1468;

#[derive(Clone, Default)]
pub struct Transfer {
    pub client: String,
    pub bytes: u64,
    pub total: u64,
    pub state: String, // "sending", "done", "failed"
    pub msg: String,
    pub started: Option<Instant>,
}

pub struct Server {
    pub file: PathBuf,
    pub name: String,
    pub size: u64,
    pub port: u16,
    allowed: Mutex<Vec<IpAddr>>,
    stop: Arc<AtomicBool>,
    pub transfers: Mutex<HashMap<String, Transfer>>,
    pub events: Mutex<Vec<String>>,
}

static CURRENT: Lazy<Mutex<Option<Arc<Server>>>> = Lazy::new(|| Mutex::new(None));

pub fn current() -> Option<Arc<Server>> { CURRENT.lock().unwrap().clone() }

impl Server {
    fn event(&self, m: &str) {
        crate::log::info(&format!("tftp: {m}"));
        let mut e = self.events.lock().unwrap();
        e.push(format!("{}  {m}", chrono::Local::now().format("%H:%M:%S")));
        if e.len() > 200 { let n = e.len() - 200; e.drain(..n); }
    }
    pub fn allow(&self, ip: IpAddr) { let mut a = self.allowed.lock().unwrap(); if !a.contains(&ip) { a.push(ip); } }
    pub fn transfer(&self, ip: &str) -> Option<Transfer> { self.transfers.lock().unwrap().get(ip).cloned() }
    pub fn status(&self) -> Value {
        let t = self.transfers.lock().unwrap();
        json!({ "running": !self.stop.load(Ordering::SeqCst), "file": self.name, "size": self.size, "port": self.port,
            "transfers": t.values().map(|x| json!({ "client": x.client, "bytes": x.bytes, "total": x.total, "state": x.state, "msg": x.msg })).collect::<Vec<_>>(),
            "events": self.events.lock().unwrap().clone() })
    }
}

/// Start serving `file` as `name` to `allowed` on `port` (69 in the app; tests use a free port).
/// A server that is already running is stopped first.
pub fn start(file: PathBuf, name: &str, allowed: Vec<IpAddr>, port: u16) -> Result<Arc<Server>, String> {
    stop();
    let size = std::fs::metadata(&file).map_err(|e| format!("{}: {e}", file.display()))?.len();
    let sock = UdpSocket::bind(("0.0.0.0", port)).map_err(|e| bind_error(port, &e))?;
    let port = sock.local_addr().map(|a| a.port()).unwrap_or(port);
    sock.set_read_timeout(Some(Duration::from_millis(300))).map_err(|e| e.to_string())?;
    let srv = Arc::new(Server { file, name: name.to_string(), size, port, allowed: Mutex::new(allowed), stop: Arc::new(AtomicBool::new(false)), transfers: Mutex::new(HashMap::new()), events: Mutex::new(vec![]) });
    srv.event(&format!("serving '{}' ({} bytes) on UDP {port}", srv.name, size));
    *CURRENT.lock().unwrap() = Some(srv.clone());
    let s2 = srv.clone();
    std::thread::Builder::new().name("tftp".into()).spawn(move || listen(s2, sock)).map_err(|e| e.to_string())?;
    Ok(srv)
}

pub fn stop() {
    if let Some(s) = CURRENT.lock().unwrap().take() {
        s.stop.store(true, Ordering::SeqCst);
        s.event("stopped");
    }
}

pub fn bind_error(port: u16, e: &std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::AddrInUse {
        format!("UDP port {port} is already in use by another program (another TFTP server such as tftpd64?) - close it, or choose 'Your own server' and use that one")
    } else {
        format!("could not open UDP port {port}: {e}")
    }
}

/// Can this PC open the TFTP port right now? (Another TFTP server running = no.)
pub fn port_free(port: u16) -> Result<(), String> {
    if current().map(|s| s.port == port && !s.stop.load(Ordering::SeqCst)).unwrap_or(false) { return Ok(()); }
    UdpSocket::bind(("0.0.0.0", port)).map(|_| ()).map_err(|e| bind_error(port, &e))
}

/// The address of this PC that a device at `ip` sees (the source address of the route to it). Nothing is sent.
pub fn local_ip_towards(ip: &str) -> Option<String> {
    let s = UdpSocket::bind(("0.0.0.0", 0)).ok()?;
    s.connect((ip, PORT)).ok()?;
    match s.local_addr().ok()?.ip() { IpAddr::V4(v) if !v.is_unspecified() => Some(v.to_string()), _ => None }
}

fn error_packet(code: u16, msg: &str) -> Vec<u8> {
    let mut p = vec![0, 5];
    p.extend_from_slice(&code.to_be_bytes());
    p.extend_from_slice(msg.as_bytes());
    p.push(0);
    p
}

/// RRQ / WRQ: opcode, then NUL-terminated filename, mode, and option/value pairs
pub(crate) fn parse_request(p: &[u8]) -> Option<(u16, String, String, Vec<(String, String)>)> {
    if p.len() < 4 { return None; }
    let op = u16::from_be_bytes([p[0], p[1]]);
    let parts: Vec<String> = p[2..].split(|b| *b == 0).map(|x| String::from_utf8_lossy(x).to_string()).collect();
    if parts.len() < 2 { return None; }
    let mut opts = vec![];
    let mut i = 2;
    while i + 1 < parts.len() {
        if parts[i].is_empty() { break; }
        opts.push((parts[i].to_lowercase(), parts[i + 1].clone()));
        i += 2;
    }
    Some((op, parts[0].clone(), parts[1].to_lowercase(), opts))
}

/// the requested name matches the served one (switches may send "/name" or "./name"; case is ignored)
pub(crate) fn name_matches(req: &str, served: &str) -> bool {
    let r = req.trim().trim_start_matches("./").trim_start_matches(['/', '\\']);
    r.eq_ignore_ascii_case(served)
}

fn listen(srv: Arc<Server>, sock: UdpSocket) {
    let mut buf = [0u8; 1500];
    while !srv.stop.load(Ordering::SeqCst) {
        let (n, from) = match sock.recv_from(&mut buf) { Ok(x) => x, Err(_) => continue };
        let Some((op, name, mode, opts)) = parse_request(&buf[..n]) else { continue };
        let ip = from.ip();
        if !srv.allowed.lock().unwrap().contains(&ip) {
            srv.event(&format!("refused request from {ip} for '{name}': not a switch of this update"));
            let _ = sock.send_to(&error_packet(2, "access violation"), from);
            continue;
        }
        if op == 2 {
            srv.event(&format!("refused upload (WRQ) from {ip} for '{name}': this server is read-only"));
            let _ = sock.send_to(&error_packet(2, "read-only server"), from);
            continue;
        }
        if op != 1 { continue; }
        if !name_matches(&name, &srv.name) {
            srv.event(&format!("{ip} asked for '{name}' - only '{}' is served", srv.name));
            let _ = sock.send_to(&error_packet(1, "file not found"), from);
            continue;
        }
        if mode != "octet" {
            srv.event(&format!("{ip} asked for '{name}' in mode '{mode}' - firmware must be sent binary (octet)"));
            let _ = sock.send_to(&error_packet(0, "only octet mode"), from);
            continue;
        }
        srv.event(&format!("{ip} requests '{name}'{}", if opts.is_empty() { String::new() } else { format!(" (options: {})", opts.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join(", ")) }));
        let s2 = srv.clone();
        let _ = std::thread::Builder::new().name(format!("tftp {ip}")).spawn(move || {
            let r = send_file(&s2, from, &opts);
            let mut t = s2.transfers.lock().unwrap();
            if let Some(x) = t.get_mut(&ip.to_string()) {
                match &r { Ok(()) => { x.state = "done".into(); } Err(e) => { x.state = "failed".into(); x.msg = e.clone(); } }
            }
            drop(t);
            match r { Ok(()) => s2.event(&format!("{ip}: sent completely")), Err(e) => s2.event(&format!("{ip}: transfer failed - {e}")) }
        });
    }
}

fn send_file(srv: &Server, to: SocketAddr, opts: &[(String, String)]) -> Result<(), String> {
    let ip = to.ip().to_string();
    let mut f = File::open(&srv.file).map_err(|e| e.to_string())?;
    let total = f.metadata().map(|m| m.len()).unwrap_or(srv.size);
    srv.transfers.lock().unwrap().insert(ip.clone(), Transfer { client: ip.clone(), bytes: 0, total, state: "sending".into(), msg: String::new(), started: Some(Instant::now()) });
    let sock = UdpSocket::bind(("0.0.0.0", 0)).map_err(|e| e.to_string())?;
    sock.connect(to).map_err(|e| e.to_string())?;
    let mut blksize = 512usize;
    let mut timeout = Duration::from_secs(2);
    let mut oack: Vec<(String, String)> = vec![];
    for (k, v) in opts {
        match k.as_str() {
            "blksize" => if let Ok(b) = v.parse::<usize>() { if b >= 8 { blksize = b.min(MAX_BLKSIZE); oack.push(("blksize".into(), blksize.to_string())); } },
            "tsize" => oack.push(("tsize".into(), total.to_string())),
            "timeout" => if let Ok(t) = v.parse::<u64>() { if (1..=255).contains(&t) { timeout = Duration::from_secs(t); oack.push(("timeout".into(), t.to_string())); } },
            _ => {}
        }
    }
    sock.set_read_timeout(Some(Duration::from_millis(250))).map_err(|e| e.to_string())?;
    // waits for ACK of `want`; resends `pkt` on timeout (5 tries)
    let exchange = |pkt: &[u8], want: u16| -> Result<(), String> {
        for _ in 0..6 {
            if srv.stop.load(Ordering::SeqCst) { return Err("server stopped".into()); }
            sock.send(pkt).map_err(|e| e.to_string())?;
            let t = Instant::now();
            let mut rb = [0u8; 1500];
            while t.elapsed() < timeout {
                let n = match sock.recv(&mut rb) { Ok(n) => n, Err(_) => continue };
                if n < 4 { continue; }
                let op = u16::from_be_bytes([rb[0], rb[1]]);
                let blk = u16::from_be_bytes([rb[2], rb[3]]);
                if op == 5 { return Err(format!("the switch aborted: {}", String::from_utf8_lossy(&rb[4..n]).trim_end_matches('\0'))); }
                if op == 4 && blk == want { return Ok(()); }
            }
        }
        Err(format!("no acknowledgement from the switch for block {want} (timeout)"))
    };
    if !oack.is_empty() {
        let mut p = vec![0u8, 6];
        for (k, v) in &oack { p.extend_from_slice(k.as_bytes()); p.push(0); p.extend_from_slice(v.as_bytes()); p.push(0); }
        exchange(&p, 0)?;
    }
    let mut block: u16 = 1;
    let mut sent: u64 = 0;
    let mut data = vec![0u8; blksize];
    loop {
        f.seek(SeekFrom::Start(sent)).map_err(|e| e.to_string())?;
        let mut n = 0;
        while n < blksize { let r = f.read(&mut data[n..]).map_err(|e| e.to_string())?; if r == 0 { break; } n += r; }
        let mut p = Vec::with_capacity(4 + n);
        p.extend_from_slice(&[0, 3]);
        p.extend_from_slice(&block.to_be_bytes());
        p.extend_from_slice(&data[..n]);
        exchange(&p, block)?;
        sent += n as u64;
        if let Some(x) = srv.transfers.lock().unwrap().get_mut(&ip) { x.bytes = sent; }
        if n < blksize { return Ok(()); }
        block = block.wrapping_add(1); // rollover 65535 -> 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn request_parsing() {
        let mut p = vec![0, 1];
        p.extend_from_slice(b"/WC_16_11_0013.swi\0octet\0blksize\01468\0tsize\00\0");
        let (op, name, mode, opts) = parse_request(&p).unwrap();
        assert_eq!((op, mode.as_str()), (1, "octet"));
        assert!(name_matches(&name, "WC_16_11_0013.swi"));
        assert!(!name_matches("../etc/passwd", "WC_16_11_0013.swi"));
        assert_eq!(opts, vec![("blksize".into(), "1468".into()), ("tsize".into(), "0".into())]);
    }

    /// a tiny client: RRQ with options, ACK every block, returns the received bytes
    fn fetch(port: u16, name: &str, opts: &[(&str, &str)]) -> Result<Vec<u8>, String> {
        let c = UdpSocket::bind("127.0.0.1:0").unwrap();
        c.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let mut rq = vec![0u8, 1];
        rq.extend_from_slice(name.as_bytes()); rq.push(0); rq.extend_from_slice(b"octet"); rq.push(0);
        for (k, v) in opts { rq.extend_from_slice(k.as_bytes()); rq.push(0); rq.extend_from_slice(v.as_bytes()); rq.push(0); }
        c.send_to(&rq, ("127.0.0.1", port)).unwrap();
        let mut out = vec![];
        let mut b = [0u8; 2000];
        let blk = if opts.iter().any(|(k, _)| *k == "blksize") { 1468 } else { 512 };
        loop {
            let (n, from) = c.recv_from(&mut b).map_err(|e| e.to_string())?;
            let op = u16::from_be_bytes([b[0], b[1]]);
            match op {
                6 => { c.send_to(&[0, 4, 0, 0], from).unwrap(); }
                3 => {
                    let no = [b[2], b[3]];
                    out.extend_from_slice(&b[4..n]);
                    c.send_to(&[0, 4, no[0], no[1]], from).unwrap();
                    if n - 4 < blk { return Ok(out); }
                }
                5 => return Err(String::from_utf8_lossy(&b[4..n]).to_string()),
                _ => {}
            }
        }
    }

    #[test]
    fn serves_only_the_file_and_only_reads() {
        let dir = std::env::temp_dir().join(format!("nc-tftp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("img.bin");
        let data: Vec<u8> = (0..(1468 * 3 + 100)).map(|i| (i % 251) as u8).collect();
        std::fs::File::create(&f).unwrap().write_all(&data).unwrap();
        let srv = start(f, "img.bin", vec!["127.0.0.1".parse().unwrap()], 0).unwrap();
        let port = srv.port;
        assert_eq!(fetch(port, "img.bin", &[("blksize", "1468"), ("tsize", "0")]).unwrap(), data);
        assert_eq!(fetch(port, "/IMG.BIN", &[]).unwrap(), data);
        assert!(fetch(port, "other.bin", &[]).is_err());
        stop();
    }
}
