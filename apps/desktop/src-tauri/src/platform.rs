#[cfg(windows)]
#[path = "platform/windows.rs"]
mod windows;

#[cfg(windows)]
pub use windows::*;
