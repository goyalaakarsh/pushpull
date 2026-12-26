use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Single gateway for ALL background subprocesses — prevents Windows console window flashes!
pub fn silent_cmd(prog: &str) -> Command {
    let mut c = Command::new(prog);
    #[cfg(windows)]
    c.creation_flags(CREATE_NO_WINDOW);
    c
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GhAccount {
    pub username: String,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteRepo {
    pub name: String,
    pub name_with_owner: String,
    pub owner: String,
    pub description: String,
    pub is_private: bool,
    pub url: String,
    pub language: String,
    pub stars: i64,
    pub pushed_at: String,
    pub default_branch: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalRepo {
    pub name: String,
    pub path: String,
    pub owner: String, // inferred from remote origin (e.g. goyalaakarsh / aakarshnoor)
    pub branch: String,
    pub dirty_count: usize,
    pub staged_count: usize,
    pub ahead: usize,
    pub behind: usize,
    pub stash_count: usize,
    pub last_commit_msg: String,
    pub last_commit_author: String,
    pub days_since_commit: u64,
    pub remote_url: String,
    pub github_web_url: Option<String>,
    pub user_name: String,
    pub user_email: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StatusFile {
    pub path: String,
    pub code: String,
    pub staged: bool,
    pub unstaged: bool,
    pub untracked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommitItem {
    pub hash: String,
    pub short_hash: String,
    pub author: String,
    pub rel_time: String,
    pub refs: String,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoDetail {
    pub files: Vec<StatusFile>,
    pub local_branches: Vec<String>,
    pub stashes: Vec<String>,
    pub commits: Vec<CommitItem>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BulkResult {
    pub succeeded: usize,
    pub failed: usize,
    pub messages: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PullRequestItem {
    pub number: i64,
    pub title: String,
    pub author: String,
    pub state: String,
    pub url: String,
    pub head_ref: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlobalIdentity {
    pub name: String,
    pub email: String,
}

pub fn list_gh_accounts() -> Vec<GhAccount> {
    let Ok(out) = silent_cmd("gh").args(["auth", "status"]).output() else {
        return Vec::new();
    };
    let text = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let mut accounts = Vec::new();
    let mut current_user: Option<String> = None;

    for line in text.lines() {
        if let Some(idx) = line.find("account ") {
            let after = &line[idx + "account ".len()..];
            let user = after
                .split_whitespace()
                .next()
                .unwrap_or("")
                .trim_matches(|c| c == '(' || c == ')')
                .to_string();
            if !user.is_empty() {
                current_user = Some(user);
            }
        } else if line.contains("Active account:") {
            if let Some(user) = current_user.take() {
                let active = line.contains("true");
                accounts.push(GhAccount {
                    username: user,
                    active,
                });
            }
        }
    }
    accounts
}

pub fn switch_gh_account(username: &str) -> Result<String, String> {
    let out = silent_cmd("gh")
        .args(["auth", "switch", "-u", username])
        .output()
        .map_err(|e| format!("gh auth switch: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let _ = silent_cmd("gh").args(["auth", "setup-git"]).output();
    Ok(format!("Switched active GitHub account to {username}"))
}

pub fn list_remote_repos(account: &str) -> Result<Vec<RemoteRepo>, String> {
    let out = silent_cmd("gh")
        .args([
            "repo",
            "list",
            account,
            "--limit",
            "100",
            "--json",
            "name,nameWithOwner,description,isPrivate,url,pushedAt,primaryLanguage,stargazerCount,defaultBranchRef",
        ])
        .output()
        .map_err(|e| format!("gh repo list: {e}"))?;

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }

    let arr: Vec<Value> = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    let mut out_repos = Vec::with_capacity(arr.len());
    for v in arr {
        let name = v.get("name").and_then(Value::as_str).unwrap_or("").to_string();
        let nwo = v
            .get("nameWithOwner")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let owner = nwo.split('/').next().unwrap_or(account).to_string();
        let description = v
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let is_private = v.get("isPrivate").and_then(Value::as_bool).unwrap_or(false);
        let url = v.get("url").and_then(Value::as_str).unwrap_or("").to_string();
        let language = v
            .get("primaryLanguage")
            .and_then(|l| l.get("name"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let stars = v.get("stargazerCount").and_then(Value::as_i64).unwrap_or(0);
        let pushed_at = v
            .get("pushedAt")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let default_branch = v
            .get("defaultBranchRef")
            .and_then(|b| b.get("name"))
            .and_then(Value::as_str)
            .unwrap_or("main")
            .to_string();

        out_repos.push(RemoteRepo {
            name,
            name_with_owner: nwo,
            owner,
            description,
            is_private,
            url,
            language,
            stars,
            pushed_at,
            default_branch,
        });
    }
    Ok(out_repos)
}

pub fn clone_remote_repo(name_with_owner: &str, target_root: &str) -> Result<String, String> {
    let repo_name = name_with_owner.split('/').last().unwrap_or(name_with_owner);
    let dest = PathBuf::from(target_root).join(repo_name);
    if dest.exists() {
        return Err(format!("Folder already exists: {}", dest.display()));
    }
    let out = silent_cmd("gh")
        .args(["repo", "clone", name_with_owner])
        .arg(&dest)
        .output()
        .map_err(|e| format!("gh repo clone: {e}"))?;
    if out.status.success() {
        Ok(format!("Cloned {name_with_owner} → {}", dest.display()))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn create_github_repo(
    account: &str,
    name: &str,
    description: &str,
    is_private: bool,
) -> Result<String, String> {
    let vis = if is_private { "--private" } else { "--public" };
    let slug = format!("{account}/{name}");
    let out = silent_cmd("gh")
        .args(["repo", "create", &slug, vis, "--description", description])
        .output()
        .map_err(|e| format!("gh repo create: {e}"))?;
    if out.status.success() {
        Ok(format!("Created {slug}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn scan_local_roots(roots: &[String], manual_repos: &[String]) -> Result<Vec<LocalRepo>, String> {
    let mut seen = std::collections::HashSet::new();
    let mut repo_roots: Vec<PathBuf> = Vec::new();

    for m in manual_repos {
        let p = PathBuf::from(m.trim());
        if p.join(".git").exists() {
            let key = p.to_string_lossy().to_lowercase();
            if seen.insert(key) {
                repo_roots.push(p);
            }
        }
    }

    for root_str in roots {
        let root = PathBuf::from(root_str.trim());
        if !root.exists() {
            continue;
        }
        let mut it = WalkDir::new(&root).max_depth(6).into_iter();
        while let Some(res) = it.next() {
            let Ok(entry) = res else { continue };
            if !entry.file_type().is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy();
            if matches!(
                name.as_ref(),
                "node_modules" | "target" | "dist" | "build" | ".next" | ".venv" | "built-apps" | ".pnpm-store"
            ) {
                it.skip_current_dir();
                continue;
            }
            if name == ".git" {
                if let Some(parent) = entry.path().parent() {
                    let key = parent.to_string_lossy().to_lowercase();
                    if seen.insert(key) {
                        repo_roots.push(parent.to_path_buf());
                    }
                }
                it.skip_current_dir();
            }
        }
    }

    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let mut repos: Vec<LocalRepo> = repo_roots
        .into_par_iter()
        .map(|p| inspect_local_repo(&p, now_secs))
        .collect();

    repos.sort_by(|a, b| {
        (b.dirty_count > 0 || b.ahead > 0 || b.behind > 0)
            .cmp(&(a.dirty_count > 0 || a.ahead > 0 || a.behind > 0))
            .then_with(|| a.days_since_commit.cmp(&b.days_since_commit))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(repos)
}

pub fn refresh_one_repo(path_str: &str) -> Result<LocalRepo, String> {
    let p = Path::new(path_str);
    if !p.exists() {
        return Err("Repo path no longer exists".into());
    }
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Ok(inspect_local_repo(p, now_secs))
}

pub fn get_global_identity() -> GlobalIdentity {
    let name = silent_cmd("git")
        .args(["config", "--global", "user.name"])
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    let email = silent_cmd("git")
        .args(["config", "--global", "user.email"])
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    GlobalIdentity { name, email }
}

pub fn set_global_identity(name: &str, email: &str) -> Result<String, String> {
    let out1 = silent_cmd("git")
        .args(["config", "--global", "user.name", name])
        .output()
        .map_err(|e| e.to_string())?;
    let out2 = silent_cmd("git")
        .args(["config", "--global", "user.email", email])
        .output()
        .map_err(|e| e.to_string())?;
    if out1.status.success() && out2.status.success() {
        Ok(format!("Updated global identity to {name} <{email}>"))
    } else {
        Err("Failed to update global git identity".into())
    }
}

pub fn list_pull_requests(path_str: &str) -> Result<Vec<PullRequestItem>, String> {
    let out = silent_cmd("gh")
        .args([
            "pr",
            "list",
            "--state",
            "all",
            "--limit",
            "20",
            "--json",
            "number,title,author,state,url,headRefName,updatedAt",
        ])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh pr list: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let arr: Vec<Value> = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    Ok(arr
        .into_iter()
        .map(|v| PullRequestItem {
            number: v.get("number").and_then(Value::as_i64).unwrap_or(0),
            title: v.get("title").and_then(Value::as_str).unwrap_or("").to_string(),
            author: v
                .get("author")
                .and_then(|a| a.get("login"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            state: v.get("state").and_then(Value::as_str).unwrap_or("").to_string(),
            url: v.get("url").and_then(Value::as_str).unwrap_or("").to_string(),
            head_ref: v
                .get("headRefName")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            updated_at: v
                .get("updatedAt")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
        })
        .collect())
}

fn inspect_local_repo(path: &Path, now_secs: u64) -> LocalRepo {
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());
    let branch = git_out(path, &["rev-parse", "--abbrev-ref", "HEAD"])
        .unwrap_or_else(|| "(no commits)".into());
    let status_raw = git_out_raw(path, &["status", "--porcelain"]).unwrap_or_default();
    let mut dirty_count = 0usize;
    let mut staged_count = 0usize;
    for line in status_raw.lines() {
        if line.len() < 3 {
            continue;
        }
        dirty_count += 1;
        let bytes = line.as_bytes();
        if bytes[0] != b' ' && bytes[0] != b'?' {
            staged_count += 1;
        }
    }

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

    let stash_count = git_out(path, &["stash", "list"])
        .unwrap_or_default()
        .lines()
        .filter(|l| !l.trim().is_empty())
        .count();

    let (days_since_commit, last_commit_msg, last_commit_author) =
        match git_out(path, &["log", "-1", "--format=%ct\t%an\t%s"]) {
            Some(line) => {
                let mut parts = line.splitn(3, '\t');
                let ts = parts
                    .next()
                    .and_then(|s| s.trim().parse::<u64>().ok())
                    .unwrap_or(now_secs);
                let author = parts.next().unwrap_or("").trim().to_string();
                let msg = parts.next().unwrap_or("").trim().to_string();
                (now_secs.saturating_sub(ts) / 86_400, msg, author)
            }
            None => (0, "(no commits)".into(), String::new()),
        };

    let remote_url = git_out(path, &["remote", "get-url", "origin"]).unwrap_or_default();
    let github_web_url = remote_to_https(&remote_url);
    let owner = infer_owner(&remote_url).unwrap_or_else(|| "local".into());
    let user_name = git_out(path, &["config", "user.name"]).unwrap_or_default();
    let user_email = git_out(path, &["config", "user.email"]).unwrap_or_default();

    LocalRepo {
        name,
        path: path.to_string_lossy().into_owned(),
        owner,
        branch,
        dirty_count,
        staged_count,
        ahead,
        behind,
        stash_count,
        last_commit_msg,
        last_commit_author,
        days_since_commit,
        remote_url,
        github_web_url,
        user_name,
        user_email,
    }
}

pub fn get_repo_detail(path_str: &str) -> RepoDetail {
    let path = Path::new(path_str);
    let status_raw = git_out_raw(path, &["status", "--porcelain"]).unwrap_or_default();
    let mut files = Vec::new();
    for line in status_raw.lines() {
        if line.len() < 4 {
            continue;
        }
        let x = line.as_bytes()[0] as char;
        let y = line.as_bytes()[1] as char;
        let p = line[3..].trim().to_string();
        let untracked = x == '?' && y == '?';
        let staged = !untracked && x != ' ';
        let unstaged = !untracked && y != ' ';
        files.push(StatusFile {
            path: p,
            code: format!("{x}{y}").trim().to_string(),
            staged,
            unstaged,
            untracked,
        });
    }

    let local_branches = git_out(path, &["branch", "--format=%(refname:short)"])
        .unwrap_or_default()
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();

    let stashes = git_out(path, &["stash", "list"])
        .unwrap_or_default()
        .lines()
        .map(String::from)
        .filter(|l| !l.is_empty())
        .collect();

    let commits = git_out(
        path,
        &["log", "-30", "--pretty=format:%H\t%h\t%an\t%ar\t%D\t%s"],
    )
    .unwrap_or_default()
    .lines()
    .filter_map(|line| {
        let mut p = line.splitn(6, '\t');
        Some(CommitItem {
            hash: p.next()?.to_string(),
            short_hash: p.next()?.to_string(),
            author: p.next()?.to_string(),
            rel_time: p.next()?.to_string(),
            refs: p.next()?.to_string(),
            subject: p.next()?.to_string(),
        })
    })
    .collect();

    RepoDetail {
        files,
        local_branches,
        stashes,
        commits,
    }
}

pub fn get_file_diff(path_str: &str, file_path: &str, staged: bool, untracked: bool) -> String {
    let path = Path::new(path_str);
    if untracked {
        let full = path.join(file_path);
        return fs::read_to_string(&full)
            .map(|s| {
                s.lines()
                    .take(250)
                    .map(|l| format!("+ {l}"))
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_else(|_| "(binary or unreadable file)".into());
    }
    let args = if staged {
        vec!["diff", "--cached", "--", file_path]
    } else {
        vec!["diff", "--", file_path]
    };
    git_out_raw(path, &args).unwrap_or_else(|| "(no diff output)".into())
}

pub fn get_commit_diff(path_str: &str, hash: &str) -> String {
    git_out_raw(Path::new(path_str), &["show", "--stat", "-p", hash])
        .map(|s| s.lines().take(400).collect::<Vec<_>>().join("\n"))
        .unwrap_or_else(|| "(unable to read commit)".into())
}

pub fn run_git_checked(path_str: &str, args: &[&str]) -> Result<String, String> {
    let out = silent_cmd("git")
        .arg("-C")
        .arg(path_str)
        .args(args)
        .output()
        .map_err(|e| format!("git failed: {e}"))?;
    if out.status.success() {
        let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
        Ok(if s.is_empty() {
            format!("OK: git {}", args.join(" "))
        } else {
            s.lines().next().unwrap_or("OK").to_string()
        })
    } else {
        let e = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if e.is_empty() {
            format!("git {} failed", args.join(" "))
        } else {
            e
        })
    }
}

pub fn bulk_git_action(paths: Vec<String>, action: &str) -> BulkResult {
    let results: Vec<Result<String, String>> = paths
        .par_iter()
        .map(|p| match action {
            "fetch" => run_git_checked(p, &["fetch", "--all", "--prune"]),
            "pull_ff" => run_git_checked(p, &["pull", "--ff-only"]),
            "push" => run_git_checked(p, &["push"]),
            other => Err(format!("Unknown bulk action: {other}")),
        })
        .collect();

    let mut succeeded = 0usize;
    let mut failed = 0usize;
    let mut messages = Vec::new();
    for (p, r) in paths.iter().zip(results) {
        let name = Path::new(p)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(p);
        match r {
            Ok(msg) => {
                succeeded += 1;
                messages.push(format!("✓ {name}: {msg}"));
            }
            Err(err) => {
                failed += 1;
                messages.push(format!("✕ {name}: {err}"));
            }
        }
    }
    BulkResult {
        succeeded,
        failed,
        messages,
    }
}

pub fn open_external(target: &str, kind: &str) -> Result<(), String> {
    match kind {
        "vscode" => {
            silent_cmd("cmd").args(["/C", "code", target]).spawn().map_err(|e| e.to_string())?;
        }
        "explorer" => {
            silent_cmd("explorer").arg(target).spawn().map_err(|e| e.to_string())?;
        }
        "browser" => {
            silent_cmd("cmd").args(["/C", "start", "", target]).spawn().map_err(|e| e.to_string())?;
        }
        "terminal" => {
            // Deliberately open visible PowerShell window for user!
            Command::new("cmd")
                .args([
                    "/C",
                    "start",
                    "powershell",
                    "-NoExit",
                    "-Command",
                    &format!("Set-Location '{target}'"),
                ])
                .spawn()
                .map_err(|e| e.to_string())?;
        }
        _ => return Err("Unknown launcher".into()),
    }
    Ok(())
}

pub fn remote_to_https(remote: &str) -> Option<String> {
    let r = remote.trim();
    if r.is_empty() {
        return None;
    }
    if let Some(rest) = r.strip_prefix("git@github.com:") {
        return Some(format!("https://github.com/{}", rest.trim_end_matches(".git")));
    }
    if r.starts_with("https://github.com/") || r.starts_with("http://github.com/") {
        return Some(r.trim_end_matches(".git").to_string());
    }
    None
}

pub fn infer_owner(remote: &str) -> Option<String> {
    let https = remote_to_https(remote)?;
    let rest = https.strip_prefix("https://github.com/")?;
    rest.split('/').next().map(String::from)
}

fn git_out(path: &Path, args: &[&str]) -> Option<String> {
    git_out_raw(path, args).map(|s| s.trim().to_string())
}

fn git_out_raw(path: &Path, args: &[&str]) -> Option<String> {
    let out = silent_cmd("git").arg("-C").arg(path).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn infers_owner_and_https_url() {
        assert_eq!(
            infer_owner("https://github.com/goyalaakarsh/git-radar.git").as_deref(),
            Some("goyalaakarsh")
        );
        assert_eq!(
            infer_owner("git@github.com:aakarshnoor/company-api.git").as_deref(),
            Some("aakarshnoor")
        );
    }
}

