import copy
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import xml.etree.ElementTree as ET


STATE = Path("/var/syncthing/config")
VAULT = Path("/vault")
SYNCTHING = "/bin/syncthing"
DEVICE_ID = re.compile(r"(?:[A-Z2-7]{7}-){7}[A-Z2-7]{7}")
FOLDER_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
IGNORE_BEGIN = b"// 3rdEye managed ignores\n"
IGNORE_END = b"// End 3rdEye managed ignores\n"
IGNORE = IGNORE_BEGIN + b"""(?i).opencode
(?i).git
(?i)*.sync-conflict-*
.*-write-*
.syncthing.*.tmp
*.tmp
*~
~$*
""" + IGNORE_END


def atomic_save(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", delete=False) as output:
        temporary = Path(output.name)
        try:
            output.write(content)
            output.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def setup_ignores():
    path = VAULT / ".stignore"
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        existing = b""
    else:
        with os.fdopen(fd, "rb") as file:
            details = os.fstat(file.fileno())
            if not stat.S_ISREG(details.st_mode) or details.st_size > 1024 * 1024:
                raise SystemExit(".stignore must be a regular file up to 1 MiB")
            existing = file.read()
    if existing.startswith(IGNORE):
        return
    if existing.startswith(IGNORE_BEGIN):
        end = existing.find(IGNORE_END)
        if end != -1:
            existing = existing[end + len(IGNORE_END):]
    atomic_save(path, IGNORE + existing)


def setting(parent, name, value):
    for existing in parent.findall(name):
        parent.remove(existing)
    ET.SubElement(parent, name).text = value


def configure(config_path, local, remote, folder_id):
    root = ET.parse(config_path).getroot()
    for folder in root.findall("folder"):
        root.remove(folder)
    for device in root.findall("device"):
        if device.get("id") != local:
            root.remove(device)

    defaults = root.find("defaults/folder")
    folder = copy.deepcopy(defaults) if defaults is not None else ET.Element("folder")
    folder.attrib.update({
        "id": folder_id, "label": "3rdEye vault", "path": str(VAULT),
        "type": "sendreceive", "ignorePerms": "true", "rescanIntervalS": "60",
        "fsWatcherEnabled": "true", "fsWatcherDelayS": "2",
    })
    for device in folder.findall("device"):
        folder.remove(device)
    for device_id in (local, remote):
        ET.SubElement(folder, "device", {"id": device_id, "introducedBy": ""})
    root.insert(0, folder)
    device = ET.Element("device", {"id": remote, "name": "Vault peer", "introducer": "false", "autoAcceptFolders": "false"})
    ET.SubElement(device, "address").text = "dynamic"
    root.insert(1, device)

    gui = root.find("gui")
    gui.set("enabled", "true")
    setting(gui, "address", "127.0.0.1:8384")
    options = root.find("options")
    for name, value in {
        "listenAddress": "default", "relaysEnabled": "true", "globalAnnounceEnabled": "true", "localAnnounceEnabled": "true",
        "urAccepted": "-1", "natEnabled": "false", "autoUpgradeIntervalH": "0",
    }.items():
        setting(options, name, value)
    ET.indent(root, space="    ")
    atomic_save(config_path, ET.tostring(root, encoding="utf-8", xml_declaration=True))


def main():
    remote = os.environ.get("SYNCTHING_PC_DEVICE_ID", "").strip().upper()
    folder = os.environ.get("SYNCTHING_FOLDER_ID", "").strip()
    if bool(remote) != bool(folder) or (remote and not DEVICE_ID.fullmatch(remote)) or (folder and not FOLDER_ID.fullmatch(folder)):
        raise SystemExit("Set SYNCTHING_PC_DEVICE_ID to a Syncthing device ID and SYNCTHING_FOLDER_ID to a 1–64 character folder ID")
    os.umask(0o077)
    STATE.mkdir(parents=True, exist_ok=True)
    config_path = STATE / "config.xml"
    if not config_path.exists():
        subprocess.run([SYNCTHING, "generate", "--home", str(STATE), "--no-port-probing"], check=True)
    local = subprocess.check_output([SYNCTHING, "device-id", "--home", str(STATE)], text=True).strip()
    print(f"3rdEye Syncthing device ID: {local}", flush=True)
    if not remote:
        print("Vault sync waits for SYNCTHING_PC_DEVICE_ID and SYNCTHING_FOLDER_ID", flush=True)
        return
    if local == remote:
        raise SystemExit("SYNCTHING_PC_DEVICE_ID must identify the other device")
    setup_ignores()
    configure(config_path, local, remote, folder)
    os.umask(0o022)
    os.execv(SYNCTHING, [SYNCTHING, "serve", "--home", str(STATE), "--no-browser", "--no-restart", "--no-upgrade"])


if __name__ == "__main__":
    main()
