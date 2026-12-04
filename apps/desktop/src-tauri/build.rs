fn main() {
    // Listing the app commands puts them behind the ACL, so only windows that are
    // granted them in a capability (the local setup window) can call them.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["get_setup", "choose_local", "connect_server"]),
    ))
    .expect("failed to run tauri-build");
}
