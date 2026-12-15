//! Wraps the vault Master Key with Windows DPAPI so only the same Windows user
//! account on the same computer can unwrap it (automatic unlock after restart).

#[cfg(target_os = "windows")]
mod dpapi {
    use std::ffi::c_void;

    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

    #[repr(C)]
    struct DataBlob {
        len: u32,
        data: *mut u8,
    }

    #[link(name = "crypt32")]
    unsafe extern "system" {
        fn CryptProtectData(
            data_in: *const DataBlob,
            description: *const u16,
            entropy: *const DataBlob,
            reserved: *mut c_void,
            prompt: *mut c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
        fn CryptUnprotectData(
            data_in: *const DataBlob,
            description: *mut *mut u16,
            entropy: *const DataBlob,
            reserved: *mut c_void,
            prompt: *mut c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LocalFree(mem: *mut c_void) -> *mut c_void;
    }

    pub fn run(input: &[u8], protect: bool) -> Result<Vec<u8>, String> {
        let data_in = DataBlob {
            len: u32::try_from(input.len()).map_err(|e| e.to_string())?,
            data: input.as_ptr() as *mut u8,
        };
        let mut data_out = DataBlob {
            len: 0,
            data: std::ptr::null_mut(),
        };

        // SAFETY: `data_in` points to `input`, which outlives the call and is only read.
        // On success Windows allocates `data_out`, which is copied, wiped and freed below.
        unsafe {
            let ok = if protect {
                CryptProtectData(
                    &data_in,
                    std::ptr::null(),
                    std::ptr::null(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut data_out,
                )
            } else {
                CryptUnprotectData(
                    &data_in,
                    std::ptr::null_mut(),
                    std::ptr::null(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut data_out,
                )
            };
            if ok == 0 || data_out.data.is_null() {
                return Err(format!(
                    "Windows DPAPI zlyhalo: {}",
                    std::io::Error::last_os_error()
                ));
            }
            let out = std::slice::from_raw_parts(data_out.data, data_out.len as usize).to_vec();
            std::ptr::write_bytes(data_out.data, 0, data_out.len as usize);
            LocalFree(data_out.data as *mut c_void);
            Ok(out)
        }
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn roundtrip_and_tamper() {
            let key = [7u8; 32];
            let mut blob = super::run(&key, true).unwrap();
            assert_ne!(&blob[..], &key[..]);
            assert_eq!(super::run(&blob, false).unwrap(), key);
            let last = blob.len() - 1;
            blob[last] ^= 0xFF;
            assert!(super::run(&blob, false).is_err());
        }
    }
}

#[tauri::command]
pub fn protect_device_key(data: Vec<u8>) -> Result<Vec<u8>, String> {
    #[cfg(target_os = "windows")]
    return dpapi::run(&data, true);
    #[cfg(not(target_os = "windows"))]
    {
        let _ = data;
        Err("Podporované len na Windows.".to_string())
    }
}

#[tauri::command]
pub fn unprotect_device_key(data: Vec<u8>) -> Result<Vec<u8>, String> {
    #[cfg(target_os = "windows")]
    return dpapi::run(&data, false);
    #[cfg(not(target_os = "windows"))]
    {
        let _ = data;
        Err("Podporované len na Windows.".to_string())
    }
}
