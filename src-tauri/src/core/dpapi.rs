//! Windows DPAPI (current user), compatible with .NET ProtectedData.Protect/Unprotect, so the vault key and
//! logins saved by NETCOLLECT 3.x can be opened. On other systems (development only) the data is not protected.

#[cfg(windows)]
pub fn protect(data: &[u8], entropy: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CRYPT_INTEGER_BLOB};
    unsafe {
        let inp = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
        let ent = CRYPT_INTEGER_BLOB { cbData: entropy.len() as u32, pbData: entropy.as_ptr() as *mut u8 };
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        // CRYPTPROTECT_UI_FORBIDDEN, like .NET
        if CryptProtectData(&inp, std::ptr::null(), &ent, std::ptr::null(), std::ptr::null(), 0x1, &mut out) == 0 {
            return Err(format!("DPAPI protect failed ({})", windows_sys::Win32::Foundation::GetLastError()));
        }
        let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        windows_sys::Win32::Foundation::LocalFree(out.pbData as _);
        Ok(v)
    }
}

#[cfg(windows)]
pub fn unprotect(data: &[u8], entropy: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Security::Cryptography::{CryptUnprotectData, CRYPT_INTEGER_BLOB};
    unsafe {
        let inp = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
        let ent = CRYPT_INTEGER_BLOB { cbData: entropy.len() as u32, pbData: entropy.as_ptr() as *mut u8 };
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        if CryptUnprotectData(&inp, std::ptr::null_mut(), &ent, std::ptr::null(), std::ptr::null(), 0x1, &mut out) == 0 {
            return Err(format!("DPAPI unprotect failed ({})", windows_sys::Win32::Foundation::GetLastError()));
        }
        let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        windows_sys::Win32::Foundation::LocalFree(out.pbData as _);
        Ok(v)
    }
}

#[cfg(not(windows))]
const DEV: &[u8] = b"DEV-NOT-PROTECTED:";
#[cfg(not(windows))]
pub fn protect(data: &[u8], _entropy: &[u8]) -> Result<Vec<u8>, String> {
    Ok([DEV, data].concat())
}
#[cfg(not(windows))]
pub fn unprotect(data: &[u8], _entropy: &[u8]) -> Result<Vec<u8>, String> {
    data.strip_prefix(DEV).map(<[u8]>::to_vec).ok_or_else(|| "not protected on this system".into())
}
