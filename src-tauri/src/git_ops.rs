use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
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

/// In-memory session cache of `gh auth token --user <account>`. Never written to disk or logged.
fn token_cache() -> &'static Mutex<HashMap<String, String>> {
    static CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn get_gh_token_for(username: &str) -> Option<String> {
    let user = username.trim();
    if user.is_empty() {
        return None;
    }
    if let Ok(map) = token_cache().lock() {
        if let Some(tok) = map.get(user) {
            return if tok.is_empty() { None } else { Some(tok.clone()) };
        }
    }
    let out = silent_cmd("gh")
        .args(["auth", "token", "--user", user])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let tok = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if let Ok(mut map) = token_cache().lock() {
        map.insert(user.to_string(), tok.clone());
    }
    if tok.is_empty() { None } else { Some(tok) }
}

pub fn clear_token_cache() {
    if let Ok(mut map) = token_cache().lock() {
        map.clear();
    }
}

/// Spawn `gh` scoped strictly to `account` via `GH_TOKEN` so multiple accounts run IN PARALLEL
/// without mutating global `gh auth switch` state.
pub fn silent_gh_for(account: Option<&str>) -> Command {
    let mut c = silent_cmd("gh");
    if let Some(acct) = account {
        if let Some(tok) = get_gh_token_for(acct) {
            c.env("GH_TOKEN", tok);
        }
    }
    c
}

/// Discover default dev/drive roots across Windows drives so repos outside `E:\Projects`
/// (e.g. `E:\shnoor`, `E:\blackfyre`, `D:\...`, `Documents\GitHub`, etc.) appear automatically.
pub fn discover_default_roots() -> Vec<String> {
    let mut roots: Vec<String> = Vec::new();
    let mut push_unique = |p: PathBuf| {
        if p.exists() && p.is_dir() {
            let s = p.to_string_lossy().into_owned();
            if !roots.iter().any(|x| x.eq_ignore_ascii_case(&s)) {
                roots.push(s);
            }
        }
    };

    // User home directory (safe & fast — skips AppData, media, dot-caches, etc.) + common C:\ dev folders
    if let Some(home) = dirs::home_dir() {
        push_unique(home);
    }
    #[cfg(windows)]
    {
        for c_rel in ["C:\\Code", "C:\\Projects", "C:\\Work", "C:\\dev", "C:\\src", "C:\\repos"] {
            push_unique(PathBuf::from(c_rel));
        }
        // All non-system drives (D:\, E:\, F:\, ...)
        for letter in b'D'..=b'Z' {
            let drive = format!("{}:\\", letter as char);
            push_unique(PathBuf::from(drive));
        }
    }

    roots
}

/// Infer which logged-in `gh` account owns/should authenticate a given repo.
#[allow(dead_code)]
pub fn infer_gh_account(
    owner: &str,
    user_email: &str,
    remote_url: &str,
    accounts: &[GhAccount],
    account_emails: &std::collections::BTreeMap<String, String>,
    explicit_override: Option<&str>,
) -> Option<String> {
    if let Some(ov) = explicit_override {
        if !ov.trim().is_empty() {
            return Some(ov.trim().to_string());
        }
    }
    let owner_l = owner.to_lowercase();
    if let Some(a) = accounts.iter().find(|a| a.username.to_lowercase() == owner_l) {
        return Some(a.username.clone());
    }
    // Match by repo's local user.email against configured account_emails
    let email_l = user_email.trim().to_lowercase();
    if !email_l.is_empty() {
        for (acct, configured_email) in account_emails {
            if configured_email.trim().eq_ignore_ascii_case(&email_l) {
                return Some(acct.clone());
            }
        }
    }
    // Soft heuristic: match SSH alias / URL suffix (e.g. `github-shnoor` <-> `aakarshnoor`)
    let url_l = remote_url.to_lowercase();
    if let Some(after_at) = url_l.strip_prefix("git@") {
        if let Some((host, _)) = after_at.split_once(':') {
            if let Some(alias) = host.strip_prefix("github-").filter(|s| s.len() >= 3) {
                if let Some(a) = accounts
                    .iter()
                    .find(|a| a.username.to_lowercase().contains(alias))
                {
                    return Some(a.username.clone());
                }
            }
        }
    }
    None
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
    pub owner: String,
    pub branch: String,
    #[serde(default)]
    pub is_detached: bool,
    #[serde(default)]
    pub is_unborn: bool,
    #[serde(default)]
    pub has_upstream: bool,
    #[serde(default)]
    pub is_merging: bool,
    #[serde(default)]
    pub is_rebasing: bool,
    #[serde(default)]
    pub is_cherry_picking: bool,
    pub dirty_count: usize,
    pub staged_count: usize,
    #[serde(default)]
    pub conflict_count: usize,
    pub ahead: usize,
    pub behind: usize,
    pub stash_count: usize,
    pub last_commit_msg: String,
    pub last_commit_author: String,
    pub days_since_commit: u64,
    #[serde(default)]
    pub last_commit_ts: u64,
    #[serde(default)]
    pub last_activity_ts: u64,
    pub remote_url: String,
    pub github_web_url: Option<String>,
    pub user_name: String,
    pub user_email: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StatusFile {
    pub path: String,
    #[serde(default)]
    pub orig_path: Option<String>,
    pub code: String,
    pub staged: bool,
    pub unstaged: bool,
    pub untracked: bool,
    #[serde(default)]
    pub conflicted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommitItem {
    pub hash: String,
    pub short_hash: String,
    #[serde(default)]
    pub parents: Vec<String>,
    pub author: String,
    #[serde(default)]
    pub email: String,
    pub rel_time: String,
    pub refs: String,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommitFileChange {
    pub path: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommitDetail {
    pub body: String,
    pub files: Vec<CommitFileChange>,
    pub additions: usize,
    pub deletions: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoDetail {
    pub files: Vec<StatusFile>,
    pub local_branches: Vec<String>,
    #[serde(default)]
    pub remote_branches: Vec<String>,
    pub stashes: Vec<String>,
    pub commits: Vec<CommitItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiffResult {
    pub text: String,
    pub truncated: bool,
    pub total_lines: usize,
    pub additions: usize,
    pub deletions: usize,
    pub is_binary: bool,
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

pub fn normalize_path_key(path: &Path) -> String {
    let s = path.to_string_lossy().replace('/', "\\");
    s.trim_end_matches('\\').to_lowercase()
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
    // Use GitHub REST API `/user/repos?affiliation=owner,collaborator,organization_member`
    // (same endpoint GitHub Desktop uses!) so collaborator & org repos like `aditya-shnoor/shnoor-hrm`
    // or `RameshAnnabhimoju/tesseractApps` are NEVER missed.
    let out = silent_gh_for(Some(account))
        .args([
            "api",
            "--paginate",
            "--slurp",
            "user/repos?affiliation=owner,collaborator,organization_member&per_page=100&sort=pushed",
        ])
        .output()
        .map_err(|e| format!("gh api user/repos: {e}"))?;

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }

    // `--slurp` wraps each page in an outer array: [[repo1, ...], [repo101, ...]]
    let pages: Vec<Vec<Value>> =
        serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    let arr: Vec<Value> = pages.into_iter().flatten().collect();
    let mut out_repos = Vec::with_capacity(arr.len());
    for v in arr {
        let name = v.get("name").and_then(Value::as_str).unwrap_or("").to_string();
        let nwo = v
            .get("full_name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let owner = v
            .get("owner")
            .and_then(|o| o.get("login"))
            .and_then(Value::as_str)
            .or_else(|| nwo.split('/').next())
            .unwrap_or(account)
            .to_string();
        let description = v
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let is_private = v.get("private").and_then(Value::as_bool).unwrap_or(false);
        let url = v.get("html_url").and_then(Value::as_str).unwrap_or("").to_string();
        let language = v
            .get("language")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let stars = v
            .get("stargazers_count")
            .and_then(Value::as_i64)
            .unwrap_or(0);
        let pushed_at = v
            .get("pushed_at")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let default_branch = v
            .get("default_branch")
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
    let owner = name_with_owner.split('/').next();
    let repo_name = name_with_owner.split('/').last().unwrap_or(name_with_owner);
    let dest = PathBuf::from(target_root).join(repo_name);
    if dest.exists() {
        return Err(format!("Folder already exists: {}", dest.display()));
    }
    let out = silent_gh_for(owner)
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

pub fn clone_by_url(url: &str, target_root: &str) -> Result<String, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("Repository URL is required".into());
    }
    let repo_name = trimmed
        .trim_end_matches('/')
        .rsplit(['/', ':'])
        .next()
        .unwrap_or("repo")
        .trim_end_matches(".git");
    if repo_name.is_empty() {
        return Err("Could not infer folder name from URL".into());
    }
    let dest = PathBuf::from(target_root).join(repo_name);
    if dest.exists() {
        return Err(format!("Folder already exists: {}", dest.display()));
    }
    let out = silent_cmd("git")
        .args(["clone", "--", trimmed])
        .arg(&dest)
        .output()
        .map_err(|e| format!("git clone: {e}"))?;
    if out.status.success() {
        Ok(dest.to_string_lossy().into_owned())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn create_github_repo(
    account: &str,
    name: &str,
    description: &str,
    is_private: bool,
    local_parent: Option<&str>,
    init_readme: bool,
    gitignore_tpl: Option<&str>,
    license_tpl: Option<&str>,
    push_after: bool,
) -> Result<String, String> {
    let acct = account.trim();
    let repo = name.trim();
    if acct.is_empty() {
        return Err("No GitHub account selected. Run `gh auth login` first.".into());
    }
    if repo.is_empty() {
        return Err("Repository name is required".into());
    }
    let vis = if is_private { "--private" } else { "--public" };
    let slug = format!("{acct}/{repo}");
    let mut args = vec![
        "repo".to_string(),
        "create".to_string(),
        slug.clone(),
        vis.to_string(),
        "--description".to_string(),
        description.to_string(),
    ];
    if init_readme && local_parent.is_none() {
        args.push("--add-readme".into());
    }
    if let Some(gi) = gitignore_tpl.map(str::trim).filter(|s| !s.is_empty() && *s != "None") {
        args.push("--gitignore".into());
        args.push(gi.into());
    }
    if let Some(lic) = license_tpl.map(str::trim).filter(|s| !s.is_empty() && *s != "None") {
        args.push("--license".into());
        args.push(lic.into());
    }

    let out = silent_gh_for(Some(acct))
        .args(&args)
        .output()
        .map_err(|e| format!("gh repo create: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }

    // Optional local clone / init + first commit + push
    if let Some(parent_raw) = local_parent.map(str::trim).filter(|s| !s.is_empty()) {
        let parent = Path::new(parent_raw);
        let dest = parent.join(repo);
        if dest.exists() {
            return Ok(format!("Created {slug} (local folder already exists: {})", dest.display()));
        }
        let remote_url = format!("https://github.com/{slug}.git");
        if init_readme || gitignore_tpl.is_some() || license_tpl.is_some() {
            let clone_out = silent_gh_for(Some(acct))
                .args(["repo", "clone", &slug, &dest.to_string_lossy()])
                .output();
            if let Ok(o) = clone_out {
                if o.status.success() {
                    return Ok(format!("Created & cloned {slug} → {}", dest.display()));
                }
            }
        }
        fs::create_dir_all(&dest).map_err(|e| format!("mkdir {}: {e}", dest.display()))?;
        let _ = run_git_checked(&dest.to_string_lossy(), &["init", "-b", "main"]);
        let _ = run_git_checked(&dest.to_string_lossy(), &["remote", "add", "origin", &remote_url]);
        if init_readme {
            let body = if description.trim().is_empty() {
                format!("# {repo}\n")
            } else {
                format!("# {repo}\n\n{}\n", description.trim())
            };
            let _ = fs::write(dest.join("README.md"), body);
            let _ = run_git_checked(&dest.to_string_lossy(), &["add", "README.md"]);
            let _ = run_git_checked(&dest.to_string_lossy(), &["commit", "-m", "chore: initial commit"]);
            if push_after {
                let _ = run_git_for_account(&dest.to_string_lossy(), &["push", "-u", "origin", "main"], Some(acct));
            }
        }
        return Ok(format!("Created {slug} → {}", dest.display()));
    }

    Ok(format!("Created {slug}"))
}

pub fn scan_local_roots(
    roots: &[String],
    manual_repos: &[String],
    auto_discover: bool,
) -> Result<Vec<LocalRepo>, String> {
    let mut seen = std::collections::HashSet::new();
    let mut repo_roots: Vec<PathBuf> = Vec::new();

    for m in manual_repos {
        let p = PathBuf::from(m.trim());
        if p.join(".git").exists() {
            let key = normalize_path_key(&p);
            if seen.insert(key) {
                repo_roots.push(p);
            }
        }
    }

    // Build effective (path, max_depth) scan list: user roots (depth 6) + discovered drives (depth 4)
    let mut scan_targets: Vec<(PathBuf, usize)> = Vec::new();
    let mut seen_roots = std::collections::HashSet::new();
    for r in roots {
        let p = PathBuf::from(r.trim());
        if p.exists() && seen_roots.insert(normalize_path_key(&p)) {
            scan_targets.push((p, 6));
        }
    }
    if auto_discover {
        let home_l = dirs::home_dir().map(|h| normalize_path_key(&h));
        for r in discover_default_roots() {
            let p = PathBuf::from(r);
            let key = normalize_path_key(&p);
            let is_home = home_l.as_deref() == Some(key.as_str());
            if p.exists() && seen_roots.insert(key) {
                // Depth 4 for user home (fast), depth 5 for D:\ / E:\ / dev drives (catches relocated deep repos!)
                scan_targets.push((p, if is_home { 4 } else { 5 }));
            }
        }
    }

    // Parallelize directory walks across all roots/drives simultaneously!
    let discovered: Vec<PathBuf> = scan_targets
        .into_par_iter()
        .flat_map(|(root, max_depth)| {
            let mut found = Vec::new();
            let mut it = WalkDir::new(&root).max_depth(max_depth).into_iter();
            while let Some(res) = it.next() {
                let Ok(entry) = res else { continue };
                let name = entry.file_name().to_string_lossy();
                // Match BOTH `.git` directories (standard repos) AND `.git` files (worktrees / submodules)
                if name == ".git" {
                    if let Some(parent) = entry.path().parent() {
                        found.push(parent.to_path_buf());
                    }
                    if entry.file_type().is_dir() {
                        it.skip_current_dir();
                    }
                    continue;
                }
                if !entry.file_type().is_dir() {
                    continue;
                }
                let name_l = name.to_lowercase();
                if matches!(
                    name_l.as_str(),
                    "node_modules"
                        | "target"
                        | "dist"
                        | "build"
                        | ".next"
                        | ".venv"
                        | "venv"
                        | "__pycache__"
                        | "built-apps"
                        | ".pnpm-store"
                        | ".cargo"
                        | ".rustup"
                        | ".cache"
                        | "vendor"
                        | "bin"
                        | "obj"
                        | "$recycle.bin"
                        | "system volume information"
                        | "windows"
                        | "program files"
                        | "program files (x86)"
                        | "programdata"
                        | "appdata"
                        | "onedrive"
                        | "recovery"
                        | "perflogs"
                        | "media"
                        | "exes"
                        | "pictures"
                        | "videos"
                        | "music"
                        | "saved games"
                        | "searches"
                        | "links"
                        | "favorites"
                        | "contacts"
                        | "3d objects"
                        | ".gemini"
                        | ".vscode"
                        | ".claude"
                        | ".codex"
                        | ".local"
                        | ".m2"
                        | ".gradle"
                        | ".nuget"
                        | ".npm"
                        | ".pnpm"
                ) {
                    it.skip_current_dir();
                }
            }
            found
        })
        .collect();

    for parent in discovered {
        let key = normalize_path_key(&parent);
        if seen.insert(key) {
            repo_roots.push(parent);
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
        b.last_activity_ts
            .max(b.last_commit_ts)
            .cmp(&a.last_activity_ts.max(a.last_commit_ts))
            .then_with(|| a.days_since_commit.cmp(&b.days_since_commit))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(repos)
}

pub fn refresh_repos_batch(paths: &[String]) -> Vec<LocalRepo> {
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut repos: Vec<LocalRepo> = paths
        .par_iter()
        .filter_map(|p| {
            let path = Path::new(p);
            if path.join(".git").exists() {
                Some(inspect_local_repo(path, now_secs))
            } else {
                None
            }
        })
        .collect();
    repos.sort_by(|a, b| {
        b.last_activity_ts
            .max(b.last_commit_ts)
            .cmp(&a.last_activity_ts.max(a.last_commit_ts))
            .then_with(|| a.days_since_commit.cmp(&b.days_since_commit))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    repos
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

pub fn list_pull_requests(path_str: &str, account: Option<&str>) -> Result<Vec<PullRequestItem>, String> {
    let out = silent_gh_for(account)
        .args([
            "pr",
            "list",
            "--state",
            "all",
            "--limit",
            "30",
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

pub fn get_pr_diff(
    path_str: &str,
    number: i64,
    full: bool,
    account: Option<&str>,
) -> Result<DiffResult, String> {
    let out = silent_gh_for(account)
        .args(["pr", "diff", &number.to_string()])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh pr diff: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    Ok(build_diff_result(&raw, if full { usize::MAX } else { 800 }))
}

pub fn checkout_pr(path_str: &str, number: i64, account: Option<&str>) -> Result<String, String> {
    let out = silent_gh_for(account)
        .args(["pr", "checkout", &number.to_string()])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh pr checkout: {e}"))?;
    if out.status.success() {
        Ok(format!("Checked out PR #{number}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

/// Resolve actual `.git` directory path, handling both standard repos and worktree/submodule `.git` files.
fn resolve_git_dir(repo_path: &Path) -> Option<PathBuf> {
    let dot_git = repo_path.join(".git");
    if dot_git.is_dir() {
        return Some(dot_git);
    }
    if dot_git.is_file() {
        let content = fs::read_to_string(&dot_git).ok()?;
        let rest = content.trim().strip_prefix("gitdir:")?.trim();
        let target = PathBuf::from(rest);
        if target.is_absolute() {
            return Some(target);
        }
        return Some(repo_path.join(target));
    }
    None
}

#[derive(Debug, Default, PartialEq, Eq)]
struct HeadInfo {
    branch: String,
    is_detached: bool,
}

fn parse_head_content(content: &str) -> HeadInfo {
    let s = content.trim();
    if let Some(ref_path) = s.strip_prefix("ref: ") {
        let branch = ref_path
            .strip_prefix("refs/heads/")
            .unwrap_or(ref_path)
            .to_string();
        HeadInfo {
            branch,
            is_detached: false,
        }
    } else if s.len() >= 7 && s.chars().all(|c| c.is_ascii_hexdigit()) {
        HeadInfo {
            branch: format!("detached@{}", &s[..7]),
            is_detached: true,
        }
    } else {
        HeadInfo {
            branch: "(unknown)".into(),
            is_detached: false,
        }
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
struct GitConfigBasics {
    remote_url: String,
    user_name: String,
    user_email: String,
    tracked_branches: Vec<String>,
}

fn parse_git_config_basics(content: &str) -> GitConfigBasics {
    let mut out = GitConfigBasics::default();
    let mut section = String::new();
    let mut current_branch: Option<String> = None;
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line[1..line.len() - 1].trim().to_string();
            current_branch = section
                .strip_prefix("branch \"")
                .and_then(|s| s.strip_suffix('"'))
                .map(|s| s.to_string());
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let key = k.trim().to_lowercase();
            let val = v.trim().trim_matches('"').to_string();
            if section == "remote \"origin\"" && key == "url" {
                out.remote_url = val;
            } else if section == "user" && key == "name" {
                out.user_name = val;
            } else if section == "user" && key == "email" {
                out.user_email = val;
            } else if key == "merge" {
                if let Some(ref b) = current_branch {
                    if !out.tracked_branches.iter().any(|x| x == b) {
                        out.tracked_branches.push(b.clone());
                    }
                }
            }
        }
    }
    out
}

fn count_stashes_fast(git_dir: &Path) -> usize {
    let stash_log = git_dir.join("logs").join("refs").join("stash");
    fs::read_to_string(stash_log)
        .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0)
}

/// Robustly parses `git status --porcelain=v1 -z -uall`.
/// Handles spaces, quotes, Unicode, renames (`R`), copies (`C`), and merge conflicts.
pub fn parse_porcelain_z(raw: &str) -> Vec<StatusFile> {
    let mut files = Vec::new();
    let tokens: Vec<&str> = raw.split('\0').collect();
    let mut i = 0;
    while i < tokens.len() {
        let entry = tokens[i];
        i += 1;
        if entry.len() < 4 {
            continue;
        }
        let bytes = entry.as_bytes();
        let x = bytes[0] as char;
        let y = bytes[1] as char;
        let path = entry[3..].to_string();
        let is_rename_or_copy = matches!(x, 'R' | 'C') || matches!(y, 'R' | 'C');
        let orig_path = if is_rename_or_copy && i < tokens.len() {
            let orig = tokens[i].to_string();
            i += 1;
            if orig.is_empty() { None } else { Some(orig) }
        } else {
            None
        };

        let untracked = x == '?' && y == '?';
        let conflicted = matches!(
            (x, y),
            ('U', _) | (_, 'U') | ('A', 'A') | ('D', 'D')
        );
        let staged = !untracked && !conflicted && x != ' ';
        let unstaged = !untracked && !conflicted && y != ' ';
        let code = format!("{x}{y}").trim().to_string();

        files.push(StatusFile {
            path,
            orig_path,
            code,
            staged,
            unstaged,
            untracked,
            conflicted,
        });
    }
    files
}

fn inspect_local_repo(path: &Path, now_secs: u64) -> LocalRepo {
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());

    // Fast path: read .git/HEAD, .git/config, and .git/logs/refs/stash directly (0 subprocesses!)
    let git_dir = resolve_git_dir(path);
    let head_info = git_dir
        .as_ref()
        .and_then(|gd| fs::read_to_string(gd.join("HEAD")).ok())
        .map(|s| parse_head_content(&s))
        .unwrap_or_else(|| HeadInfo {
            branch: "(no commits)".into(),
            is_detached: false,
        });

    let cfg_basics = git_dir
        .as_ref()
        .and_then(|gd| {
            // For worktrees, config may live in commondir
            let cfg_path = gd.join("config");
            if cfg_path.exists() {
                fs::read_to_string(cfg_path).ok()
            } else {
                let common = fs::read_to_string(gd.join("commondir")).ok()?;
                fs::read_to_string(gd.join(common.trim()).join("config")).ok()
            }
        })
        .map(|s| parse_git_config_basics(&s))
        .unwrap_or_default();

    let stash_count = git_dir.as_ref().map(|gd| count_stashes_fast(gd)).unwrap_or(0);
    let is_merging = git_dir
        .as_ref()
        .map(|gd| gd.join("MERGE_HEAD").exists())
        .unwrap_or(false);
    let is_rebasing = git_dir
        .as_ref()
        .map(|gd| gd.join("rebase-merge").exists() || gd.join("rebase-apply").exists())
        .unwrap_or(false);
    let is_cherry_picking = git_dir
        .as_ref()
        .map(|gd| gd.join("CHERRY_PICK_HEAD").exists())
        .unwrap_or(false);

    // Only 2–3 subprocesses instead of 8!
    let status_raw =
        git_out_raw(path, &["status", "--porcelain=v1", "-z", "-uall"]).unwrap_or_default();
    let files = parse_porcelain_z(&status_raw);
    let dirty_count = files.len();
    let staged_count = files.iter().filter(|f| f.staged).count();
    let conflict_count = files.iter().filter(|f| f.conflicted).count();
    // Track newest modified uncommitted file (capped at 200 entries so huge dirty repos stay <1ms)
    let latest_dirty_ts = files
        .iter()
        .take(200)
        .filter_map(|f| {
            fs::metadata(path.join(&f.path))
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
        })
        .max()
        .unwrap_or(0);

    let (days_since_commit, last_commit_ts, last_commit_msg, last_commit_author, is_unborn) =
        match git_out(path, &["log", "-1", "--format=%ct\t%an\t%s"]) {
            Some(line) if !line.is_empty() => {
                let mut parts = line.splitn(3, '\t');
                let ts = parts
                    .next()
                    .and_then(|s| s.trim().parse::<u64>().ok())
                    .unwrap_or(now_secs);
                let author = parts.next().unwrap_or("").trim().to_string();
                let msg = parts.next().unwrap_or("").trim().to_string();
                (now_secs.saturating_sub(ts) / 86_400, ts, msg, author, false)
            }
            _ => (0, 0, "(no commits yet)".into(), String::new(), true),
        };

    let branch_has_tracking = !head_info.is_detached
        && cfg_basics
            .tracked_branches
            .iter()
            .any(|b| b == &head_info.branch);
    let (ahead, behind, has_upstream) = if is_unborn || head_info.is_detached || !branch_has_tracking
    {
        (0, 0, false)
    } else {
        match git_out(path, &["rev-list", "--left-right", "--count", "@{u}...HEAD"]) {
            Some(line) => {
                let mut parts = line.split_whitespace();
                let b = parts.next().and_then(|s| s.parse::<usize>().ok()).unwrap_or(0);
                let a = parts.next().and_then(|s| s.parse::<usize>().ok()).unwrap_or(0);
                (a, b, true)
            }
            None => (0, 0, false),
        }
    };

    let remote_url = cfg_basics.remote_url;
    let github_web_url = remote_to_https(&remote_url);
    let owner = infer_owner(&remote_url).unwrap_or_else(|| "local".into());

    // Respect conditional `[includeIf "gitdir:..."]` in ~/.gitconfig when local `.git/config` has no `[user]`!
    let user_name = if cfg_basics.user_name.is_empty() {
        git_out(path, &["config", "user.name"]).unwrap_or_default()
    } else {
        cfg_basics.user_name
    };
    let user_email = if cfg_basics.user_email.is_empty() {
        git_out(path, &["config", "user.email"]).unwrap_or_default()
    } else {
        cfg_basics.user_email
    };

    LocalRepo {
        name,
        path: path.to_string_lossy().into_owned(),
        owner,
        branch: head_info.branch,
        is_detached: head_info.is_detached,
        is_unborn,
        has_upstream,
        is_merging,
        is_rebasing,
        is_cherry_picking,
        dirty_count,
        staged_count,
        conflict_count,
        ahead,
        behind,
        stash_count,
        last_commit_msg,
        last_commit_author,
        days_since_commit,
        last_commit_ts,
        last_activity_ts: last_commit_ts.max(latest_dirty_ts),
        remote_url,
        github_web_url,
        user_name,
        user_email,
    }
}

pub fn get_repo_detail(path_str: &str) -> RepoDetail {
    let path = Path::new(path_str);
    std::thread::scope(|s| {
        let h_files = s.spawn(|| {
            let status_raw =
                git_out_raw(path, &["status", "--porcelain=v1", "-z", "-uall"]).unwrap_or_default();
            parse_porcelain_z(&status_raw)
        });
        // Single `for-each-ref` replaces two separate `git branch` / `git branch -r` spawns!
        let h_refs = s.spawn(|| {
            let mut local = Vec::new();
            let mut remote = Vec::new();
            let raw = git_out(
                path,
                &[
                    "for-each-ref",
                    "--format=%(refname)\t%(refname:short)",
                    "refs/heads",
                    "refs/remotes",
                ],
            )
            .unwrap_or_default();
            for line in raw.lines() {
                if let Some((full, short)) = line.split_once('\t') {
                    let s = short.trim();
                    if s.is_empty() {
                        continue;
                    }
                    if full.starts_with("refs/heads/") {
                        local.push(s.to_string());
                    } else if full.starts_with("refs/remotes/") && !s.ends_with("/HEAD") {
                        remote.push(s.to_string());
                    }
                }
            }
            (local, remote)
        });
        let h_stashes = s.spawn(|| {
            git_out(path, &["stash", "list"])
                .unwrap_or_default()
                .lines()
                .map(String::from)
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>()
        });
        let h_commits = s.spawn(|| get_commits_graph(path, false, 80));

        let (local_branches, remote_branches) = h_refs.join().unwrap_or_default();
        RepoDetail {
            files: h_files.join().unwrap_or_default(),
            local_branches,
            remote_branches,
            stashes: h_stashes.join().unwrap_or_default(),
            commits: h_commits.join().unwrap_or_default(),
        }
    })
}

fn build_diff_result(raw: &str, max_lines: usize) -> DiffResult {
    let lines: Vec<&str> = raw.lines().collect();
    let total_lines = lines.len();
    let mut additions = 0usize;
    let mut deletions = 0usize;
    let mut is_binary = false;
    for l in &lines {
        if l.starts_with('+') && !l.starts_with("+++") {
            additions += 1;
        } else if l.starts_with('-') && !l.starts_with("---") {
            deletions += 1;
        } else if l.starts_with("Binary files ") || l.contains("GIT binary patch") {
            is_binary = true;
        }
    }
    let truncated = total_lines > max_lines;
    let text = if truncated {
        lines[..max_lines].join("\n")
    } else {
        raw.to_string()
    };
    DiffResult {
        text,
        truncated,
        total_lines,
        additions,
        deletions,
        is_binary,
    }
}

pub fn get_file_diff(
    path_str: &str,
    file_path: &str,
    staged: bool,
    untracked: bool,
    full: bool,
) -> DiffResult {
    let path = Path::new(path_str);
    let max_lines = if full { usize::MAX } else { 600 };
    if untracked {
        let target = path.join(file_path);
        return match fs::read(&target) {
            Ok(bytes) => {
                if bytes.iter().take(4096).any(|&b| b == 0) {
                    let ext = Path::new(file_path)
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("bin")
                        .to_uppercase();
                    let kb = bytes.len() as f64 / 1024.0;
                    let size_lbl = if kb >= 1024.0 {
                        format!("{:.2} MB", kb / 1024.0)
                    } else {
                        format!("{:.1} KB", kb)
                    };
                    return DiffResult {
                        text: format!("New binary file ({ext}, {size_lbl})"),
                        truncated: false,
                        total_lines: 1,
                        additions: 0,
                        deletions: 0,
                        is_binary: true,
                    };
                }
                let text = String::from_utf8_lossy(&bytes);
                let lines: Vec<String> = text.lines().map(|l| format!("+{l}")).collect();
                let total = lines.len();
                let truncated = total > max_lines;
                let shown = if truncated { &lines[..max_lines] } else { &lines[..] };
                DiffResult {
                    text: shown.join("\n"),
                    truncated,
                    total_lines: total,
                    additions: total,
                    deletions: 0,
                    is_binary: false,
                }
            }
            Err(_) => DiffResult {
                text: "(unreadable file or directory)".into(),
                truncated: false,
                total_lines: 0,
                additions: 0,
                deletions: 0,
                is_binary: false,
            },
        };
    }
    let args = if staged {
        vec!["diff", "--cached", "--", file_path]
    } else {
        vec!["diff", "--", file_path]
    };
    let raw = git_out_raw(path, &args).unwrap_or_default();
    if raw.trim().is_empty() {
        // Check if it's a line-ending (CRLF/LF), mode, or binary metadata-only change
        let summary_args = if staged {
            vec!["diff", "--cached", "--summary", "--", file_path]
        } else {
            vec!["diff", "--summary", "--", file_path]
        };
        let summary = git_out(path, &summary_args).unwrap_or_default();
        let target = path.join(file_path);
        let size_note = fs::metadata(&target)
            .ok()
            .map(|m| {
                let kb = m.len() as f64 / 1024.0;
                if kb >= 1024.0 {
                    format!("{:.2} MB", kb / 1024.0)
                } else {
                    format!("{:.1} KB", kb)
                }
            })
            .unwrap_or_default();
        let is_bin = fs::read(&target)
            .ok()
            .map(|b| b.iter().take(4096).any(|&x| x == 0))
            .unwrap_or(false);
        let msg = if is_bin {
            format!(
                "Binary file changed{}",
                if size_note.is_empty() {
                    String::new()
                } else {
                    format!(" ({size_note})")
                }
            )
        } else if !summary.trim().is_empty() {
            format!("Metadata changed: {}", summary.trim())
        } else {
            "Line endings only changed (CRLF ↔ LF) — file content is identical.".to_string()
        };
        return DiffResult {
            text: msg,
            truncated: false,
            total_lines: 1,
            additions: 0,
            deletions: 0,
            is_binary: is_bin,
        };
    }
    build_diff_result(&raw, max_lines)
}

pub fn get_commits_graph(path: &Path, all_refs: bool, limit: usize) -> Vec<CommitItem> {
    let limit_arg = format!("-{limit}");
    let mut args = vec!["log", "--topo-order"];
    if all_refs {
        args.push("--all");
    }
    args.push(&limit_arg);
    args.push("--pretty=format:%H\t%h\t%P\t%an\t%ae\t%ar\t%D\t%s");
    git_out(path, &args)
        .unwrap_or_default()
        .lines()
        .filter_map(|line| {
            let mut p = line.splitn(8, '\t');
            let hash = p.next()?.to_string();
            let short_hash = p.next()?.to_string();
            let parents_raw = p.next()?;
            let parents = parents_raw
                .split_whitespace()
                .map(String::from)
                .collect::<Vec<_>>();
            Some(CommitItem {
                hash,
                short_hash,
                parents,
                author: p.next()?.to_string(),
                email: p.next()?.to_string(),
                rel_time: p.next()?.to_string(),
                refs: p.next()?.to_string(),
                subject: p.next()?.to_string(),
            })
        })
        .collect()
}

pub fn apply_hunk_patch(
    path_str: &str,
    patch: &str,
    cached: bool,
    reverse: bool,
) -> Result<String, String> {
    use std::io::Write;
    use std::process::Stdio;
    let mut args = vec!["apply", "--unidiff-zero", "--whitespace=nowarn"];
    if cached {
        args.push("--cached");
    }
    if reverse {
        args.push("-R");
    }
    let mut child = silent_cmd("git")
        .arg("-C")
        .arg(path_str)
        .args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("git apply: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(patch.as_bytes())
            .map_err(|e| format!("patch stdin: {e}"))?;
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("git apply wait: {e}"))?;
    if out.status.success() {
        Ok(if reverse {
            if cached {
                "Unstaged hunk".into()
            } else {
                "Discarded hunk".into()
            }
        } else {
            "Staged hunk".into()
        })
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn get_stash_diff(path_str: &str, idx: usize) -> DiffResult {
    let ref_name = format!("stash@{{{idx}}}");
    let raw = git_out_raw(Path::new(path_str), &["stash", "show", "-p", &ref_name])
        .unwrap_or_default();
    build_diff_result(&raw, 800)
}

pub fn get_commit_diff(path_str: &str, hash: &str, full: bool) -> DiffResult {
    let max_lines = if full { usize::MAX } else { 600 };
    let raw = git_out_raw(
        Path::new(path_str),
        &["show", "-m", "--first-parent", "--stat", "-p", hash],
    )
    .unwrap_or_default();
    build_diff_result(&raw, max_lines)
}

pub fn get_commit_detail(path_str: &str, hash: &str) -> CommitDetail {
    let path = Path::new(path_str);
    let body = git_out_raw(path, &["show", "-s", "--pretty=format:%b", hash])
        .unwrap_or_default()
        .trim()
        .to_string();

    let name_status = git_out_raw(
        path,
        &["show", "-m", "--first-parent", "--pretty=format:", "--name-status", hash],
    )
    .unwrap_or_default();

    let mut files = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for line in name_status.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.split('\t');
        let Some(raw_status) = parts.next() else {
            continue;
        };
        let status = raw_status.chars().next().unwrap_or('M').to_string();
        let file_path = if matches!(status.as_str(), "R" | "C") {
            let _old = parts.next();
            parts.next().unwrap_or("").to_string()
        } else {
            parts.next().unwrap_or("").to_string()
        };
        if !file_path.is_empty() && seen.insert(file_path.clone()) {
            files.push(CommitFileChange {
                path: file_path,
                status,
            });
        }
    }

    let numstat = git_out_raw(
        path,
        &["show", "-m", "--first-parent", "--pretty=format:", "--numstat", hash],
    )
    .unwrap_or_default();
    let mut additions = 0usize;
    let mut deletions = 0usize;
    for line in numstat.lines() {
        let mut p = line.split('\t');
        if let (Some(a), Some(d)) = (p.next(), p.next()) {
            additions += a.trim().parse::<usize>().unwrap_or(0);
            deletions += d.trim().parse::<usize>().unwrap_or(0);
        }
    }

    CommitDetail {
        body,
        files,
        additions,
        deletions,
    }
}

pub fn get_commit_file_diff(
    path_str: &str,
    hash: &str,
    file_path: &str,
    full: bool,
) -> DiffResult {
    let max_lines = if full { usize::MAX } else { 800 };
    let raw = git_out_raw(
        Path::new(path_str),
        &[
            "show",
            "-m",
            "--first-parent",
            "--pretty=format:",
            "-p",
            hash,
            "--",
            file_path,
        ],
    )
    .unwrap_or_default();
    build_diff_result(&raw, max_lines)
}

pub fn run_git_checked(path_str: &str, args: &[&str]) -> Result<String, String> {
    run_git_for_account(path_str, args, None)
}

/// Run a `git` command authenticated as a specific `gh` account (for parallel personal + company HTTPS ops!).
/// SSH remotes (e.g. `git@github-shnoor:...`) ignore `GH_TOKEN` and continue using `~/.ssh/config` natively.
pub fn run_git_for_account(
    path_str: &str,
    args: &[&str],
    account: Option<&str>,
) -> Result<String, String> {
    let mut cmd = silent_cmd("git");
    if let Some(acct) = account {
        if let Some(tok) = get_gh_token_for(acct) {
            cmd.env("GH_TOKEN", tok)
                .env("GIT_TERMINAL_PROMPT", "0")
                .args(["-c", "credential.helper=!gh auth git-credential"]);
        }
    }
    let out = cmd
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

pub fn has_head_commit(path_str: &str) -> bool {
    git_out(Path::new(path_str), &["rev-parse", "--verify", "HEAD"]).is_some()
}

pub fn commit_count(path_str: &str) -> usize {
    git_out(Path::new(path_str), &["rev-list", "--count", "HEAD"])
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(0)
}

pub fn bulk_git_action(paths: Vec<(String, Option<String>)>, action: &str) -> BulkResult {
    let results: Vec<Result<String, String>> = paths
        .par_iter()
        .map(|(p, acct)| match action {
            "fetch" => run_git_for_account(p, &["fetch", "--all", "--prune"], acct.as_deref()),
            "pull_ff" => run_git_for_account(p, &["pull", "--ff-only"], acct.as_deref()),
            "push" => run_git_for_account(p, &["push"], acct.as_deref()),
            other => Err(format!("Unknown bulk action: {other}")),
        })
        .collect();

    let mut succeeded = 0usize;
    let mut failed = 0usize;
    let mut messages = Vec::new();
    for ((p, _), r) in paths.iter().zip(results) {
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
            // Spawn `code.cmd` directly (no `cmd /C` shell interpolation of `&`, `^`, `%`, `|`)
            if silent_cmd("code.cmd").arg(target).spawn().is_err() {
                silent_cmd("code").arg(target).spawn().map_err(|e| e.to_string())?;
            }
        }
        "explorer" => {
            silent_cmd("explorer").arg(target).spawn().map_err(|e| e.to_string())?;
        }
        "browser" => {
            // Safe URL opener — handles `&` query params without cmd.exe splitting!
            silent_cmd("rundll32")
                .args(["url.dll,FileProtocolHandler", target])
                .spawn()
                .map_err(|e| e.to_string())?;
        }
        "terminal" => {
            // Escape single quotes for PowerShell -LiteralPath to prevent injection/errors
            let escaped = target.replace('\'', "''");
            Command::new("powershell.exe")
                .args([
                    "-NoExit",
                    "-Command",
                    &format!("Set-Location -LiteralPath '{escaped}'"),
                ])
                .spawn()
                .map_err(|e| e.to_string())?;
        }
        _ => return Err("Unknown launcher".into()),
    }
    Ok(())
}

pub fn pick_folder(title: &str) -> Result<Option<String>, String> {
    let escaped_title = title.replace('\'', "''");
    let script = format!(
        "Add-Type -AssemblyName System.Windows.Forms; \
         $d = New-Object System.Windows.Forms.FolderBrowserDialog; \
         $d.Description = '{escaped_title}'; \
         $d.ShowNewFolderButton = $true; \
         if ($d.ShowDialog() -eq 'OK') {{ Write-Output $d.SelectedPath }}"
    );
    let out = silent_cmd("powershell.exe")
        .args(["-NoProfile", "-Sta", "-Command", &script])
        .output()
        .map_err(|e| format!("folder picker: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
    Ok(if path.is_empty() { None } else { Some(path) })
}

pub fn remote_to_https(remote: &str) -> Option<String> {
    let r = remote.trim();
    if r.is_empty() {
        return None;
    }
    // Standard git@github.com:owner/repo.git or SSH aliases like git@github-work:owner/repo.git
    if let Some(after_at) = r.strip_prefix("git@") {
        if let Some((host, path)) = after_at.split_once(':') {
            let h = host.to_lowercase();
            if h == "github.com" || h.starts_with("github") {
                return Some(format!("https://github.com/{}", path.trim_end_matches(".git")));
            }
        }
    }
    if let Some(idx) = r.find("github.com/") {
        let rest = &r[idx + "github.com/".len()..];
        return Some(format!("https://github.com/{}", rest.trim_end_matches(".git")));
    }
    None
}

pub fn infer_owner(remote: &str) -> Option<String> {
    if let Some(https) = remote_to_https(remote) {
        let rest = https.strip_prefix("https://github.com/")?;
        return rest.split('/').next().filter(|s| !s.is_empty()).map(String::from);
    }
    // Fallback for generic SSH/HTTPS remotes (GitLab/Bitbucket/self-hosted)
    let r = remote.trim().trim_end_matches(".git");
    if let Some((_, path)) = r.split_once(':') {
        if !r.starts_with("http://") && !r.starts_with("https://") {
            return path.split('/').next().filter(|s| !s.is_empty()).map(String::from);
        }
    }
    None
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
        assert_eq!(
            infer_owner("git@github-work:aakarshnoor/ssh-alias-repo.git").as_deref(),
            Some("aakarshnoor")
        );
        assert_eq!(
            remote_to_https("git@github-work:aakarshnoor/ssh-alias-repo.git").as_deref(),
            Some("https://github.com/aakarshnoor/ssh-alias-repo")
        );
        assert_eq!(
            infer_owner("https://x-access-token:tok@github.com/goyalaakarsh/priv.git").as_deref(),
            Some("goyalaakarsh")
        );
    }

    #[test]
    fn parses_porcelain_z_with_spaces_renames_and_conflicts() {
        let raw = "M  src/my file.ts\0R  new name.ts\0old name.ts\0?? untracked/café.md\0UU conflict.txt\0";
        let files = parse_porcelain_z(raw);
        assert_eq!(files.len(), 4);

        assert_eq!(files[0].path, "src/my file.ts");
        assert!(files[0].staged && !files[0].unstaged);

        assert_eq!(files[1].path, "new name.ts");
        assert_eq!(files[1].orig_path.as_deref(), Some("old name.ts"));
        assert!(files[1].staged);

        assert_eq!(files[2].path, "untracked/café.md");
        assert!(files[2].untracked);

        assert_eq!(files[3].path, "conflict.txt");
        assert!(files[3].conflicted);
    }

    #[test]
    fn parses_head_and_git_config_basics() {
        let h1 = parse_head_content("ref: refs/heads/feat/ui-polish\n");
        assert_eq!(h1.branch, "feat/ui-polish");
        assert!(!h1.is_detached);

        let h2 = parse_head_content("a1b2c3d4e5f678901234567890abcdef12345678\n");
        assert_eq!(h2.branch, "detached@a1b2c3d");
        assert!(h2.is_detached);

        let cfg = "\
[core]
\trepositoryformatversion = 0
[remote \"origin\"]
\turl = git@github-work:aakarshnoor/app.git
[user]
\tname = Aakarsh
\temail = me@company.com
";
        let parsed = parse_git_config_basics(cfg);
        assert_eq!(parsed.remote_url, "git@github-work:aakarshnoor/app.git");
        assert_eq!(parsed.user_name, "Aakarsh");
        assert_eq!(parsed.user_email, "me@company.com");
    }

    #[test]
    fn normalizes_windows_path_keys() {
        assert_eq!(
            normalize_path_key(Path::new(r"E:\Projects\git-radar\")),
            normalize_path_key(Path::new("e:/projects/git-radar"))
        );
    }

    #[test]
    fn infers_parallel_gh_account_from_owner_email_or_ssh_alias() {
        let accts = vec![
            GhAccount {
                username: "goyalaakarsh".into(),
                active: true,
            },
            GhAccount {
                username: "aakarshnoor".into(),
                active: false,
            },
        ];
        let mut emails = std::collections::BTreeMap::new();
        emails.insert("aakarshnoor".into(), "aakarsh@shnoor.com".into());

        // Direct owner match
        assert_eq!(
            infer_gh_account("goyalaakarsh", "", "", &accts, &emails, None).as_deref(),
            Some("goyalaakarsh")
        );
        // Org repo matched by local email
        assert_eq!(
            infer_gh_account(
                "aditya-shnoor",
                "aakarsh@shnoor.com",
                "git@github-shnoor:aditya-shnoor/shnoor-hrm.git",
                &accts,
                &emails,
                None
            )
            .as_deref(),
            Some("aakarshnoor")
        );
        // Org repo matched by SSH alias heuristic even without configured email
        assert_eq!(
            infer_gh_account(
                "aditya-shnoor",
                "other@example.com",
                "git@github-shnoor:aditya-shnoor/shnoor-hrm.git",
                &accts,
                &std::collections::BTreeMap::new(),
                None
            )
            .as_deref(),
            Some("aakarshnoor")
        );
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BlameLine {
    pub hash: String,
    pub author: String,
    pub date: String,
    pub line_no: usize,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompareResult {
    pub ahead: usize,
    pub behind: usize,
    pub diff: DiffResult,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorktreeItem {
    pub path: String,
    pub branch: String,
    pub head: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubmoduleItem {
    pub status: String,
    pub hash: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrCheckItem {
    pub name: String,
    pub state: String,
    pub conclusion: String,
    pub link: String,
}

pub fn get_file_blame(path_str: &str, file_path: &str) -> Result<Vec<BlameLine>, String> {
    let raw = git_out_raw(
        Path::new(path_str),
        &["blame", "--line-porcelain", "--", file_path],
    )
    .ok_or_else(|| "Unable to run git blame on this file".to_string())?;
    let mut lines = Vec::new();
    let mut cur_hash = String::new();
    let mut cur_author = String::new();
    let mut cur_date = String::new();
    let mut cur_line_no = 0usize;

    for l in raw.lines() {
        if let Some(content) = l.strip_prefix('\t') {
            lines.push(BlameLine {
                hash: cur_hash.clone(),
                author: cur_author.clone(),
                date: cur_date.clone(),
                line_no: cur_line_no,
                content: content.to_string(),
            });
            if lines.len() >= 1000 {
                break;
            }
        } else if let Some(a) = l.strip_prefix("author ") {
            cur_author = a.to_string();
        } else if let Some(ts) = l.strip_prefix("author-time ") {
            if let Ok(epoch) = ts.trim().parse::<u64>() {
                let now = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(epoch);
                let days = now.saturating_sub(epoch) / 86_400;
                cur_date = if days == 0 {
                    "today".into()
                } else {
                    format!("{days}d ago")
                };
            }
        } else if l.len() >= 40 && l.as_bytes().iter().take(40).all(|b| b.is_ascii_hexdigit()) {
            let mut parts = l.split_whitespace();
            cur_hash = parts.next().unwrap_or("").to_string();
            let _orig = parts.next();
            cur_line_no = parts
                .next()
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(lines.len() + 1);
        }
    }
    Ok(lines)
}

pub fn get_file_history(path_str: &str, file_path: &str) -> Vec<CommitItem> {
    git_out(
        Path::new(path_str),
        &[
            "log",
            "--follow",
            "-n",
            "50",
            "--pretty=format:%H\t%h\t%P\t%an\t%ae\t%ar\t%D\t%s",
            "--",
            file_path,
        ],
    )
    .unwrap_or_default()
    .lines()
    .filter_map(|line| {
        let mut p = line.splitn(8, '\t');
        Some(CommitItem {
            hash: p.next()?.to_string(),
            short_hash: p.next()?.to_string(),
            parents: p.next()?.split_whitespace().map(String::from).collect(),
            author: p.next()?.to_string(),
            email: p.next()?.to_string(),
            rel_time: p.next()?.to_string(),
            refs: p.next()?.to_string(),
            subject: p.next()?.to_string(),
        })
    })
    .collect()
}

pub fn compare_refs(path_str: &str, base_ref: &str, head_ref: &str) -> Result<CompareResult, String> {
    let path = Path::new(path_str);
    let range = format!("{base_ref}...{head_ref}");
    let (behind, ahead) = match git_out(path, &["rev-list", "--left-right", "--count", &range]) {
        Some(line) => {
            let mut p = line.split_whitespace();
            (
                p.next().and_then(|s| s.parse::<usize>().ok()).unwrap_or(0),
                p.next().and_then(|s| s.parse::<usize>().ok()).unwrap_or(0),
            )
        }
        None => (0, 0),
    };
    let raw = git_out_raw(path, &["diff", &range]).unwrap_or_default();
    Ok(CompareResult {
        ahead,
        behind,
        diff: build_diff_result(&raw, 800),
    })
}

pub fn conflict_preflight(path_str: &str, target_branch: &str) -> Result<bool, String> {
    let out = silent_cmd("git")
        .arg("-C")
        .arg(path_str)
        .args(["merge-tree", "--write-tree", "HEAD", target_branch])
        .output()
        .map_err(|e| format!("merge-tree: {e}"))?;
    // Exit code 0 = clean merge, 1 = conflicts detected
    Ok(out.status.success())
}

pub fn list_worktrees(path_str: &str) -> Vec<WorktreeItem> {
    let raw = git_out_raw(Path::new(path_str), &["worktree", "list", "--porcelain"])
        .unwrap_or_default();
    let mut items = Vec::new();
    let mut cur_path = String::new();
    let mut cur_head = String::new();
    let mut cur_branch = String::new();

    for l in raw.lines() {
        if let Some(p) = l.strip_prefix("worktree ") {
            if !cur_path.is_empty() {
                items.push(WorktreeItem {
                    path: cur_path.clone(),
                    branch: cur_branch.clone(),
                    head: cur_head.clone(),
                });
            }
            cur_path = p.to_string();
            cur_head.clear();
            cur_branch.clear();
        } else if let Some(h) = l.strip_prefix("HEAD ") {
            cur_head = h.chars().take(7).collect();
        } else if let Some(b) = l.strip_prefix("branch refs/heads/") {
            cur_branch = b.to_string();
        } else if l == "detached" {
            cur_branch = "(detached)".into();
        }
    }
    if !cur_path.is_empty() {
        items.push(WorktreeItem {
            path: cur_path,
            branch: cur_branch,
            head: cur_head,
        });
    }
    items
}

pub fn list_submodules(path_str: &str) -> Vec<SubmoduleItem> {
    git_out_raw(Path::new(path_str), &["submodule", "status"])
        .unwrap_or_default()
        .lines()
        .filter_map(|l| {
            let trimmed = l.trim();
            if trimmed.is_empty() {
                return None;
            }
            let status = l.chars().next().unwrap_or(' ').to_string();
            let mut parts = trimmed.trim_start_matches(['-', '+', 'U']).split_whitespace();
            let hash = parts.next()?.chars().take(7).collect();
            let path = parts.next()?.to_string();
            Some(SubmoduleItem { status, hash, path })
        })
        .collect()
}

pub fn get_pr_checks(
    path_str: &str,
    number: i64,
    account: Option<&str>,
) -> Result<Vec<PrCheckItem>, String> {
    let out = silent_gh_for(account)
        .args([
            "pr",
            "checks",
            &number.to_string(),
            "--json",
            "name,state,conclusion,link",
        ])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh pr checks: {e}"))?;
    if !out.status.success() && out.stdout.is_empty() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let arr: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap_or_default();
    Ok(arr
        .into_iter()
        .map(|v| PrCheckItem {
            name: v.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
            state: v.get("state").and_then(Value::as_str).unwrap_or("").to_string(),
            conclusion: v
                .get("conclusion")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            link: v.get("link").and_then(Value::as_str).unwrap_or("").to_string(),
        })
        .collect())
}

pub fn merge_pr(
    path_str: &str,
    number: i64,
    method: &str,
    account: Option<&str>,
) -> Result<String, String> {
    let flag = match method {
        "squash" => "--squash",
        "rebase" => "--rebase",
        _ => "--merge",
    };
    let out = silent_gh_for(account)
        .args(["pr", "merge", &number.to_string(), flag])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh pr merge: {e}"))?;
    if out.status.success() {
        Ok(format!("Merged PR #{number} ({method})"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrCommentItem {
    pub author: String,
    pub body: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrDetail {
    pub number: i64,
    pub title: String,
    pub body: String,
    pub state: String,
    pub is_draft: bool,
    pub base_ref: String,
    pub head_ref: String,
    pub author: String,
    pub url: String,
    pub mergeable: String,
    pub created_at: String,
    pub updated_at: String,
    pub additions: i64,
    pub deletions: i64,
    pub changed_files: i64,
    pub labels: Vec<String>,
    pub comments: Vec<PrCommentItem>,
}

pub fn get_pr_detail(
    path_str: &str,
    number: i64,
    account: Option<&str>,
) -> Result<PrDetail, String> {
    let out = silent_gh_for(account)
        .args([
            "pr",
            "view",
            &number.to_string(),
            "--json",
            "number,title,body,state,isDraft,baseRefName,headRefName,author,url,mergeable,createdAt,updatedAt,additions,deletions,changedFiles,labels,comments",
        ])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh pr view: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let v: Value = serde_json::from_slice(&out.stdout).map_err(|e| format!("parse pr: {e}"))?;
    let labels = v
        .get("labels")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|l| l.get("name").and_then(Value::as_str).map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let comments = v
        .get("comments")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .map(|c| PrCommentItem {
                    author: c
                        .get("author")
                        .and_then(|a| a.get("login"))
                        .and_then(Value::as_str)
                        .unwrap_or("unknown")
                        .to_string(),
                    body: c.get("body").and_then(Value::as_str).unwrap_or("").to_string(),
                    created_at: c
                        .get("createdAt")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string(),
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(PrDetail {
        number: v.get("number").and_then(Value::as_i64).unwrap_or(number),
        title: v.get("title").and_then(Value::as_str).unwrap_or("").to_string(),
        body: v.get("body").and_then(Value::as_str).unwrap_or("").to_string(),
        state: v.get("state").and_then(Value::as_str).unwrap_or("").to_string(),
        is_draft: v.get("isDraft").and_then(Value::as_bool).unwrap_or(false),
        base_ref: v
            .get("baseRefName")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        head_ref: v
            .get("headRefName")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        author: v
            .get("author")
            .and_then(|a| a.get("login"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        url: v.get("url").and_then(Value::as_str).unwrap_or("").to_string(),
        mergeable: v
            .get("mergeable")
            .and_then(Value::as_str)
            .unwrap_or("UNKNOWN")
            .to_string(),
        created_at: v
            .get("createdAt")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        updated_at: v
            .get("updatedAt")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        additions: v.get("additions").and_then(Value::as_i64).unwrap_or(0),
        deletions: v.get("deletions").and_then(Value::as_i64).unwrap_or(0),
        changed_files: v.get("changedFiles").and_then(Value::as_i64).unwrap_or(0),
        labels,
        comments,
    })
}

pub fn edit_pr(
    path_str: &str,
    number: i64,
    title: &str,
    body: &str,
    account: Option<&str>,
) -> Result<String, String> {
    let out = silent_gh_for(account)
        .args([
            "pr",
            "edit",
            &number.to_string(),
            "--title",
            title.trim(),
            "--body",
            body,
        ])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh pr edit: {e}"))?;
    if out.status.success() {
        Ok(format!("Updated PR #{number}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn close_pr(
    path_str: &str,
    number: i64,
    comment: Option<&str>,
    account: Option<&str>,
) -> Result<String, String> {
    let num = number.to_string();
    let mut args = vec!["pr", "close", &num];
    if let Some(c) = comment.filter(|s| !s.trim().is_empty()) {
        args.push("--comment");
        args.push(c.trim());
    }
    let out = silent_gh_for(account)
        .args(&args)
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh pr close: {e}"))?;
    if out.status.success() {
        Ok(format!("Closed PR #{number}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn reopen_pr(
    path_str: &str,
    number: i64,
    account: Option<&str>,
) -> Result<String, String> {
    let out = silent_gh_for(account)
        .args(["pr", "reopen", &number.to_string()])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh pr reopen: {e}"))?;
    if out.status.success() {
        Ok(format!("Reopened PR #{number}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn comment_pr(
    path_str: &str,
    number: i64,
    body: &str,
    account: Option<&str>,
) -> Result<String, String> {
    let out = silent_gh_for(account)
        .args(["pr", "comment", &number.to_string(), "--body", body.trim()])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh pr comment: {e}"))?;
    if out.status.success() {
        Ok(format!("Commented on PR #{number}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn ready_pr(
    path_str: &str,
    number: i64,
    account: Option<&str>,
) -> Result<String, String> {
    let out = silent_gh_for(account)
        .args(["pr", "ready", &number.to_string()])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh pr ready: {e}"))?;
    if out.status.success() {
        Ok(format!("Marked PR #{number} ready for review"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}


// ── Wave 3: 3-Pane Conflict Resolver, Interactive Rebase & Image Diff ────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConflictFileData {
    pub path: String,
    pub content: String,
    pub ours: String,
    pub theirs: String,
}

pub fn read_conflict_file(path_str: &str, file_path: &str) -> Result<ConflictFileData, String> {
    let repo = Path::new(path_str);
    let target = repo.join(file_path);
    let content = fs::read_to_string(&target)
        .map_err(|e| format!("Failed to read {file_path}: {e}"))?;
    let ours = git_out_raw(repo, &["show", &format!(":2:{file_path}")]).unwrap_or_default();
    let theirs = git_out_raw(repo, &["show", &format!(":3:{file_path}")]).unwrap_or_default();
    Ok(ConflictFileData {
        path: file_path.to_string(),
        content,
        ours,
        theirs,
    })
}

pub fn save_resolved_conflict(
    path_str: &str,
    file_path: &str,
    content: &str,
) -> Result<String, String> {
    let repo = Path::new(path_str);
    let target = repo.join(file_path);
    let tmp = target.with_extension("pushpull_tmp");
    fs::write(&tmp, content).map_err(|e| format!("Write resolved file: {e}"))?;
    if let Err(e) = fs::rename(&tmp, &target) {
        let _ = fs::remove_file(&tmp);
        fs::write(&target, content).map_err(|e2| format!("Save resolved file ({e}): {e2}"))?;
    }
    run_git_checked(path_str, &["add", "--", file_path])?;
    Ok(format!("Resolved & staged {file_path}"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RebasePlanEntry {
    pub hash: String,
    pub action: String,
    pub message: String,
}

pub fn run_interactive_rebase(
    path_str: &str,
    base_hash: &str,
    entries: &[RebasePlanEntry],
) -> Result<String, String> {
    if entries.is_empty() {
        return Err("Rebase plan is empty".into());
    }
    // Build git rebase todo lines (oldest commit first!)
    let mut todo_lines = Vec::with_capacity(entries.len());
    for e in entries {
        let act = match e.action.as_str() {
            "pick" | "reword" | "squash" | "fixup" | "drop" => e.action.as_str(),
            _ => "pick",
        };
        let first_line = e.message.lines().next().unwrap_or("").trim();
        todo_lines.push(format!("{act} {} {first_line}", e.hash));
    }
    let todo_content = format!("{}\n", todo_lines.join("\n"));

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let temp_dir = std::env::temp_dir();
    let todo_path = temp_dir.join(format!("pushpull-rebase-{ts}.todo"));
    let msg_path = temp_dir.join(format!("pushpull-rebase-msg-{ts}.txt"));
    fs::write(&todo_path, &todo_content).map_err(|e| format!("Write rebase todo: {e}"))?;

    // Check if any entry has a custom reword/squash message
    let custom_msg = entries
        .iter()
        .find(|e| (e.action == "reword" || e.action == "squash") && !e.message.trim().is_empty())
        .map(|e| e.message.trim().to_string());
    if let Some(ref m) = custom_msg {
        let _ = fs::write(&msg_path, format!("{m}\n"));
    }

    let todo_posix = todo_path.to_string_lossy().replace('\\', "/");
    let seq_editor = format!("cp \"{todo_posix}\"");
    let mut cmd = silent_cmd("git");
    cmd.current_dir(path_str)
        .args(["rebase", "-i", base_hash])
        .env("GIT_SEQUENCE_EDITOR", seq_editor);

    if custom_msg.is_some() {
        let msg_posix = msg_path.to_string_lossy().replace('\\', "/");
        cmd.env("GIT_EDITOR", format!("cp \"{msg_posix}\""));
    } else {
        cmd.env("GIT_EDITOR", "true");
    }

    let out = cmd.output().map_err(|e| format!("git rebase -i: {e}"))?;
    let _ = fs::remove_file(&todo_path);
    let _ = fs::remove_file(&msg_path);

    if out.status.success() {
        Ok("Interactive rebase completed".into())
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let detail = if stderr.is_empty() { stdout } else { stderr };
        Err(if detail.is_empty() {
            "Rebase stopped (check conflicts in Changes tab)".into()
        } else {
            detail
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImageDiffData {
    pub before_data_url: Option<String>,
    pub after_data_url: Option<String>,
    pub before_bytes: usize,
    pub after_bytes: usize,
}

fn image_mime(file_path: &str) -> &'static str {
    let lower = file_path.to_lowercase();
    if lower.ends_with(".svg") {
        "image/svg+xml"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".bmp") {
        "image/bmp"
    } else if lower.ends_with(".ico") {
        "image/x-icon"
    } else if lower.ends_with(".avif") {
        "image/avif"
    } else if lower.ends_with(".tif") || lower.ends_with(".tiff") {
        "image/tiff"
    } else {
        "image/png"
    }
}

pub fn get_image_diff_data(
    path_str: &str,
    file_path: &str,
    staged: bool,
) -> Result<ImageDiffData, String> {
    use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
    let repo = Path::new(path_str);
    let mime = image_mime(file_path);

    let before_spec = if staged {
        format!("HEAD:{file_path}")
    } else {
        format!(":0:{file_path}")
    };
    let before_bytes_vec = silent_cmd("git")
        .arg("-C")
        .arg(repo)
        .args(["show", &before_spec])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| o.stdout)
        .filter(|b| !b.is_empty() && b.len() <= 8 * 1024 * 1024);

    let after_path = repo.join(file_path);
    let after_bytes_vec = fs::read(&after_path)
        .ok()
        .filter(|b| !b.is_empty() && b.len() <= 8 * 1024 * 1024);

    let before_bytes = before_bytes_vec.as_ref().map(|b| b.len()).unwrap_or(0);
    let after_bytes = after_bytes_vec.as_ref().map(|b| b.len()).unwrap_or(0);

    Ok(ImageDiffData {
        before_data_url: before_bytes_vec.map(|b| format!("data:{mime};base64,{}", B64.encode(b))),
        after_data_url: after_bytes_vec.map(|b| format!("data:{mime};base64,{}", B64.encode(b))),
        before_bytes,
        after_bytes,
    })
}

#[derive(Debug, Clone, Serialize)]
pub struct BinaryDiffData {
    /// "pdf" | "office_text" | "binary"
    pub kind: String,
    pub before_bytes: usize,
    pub after_bytes: usize,
    pub before_data_url: Option<String>,
    pub after_data_url: Option<String>,
    pub extracted_diff: Option<DiffResult>,
    pub note: String,
}

fn is_pdf_file(path: &str) -> bool {
    path.to_lowercase().ends_with(".pdf")
}

fn is_office_zip_file(path: &str) -> bool {
    let l = path.to_lowercase();
    l.ends_with(".docx")
        || l.ends_with(".pptx")
        || l.ends_with(".xlsx")
        || l.ends_with(".odt")
        || l.ends_with(".odp")
        || l.ends_with(".ods")
}

#[cfg(windows)]
fn extract_office_text(file_path: &Path) -> Option<String> {
    let p_esc = file_path.to_string_lossy().replace('\'', "''");
    let script = format!(
        r#"Add-Type -AssemblyName System.IO.Compression.FileSystem
$z = [System.IO.Compression.ZipFile]::OpenRead('{p_esc}')
try {{
  $entries = $z.Entries | Where-Object {{
    $_.FullName -match '^(word/document\.xml|ppt/slides/slide\d+\.xml|xl/sharedStrings\.xml|content\.xml)$'
  }} | Sort-Object FullName
  foreach ($e in $entries) {{
    Write-Output "=== $($e.FullName) ==="
    $sr = New-Object System.IO.StreamReader($e.Open(), [System.Text.Encoding]::UTF8)
    $xml = $sr.ReadToEnd()
    $sr.Close()
    $txt = $xml -replace '</(a:p|w:p|text:p|si)>', "`n"
    $txt = $txt -replace '<[^>]+>', ''
    $txt = [System.Net.WebUtility]::HtmlDecode($txt)
    $txt -split "`n" | ForEach-Object {{ $t = $_.Trim(); if ($t) {{ Write-Output $t }} }}
  }}
}} finally {{ $z.Dispose() }}"#
    );
    let out = silent_cmd("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    if text.trim().is_empty() {
        None
    } else {
        Some(text)
    }
}

#[cfg(not(windows))]
fn extract_office_text(_file_path: &Path) -> Option<String> {
    None
}

pub fn get_binary_diff_data(
    path_str: &str,
    file_path: &str,
    staged: bool,
) -> Result<BinaryDiffData, String> {
    use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
    let repo = Path::new(path_str);
    let before_spec = if staged {
        format!("HEAD:{file_path}")
    } else {
        format!(":0:{file_path}")
    };
    let before_vec = silent_cmd("git")
        .arg("-C")
        .arg(repo)
        .args(["show", &before_spec])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| o.stdout)
        .filter(|b| !b.is_empty());

    let after_path = repo.join(file_path);
    let after_vec = fs::read(&after_path).ok().filter(|b| !b.is_empty());

    let before_bytes = before_vec.as_ref().map(|b| b.len()).unwrap_or(0);
    let after_bytes = after_vec.as_ref().map(|b| b.len()).unwrap_or(0);

    // 1. Embedded side-by-side PDF preview (up to 12 MB per side)
    if is_pdf_file(file_path) {
        const MAX_PDF: usize = 12 * 1024 * 1024;
        let b_url = before_vec
            .filter(|b| b.len() <= MAX_PDF)
            .map(|b| format!("data:application/pdf;base64,{}", B64.encode(b)));
        let a_url = after_vec
            .filter(|b| b.len() <= MAX_PDF)
            .map(|b| format!("data:application/pdf;base64,{}", B64.encode(b)));
        let note = if b_url.is_none() && before_bytes > MAX_PDF {
            "Before PDF exceeds 12 MB preview limit."
        } else if a_url.is_none() && after_bytes > MAX_PDF {
            "After PDF exceeds 12 MB preview limit."
        } else {
            ""
        };
        return Ok(BinaryDiffData {
            kind: "pdf".into(),
            before_bytes,
            after_bytes,
            before_data_url: b_url,
            after_data_url: a_url,
            extracted_diff: None,
            note: note.into(),
        });
    }

    // 2. Office XML text extraction + real unified diff (.docx, .pptx, .xlsx, .odt, .odp, .ods)
    if is_office_zip_file(file_path) {
        let tmp_dir = std::env::temp_dir().join("pushpull_bindiff");
        let _ = fs::create_dir_all(&tmp_dir);
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let ext = Path::new(file_path)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("zip");
        let old_zip = tmp_dir.join(format!("old_{ts}.{ext}"));
        let old_txt_file = tmp_dir.join(format!("old_{ts}.txt"));
        let new_txt_file = tmp_dir.join(format!("new_{ts}.txt"));

        let old_text = if let Some(bv) = &before_vec {
            if fs::write(&old_zip, bv).is_ok() {
                let res = extract_office_text(&old_zip);
                let _ = fs::remove_file(&old_zip);
                res
            } else {
                None
            }
        } else {
            None
        };
        let new_text = if after_path.exists() {
            extract_office_text(&after_path)
        } else {
            None
        };

        if old_text.is_some() || new_text.is_some() {
            let _ = fs::write(&old_txt_file, old_text.as_deref().unwrap_or(""));
            let _ = fs::write(&new_txt_file, new_text.as_deref().unwrap_or(""));
            let out = silent_cmd("git")
                .args([
                    "diff",
                    "--no-index",
                    "-U3",
                    "--",
                    &old_txt_file.to_string_lossy(),
                    &new_txt_file.to_string_lossy(),
                ])
                .output();
            let _ = fs::remove_file(&old_txt_file);
            let _ = fs::remove_file(&new_txt_file);

            if let Ok(o) = out {
                let raw = String::from_utf8_lossy(&o.stdout);
                let diff_res = if raw.trim().is_empty() {
                    DiffResult {
                        text: "Extracted text is identical — formatting, images, or layout changed."
                            .into(),
                        truncated: false,
                        total_lines: 1,
                        additions: 0,
                        deletions: 0,
                        is_binary: false,
                    }
                } else {
                    build_diff_result(&raw, 1200)
                };
                return Ok(BinaryDiffData {
                    kind: "office_text".into(),
                    before_bytes,
                    after_bytes,
                    before_data_url: None,
                    after_data_url: None,
                    extracted_diff: Some(diff_res),
                    note: "Extracted slide / document / sheet text diff".into(),
                });
            }
        }
    }

    // 3. Generic binary before/after comparison
    Ok(BinaryDiffData {
        kind: "binary".into(),
        before_bytes,
        after_bytes,
        before_data_url: None,
        after_data_url: None,
        extracted_diff: None,
        note: "Binary file — compare sizes or open externally.".into(),
    })
}

// ── Wave 5: Issues, Actions CI Runs, Stash Manager, Tags & Releases ──────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IssueItem {
    pub number: i64,
    pub title: String,
    pub body: String,
    pub state: String,
    pub author: String,
    pub url: String,
    pub updated_at: String,
    pub labels: Vec<String>,
    pub comments_count: i64,
}

pub fn list_issues(
    path_str: &str,
    state: &str,
    account: Option<&str>,
) -> Result<Vec<IssueItem>, String> {
    let st = match state {
        "closed" => "closed",
        "all" => "all",
        _ => "open",
    };
    let out = silent_gh_for(account)
        .args([
            "issue",
            "list",
            "--state",
            st,
            "--limit",
            "50",
            "--json",
            "number,title,body,state,author,url,updatedAt,labels,comments",
        ])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh issue list: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let arr: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap_or_default();
    Ok(arr
        .into_iter()
        .map(|v| {
            let labels = v
                .get("labels")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(|l| l.get("name").and_then(Value::as_str).map(String::from))
                        .collect()
                })
                .unwrap_or_default();
            let comments_count = v
                .get("comments")
                .and_then(Value::as_array)
                .map(|a| a.len() as i64)
                .unwrap_or(0);
            IssueItem {
                number: v.get("number").and_then(Value::as_i64).unwrap_or(0),
                title: v.get("title").and_then(Value::as_str).unwrap_or("").to_string(),
                body: v.get("body").and_then(Value::as_str).unwrap_or("").to_string(),
                state: v.get("state").and_then(Value::as_str).unwrap_or("").to_string(),
                author: v
                    .get("author")
                    .and_then(|a| a.get("login"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                url: v.get("url").and_then(Value::as_str).unwrap_or("").to_string(),
                updated_at: v
                    .get("updatedAt")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                labels,
                comments_count,
            }
        })
        .collect())
}

pub fn create_issue(
    path_str: &str,
    title: &str,
    body: &str,
    account: Option<&str>,
) -> Result<String, String> {
    let out = silent_gh_for(account)
        .args(["issue", "create", "--title", title.trim(), "--body", body])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh issue create: {e}"))?;
    if out.status.success() {
        Ok(format!("Created issue: {}", String::from_utf8_lossy(&out.stdout).trim()))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn comment_issue(
    path_str: &str,
    number: i64,
    body: &str,
    account: Option<&str>,
) -> Result<String, String> {
    let out = silent_gh_for(account)
        .args(["issue", "comment", &number.to_string(), "--body", body.trim()])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh issue comment: {e}"))?;
    if out.status.success() {
        Ok(format!("Commented on issue #{number}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn close_issue(
    path_str: &str,
    number: i64,
    account: Option<&str>,
) -> Result<String, String> {
    let out = silent_gh_for(account)
        .args(["issue", "close", &number.to_string()])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh issue close: {e}"))?;
    if out.status.success() {
        Ok(format!("Closed issue #{number}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn reopen_issue(
    path_str: &str,
    number: i64,
    account: Option<&str>,
) -> Result<String, String> {
    let out = silent_gh_for(account)
        .args(["issue", "reopen", &number.to_string()])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh issue reopen: {e}"))?;
    if out.status.success() {
        Ok(format!("Reopened issue #{number}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkflowRunItem {
    pub database_id: i64,
    pub name: String,
    pub display_title: String,
    pub head_branch: String,
    pub status: String,
    pub conclusion: String,
    pub url: String,
    pub created_at: String,
}

pub fn list_workflow_runs(
    path_str: &str,
    account: Option<&str>,
) -> Result<Vec<WorkflowRunItem>, String> {
    let out = silent_gh_for(account)
        .args([
            "run",
            "list",
            "--limit",
            "30",
            "--json",
            "databaseId,name,displayTitle,headBranch,status,conclusion,url,createdAt",
        ])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh run list: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let arr: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap_or_default();
    Ok(arr
        .into_iter()
        .map(|v| WorkflowRunItem {
            database_id: v.get("databaseId").and_then(Value::as_i64).unwrap_or(0),
            name: v.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
            display_title: v
                .get("displayTitle")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            head_branch: v
                .get("headBranch")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            status: v.get("status").and_then(Value::as_str).unwrap_or("").to_string(),
            conclusion: v
                .get("conclusion")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            url: v.get("url").and_then(Value::as_str).unwrap_or("").to_string(),
            created_at: v
                .get("createdAt")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
        })
        .collect())
}

pub fn get_run_failed_log(
    path_str: &str,
    run_id: i64,
    account: Option<&str>,
) -> Result<String, String> {
    let out = silent_gh_for(account)
        .args(["run", "view", &run_id.to_string(), "--log-failed"])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh run view: {e}"))?;
    let txt = String::from_utf8_lossy(&out.stdout).to_string();
    if txt.trim().is_empty() && !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(txt)
}

pub fn rerun_workflow_run(
    path_str: &str,
    run_id: i64,
    failed_only: bool,
    account: Option<&str>,
) -> Result<String, String> {
    let id = run_id.to_string();
    let mut args = vec!["run", "rerun", &id];
    if failed_only {
        args.push("--failed");
    }
    let out = silent_gh_for(account)
        .args(&args)
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh run rerun: {e}"))?;
    if out.status.success() {
        Ok(format!(
            "Triggered rerun for run #{run_id}{}",
            if failed_only { " (failed jobs)" } else { "" }
        ))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

pub fn cancel_workflow_run(
    path_str: &str,
    run_id: i64,
    account: Option<&str>,
) -> Result<String, String> {
    let out = silent_gh_for(account)
        .args(["run", "cancel", &run_id.to_string()])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh run cancel: {e}"))?;
    if out.status.success() {
        Ok(format!("Cancelled run #{run_id}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

// ── Wave 7: CI Job Stage Flow, Interactive Bisect & Reusable Workflows ───────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkflowStepItem {
    pub name: String,
    pub status: String,
    pub conclusion: String,
    pub number: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkflowJobItem {
    pub name: String,
    pub status: String,
    pub conclusion: String,
    pub started_at: String,
    pub completed_at: String,
    pub steps: Vec<WorkflowStepItem>,
}

pub fn get_run_jobs(
    path_str: &str,
    run_id: i64,
    account: Option<&str>,
) -> Result<Vec<WorkflowJobItem>, String> {
    let out = silent_gh_for(account)
        .args(["run", "view", &run_id.to_string(), "--json", "jobs"])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh run view jobs: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let root: Value = serde_json::from_slice(&out.stdout).map_err(|e| format!("parse jobs: {e}"))?;
    let arr = root
        .get("jobs")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    Ok(arr
        .into_iter()
        .map(|j| {
            let steps = j
                .get("steps")
                .and_then(Value::as_array)
                .map(|sarr| {
                    sarr.iter()
                        .map(|s| WorkflowStepItem {
                            name: s.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
                            status: s
                                .get("status")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string(),
                            conclusion: s
                                .get("conclusion")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string(),
                            number: s.get("number").and_then(Value::as_i64).unwrap_or(0),
                        })
                        .collect()
                })
                .unwrap_or_default();
            WorkflowJobItem {
                name: j.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
                status: j.get("status").and_then(Value::as_str).unwrap_or("").to_string(),
                conclusion: j
                    .get("conclusion")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                started_at: j
                    .get("startedAt")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                completed_at: j
                    .get("completedAt")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                steps,
            }
        })
        .collect())
}

pub fn bisect_status(path_str: &str) -> bool {
    Path::new(path_str).join(".git").join("BISECT_LOG").exists()
}

pub fn bisect_start(path_str: &str, bad: &str, good: &str) -> Result<String, String> {
    let out = silent_cmd("git")
        .args(["bisect", "start", bad.trim(), good.trim()])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("git bisect start: {e}"))?;
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();
    if out.status.success() {
        Ok(combined)
    } else {
        Err(combined)
    }
}

pub fn bisect_mark(path_str: &str, verdict: &str) -> Result<String, String> {
    let v = match verdict {
        "good" => "good",
        "bad" => "bad",
        "skip" => "skip",
        _ => return Err("verdict must be good, bad, or skip".into()),
    };
    let out = silent_cmd("git")
        .args(["bisect", v])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("git bisect {v}: {e}"))?;
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();
    if out.status.success() {
        Ok(combined)
    } else {
        Err(combined)
    }
}

pub fn bisect_reset(path_str: &str) -> Result<String, String> {
    run_git_checked(path_str, &["bisect", "reset"])
}

/// Returns true if current HEAD commit is already reachable from the upstream branch.
/// Fails closed (returns true) on unexpected errors so we never silently rewrite pushed history.
pub fn is_head_pushed(path_str: &str) -> bool {
    let has_upstream = silent_cmd("git")
        .args(["rev-parse", "--abbrev-ref", "@{u}"])
        .current_dir(path_str)
        .output();
    match has_upstream {
        Ok(u) if !u.status.success() => return false, // No upstream tracking branch configured
        Err(_) => return true, // Fail closed on spawn failure
        _ => {}
    }
    let out = silent_cmd("git")
        .args(["merge-base", "--is-ancestor", "HEAD", "@{u}"])
        .current_dir(path_str)
        .output();
    match out {
        Ok(o) => o.status.success(),
        Err(_) => true, // Fail closed
    }
}

pub fn load_custom_workflows(path_str: &str) -> Option<String> {
    let p = Path::new(path_str).join(".pushpull").join("workflows.json");
    std::fs::read_to_string(p).ok()
}

pub fn run_workflow_command(
    path_str: &str,
    command: &str,
    account: Option<&str>,
) -> Result<String, String> {
    let mut cmd = silent_cmd("cmd");
    cmd.args(["/C", command]).current_dir(path_str);
    if let Some(acct) = account.filter(|a| !a.is_empty()) {
        if let Ok(tok_out) = silent_cmd("gh").args(["auth", "token", "--user", acct]).output() {
            let tok = String::from_utf8_lossy(&tok_out.stdout).trim().to_string();
            if !tok.is_empty() {
                cmd.env("GH_TOKEN", tok);
            }
        }
    }
    let out = cmd.output().map_err(|e| format!("workflow cmd: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if out.status.success() {
        Ok(if stdout.is_empty() { "OK".into() } else { stdout })
    } else {
        Err(if stderr.is_empty() { stdout } else { stderr })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StashItem {
    pub index: usize,
    pub ref_name: String,
    pub message: String,
}

pub fn stash_list_detailed(path_str: &str) -> Vec<StashItem> {
    git_out(Path::new(path_str), &["stash", "list", "--format=%gd\t%s"])
        .unwrap_or_default()
        .lines()
        .enumerate()
        .filter_map(|(idx, line)| {
            let mut parts = line.splitn(2, '\t');
            let ref_name = parts.next()?.to_string();
            let message = parts.next().unwrap_or("").to_string();
            Some(StashItem {
                index: idx,
                ref_name,
                message,
            })
        })
        .collect()
}

pub fn stash_diff(path_str: &str, index: usize) -> DiffResult {
    let ref_name = format!("stash@{{{index}}}");
    let raw = git_out(Path::new(path_str), &["stash", "show", "-p", &ref_name])
        .unwrap_or_default();
    build_diff_result(&raw, 4000)
}

pub fn list_tags(path_str: &str) -> Vec<String> {
    git_out(Path::new(path_str), &["tag", "--sort=-creatordate"])
        .unwrap_or_default()
        .lines()
        .map(str::to_string)
        .collect()
}

pub fn create_tag(
    path_str: &str,
    name: &str,
    message: Option<&str>,
    push_after: bool,
    account: Option<&str>,
) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty() || clean.starts_with('-') {
        return Err("Invalid tag name".into());
    }
    if let Some(msg) = message.filter(|m| !m.trim().is_empty()) {
        run_git_checked(path_str, &["tag", "-a", clean, "-m", msg.trim()])?;
    } else {
        run_git_checked(path_str, &["tag", clean])?;
    }
    if push_after {
        let mut cmd = silent_cmd("git");
        if let Some(acct) = account.filter(|a| !a.is_empty()) {
            let token_out = silent_cmd("gh")
                .args(["auth", "token", "--user", acct])
                .output();
            if let Ok(tok) = token_out {
                let t = String::from_utf8_lossy(&tok.stdout).trim().to_string();
                if !t.is_empty() {
                    cmd.env("GH_TOKEN", t);
                }
            }
        }
        let out = cmd
            .args(["push", "origin", clean])
            .current_dir(path_str)
            .output()
            .map_err(|e| format!("git push tag: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        return Ok(format!("Created & pushed tag {clean}"));
    }
    Ok(format!("Created tag {clean}"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReleaseItem {
    pub tag_name: String,
    pub name: String,
    pub is_draft: bool,
    pub is_prerelease: bool,
    pub published_at: String,
    pub url: String,
}

pub fn list_releases(path_str: &str, account: Option<&str>) -> Result<Vec<ReleaseItem>, String> {
    let out = silent_gh_for(account)
        .args([
            "release",
            "list",
            "--limit",
            "20",
            "--json",
            "tagName,name,isDraft,isPrerelease,publishedAt,url",
        ])
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh release list: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let arr: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap_or_default();
    Ok(arr
        .into_iter()
        .map(|v| ReleaseItem {
            tag_name: v.get("tagName").and_then(Value::as_str).unwrap_or("").to_string(),
            name: v.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
            is_draft: v.get("isDraft").and_then(Value::as_bool).unwrap_or(false),
            is_prerelease: v
                .get("isPrerelease")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            published_at: v
                .get("publishedAt")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            url: v.get("url").and_then(Value::as_str).unwrap_or("").to_string(),
        })
        .collect())
}

pub fn create_release(
    path_str: &str,
    tag: &str,
    title: &str,
    notes: &str,
    is_draft: bool,
    prerelease: bool,
    account: Option<&str>,
) -> Result<String, String> {
    let mut args = vec![
        "release".to_string(),
        "create".to_string(),
        tag.trim().to_string(),
        "--title".to_string(),
        title.trim().to_string(),
        "--notes".to_string(),
        notes.to_string(),
    ];
    if is_draft {
        args.push("--draft".to_string());
    }
    if prerelease {
        args.push("--prerelease".to_string());
    }
    let out = silent_gh_for(account)
        .args(&args)
        .current_dir(path_str)
        .output()
        .map_err(|e| format!("gh release create: {e}"))?;
    if out.status.success() {
        Ok(format!("Published release {tag}"))
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}
