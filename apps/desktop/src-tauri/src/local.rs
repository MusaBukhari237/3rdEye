use std::{
    fs::{self, File},
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Child, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

use crate::platform::{child_environment, plain_path, ChildGroup};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct Ready {
    pub port: u16,
    pub session: String,
}

pub struct LocalServer {
    child: Child,
    _job: ChildGroup,
}

impl LocalServer {
    pub fn start(
        bundle: &Path,
        data: &Path,
        vault: &Path,
        isolated: bool,
    ) -> Result<(Self, Ready), String> {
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
        let mut command = Command::new(node);
        child_environment(&mut command, &bundle).map_err(|error| error.to_string())?;
        if isolated {
            let profile = data.join("test-profile");
            fs::create_dir_all(&profile).map_err(|error| error.to_string())?;
            for variable in [
                "HOME",
                "USERPROFILE",
                "APPDATA",
                "LOCALAPPDATA",
                "XDG_CONFIG_HOME",
            ] {
                command.env(variable, &profile);
            }
            command
                .env_remove("CODEX_HOME")
                .env_remove("CLAUDE_CONFIG_DIR");
        }
        let mut child = command
            .arg(launcher)
            .arg("--desktop")
            .env("DATA_DIR", &data)
            .env("VAULT_DIR", &vault)
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .current_dir(&data)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(stderr)
            .spawn()
            .map_err(|error| format!("Could not start the local server. {error}"))?;
        let job = match ChildGroup::attach(&child) {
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

impl Drop for LocalServer {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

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
