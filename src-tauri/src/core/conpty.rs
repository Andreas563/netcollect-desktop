//! Windows pseudo console (ConPTY) for ssh.exe - a direct port of the PtySession of NETCOLLECT 3.21.1
//! (CreatePseudoConsole with no flags, like a person typing in a terminal). Replaces portable-pty on Windows.
#![cfg(windows)]

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows_sys::Win32::Storage::FileSystem::{ReadFile, WriteFile};
use windows_sys::Win32::System::Console::{ClosePseudoConsole, CreatePseudoConsole, COORD, HPCON};
use windows_sys::Win32::System::Pipes::CreatePipe;
use windows_sys::Win32::System::Threading::{
    CreateProcessW, DeleteProcThreadAttributeList, GetExitCodeProcess, InitializeProcThreadAttributeList, TerminateProcess,
    UpdateProcThreadAttribute, WaitForSingleObject, EXTENDED_STARTUPINFO_PRESENT, PROCESS_INFORMATION,
    PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, STARTUPINFOEXW,
};

use crate::session::{Buf, CliSession};

#[derive(Clone, Copy)]
struct H(HANDLE);
unsafe impl Send for H {}
unsafe impl Sync for H {}

pub struct ConPty {
    buf: Arc<Mutex<Buf>>,
    hpc: HPCON,
    attr: Vec<u8>,
    proc_: H,
    thread: H,
    input: H,
    output: H,
    reader_done: Arc<AtomicBool>,
    reader: Option<std::thread::JoinHandle<()>>,
    disposed: bool,
}
unsafe impl Send for ConPty {}

/// Windows command-line quoting for one argument (only when needed)
fn arg(a: &str) -> String {
    if !a.is_empty() && !a.contains([' ', '\t', '"']) { a.to_string() } else { crate::terminal::q(a) }
}

impl ConPty {
    pub fn new(exe: &std::path::Path, args: &[String], cols: i16, rows: i16) -> Result<Self, String> {
        unsafe {
            let (mut in_r, mut in_w, mut out_r, mut out_w): (HANDLE, HANDLE, HANDLE, HANDLE) =
                (std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut());
            if CreatePipe(&mut in_r, &mut in_w, std::ptr::null(), 0) == 0 || CreatePipe(&mut out_r, &mut out_w, std::ptr::null(), 0) == 0 {
                return Err(format!("CreatePipe failed ({})", std::io::Error::last_os_error()));
            }
            let mut hpc: HPCON = 0;
            let hr = CreatePseudoConsole(COORD { X: cols, Y: rows }, in_r, out_w, 0, &mut hpc);
            if hr != 0 {
                for h in [in_r, in_w, out_r, out_w] { CloseHandle(h); }
                return Err(format!("CreatePseudoConsole failed (0x{hr:08X})"));
            }
            let mut size: usize = 0;
            InitializeProcThreadAttributeList(std::ptr::null_mut(), 1, 0, &mut size);
            let mut attr = vec![0u8; size.max(64)];
            let mut me = ConPty {
                buf: Arc::new(Mutex::new(Buf::default())),
                hpc,
                attr: Vec::new(),
                proc_: H(std::ptr::null_mut()),
                thread: H(std::ptr::null_mut()),
                input: H(in_w),
                output: H(out_r),
                reader_done: Arc::new(AtomicBool::new(false)),
                reader: None,
                disposed: false,
            };
            let fail = |me: &mut ConPty, what: &str, r: [HANDLE; 2]| {
                let e = format!("{what} failed ({})", std::io::Error::last_os_error());
                for h in r { CloseHandle(h); }
                me.dispose();
                e
            };
            if InitializeProcThreadAttributeList(attr.as_mut_ptr() as _, 1, 0, &mut size) == 0 {
                return Err(fail(&mut me, "InitializeProcThreadAttributeList", [in_r, out_w]));
            }
            me.attr = attr;
            if UpdateProcThreadAttribute(me.attr.as_mut_ptr() as _, 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize, hpc as *const _, std::mem::size_of::<HPCON>(), std::ptr::null_mut(), std::ptr::null()) == 0 {
                return Err(fail(&mut me, "UpdateProcThreadAttribute", [in_r, out_w]));
            }
            let mut si: STARTUPINFOEXW = std::mem::zeroed();
            si.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
            si.lpAttributeList = me.attr.as_mut_ptr() as _;
            let mut cmd = format!("\"{}\"", exe.display());
            for a in args { cmd.push(' '); cmd.push_str(&arg(a)); }
            let mut wcmd: Vec<u16> = cmd.encode_utf16().chain(std::iter::once(0)).collect();
            let mut pi: PROCESS_INFORMATION = std::mem::zeroed();
            if CreateProcessW(std::ptr::null(), wcmd.as_mut_ptr(), std::ptr::null(), std::ptr::null(), 0, EXTENDED_STARTUPINFO_PRESENT, std::ptr::null(), std::ptr::null(), &si.StartupInfo, &mut pi) == 0 {
                return Err(fail(&mut me, "starting ssh", [in_r, out_w]));
            }
            // the pseudo console owns its ends now
            CloseHandle(in_r);
            CloseHandle(out_w);
            me.proc_ = H(pi.hProcess);
            me.thread = H(pi.hThread);
            let (buf, done, out) = (me.buf.clone(), me.reader_done.clone(), me.output);
            me.reader = Some(
                std::thread::Builder::new()
                    .name("pty-reader".into())
                    .spawn(move || {
                        let out = out;
                        let mut b = vec![0u8; 16384];
                        loop {
                            let mut n: u32 = 0;
                            if ReadFile(out.0, b.as_mut_ptr(), b.len() as u32, &mut n, std::ptr::null_mut()) == 0 || n == 0 { break; }
                            buf.lock().unwrap_or_else(|e| e.into_inner()).push(&b[..n as usize]);
                        }
                        done.store(true, Ordering::SeqCst);
                    })
                    .map_err(|e| e.to_string())?,
            );
            Ok(me)
        }
    }

    fn dispose(&mut self) {
        if self.disposed { return; }
        self.disposed = true;
        unsafe {
            if !self.proc_.0.is_null() && WaitForSingleObject(self.proc_.0, 0) != WAIT_OBJECT_0 {
                TerminateProcess(self.proc_.0, 0);
            }
            // ClosePseudoConsole can block on older Windows until the output is drained: do it on its own thread
            let hpc = std::mem::replace(&mut self.hpc, 0);
            if hpc != 0 {
                let (tx, rx) = mpsc::channel();
                std::thread::spawn(move || { ClosePseudoConsole(hpc); let _ = tx.send(()); });
                let _ = rx.recv_timeout(Duration::from_secs(4));
            }
            if !self.input.0.is_null() { CloseHandle(self.input.0); self.input = H(std::ptr::null_mut()); }
            if let Some(r) = self.reader.take() {
                // the reader ends when the pseudo console is closed; give it up to 2 s
                let w = std::time::Instant::now();
                while !r.is_finished() && w.elapsed() < Duration::from_secs(2) { std::thread::sleep(Duration::from_millis(20)); }
                if r.is_finished() {
                    let _ = r.join();
                    if !self.output.0.is_null() { CloseHandle(self.output.0); }
                } // else: leave the read handle to the reader thread rather than closing it under a pending ReadFile
                self.output = H(std::ptr::null_mut());
            } else if !self.output.0.is_null() {
                CloseHandle(self.output.0);
                self.output = H(std::ptr::null_mut());
            }
            if !self.proc_.0.is_null() { CloseHandle(self.proc_.0); self.proc_ = H(std::ptr::null_mut()); }
            if !self.thread.0.is_null() { CloseHandle(self.thread.0); self.thread = H(std::ptr::null_mut()); }
            if !self.attr.is_empty() { DeleteProcThreadAttributeList(self.attr.as_mut_ptr() as _); self.attr.clear(); }
        }
    }
}

impl CliSession for ConPty {
    fn len(&self) -> usize { self.buf.lock().unwrap_or_else(|e| e.into_inner()).raw_len() }
    fn text_from(&self, pos: usize) -> String { self.buf.lock().unwrap_or_else(|e| e.into_inner()).from_pos(pos) }
    fn exited(&mut self) -> bool { self.proc_.0.is_null() || unsafe { WaitForSingleObject(self.proc_.0, 0) == WAIT_OBJECT_0 } }
    fn exit_code(&mut self) -> String {
        let mut c: u32 = 0;
        if !self.proc_.0.is_null() && unsafe { GetExitCodeProcess(self.proc_.0, &mut c) } != 0 { c.to_string() } else { "?".into() }
    }
    fn write_raw(&mut self, s: &str) -> Result<(), String> {
        if self.input.0.is_null() { return Err("session closed".into()); }
        let b = s.as_bytes();
        let mut off = 0;
        while off < b.len() {
            let mut n: u32 = 0;
            if unsafe { WriteFile(self.input.0, b[off..].as_ptr(), (b.len() - off) as u32, &mut n, std::ptr::null_mut()) } == 0 {
                return Err(format!("write failed ({})", std::io::Error::last_os_error()));
            }
            off += n as usize;
        }
        Ok(())
    }
    fn newline(&self) -> &'static str { "\r" }
}

impl Drop for ConPty {
    fn drop(&mut self) { self.dispose(); }
}
