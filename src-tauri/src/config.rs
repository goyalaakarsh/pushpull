use crate::git_ops::{GhAccount, LocalRepo, RemoteRepo};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    pub scan_roots: Vec<String>,
    #[serde(default)]
    pub manual_repos: Vec<String>,
    #[serde(default)]
    pub pinned_repos: Vec<String>,
    /// Optional default git email per GitHub account (e.g. "aakarshnoor" -> "me@company.com")
    #[serde(default)]
    pub account_emails: BTreeMap<String, String>,
    #[serde(default)]
    pub account_names: BTreeMap<String, String>,
    #[serde(default)]
    pub diff_wrap: bool,
    #[serde(default)]
    pub last_selected_path: Option<String>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            scan_roots: vec![r"E:\Projects".to_string()],
            manual_repos: Vec::new(),
            pinned_repos: Vec::new(),
            account_emails: BTreeMap::new(),
            account_names: BTreeMap::new(),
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
}

fn app_dir() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("git-radar"))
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
        fs::write(dir.join("config.json"), json).map_err(|e| e.to_string())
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
                let _ = fs::write(dir.join("cache.json"), json);
            }
        }
    }
}
