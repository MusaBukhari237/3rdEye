use std::{
    env, io,
    os::windows::{io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command},
    ptr,
};

use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE, HWND, POINT, RECT},
    Graphics::{
        Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS},
        Gdi::{
            BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC,
            GetMonitorInfoW, MonitorFromWindow, ReleaseDC, SelectObject, BITMAPINFO,
            BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, MONITORINFO,
            MONITOR_DEFAULTTONULL, SRCCOPY,
        },
    },
    System::{
        DataExchange::{
            CloseClipboard, GetClipboardData, GetClipboardSequenceNumber,
            IsClipboardFormatAvailable, OpenClipboard,
        },
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Memory::{GlobalLock, GlobalSize, GlobalUnlock},
        Threading::{GetCurrentProcessId, CREATE_NO_WINDOW},
    },
    UI::WindowsAndMessaging::{
        GetCursorPos, GetForegroundWindow, GetShellWindow, GetSystemMetrics, GetWindowRect,
        GetWindowThreadProcessId, IsIconic, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
        SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
    },
};

use crate::screen::{Bounds, Image};

pub fn notification(
    identifier: &str,
    isolated: bool,
    title: &str,
    body: &str,
    activate: Option<impl Fn() + Send + 'static>,
) {
    use tauri_winrt_notification::Toast;
    let app_id = if isolated {
        Toast::POWERSHELL_APP_ID
    } else {
        identifier
    };
    let mut toast = Toast::new(app_id).title(title).text1(body);
    if let Some(activate) = activate {
        toast = toast.on_activated(move |_| {
            activate();
            Ok(())
        });
    }
    let _ = toast.show();
}

pub fn plain_path(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(share) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{share}"));
    }
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

pub fn child_environment(command: &mut Command, bundle: &Path) -> io::Result<()> {
    let mut paths = vec![bundle.join("git/cmd"), bundle.to_path_buf()];
    for (variable, suffixes) in [
        ("APPDATA", &["npm"][..]),
        (
            "LOCALAPPDATA",
            &[
                "Microsoft/WindowsApps",
                "Programs/nodejs",
                "Programs/claude",
                "pnpm",
            ][..],
        ),
        (
            "USERPROFILE",
            &[".local/bin", ".cargo/bin", "scoop/shims"][..],
        ),
        ("ProgramFiles", &["nodejs"][..]),
        ("NVM_SYMLINK", &[""][..]),
        ("PNPM_HOME", &[""][..]),
        ("VOLTA_HOME", &["bin"][..]),
    ] {
        if let Some(base) = env::var_os(variable).map(PathBuf::from) {
            paths.extend(
                suffixes
                    .iter()
                    .map(|suffix| base.join(suffix))
                    .filter(|path| path.is_dir()),
            );
        }
    }
    paths.extend(env::split_paths(&env::var_os("PATH").unwrap_or_default()));
    let path = env::join_paths(paths).map_err(io::Error::other)?;
    command.creation_flags(CREATE_NO_WINDOW).env("PATH", path);
    Ok(())
}

pub struct ChildGroup(isize);

impl ChildGroup {
    pub fn attach(child: &Child) -> io::Result<Self> {
        unsafe {
            let handle = CreateJobObjectW(ptr::null(), ptr::null());
            if handle.is_null() {
                return Err(io::Error::last_os_error());
            }
            let group = Self(handle as isize);
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                std::mem::size_of_val(&info) as u32,
            ) == 0
                || AssignProcessToJobObject(handle, child.as_raw_handle().cast()) == 0
            {
                return Err(io::Error::last_os_error());
            }
            Ok(group)
        }
    }
}

impl Drop for ChildGroup {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0 as HANDLE);
        }
    }
}

fn bounds(rect: RECT) -> Bounds {
    Bounds {
        x: rect.left,
        y: rect.top,
        width: rect.right - rect.left,
        height: rect.bottom - rect.top,
    }
}

pub fn cursor() -> (i32, i32) {
    let mut point = POINT::default();
    unsafe {
        GetCursorPos(&mut point);
    }
    (point.x, point.y)
}

pub fn desktop_bounds() -> Bounds {
    unsafe {
        Bounds {
            x: GetSystemMetrics(SM_XVIRTUALSCREEN),
            y: GetSystemMetrics(SM_YVIRTUALSCREEN),
            width: GetSystemMetrics(SM_CXVIRTUALSCREEN),
            height: GetSystemMetrics(SM_CYVIRTUALSCREEN),
        }
    }
}

fn window_bounds(window: HWND) -> Option<Bounds> {
    let mut rect = RECT::default();
    let dwm = unsafe {
        DwmGetWindowAttribute(
            window,
            DWMWA_EXTENDED_FRAME_BOUNDS as u32,
            (&mut rect as *mut RECT).cast(),
            std::mem::size_of::<RECT>() as u32,
        )
    };
    if dwm < 0 && unsafe { GetWindowRect(window, &mut rect) } == 0 {
        return None;
    }
    let rect = bounds(rect);
    (rect.width > 0 && rect.height > 0).then_some(rect)
}

pub fn foreground_bounds() -> Option<Bounds> {
    unsafe {
        let window = GetForegroundWindow();
        if window.is_null() || window == GetShellWindow() || IsIconic(window) != 0 {
            return None;
        }
        window_bounds(window)
    }
}

pub fn fullscreen_bounds() -> Option<Bounds> {
    unsafe {
        let window = GetForegroundWindow();
        if window.is_null() || window == GetShellWindow() || IsIconic(window) != 0 {
            return None;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(window, &mut pid);
        if pid == GetCurrentProcessId() {
            return None;
        }
        let foreground = window_bounds(window)?;
        let mut monitor = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(
            MonitorFromWindow(window, MONITOR_DEFAULTTONULL),
            &mut monitor,
        ) == 0
        {
            return None;
        }
        let screen = bounds(monitor.rcMonitor);
        (foreground.x <= screen.x + 2
            && foreground.y <= screen.y + 2
            && foreground.right() >= screen.right() - 2
            && foreground.bottom() >= screen.bottom() - 2)
            .then_some(screen)
    }
}

pub fn capture(rect: Bounds) -> io::Result<Image> {
    let pixels = rect.bytes()?;
    unsafe {
        let screen = GetDC(ptr::null_mut());
        if screen.is_null() {
            return Err(io::Error::last_os_error());
        }
        let dc = CreateCompatibleDC(screen);
        let mut data = ptr::null_mut();
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: rect.width,
                biHeight: -rect.height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..Default::default()
            },
            ..Default::default()
        };
        let bitmap = CreateDIBSection(screen, &info, DIB_RGB_COLORS, &mut data, ptr::null_mut(), 0);
        let result = if !dc.is_null() && !bitmap.is_null() && !data.is_null() {
            let old = SelectObject(dc, bitmap);
            let copied = BitBlt(
                dc,
                0,
                0,
                rect.width,
                rect.height,
                screen,
                rect.x,
                rect.y,
                SRCCOPY | CAPTUREBLT,
            );
            SelectObject(dc, old);
            if copied != 0 {
                Image::from_dib(
                    rect,
                    std::slice::from_raw_parts(data.cast::<u8>(), pixels),
                    32,
                    true,
                )
            } else {
                Err(io::Error::last_os_error())
            }
        } else {
            Err(io::Error::last_os_error())
        };
        if !bitmap.is_null() {
            DeleteObject(bitmap);
        }
        if !dc.is_null() {
            DeleteDC(dc);
        }
        ReleaseDC(ptr::null_mut(), screen);
        result
    }
}

pub fn clipboard_sequence() -> u32 {
    unsafe { GetClipboardSequenceNumber() }
}

pub fn clipboard_has_image() -> bool {
    unsafe { IsClipboardFormatAvailable(17) != 0 || IsClipboardFormatAvailable(8) != 0 }
}

pub fn clipboard_image(expected: u32) -> io::Result<Image> {
    unsafe {
        if OpenClipboard(ptr::null_mut()) == 0 {
            return Err(io::Error::last_os_error());
        }
        let result = (|| {
            if GetClipboardSequenceNumber() != expected {
                return Err(io::Error::other("The clipboard changed."));
            }
            // Windows exposes copied screenshots as a packed DIB.
            let mut handle = GetClipboardData(17);
            if handle.is_null() {
                handle = GetClipboardData(8);
            }
            if handle.is_null() {
                return Err(io::Error::last_os_error());
            }
            let size = GlobalSize(handle);
            let data = GlobalLock(handle);
            if data.is_null() {
                return Err(io::Error::last_os_error());
            }
            let image = Image::read_dib(std::slice::from_raw_parts(data.cast::<u8>(), size));
            GlobalUnlock(handle);
            image
        })();
        CloseClipboard();
        result
    }
}
