//! Auto-update from the local release channel.
//!
//! `npm run release` (scripts/release.sh) builds the app, zips the bundle with
//! `ditto` into `<app data>/updates/` and writes `latest.json` there last. The
//! installed copy (`~/Applications/Hobby Hub.app`) reads that manifest when it
//! starts and whenever its window gains focus; nothing polls. A newer build is
//! installed when the user clicks Restart now or when the app exits: the zip
//! is checked against its SHA-256, unpacked next to the installed bundle and
//! swapped in with two renames. App data lives outside the bundle and is
//! never touched.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
pub const APP_BUNDLE: &str = "Hobby Hub.app";
pub const MANIFEST: &str = "latest.json";
/// Build id baked in by scripts/release.sh (UTC yyyymmddHHMMSS); 0 otherwise.
pub fn current_build() -> u64 {
    option_env!("HOBBYHUB_BUILD")
        .and_then(|b| b.parse().ok())
        .unwrap_or(0)
}
pub fn current_commit() -> &'static str {
    option_env!("HOBBYHUB_COMMIT").unwrap_or("")
}
/// The channel's `latest.json`, written by scripts/release.sh.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub build: u64,
    pub version: String,
    pub commit: String,
    /// Zip file name inside the channel folder.
    pub file: String,
    pub sha256: String,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct UpdateStatus {
    pub current_build: u64,
    pub current_commit: String,
    /// True when this process is the installed copy, the only one that updates.
    pub managed: bool,
    /// A newer published build, if any.
    pub ready: Option<Manifest>,
}
pub struct Updater {
    pub channel: PathBuf,
    /// The installed bundle when this process runs from it, else None.
    pub app: Option<PathBuf>,
    pub current: u64,
    installed: AtomicBool,
}
impl Updater {
    pub fn new(channel: PathBuf, app: Option<PathBuf>, current: u64) -> Self {
        Self {
            channel,
            app,
            current,
            installed: AtomicBool::new(false),
        }
    }
    pub fn status(&self) -> UpdateStatus {
        let ready = match self.app {
            Some(_) if !self.installed.load(Ordering::SeqCst) => {
                pending(&self.channel, self.current)
            }
            _ => None,
        };
        UpdateStatus {
            current_build: self.current,
            current_commit: current_commit().to_string(),
            managed: self.app.is_some(),
            ready,
        }
    }
    /// Installs the pending build, if any. Returns the build installed.
    pub fn install_pending(&self) -> Result<Option<u64>, String> {
        let Some(app) = &self.app else {
            return Ok(None);
        };
        if self.installed.load(Ordering::SeqCst) {
            return Ok(None);
        }
        let Some(manifest) = pending(&self.channel, self.current) else {
            return Ok(None);
        };
        install(&self.channel, &manifest, app)?;
        self.installed.store(true, Ordering::SeqCst);
        Ok(Some(manifest.build))
    }
}
/// `~/Applications/Hobby Hub.app`: the one copy that updates itself.
pub fn install_location(home: &Path) -> PathBuf {
    home.join("Applications").join(APP_BUNDLE)
}
/// The bundle containing `exe` (`X.app/Contents/MacOS/bin` -> `X.app`).
pub fn bundle_of(exe: &Path) -> Option<PathBuf> {
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    if macos.file_name()? != "MacOS" || contents.file_name()? != "Contents" {
        return None;
    }
    contents.parent().map(Path::to_path_buf)
}
/// The installed bundle if `exe` runs from it. Builds in the repo's target
/// folder, `tauri dev` and copies elsewhere never update themselves.
pub fn managed_app(exe: &Path, home: &Path) -> Option<PathBuf> {
    let bundle = fs::canonicalize(bundle_of(exe)?).ok()?;
    let installed = fs::canonicalize(install_location(home)).ok()?;
    (bundle == installed).then_some(installed)
}
pub fn read_manifest(channel: &Path) -> Option<Manifest> {
    let text = fs::read_to_string(channel.join(MANIFEST)).ok()?;
    serde_json::from_str(&text).ok()
}
/// The published build if it is newer than `current`.
pub fn pending(channel: &Path, current: u64) -> Option<Manifest> {
    read_manifest(channel).filter(|m| m.build > current)
}
pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = file.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}
/// Replaces `app` with the bundle in the manifest's zip. On any failure the
/// installed bundle is left as it was.
pub fn install(channel: &Path, manifest: &Manifest, app: &Path) -> Result<(), String> {
    let name = &manifest.file;
    if name.is_empty() || name.contains('/') || name.starts_with('.') {
        return Err(format!("bad update file name {name:?}"));
    }
    let zip = channel.join(name);
    let sha = sha256_file(&zip)?;
    if !sha.eq_ignore_ascii_case(&manifest.sha256) {
        return Err(format!("{name} does not match its SHA-256; not installed"));
    }
    let parent = app.parent().ok_or("installed app has no parent folder")?;
    // Same folder as the app, so both renames stay on one volume.
    let staging = parent.join(".hobbyhub-update");
    if staging.exists() {
        fs::remove_dir_all(&staging).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(&staging).map_err(|e| e.to_string())?;
    let result = unpack_and_swap(&zip, &staging, app);
    let _ = fs::remove_dir_all(&staging);
    result
}
fn unpack_and_swap(zip: &Path, staging: &Path, app: &Path) -> Result<(), String> {
    let new_dir = staging.join("new");
    let out = Command::new("/usr/bin/ditto")
        .arg("-x")
        .arg("-k")
        .arg(zip)
        .arg(&new_dir)
        .output()
        .map_err(|e| format!("ditto: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "could not unpack the update: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    let new_app = new_dir.join(APP_BUNDLE);
    let exe = new_app.join("Contents/MacOS/hobby-hub");
    if !exe.is_file() {
        return Err("the update has no Contents/MacOS/hobby-hub".into());
    }
    let old = staging.join("old");
    fs::rename(app, &old).map_err(|e| format!("could not move the installed app: {e}"))?;
    if let Err(e) = fs::rename(&new_app, app) {
        // Put the previous build back.
        let _ = fs::rename(&old, app);
        return Err(format!("could not move the update into place: {e}"));
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    fn fake_app(dir: &Path, marker: &str) -> PathBuf {
        let app = dir.join(APP_BUNDLE);
        fs::create_dir_all(app.join("Contents/MacOS")).unwrap();
        fs::write(app.join("Contents/MacOS/hobby-hub"), marker).unwrap();
        app
    }
    /// Publishes `marker` as `build` the way scripts/release.sh does.
    fn publish(channel: &Path, build: u64, marker: &str) -> Manifest {
        let src = tempfile::tempdir().unwrap();
        let app = fake_app(src.path(), marker);
        fs::create_dir_all(channel).unwrap();
        let file = format!("Hobby Hub-{build}.zip");
        let status = Command::new("/usr/bin/ditto")
            .args(["-c", "-k", "--keepParent"])
            .arg(&app)
            .arg(channel.join(&file))
            .status()
            .unwrap();
        assert!(status.success());
        let manifest = Manifest {
            build,
            version: "0.1.0".into(),
            commit: "abc1234".into(),
            sha256: sha256_file(&channel.join(&file)).unwrap(),
            file,
        };
        fs::write(
            channel.join(MANIFEST),
            serde_json::to_string(&manifest).unwrap(),
        )
        .unwrap();
        manifest
    }
    fn marker(app: &Path) -> String {
        fs::read_to_string(app.join("Contents/MacOS/hobby-hub")).unwrap()
    }
    #[test]
    fn only_newer_builds_are_pending() {
        let dir = tempfile::tempdir().unwrap();
        let channel = dir.path().join("updates");
        assert_eq!(pending(&channel, 1), None);
        publish(&channel, 20260101120000, "new");
        assert_eq!(pending(&channel, 20260101120000), None);
        assert_eq!(pending(&channel, 20270101000000), None);
        assert_eq!(
            pending(&channel, 20250101000000).map(|m| m.build),
            Some(20260101120000)
        );
    }
    #[test]
    fn install_swaps_the_bundle_and_leaves_data_alone() {
        let dir = tempfile::tempdir().unwrap();
        let channel = dir.path().join("data/updates");
        let data = dir.path().join("data/progress.json");
        fs::create_dir_all(data.parent().unwrap()).unwrap();
        fs::write(&data, "{\"completed\":[\"rust-book\"]}").unwrap();
        let apps = dir.path().join("Applications");
        let app = fake_app(&apps, "old");
        publish(&channel, 2, "new");
        let updater = Updater::new(channel.clone(), Some(app.clone()), 1);
        assert_eq!(updater.status().ready.map(|m| m.build), Some(2));
        assert_eq!(updater.install_pending(), Ok(Some(2)));
        assert_eq!(marker(&app), "new");
        assert!(!apps.join(".hobbyhub-update").exists());
        assert_eq!(
            fs::read_to_string(&data).unwrap(),
            "{\"completed\":[\"rust-book\"]}"
        );
        // Installed once; the exit hook does not install it again.
        assert_eq!(updater.status().ready, None);
        assert_eq!(updater.install_pending(), Ok(None));
    }
    #[test]
    fn a_corrupt_zip_is_refused_and_the_app_kept() {
        let dir = tempfile::tempdir().unwrap();
        let channel = dir.path().join("updates");
        let app = fake_app(&dir.path().join("Applications"), "old");
        let manifest = publish(&channel, 2, "new");
        fs::write(channel.join(&manifest.file), "truncated").unwrap();
        let err = install(&channel, &manifest, &app).unwrap_err();
        assert!(err.contains("SHA-256"), "{err}");
        assert_eq!(marker(&app), "old");
    }
    #[test]
    fn file_names_cannot_leave_the_channel() {
        let dir = tempfile::tempdir().unwrap();
        let app = fake_app(dir.path(), "old");
        let mut manifest = publish(&dir.path().join("updates"), 2, "new");
        manifest.file = "../evil.zip".into();
        assert!(install(&dir.path().join("updates"), &manifest, &app).is_err());
        assert_eq!(marker(&app), "old");
    }
    #[test]
    fn copies_outside_the_install_location_do_not_update() {
        let home = tempfile::tempdir().unwrap();
        let installed = fake_app(&home.path().join("Applications"), "x");
        let elsewhere = fake_app(&home.path().join("repo/target"), "x");
        let exe = |app: &Path| app.join("Contents/MacOS/hobby-hub");
        assert_eq!(
            managed_app(&exe(&installed), home.path()),
            Some(fs::canonicalize(&installed).unwrap())
        );
        assert_eq!(managed_app(&exe(&elsewhere), home.path()), None);
        assert_eq!(
            managed_app(&home.path().join("hobby-hub"), home.path()),
            None
        );
        let unmanaged = Updater::new(home.path().join("updates"), None, 1);
        publish(&home.path().join("updates"), 2, "new");
        assert_eq!(unmanaged.status().ready, None);
        assert_eq!(unmanaged.install_pending(), Ok(None));
    }
}
