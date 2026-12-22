// Finder can call the service before the webview has restored its tabs.
// Keep the actual paths on the native side until the main window is ready.
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::config::{ConfigStore, RootConfig};

#[derive(Default)]
pub struct PendingOpens(Mutex<Vec<PathBuf>>);

pub fn enqueue(app: &AppHandle, paths: Vec<PathBuf>) {
    if paths.is_empty() {
        return;
    }
    app.state::<PendingOpens>().0.lock().unwrap().extend(paths);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit("haystack:finder-open", ());
    }
}

#[derive(Serialize, Debug)]
#[serde(untagged)]
pub enum OpenRequest {
    Open {
        root: RootConfig,
        dir: PathBuf,
        file: Option<String>,
    },
    Error {
        error: String,
    },
}

// No path parameter: web content cannot grant itself a new filesystem root.
#[tauri::command]
pub async fn take_finder_requests(app: AppHandle) -> Result<Vec<OpenRequest>, String> {
    let paths = std::mem::take(&mut *app.state::<PendingOpens>().0.lock().unwrap());
    if paths.is_empty() {
        return Ok(vec![]);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<ConfigStore>();
        paths
            .into_iter()
            .map(|path| {
                resolve(&store, &path).unwrap_or_else(|e| OpenRequest::Error {
                    error: format!("无法打开 {}（{e}）", path.display()),
                })
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

fn resolve(store: &ConfigStore, path: &Path) -> Result<OpenRequest, String> {
    if !path.is_absolute() {
        return Err("需要本地绝对路径".into());
    }
    let target = path.canonicalize().map_err(|e| e.to_string())?;
    let metadata = target.metadata().map_err(|e| e.to_string())?;
    if target.to_str().is_none() {
        return Err("路径不是有效的 UTF-8".into());
    }
    let (directory, file) = if metadata.is_dir() {
        (target.as_path(), None)
    } else if metadata.is_file() {
        let name = target
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or("无效的文件名")?;
        (
            target.parent().ok_or("找不到上级目录")?,
            Some(name.to_owned()),
        )
    } else {
        return Err("只支持文件和文件夹".into());
    };

    // Preserve the spelling of configured roots (including aliases such as
    // /tmp -> /private/tmp), since the webview identifies tabs by root path.
    for root in store.browsing_snapshot().roots {
        if let Ok(base) = root.path.canonicalize() {
            if let Ok(rel) = directory.strip_prefix(base) {
                return Ok(OpenRequest::Open {
                    root,
                    dir: rel.to_owned(),
                    file,
                });
            }
        }
    }

    let root = RootConfig {
        name: directory
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("/")
            .to_owned(),
        path: directory.to_owned(),
        url_base: None,
    };
    store.add_temporary_root(root.clone());
    Ok(OpenRequest::Open {
        root,
        dir: PathBuf::new(),
        file,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::AppConfig;
    use std::fs;
    use tempfile::tempdir;

    fn store(base: &Path) -> ConfigStore {
        let root = base.join("known");
        fs::create_dir(&root).unwrap();
        let config = AppConfig {
            roots: vec![RootConfig {
                name: "Configured".into(),
                path: root,
                url_base: None,
            }],
        };
        ConfigStore::new(config, base.join("config.json"))
    }

    #[test]
    fn maps_folders_and_files_inside_a_configured_root() {
        let tmp = tempdir().unwrap();
        let store = store(tmp.path());
        let folder = tmp.path().join("known/中文 #100%");
        fs::create_dir(&folder).unwrap();
        let path = folder.join("report #1 %20.txt");
        fs::write(&path, "example").unwrap();
        let folder_request = serde_json::to_value(resolve(&store, &folder).unwrap()).unwrap();
        assert_eq!(folder_request["root"]["name"], "Configured");
        assert_eq!(folder_request["dir"], "中文 #100%");
        assert!(folder_request["file"].is_null());
        let file_request = serde_json::to_value(resolve(&store, &path).unwrap()).unwrap();
        assert_eq!(file_request["dir"], folder_request["dir"]);
        assert_eq!(file_request["file"], "report #1 %20.txt");
        assert_eq!(store.browsing_snapshot().roots.len(), 1);
    }

    #[test]
    fn external_file_grants_only_its_parent_and_never_changes_the_server_or_settings() {
        let tmp = tempdir().unwrap();
        let store = store(tmp.path());
        let folder = tmp.path().join("known-other");
        fs::create_dir(&folder).unwrap();
        let file = folder.join("notes.txt");
        fs::write(&file, "example").unwrap();
        let canonical = folder.canonicalize().unwrap();
        let req = resolve(&store, &file).unwrap();
        let OpenRequest::Open { root, dir, file } = req else {
            panic!()
        };
        assert_eq!(root.path, canonical);
        assert_eq!(dir, Path::new(""));
        assert_eq!(file.as_deref(), Some("notes.txt"));
        resolve(&store, &folder).unwrap();
        assert_eq!(store.browsing_snapshot().roots.len(), 2);
        assert!(store.resolve_within_roots(&canonical).is_some());
        assert!(store
            .resolve_within_roots(&canonical.join("new.txt"))
            .is_some());
        assert!(store.resolve_within_roots(&canonical.join("..")).is_none());
        assert!(store
            .resolve_within_roots(canonical.parent().unwrap())
            .is_none());
        assert_eq!(store.snapshot().roots.len(), 1);
        assert!(!tmp.path().join("config.json").exists());
    }

    #[test]
    fn invalid_targets_do_not_extend_local_access() {
        let tmp = tempdir().unwrap();
        let store = store(tmp.path());
        assert!(resolve(&store, Path::new("relative")).is_err());
        assert!(resolve(&store, &tmp.path().join("missing")).is_err());
        assert_eq!(store.browsing_snapshot().roots.len(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn temporary_root_does_not_follow_symlinks_into_other_directories() {
        let tmp = tempdir().unwrap();
        let store = store(tmp.path());
        let root = tmp.path().join("external");
        fs::create_dir(&root).unwrap();
        resolve(&store, &root).unwrap();
        let link = root.canonicalize().unwrap().join("outside");
        std::os::unix::fs::symlink(tmp.path(), &link).unwrap();
        assert!(store.resolve_within_roots(&link).is_none());
        assert!(store.resolve_within_roots(&link.join("new.txt")).is_none());
    }
}
