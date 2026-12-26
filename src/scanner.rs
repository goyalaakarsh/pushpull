use rayon::prelude::*;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

#[derive(Debug, Clone)]
pub struct RepoStatus {
    pub name: String,
    pub path: PathBuf,
    pub branch: String,
    pub dirty_count: usize,
    pub ahead: usize,
    pub behind: usize,
    pub stash_count: usize,
    pub last_commit_msg: String,
    pub days_since_commit: u64,
    pub remote_url: String,
}

pub struct GitScanResult {
    pub repos: Vec<RepoStatus>,
    pub elapsed_ms: u128,
}

pub fn scan_repos(root_str: &str) -> Result<GitScanResult, String> {
    let start = std::time::Instant::now();
    let root = PathBuf::from(root_str.trim());
    if !root.exists() {
        return Err(format!("Folder does not exist: {}", root.display()));
    }

    let mut repo_roots = Vec::new();
    let mut it = WalkDir::new(&root).max_depth(5).into_iter();
    while let Some(res) = it.next() {
        let Ok(entry) = res else {
            continue;
        };
        if !entry.file_type().is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy();
        if matches!(
            name.as_ref(),
            "node_modules" | "target" | "dist" | "build" | ".next" | ".venv" | "built-apps"
        ) {
            it.skip_current_dir();
            continue;
        }
        if name == ".git" {
            if let Some(parent) = entry.path().parent() {
                repo_roots.push(parent.to_path_buf());
            }
            it.skip_current_dir();
        }
    }

    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let mut repos: Vec<RepoStatus> = repo_roots
        .into_par_iter()
        .map(|p| inspect_repo(&p, now_secs))
        .collect();

    repos.sort_by(|a, b| {
        (b.dirty_count > 0 || b.ahead > 0 || b.behind > 0)
            .cmp(&(a.dirty_count > 0 || a.ahead > 0 || a.behind > 0))
            .then_with(|| a.days_since_commit.cmp(&b.days_since_commit))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(GitScanResult {
        repos,
        elapsed_ms: start.elapsed().as_millis(),
    })
}

pub fn fetch_repo(path: &Path) -> Result<String, String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(path)
        .args(["fetch", "--all", "--prune"])
        .output()
        .map_err(|e| format!("git fetch: {e}"))?;
    if out.status.success() {
        Ok(format!(
            "Fetched {}",
            path.file_name().and_then(|s| s.to_str()).unwrap_or("repo")
        ))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

fn inspect_repo(path: &Path, now_secs: u64) -> RepoStatus {
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());

    let branch = git_out(path, &["rev-parse", "--abbrev-ref", "HEAD"])
        .unwrap_or_else(|| "(no commits)".into());
    let status_lines = git_out(path, &["status", "--porcelain"]).unwrap_or_default();
    let dirty_count = status_lines.lines().filter(|l| !l.trim().is_empty()).count();

    let (ahead, behind) = match git_out(path, &["rev-list", "--left-right", "--count", "@{u}...HEAD"])
    {
        Some(line) => {
            let mut parts = line.split_whitespace();
            let b = parts.next().and_then(|s| s.parse::<usize>().ok()).unwrap_or(0);
            let a = parts.next().and_then(|s| s.parse::<usize>().ok()).unwrap_or(0);
            (a, b)
        }
        None => (0, 0),
    };

    let stash_out = git_out(path, &["stash", "list"]).unwrap_or_default();
    let stash_count = stash_out.lines().filter(|l| !l.trim().is_empty()).count();

    let (days_since_commit, last_commit_msg) =
        match git_out(path, &["log", "-1", "--format=%ct\t%s"]) {
            Some(line) => {
                if let Some((ts_s, msg)) = line.split_once('\t') {
                    let ts = ts_s.trim().parse::<u64>().unwrap_or(now_secs);
                    (now_secs.saturating_sub(ts) / 86_400, msg.trim().to_string())
                } else {
                    (0, String::new())
                }
            }
            None => (0, "(no commits)".into()),
        };

    let remote_url =
        git_out(path, &["remote", "get-url", "origin"]).unwrap_or_default();

    RepoStatus {
        name,
        path: path.to_path_buf(),
        branch,
        dirty_count,
        ahead,
        behind,
        stash_count,
        last_commit_msg,
        days_since_commit,
        remote_url,
    }
}

fn git_out(path: &Path, args: &[&str]) -> Option<String> {
    let out = Command::new("git").arg("-C").arg(path).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}
