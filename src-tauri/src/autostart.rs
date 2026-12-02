use crate::models::AutostartState;
use crate::win_util::{to_wide, utf16_bytes_to_string};
use std::path::Path;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_MORE_DATA, ERROR_SUCCESS};
use windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
    HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE, REG_OPTION_NON_VOLATILE, REG_SZ,
    REG_VALUE_TYPE,
};

pub const AUTOSTART_ARG_SILENT: &str = "--autostart-silent";
const RUN_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const VALUE_NAME: &str = "SwiftPane";

struct HkeyGuard(HKEY);

impl Drop for HkeyGuard {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe {
                let _ = RegCloseKey(self.0);
            }
        }
    }
}

pub fn normalize_exe_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", rest)
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        raw.into_owned()
    }
}

pub fn format_autostart_command(exe_path: &Path, start_minimized: bool) -> String {
    let normalized = normalize_exe_path(exe_path);
    if start_minimized {
        format!("\"{}\" {}", normalized, AUTOSTART_ARG_SILENT)
    } else {
        format!("\"{}\"", normalized)
    }
}

pub fn parse_autostart_command(raw: &str) -> AutostartState {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return AutostartState {
            enabled: false,
            start_minimized: true,
        };
    }
    let tail = if let Some(after_open) = trimmed.strip_prefix('"') {
        after_open
            .split_once('"')
            .map(|(_, rest)| rest)
            .unwrap_or("")
    } else {
        trimmed
            .split_once(char::is_whitespace)
            .map(|(_, rest)| rest)
            .unwrap_or("")
    };
    let start_minimized = tail
        .split_whitespace()
        .any(|arg| arg == AUTOSTART_ARG_SILENT);
    AutostartState {
        enabled: true,
        start_minimized,
    }
}

pub fn has_silent_startup_arg<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .any(|arg| arg.as_ref() == AUTOSTART_ARG_SILENT)
}

fn default_disabled_state() -> AutostartState {
    AutostartState {
        enabled: false,
        start_minimized: true,
    }
}

fn get_autostart_state_sync() -> Result<AutostartState, String> {
    let subkey = to_wide(RUN_SUBKEY);
    let val_name = to_wide(VALUE_NAME);
    let mut raw_key = HKEY::default();

    let open_res = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            0,
            KEY_READ,
            &mut raw_key,
        )
    };
    if open_res == ERROR_FILE_NOT_FOUND {
        return Ok(default_disabled_state());
    }
    if open_res != ERROR_SUCCESS {
        return Err(format!(
            "Failed to open startup registry key ({:?})",
            open_res
        ));
    }
    let hkey = HkeyGuard(raw_key);

    let mut val_type = REG_VALUE_TYPE::default();
    let mut data_buf = vec![0u8; 2048];
    let mut data_len = data_buf.len() as u32;
    let mut q_res = unsafe {
        RegQueryValueExW(
            hkey.0,
            PCWSTR(val_name.as_ptr()),
            None,
            Some(&mut val_type),
            Some(data_buf.as_mut_ptr()),
            Some(&mut data_len),
        )
    };
    if q_res == ERROR_MORE_DATA && data_len > 0 {
        data_buf.resize(data_len as usize, 0);
        q_res = unsafe {
            RegQueryValueExW(
                hkey.0,
                PCWSTR(val_name.as_ptr()),
                None,
                Some(&mut val_type),
                Some(data_buf.as_mut_ptr()),
                Some(&mut data_len),
            )
        };
    }

    if q_res == ERROR_FILE_NOT_FOUND {
        return Ok(default_disabled_state());
    }
    if q_res != ERROR_SUCCESS {
        return Err(format!(
            "Failed to query startup registry entry ({:?})",
            q_res
        ));
    }
    if val_type != REG_SZ || data_len < 2 {
        return Ok(default_disabled_state());
    }

    let cmd = utf16_bytes_to_string(&data_buf[..data_len as usize]);
    Ok(parse_autostart_command(&cmd))
}

fn set_autostart_sync(enabled: bool, start_minimized: bool) -> Result<AutostartState, String> {
    let subkey = to_wide(RUN_SUBKEY);
    let val_name = to_wide(VALUE_NAME);

    if enabled {
        let exe_path = std::env::current_exe()
            .map_err(|e| format!("Failed to resolve executable path: {}", e))?;
        let command = format_autostart_command(&exe_path, start_minimized);
        let wide_cmd = to_wide(&command);
        let byte_len = wide_cmd
            .len()
            .checked_mul(2)
            .ok_or_else(|| "Startup command too long".to_string())?;
        let byte_slice =
            unsafe { std::slice::from_raw_parts(wide_cmd.as_ptr() as *const u8, byte_len) };

        let mut raw_key = HKEY::default();
        let create_res = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                0,
                PCWSTR::null(),
                REG_OPTION_NON_VOLATILE,
                KEY_SET_VALUE,
                None,
                &mut raw_key,
                None,
            )
        };
        if create_res != ERROR_SUCCESS {
            return Err(format!(
                "Failed to open startup registry key ({:?})",
                create_res
            ));
        }
        let hkey = HkeyGuard(raw_key);

        let set_res = unsafe {
            RegSetValueExW(
                hkey.0,
                PCWSTR(val_name.as_ptr()),
                0,
                REG_SZ,
                Some(byte_slice),
            )
        };
        if set_res != ERROR_SUCCESS {
            return Err(format!(
                "Failed to write startup registry entry ({:?})",
                set_res
            ));
        }
        Ok(AutostartState {
            enabled: true,
            start_minimized,
        })
    } else {
        let mut raw_key = HKEY::default();
        let open_res = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                0,
                KEY_SET_VALUE,
                &mut raw_key,
            )
        };
        if open_res == ERROR_FILE_NOT_FOUND {
            return Ok(AutostartState {
                enabled: false,
                start_minimized,
            });
        }
        if open_res != ERROR_SUCCESS {
            return Err(format!(
                "Failed to open startup registry key ({:?})",
                open_res
            ));
        }
        let hkey = HkeyGuard(raw_key);

        let del_res = unsafe { RegDeleteValueW(hkey.0, PCWSTR(val_name.as_ptr())) };
        if del_res != ERROR_SUCCESS && del_res != ERROR_FILE_NOT_FOUND {
            return Err(format!(
                "Failed to remove startup registry entry ({:?})",
                del_res
            ));
        }
        Ok(AutostartState {
            enabled: false,
            start_minimized,
        })
    }
}

#[tauri::command]
pub async fn get_autostart_state() -> Result<AutostartState, String> {
    tokio::task::spawn_blocking(get_autostart_state_sync)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn set_autostart(enabled: bool, start_minimized: bool) -> Result<AutostartState, String> {
    tokio::task::spawn_blocking(move || set_autostart_sync(enabled, start_minimized))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{
        format_autostart_command, has_silent_startup_arg, normalize_exe_path,
        parse_autostart_command, AUTOSTART_ARG_SILENT,
    };
    use crate::models::AutostartState;
    use std::path::Path;

    #[test]
    fn normalize_exe_path_strips_verbatim_prefixes() {
        assert_eq!(
            normalize_exe_path(Path::new(r"\\?\D:\Apps\SwiftPane.exe")),
            r"D:\Apps\SwiftPane.exe"
        );
        assert_eq!(
            normalize_exe_path(Path::new(r"\\?\UNC\server\share\SwiftPane.exe")),
            r"\\server\share\SwiftPane.exe"
        );
        assert_eq!(
            normalize_exe_path(Path::new(r"C:\Program Files\SwiftPane\SwiftPane.exe")),
            r"C:\Program Files\SwiftPane\SwiftPane.exe"
        );
    }

    #[test]
    fn format_and_parse_autostart_command_roundtrip() {
        let exe = Path::new(r"\\?\D:\Tools\My Apps\SwiftPane.exe");
        let cmd_normal = format_autostart_command(exe, false);
        assert_eq!(cmd_normal, r#""D:\Tools\My Apps\SwiftPane.exe""#);
        assert_eq!(
            parse_autostart_command(&cmd_normal),
            AutostartState {
                enabled: true,
                start_minimized: false
            }
        );

        let cmd_silent = format_autostart_command(exe, true);
        assert_eq!(
            cmd_silent,
            r#""D:\Tools\My Apps\SwiftPane.exe" --autostart-silent"#
        );
        assert_eq!(
            parse_autostart_command(&cmd_silent),
            AutostartState {
                enabled: true,
                start_minimized: true
            }
        );

        assert_eq!(
            parse_autostart_command(""),
            AutostartState {
                enabled: false,
                start_minimized: true
            }
        );
        assert_eq!(
            parse_autostart_command("   "),
            AutostartState {
                enabled: false,
                start_minimized: true
            }
        );
        assert_eq!(
            parse_autostart_command(r#"C:\Apps\--autostart-silent\SwiftPane.exe"#),
            AutostartState {
                enabled: true,
                start_minimized: false
            }
        );
        assert_eq!(
            parse_autostart_command(r#""D:\Apps\--autostart-silent\SwiftPane.exe""#),
            AutostartState {
                enabled: true,
                start_minimized: false
            }
        );
    }

    #[test]
    fn has_silent_startup_arg_checks_exact_flag() {
        assert!(!has_silent_startup_arg([] as [&str; 0]));
        assert!(!has_silent_startup_arg(["--other", "--autostart"]));
        assert!(has_silent_startup_arg(["--foo", AUTOSTART_ARG_SILENT]));
    }
}
