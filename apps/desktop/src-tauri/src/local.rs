use std::{
    env,
    fs::{self, File},
    io::{BufRead, BufReader, Write},
    os::windows::{io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

use serde::Deserialize;
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE},
    System::{
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Threading::CREATE_NO_WINDOW,
    },
};

/// Windows gives an installed app its folder as `\\?\C:\...`. Node cannot start from such a path.
fn plain_path(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(share) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{share}"));
    }
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

#[derive(Deserialize)]
pub struct Ready {
    pub port: u16,
    pub session: String,
}

struct Job(isize);

impl Job {
    fn attach(child: &Child) -> std::io::Result<Self> {
        unsafe {
            let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if handle.is_null() {
                return Err(std::io::Error::last_os_error());
            }
            let job = Self(handle as isize);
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
                return Err(std::io::Error::last_os_error());
            }
            Ok(job)
        }
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0 as HANDLE);
        }
    }
}

pub struct LocalServer {
    child: Child,
    _job: Job,
}

impl LocalServer {
    pub fn start(bundle: &Path, data: &Path, vault: &Path) -> Result<(Self, Ready), String> {
        let (bundle, data, vault) = (plain_path(bundle), plain_path(data), plain_path(vault));
        let node = bundle.join("node.exe");
        let launcher = bundle.join("launch.mjs");
        if !node.is_file() || !launcher.is_file() {
            return Err(
                "The local server files are missing. Reinstall 3rdEye or connect to a server."
                    .into(),
            );
        }
        fs::create_dir_all(&data)
            .and_then(|_| fs::create_dir_all(&vault))
            .map_err(|error| format!("Could not open the local data folder. {error}"))?;
        let log_path = data.join("server.log");
        let mut log = File::create(&log_path)
            .map_err(|error| format!("Could not open the server log. {error}"))?;
        let stderr = log.try_clone().map_err(|error| error.to_string())?;
        let git = bundle.join("git/cmd");
        let path = env::join_paths(
            std::iter::once(git).chain(env::split_paths(&env::var_os("PATH").unwrap_or_default())),
        )
        .map_err(|error| error.to_string())?;
        let mut child = Command::new(node)
            .arg(launcher)
            .arg("--desktop")
            .env("DATA_DIR", &data)
            .env("VAULT_DIR", &vault)
            .env("PATH", path)
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .current_dir(&data)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(stderr)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|error| format!("Could not start the local server. {error}"))?;
        let job = match Job::attach(&child) {
            Ok(job) => job,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("Could not supervise the local server. {error}"));
            }
        };
        let (send, receive) = mpsc::sync_channel(1);
        let stdout = child.stdout.take().unwrap();
        thread::spawn(move || {
            let mut send = Some(send);
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Some(record) = line.strip_prefix("THIRDEYE_READY ") {
                    if let Some(send) = send.take() {
                        let _ = send.send(serde_json::from_str::<Ready>(record));
                    }
                } else {
                    let _ = writeln!(log, "{line}");
                }
            }
        });
        let mut server = Self { child, _job: job };
        match receive.recv_timeout(Duration::from_secs(35)) {
            Ok(Ok(ready)) if ready.port > 0 && !ready.session.is_empty() => Ok((server, ready)),
            result => {
                server.stop();
                let reason = if matches!(result, Err(mpsc::RecvTimeoutError::Timeout)) {
                    "The local server took too long to start."
                } else {
                    "The local server stopped while starting."
                };
                Err(format!(
                    "{reason} Open the data folder from the tray to check server.log."
                ))
            }
        }
    }

    pub fn stopped(&mut self) -> bool {
        !matches!(self.child.try_wait(), Ok(None))
    }

    pub fn stop(&mut self) {
        drop(self.child.stdin.take());
        let deadline = Instant::now() + Duration::from_secs(9);
        while !self.stopped() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(100));
        }
        if !self.stopped() {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_gets_ordinary_paths() {
        for (given, wanted) in [
            (r"\\?\C:\My apps\3rdEye\server", r"C:\My apps\3rdEye\server"),
            (r"\\?\UNC\nas\apps", r"\\nas\apps"),
            (r"D:\x", r"D:\x"),
        ] {
            assert_eq!(plain_path(Path::new(given)), PathBuf::from(wanted));
        }
    }
}
