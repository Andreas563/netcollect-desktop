//! Writes crashes into the program log: Rust panics (with a backtrace) and, on Windows, fatal exceptions
//! (access violation, stack overflow, heap corruption) that would otherwise end the program without a trace.

pub fn install() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let t = std::thread::current();
        let msg = info.payload().downcast_ref::<&str>().map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned()).unwrap_or_else(|| "?".into());
        let loc = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
        let bt = std::backtrace::Backtrace::force_capture();
        crate::log::error(&format!("PANIC in thread '{}' at {loc}: {msg}\n{bt}", t.name().unwrap_or("?")));
        default(info);
    }));
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Diagnostics::Debug::{AddVectoredExceptionHandler, SetUnhandledExceptionFilter};
        AddVectoredExceptionHandler(1, Some(vectored));
        SetUnhandledExceptionFilter(Some(unhandled));
    }
}

#[cfg(windows)]
fn describe(p: *const windows_sys::Win32::System::Diagnostics::Debug::EXCEPTION_POINTERS) -> String {
    unsafe {
        if p.is_null() || (*p).ExceptionRecord.is_null() { return "unknown exception".into(); }
        let r = &*(*p).ExceptionRecord;
        let code = r.ExceptionCode as u32;
        let name = match code {
            0xC000_0005 => "access violation",
            0xC000_00FD => "stack overflow",
            0xC000_0374 => "heap corruption",
            0xC000_0409 => "fail-fast / buffer overrun",
            0xC000_001D => "illegal instruction",
            0xC000_0017 => "out of memory",
            _ => "exception",
        };
        let addr = r.ExceptionAddress as usize;
        let mut module = String::new();
        let mut h: windows_sys::Win32::Foundation::HMODULE = std::ptr::null_mut();
        // GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | UNCHANGED_REFCOUNT
        if windows_sys::Win32::System::LibraryLoader::GetModuleHandleExW(0x4 | 0x2, addr as *const u16, &mut h) != 0 {
            let mut buf = [0u16; 260];
            let n = windows_sys::Win32::System::LibraryLoader::GetModuleFileNameW(h, buf.as_mut_ptr(), 260);
            module = format!(" in {} (+0x{:X})", String::from_utf16_lossy(&buf[..n as usize]), addr - h as usize);
        }
        format!("{name} 0x{code:08X} at 0x{addr:X}{module}, thread '{}'", std::thread::current().name().unwrap_or("?"))
    }
}

#[cfg(windows)]
unsafe extern "system" fn vectored(p: *mut windows_sys::Win32::System::Diagnostics::Debug::EXCEPTION_POINTERS) -> i32 {
    // first-chance exceptions are normal; only the ones that end a program are logged
    let code = unsafe { if p.is_null() || (*p).ExceptionRecord.is_null() { 0 } else { (*(*p).ExceptionRecord).ExceptionCode as u32 } };
    if matches!(code, 0xC000_00FD | 0xC000_0374 | 0xC000_0409) {
        crate::log::error(&format!("FATAL: {}", describe(p)));
    }
    0 // EXCEPTION_CONTINUE_SEARCH
}

#[cfg(windows)]
unsafe extern "system" fn unhandled(p: *const windows_sys::Win32::System::Diagnostics::Debug::EXCEPTION_POINTERS) -> i32 {
    crate::log::error(&format!("FATAL (unhandled): {}", describe(p)));
    0 // EXCEPTION_CONTINUE_SEARCH: Windows Error Reporting still gets it
}
