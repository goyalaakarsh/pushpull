use crate::git_ops::{GhAccount, GlobalIdentity, LocalRepo, RemoteRepo, RepoDetail};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    pub scan_roots: Vec<String>,
    #[serde(default = "default_true")]
    pub auto_discover_roots: bool,
    #[serde(default)]
    pub manual_repos: Vec<String>,
    #[serde(default)]
    pub pinned_repos: Vec<String>,
    /// Optional default git email per GitHub account (e.g. "aakarshnoor" -> "me@company.com")
    #[serde(default)]
    pub account_emails: BTreeMap<String, String>,
    #[serde(default)]
    pub account_names: BTreeMap<String, String>,
    /// Optional per-repo GitHub account override (normalized path -> gh username)
    #[serde(default)]
    pub repo_accounts: BTreeMap<String, String>,
    #[serde(default = "default_true")]
    pub diff_wrap: bool,
    #[serde(default)]
    pub last_selected_path: Option<String>,
}

fn default_true() -> bool {
    true
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            scan_roots: Vec::new(),
            auto_discover_roots: true,
            manual_repos: Vec::new(),
            pinned_repos: Vec::new(),
            account_emails: BTreeMap::new(),
            account_names: BTreeMap::new(),
            repo_accounts: BTreeMap::new(),
            diff_wrap: true,
            last_selected_path: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CachedSnapshot {
    pub accounts: Vec<GhAccount>,
    pub local_repos: Vec<LocalRepo>,
    pub remote_by_account: BTreeMap<String, Vec<RemoteRepo>>,
    #[serde(default)]
    pub global_identity: Option<GlobalIdentity>,
    #[serde(default)]
    pub last_repo_path: Option<String>,
    #[serde(default)]
    pub last_repo_detail: Option<RepoDetail>,
    #[serde(default)]
    pub last_fetched_at: BTreeMap<String, u64>,
}

fn app_dir() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("git-radar"))
}

/// Write to a sibling temp file then atomically rename to avoid JSON corruption on crash/overlap.
fn write_atomic(path: &Path, content: &str) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, content).map_err(|e| e.to_string())?;
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

impl AppConfig {
    pub fn load() -> Self {
        let Some(dir) = app_dir() else {
            return Self::default();
        };
        let Ok(raw) = fs::read_to_string(dir.join("config.json")) else {
            return Self::default();
        };
        serde_json::from_str(&raw).unwrap_or_default()
    }

    pub fn save(&self) -> Result<(), String> {
        let dir = app_dir().ok_or("config dir unavailable")?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        write_atomic(&dir.join("config.json"), &json)
    }
}

impl CachedSnapshot {
    pub fn load() -> Self {
        let Some(dir) = app_dir() else {
            return Self::default();
        };
        let Ok(raw) = fs::read_to_string(dir.join("cache.json")) else {
            return Self::default();
        };
        serde_json::from_str(&raw).unwrap_or_default()
    }

    pub fn save(&self) {
        if let Some(dir) = app_dir() {
            let _ = fs::create_dir_all(&dir);
            if let Ok(json) = serde_json::to_string(self) {
                let _ = write_atomic(&dir.join("cache.json"), &json);
            }
        }
    }
}


#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct WindowState {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub x: Option<i32>,
    pub y: Option<i32>,
    #[serde(default)]
    pub maximized: bool,
}

impl WindowState {
    pub fn load() -> Self {
        let Some(dir) = app_dir() else {
            return Self::default();
        };
        let Ok(raw) = fs::read_to_string(dir.join("window.json")) else {
            return Self::default();
        };
        serde_json::from_str(&raw).unwrap_or_default()
    }

    pub fn save(&self) {
        if let Some(dir) = app_dir() {
            let _ = fs::create_dir_all(&dir);
            if let Ok(json) = serde_json::to_string(self) {
                let _ = write_atomic(&dir.join("window.json"), &json);
            }
        }
    }
}
