//! A CLI session to a switch: ssh in a pseudo console (ConPTY on Windows), or (only if the user allowed it) telnet.
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::guard;

/// Text received from the device. Positions are byte offsets into `raw` (always on a char boundary).
#[derive(Default)]
pub struct Buf {
    raw: String,
    pending: Vec<u8>,
}
impl Buf {
    /// streaming UTF-8 decode: incomplete sequences wait for the next chunk
    pub fn push(&mut self, bytes: &[u8]) {
        self.pending.extend_from_slice(bytes);
        loop {
            match std::str::from_utf8(&self.pending) {
                Ok(s) => {
                    self.raw.push_str(s);
                    self.pending.clear();
                    return;
                }
                Err(e) => {
                    let good = e.valid_up_to();
                    self.raw.push_str(std::str::from_utf8(&self.pending[..good]).unwrap());
                    match e.error_len() {
                        Some(bad) => {
                            self.raw.push('\u{fffd}');
                            self.pending.drain(..good + bad);
                        }
                        None => {
                            self.pending.drain(..good);
                            return;
                        }
                    }
                }
            }
        }
    }
    pub fn raw_len(&self) -> usize { self.raw.len() }
    pub fn from_pos(&self, pos: usize) -> String { self.from(pos) }
    fn from(&self, pos: usize) -> String {
        let mut p = pos.min(self.raw.len());
        while !self.raw.is_char_boundary(p) {
            p -= 1;
        }
        self.raw[p..].to_string()
    }
}

pub trait CliSession: Send {
    fn len(&self) -> usize;
    fn text_from(&self, pos: usize) -> String;
    fn exited(&mut self) -> bool;
    fn exit_code(&mut self) -> String;
    fn write_raw(&mut self, s: &str) -> Result<(), String>;
    fn newline(&self) -> &'static str;

    /// Send a command line. Every command passes the read-only guard.
    fn send_command(&mut self, cmd: &str) -> Result<(), String> {
        guard::check(cmd)?;
        let nl = self.newline();
        self.write_raw(&format!("{cmd}{nl}"))
    }
    /// Answer a login / enable prompt (username or password). Never logged.
    fn send_secret(&mut self, s: &str) -> Result<(), String> {
        if s.contains('\r') || s.contains('\n') {
            return Err("invalid secret".into());
        }
        let nl = self.newline();
        self.write_raw(&format!("{s}{nl}"))
    }
    /// Only Enter and Space can be sent as keys (prompt refresh / pager), and 'a' - which only answers a
    /// FortiSwitch / FortiGate login disclaimer "(Press 'a' to accept):" (the collector sends it nowhere else).
    fn send_key(&mut self, k: char) -> Result<(), String> {
        match k {
            'a' => self.write_raw("a"),
            '\r' => {
                let nl = self.newline();
                self.write_raw(nl)
            }
            ' ' => self.write_raw(" "),
            _ => Err("key not allowed".into()),
        }
    }
}

// ------------------------------------------------------------------ pseudo console
#[cfg(not(windows))]
pub struct PtySession {
    buf: Arc<Mutex<Buf>>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    _master: Box<dyn portable_pty::MasterPty + Send>,
    reader_done: Arc<AtomicBool>,
}

#[cfg(not(windows))]
impl PtySession {
    pub fn new(exe: &std::path::Path, args: &[String], envs: &[(String, String)], cols: u16, rows: u16) -> Result<Self, String> {
        use portable_pty::{native_pty_system, CommandBuilder, PtySize};
        let pty = native_pty_system();
        let pair = pty
            .openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
            .map_err(|e| format!("could not create pseudo console: {e}"))?;
        let mut cmd = CommandBuilder::new(exe);
        for a in args {
            cmd.arg(a);
        }
        for (k, v) in envs {
            cmd.env(k, v);
        }
        let child = pair.slave.spawn_command(cmd).map_err(|e| format!("could not start ssh: {e}"))?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer: Arc<Mutex<Box<dyn Write + Send>>> =
            Arc::new(Mutex::new(pair.master.take_writer().map_err(|e| e.to_string())?));
        let buf = Arc::new(Mutex::new(Buf::default()));
        let done = Arc::new(AtomicBool::new(false));
        {
            let buf = buf.clone();
            let done = done.clone();
            let w = writer.clone();
            std::thread::Builder::new()
                .name("pty-reader".into())
                .spawn(move || {
                    let mut b = vec![0u8; 16384];
                    loop {
                        match reader.read(&mut b) {
                            Ok(0) | Err(_) => break,
                            Ok(n) => {
                                // ConPTY asks the hosting terminal for the cursor position (DSR) - answer it like a terminal does
                                if b[..n].windows(4).any(|x| x == b"\x1b[6n") {
                                    if let Ok(mut w) = w.lock() {
                                        let _ = w.write_all(b"\x1b[1;1R");
                                        let _ = w.flush();
                                    }
                                }
                                buf.lock().unwrap().push(&b[..n]);
                            }
                        }
                    }
                    done.store(true, Ordering::SeqCst);
                })
                .map_err(|e| e.to_string())?;
        }
        Ok(PtySession { buf, writer, child, _master: pair.master, reader_done: done })
    }
}

#[cfg(not(windows))]
impl CliSession for PtySession {
    fn len(&self) -> usize {
        self.buf.lock().unwrap().raw.len()
    }
    fn text_from(&self, pos: usize) -> String {
        self.buf.lock().unwrap().from(pos)
    }
    fn exited(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(Some(_))) || (self.reader_done.load(Ordering::SeqCst) && !cfg!(windows))
    }
    fn exit_code(&mut self) -> String {
        match self.child.try_wait() {
            Ok(Some(st)) => st.exit_code().to_string(),
            _ => "?".into(),
        }
    }
    fn write_raw(&mut self, s: &str) -> Result<(), String> {
        let mut w = self.writer.lock().unwrap();
        w.write_all(s.as_bytes()).map_err(|e| e.to_string())?;
        w.flush().map_err(|e| e.to_string())
    }
    fn newline(&self) -> &'static str {
        "\r"
    }
}

#[cfg(not(windows))]
impl Drop for PtySession {
    fn drop(&mut self) {
        if !matches!(self.child.try_wait(), Ok(Some(_))) {
            let _ = self.child.kill();
        }
        let _ = self.child.try_wait();
    }
}

// ------------------------------------------------------------------ telnet
/// Minimal telnet client (RFC 854): refuses every option except echo / suppress-go-ahead from the switch.
/// Used only when the user ticked "Try telnet if SSH fails". Commands pass the same read-only guard as SSH.
pub struct TelnetSession {
    buf: Arc<Mutex<Buf>>,
    tcp: Arc<Mutex<TcpStream>>,
    closed: Arc<AtomicBool>,
}

pub fn resolve(host: &str, port: u16) -> Option<SocketAddr> {
    (host, port).to_socket_addrs().ok()?.find(|a| a.is_ipv4())
}

impl TelnetSession {
    pub fn new(host: &str, port: u16, timeout_ms: u64) -> Result<Self, String> {
        let addr = resolve(host, port).ok_or_else(|| format!("telnet: could not resolve {host}"))?;
        let tcp = match TcpStream::connect_timeout(&addr, Duration::from_millis(timeout_ms)) {
            Ok(t) => t,
            Err(e) if e.kind() == std::io::ErrorKind::ConnectionRefused => {
                return Err("telnet: connection refused - telnet is not enabled on the switch".into())
            }
            Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {
                return Err(format!("telnet: connection timed out (port {port})"))
            }
            Err(e) => return Err(format!("telnet: {e}")),
        };
        let _ = tcp.set_nodelay(true);
        let mut rd = tcp.try_clone().map_err(|e| e.to_string())?;
        let tcp = Arc::new(Mutex::new(tcp));
        let buf = Arc::new(Mutex::new(Buf::default()));
        let closed = Arc::new(AtomicBool::new(false));
        {
            let (buf, closed, tcp) = (buf.clone(), closed.clone(), tcp.clone());
            std::thread::Builder::new()
                .name(format!("telnet {host}"))
                .spawn(move || {
                    let mut b = [0u8; 8192];
                    let mut text = Vec::new();
                    let (mut state, mut verb) = (0u8, 0u8); // 0 data, 1 after IAC, 2 after IAC verb, 3 in SB, 4 IAC in SB
                    loop {
                        let n = match rd.read(&mut b) {
                            Ok(0) | Err(_) => break,
                            Ok(n) => n,
                        };
                        text.clear();
                        for &x in &b[..n] {
                            match state {
                                0 => {
                                    if x == 255 { state = 1 } else if x != 0 { text.push(x) }
                                }
                                1 => {
                                    if x == 255 { text.push(255); state = 0 }
                                    else if x == 250 { state = 3 }
                                    else if (251..=254).contains(&x) { verb = x; state = 2 }
                                    else { state = 0 }
                                }
                                2 => {
                                    // WILL echo / suppress-go-ahead: accept; anything else: refuse
                                    let reply = if verb == 251 {
                                        Some([255, if x == 1 || x == 3 { 253 } else { 254 }, x])
                                    } else if verb == 253 {
                                        Some([255, if x == 3 { 251 } else { 252 }, x])
                                    } else { None };
                                    if let Some(r) = reply {
                                        let mut t = tcp.lock().unwrap();
                                        if t.write_all(&r).and_then(|_| t.flush()).is_err() { closed.store(true, Ordering::SeqCst); }
                                    }
                                    state = 0;
                                }
                                3 => { if x == 255 { state = 4 } }
                                _ => { state = if x == 240 { 0 } else { 3 } }
                            }
                        }
                        if !text.is_empty() {
                            buf.lock().unwrap().push(&text);
                        }
                    }
                    closed.store(true, Ordering::SeqCst);
                })
                .map_err(|e| e.to_string())?;
        }
        Ok(TelnetSession { buf, tcp, closed })
    }
}

impl CliSession for TelnetSession {
    fn len(&self) -> usize { self.buf.lock().unwrap().raw.len() }
    fn text_from(&self, pos: usize) -> String { self.buf.lock().unwrap().from(pos) }
    fn exited(&mut self) -> bool { self.closed.load(Ordering::SeqCst) }
    fn exit_code(&mut self) -> String { if self.exited() { "closed".into() } else { "open".into() } }
    fn write_raw(&mut self, s: &str) -> Result<(), String> {
        let mut o = Vec::with_capacity(s.len());
        for &x in s.as_bytes() {
            o.push(x);
            if x == 255 { o.push(255); }
        }
        let mut t = self.tcp.lock().unwrap();
        if t.write_all(&o).and_then(|_| t.flush()).is_err() {
            self.closed.store(true, Ordering::SeqCst);
        }
        Ok(())
    }
    fn newline(&self) -> &'static str { "\r\n" }
}

impl Drop for TelnetSession {
    fn drop(&mut self) {
        self.closed.store(true, Ordering::SeqCst);
        if let Ok(t) = self.tcp.lock() {
            let _ = t.shutdown(std::net::Shutdown::Both);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn utf8_split() {
        let mut b = Buf::default();
        let e = "æøå".as_bytes();
        b.push(&e[..1]);
        b.push(&e[1..3]);
        b.push(&e[3..]);
        assert_eq!(b.raw, "æøå");
        assert_eq!(b.from(2), "øå");
        assert_eq!(b.from(1), "æøå");
    }
}
