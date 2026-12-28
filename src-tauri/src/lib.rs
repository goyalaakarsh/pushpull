mod config;
mod git_ops;

use config::{AppConfig, CachedSnapshot, WindowState};
use git_ops::{
    BinaryDiffData, BulkResult, CommitDetail, ConflictFileData, DiffResult, GhAccount,
    GlobalIdentity, ImageDiffData, LocalRepo, PullRequestItem, RebasePlanEntry, RemoteRepo,
    RepoDetail,
};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex,
};
use tauri::{AppHandle, Emitter, State};

struct WatcherState {
    watcher: Mutex<Option<(RecommendedWatcher, String)>>,
    generation: Arc<AtomicU64>,
}

impl Default for WatcherState {
    fn default() -> Self {
        Self {
            watcher: Mutex::new(None),
            generation: Arc::new(AtomicU64::new(0)),
        }
    }
}

fn should_ignore_fs_event(path: &Path) -> bool {
    let s = path.to_string_lossy().replace('\\', "/").to_lowercase();
    s.contains("/.git/objects/")
        || s.contains("/.git/logs/")
        || s.contains("/.git/refs/remotes/")
        || s.ends_with(".lock")
        || s.ends_with(".pushpull_tmp")
        || s.contains("/node_modules/")
        || s.contains("/target/")
        || s.contains("/dist/")
        || s.contains("/.next/")
        || s.contains("/build/")
        || s.contains("/__pycache__/")
}

#[tauri::command]
fn watch_repo(app: AppHandle, state: State<WatcherState>, path: String) -> Result<(), String> {
    let mut guard = state.watcher.lock().map_err(|_| "watcher lock poisoned")?;
    if let Some((_, ref current)) = *guard {
        if current.eq_ignore_ascii_case(&path) {
            return Ok(());
        }
    }
    let watch_gen = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
    let gen_ref = state.generation.clone();
    let watched_path = path.clone();
    let pending_emit = Arc::new(AtomicU64::new(0));
    let pending_ref = pending_emit.clone();

    let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
        if gen_ref.load(Ordering::SeqCst) != watch_gen {
            return;
        }
        let Ok(event) = res else { return };
        if event.paths.is_empty() || event.paths.iter().all(|p| should_ignore_fs_event(p)) {
            return;
        }
        let ticket = pending_ref.fetch_add(1, Ordering::SeqCst) + 1;
        let pending_inner = pending_ref.clone();
        let gen_inner = gen_ref.clone();
        let app_inner = app.clone();
        let path_inner = watched_path.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(320));
            if gen_inner.load(Ordering::SeqCst) == watch_gen
                && pending_inner.load(Ordering::SeqCst) == ticket
            {
                let _ = app_inner.emit("repo-fs-changed", path_inner);
            }
        });
    })
    .map_err(|e| format!("watch init: {e}"))?;

    watcher
        .watch(Path::new(&path), RecursiveMode::Recursive)
        .map_err(|e| format!("watch path: {e}"))?;

    *guard = Some((watcher, path));
    Ok(())
}

#[tauri::command]
async fn read_conflict_file(path: String, file_path: String) -> Result<ConflictFileData, String> {
    bg_res(move || git_ops::read_conflict_file(&path, &file_path)).await
}

#[tauri::command]
async fn save_resolved_conflict(
    path: String,
    file_path: String,
    content: String,
) -> Result<String, String> {
    bg_res(move || git_ops::save_resolved_conflict(&path, &file_path, &content)).await
}

#[tauri::command]
async fn interactive_rebase(
    path: String,
    base_hash: String,
    entries: Vec<RebasePlanEntry>,
) -> Result<String, String> {
    bg_res(move || git_ops::run_interactive_rebase(&path, &base_hash, &entries)).await
}

#[tauri::command]
async fn image_diff(
    path: String,
    file_path: String,
    staged: bool,
) -> Result<ImageDiffData, String> {
    bg_res(move || git_ops::get_image_diff_data(&path, &file_path, staged)).await
}

#[tauri::command]
async fn binary_diff(
    path: String,
    file_path: String,
    staged: bool,
) -> Result<BinaryDiffData, String> {
    bg_res(move || git_ops::get_binary_diff_data(&path, &file_path, staged)).await
}

/// Helper to run blocking git/gh/fs work strictly OFF the Tauri main UI thread.
async fn bg<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("worker error: {e}"))
}

async fn bg_res<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("worker error: {e}"))?
}

fn update_window_state(win: &tauri::WebviewWindow, state: &mut WindowState) -> bool {
    if !win.is_visible().unwrap_or(false) || win.is_minimized().unwrap_or(false) {
        return false;
    }
    let maximized = win.is_maximized().unwrap_or(false);
    let mut changed = state.maximized != maximized;
    state.maximized = maximized;
    if !maximized {
        if let Ok(size) = win.inner_size() {
            if size.width >= 600 && size.height >= 400 {
                if state.width != Some(size.width) || state.height != Some(size.height) {
                    state.width = Some(size.width);
                    state.height = Some(size.height);
                    changed = true;
                }
            }
        }
        if let Ok(pos) = win.outer_position() {
            if pos.x > -10000 && pos.y > -10000 {
                if state.x != Some(pos.x) || state.y != Some(pos.y) {
                    state.x = Some(pos.x);
                    state.y = Some(pos.y);
                    changed = true;
                }
            }
        }
    }
    changed
}

fn reveal_window(window: &tauri::WebviewWindow) {
    let ws = WindowState::load();
    if ws.maximized && !window.is_maximized().unwrap_or(false) {
        let _ = window.maximize();
    }
    let _ = window.show();
    let _ = window.set_focus();
}

#[tauri::command]
fn show_main_window(window: tauri::WebviewWindow) {
    reveal_window(&window);
}

#[tauri::command]
async fn load_config() -> Result<AppConfig, String> {
    bg(AppConfig::load).await
}

#[tauri::command]
async fn save_config(cfg: AppConfig) -> Result<(), String> {
    bg_res(move || cfg.save()).await
}

#[tauri::command]
async fn load_cache() -> Result<CachedSnapshot, String> {
    bg(CachedSnapshot::load).await
}

#[tauri::command]
async fn save_cache(
    accounts: Vec<GhAccount>,
    local_repos: Vec<LocalRepo>,
    remote_by_account: BTreeMap<String, Vec<RemoteRepo>>,
    global_identity: Option<GlobalIdentity>,
    last_repo_path: Option<String>,
    last_repo_detail: Option<RepoDetail>,
    last_fetched_at: Option<BTreeMap<String, u64>>,
) -> Result<(), String> {
    bg(move || {
        CachedSnapshot {
            accounts,
            local_repos,
            remote_by_account,
            global_identity,
            last_repo_path,
            last_repo_detail,
            last_fetched_at: last_fetched_at.unwrap_or_default(),
        }
        .save();
    })
    .await
}

#[tauri::command]
async fn list_accounts() -> Result<Vec<GhAccount>, String> {
    bg(git_ops::list_gh_accounts).await
}

#[tauri::command]
async fn switch_account(username: String) -> Result<String, String> {
    bg_res(move || {
        let res = git_ops::switch_gh_account(&username)?;
        git_ops::clear_token_cache();
        Ok(res)
    })
    .await
}

#[tauri::command]
async fn discover_roots() -> Result<Vec<String>, String> {
    bg(git_ops::discover_default_roots).await
}

#[tauri::command]
async fn get_global_identity() -> Result<GlobalIdentity, String> {
    bg(git_ops::get_global_identity).await
}

#[tauri::command]
async fn set_global_identity(name: String, email: String) -> Result<String, String> {
    bg_res(move || git_ops::set_global_identity(&name, &email)).await
}

#[tauri::command]
async fn list_remote_repos(account: String) -> Result<Vec<RemoteRepo>, String> {
    bg_res(move || git_ops::list_remote_repos(&account)).await
}

#[tauri::command]
async fn clone_repo(name_with_owner: String, target_root: String) -> Result<String, String> {
    bg_res(move || git_ops::clone_remote_repo(&name_with_owner, &target_root)).await
}

#[tauri::command]
async fn clone_by_url(url: String, target_root: String) -> Result<String, String> {
    bg_res(move || git_ops::clone_by_url(&url, &target_root)).await
}

#[tauri::command]
async fn create_repo(
    account: String,
    name: String,
    description: String,
    is_private: bool,
    local_parent: Option<String>,
    init_readme: Option<bool>,
    gitignore_tpl: Option<String>,
    license_tpl: Option<String>,
    push_after: Option<bool>,
) -> Result<String, String> {
    bg_res(move || {
        git_ops::create_github_repo(
            &account,
            &name,
            &description,
            is_private,
            local_parent.as_deref(),
            init_readme.unwrap_or(false),
            gitignore_tpl.as_deref(),
            license_tpl.as_deref(),
            push_after.unwrap_or(false),
        )
    })
    .await
}

#[tauri::command]
async fn scan_local(
    roots: Vec<String>,
    manual_repos: Vec<String>,
    auto_discover: Option<bool>,
) -> Result<Vec<LocalRepo>, String> {
    bg_res(move || {
        git_ops::scan_local_roots(&roots, &manual_repos, auto_discover.unwrap_or(true))
    })
    .await
}

#[tauri::command]
async fn refresh_repos_batch(paths: Vec<String>) -> Result<Vec<LocalRepo>, String> {
    bg(move || git_ops::refresh_repos_batch(&paths)).await
}

#[tauri::command]
async fn refresh_single_repo(path: String) -> Result<LocalRepo, String> {
    bg_res(move || git_ops::refresh_one_repo(&path)).await
}

#[tauri::command]
async fn repo_detail(path: String) -> Result<RepoDetail, String> {
    bg(move || git_ops::get_repo_detail(&path)).await
}

#[tauri::command]
async fn list_prs(path: String, account: Option<String>) -> Result<Vec<PullRequestItem>, String> {
    bg_res(move || git_ops::list_pull_requests(&path, account.as_deref())).await
}

#[tauri::command]
async fn pr_diff(
    path: String,
    number: i64,
    full: Option<bool>,
    account: Option<String>,
) -> Result<DiffResult, String> {
    bg_res(move || git_ops::get_pr_diff(&path, number, full.unwrap_or(false), account.as_deref()))
        .await
}

#[tauri::command]
async fn checkout_pr(
    path: String,
    number: i64,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::checkout_pr(&path, number, account.as_deref())).await
}

#[tauri::command]
async fn file_diff(
    path: String,
    file_path: String,
    staged: bool,
    untracked: bool,
    full: Option<bool>,
) -> Result<DiffResult, String> {
    bg(move || git_ops::get_file_diff(&path, &file_path, staged, untracked, full.unwrap_or(false)))
        .await
}

#[tauri::command]
async fn commit_diff(path: String, hash: String, full: Option<bool>) -> Result<DiffResult, String> {
    bg(move || git_ops::get_commit_diff(&path, &hash, full.unwrap_or(false))).await
}

#[tauri::command]
async fn commit_detail(path: String, hash: String) -> Result<CommitDetail, String> {
    bg(move || git_ops::get_commit_detail(&path, &hash)).await
}

#[tauri::command]
async fn commit_file_diff(
    path: String,
    hash: String,
    file_path: String,
    full: Option<bool>,
) -> Result<DiffResult, String> {
    bg(move || git_ops::get_commit_file_diff(&path, &hash, &file_path, full.unwrap_or(false)))
        .await
}

#[tauri::command]
async fn stage_file(path: String, file_path: String) -> Result<String, String> {
    bg_res(move || git_ops::run_git_checked(&path, &["add", "--", &file_path])).await
}

#[tauri::command]
async fn unstage_file(path: String, file_path: String) -> Result<String, String> {
    bg_res(move || {
        if git_ops::has_head_commit(&path) {
            git_ops::run_git_checked(&path, &["reset", "HEAD", "--", &file_path])
        } else {
            git_ops::run_git_checked(&path, &["rm", "--cached", "--", &file_path])
        }
    })
    .await
}

#[tauri::command]
async fn stage_all(path: String) -> Result<String, String> {
    bg_res(move || git_ops::run_git_checked(&path, &["add", "-A"])).await
}

#[tauri::command]
async fn stage_files(path: String, file_paths: Vec<String>) -> Result<String, String> {
    bg_res(move || {
        // First unstage everything so ONLY the explicitly checked files get committed!
        if git_ops::has_head_commit(&path) {
            let _ = git_ops::run_git_checked(&path, &["reset", "HEAD"]);
        } else {
            let _ = git_ops::run_git_checked(&path, &["rm", "-r", "--cached", "."]);
        }
        if file_paths.is_empty() {
            return Ok("No files selected".into());
        }
        // Use --pathspec-from-file=- --pathspec-file-nul via stdin to avoid Windows 32KB CLI limit
        use std::io::Write;
        use std::process::Stdio;
        let mut child = git_ops::silent_cmd("git")
            .current_dir(&path)
            .args(["add", "--pathspec-from-file=-", "--pathspec-file-nul"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        if let Some(mut stdin) = child.stdin.take() {
            for p in &file_paths {
                stdin.write_all(p.as_bytes()).map_err(|e| e.to_string())?;
                stdin.write_all(&[0u8]).map_err(|e| e.to_string())?;
            }
        }
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        Ok(format!("Staged {} file(s)", file_paths.len()))
    })
    .await
}

#[tauri::command]
async fn add_to_gitignore(path: String, pattern: String) -> Result<String, String> {
    bg_res(move || {
        use std::io::Write;
        let gi_path = std::path::Path::new(&path).join(".gitignore");
        let existing = std::fs::read_to_string(&gi_path).unwrap_or_default();
        if existing.lines().any(|l| l.trim() == pattern.trim()) {
            return Ok(format!("'{}' already in .gitignore", pattern));
        }
        let mut f = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&gi_path)
            .map_err(|e| e.to_string())?;
        if !existing.is_empty() && !existing.ends_with('\n') {
            f.write_all(b"\n").map_err(|e| e.to_string())?;
        }
        writeln!(f, "{}", pattern.trim()).map_err(|e| e.to_string())?;
        Ok(format!("Added '{}' to .gitignore", pattern))
    })
    .await
}

#[tauri::command]
async fn stash_save_named(path: String, message: String) -> Result<String, String> {
    bg_res(move || {
        let msg = message.trim().to_string();
        if msg.is_empty() {
            git_ops::run_git_checked(&path, &["stash", "push", "-u"])
        } else {
            git_ops::run_git_checked(&path, &["stash", "push", "-u", "-m", &msg])
        }
    })
    .await
}

#[tauri::command]
async fn stash_apply_idx(path: String, index: usize) -> Result<String, String> {
    bg_res(move || {
        let ref_str = format!("stash@{{{}}}", index);
        git_ops::run_git_checked(&path, &["stash", "apply", &ref_str])
    })
    .await
}

#[tauri::command]
async fn stash_pop_idx(path: String, index: usize) -> Result<String, String> {
    bg_res(move || {
        let ref_str = format!("stash@{{{}}}", index);
        git_ops::run_git_checked(&path, &["stash", "pop", &ref_str])
    })
    .await
}

#[tauri::command]
async fn stash_drop_idx(path: String, index: usize) -> Result<String, String> {
    bg_res(move || {
        let ref_str = format!("stash@{{{}}}", index);
        git_ops::run_git_checked(&path, &["stash", "drop", &ref_str])
    })
    .await
}

#[tauri::command]
async fn list_tags(path: String) -> Result<Vec<String>, String> {
    bg_res(move || {
        let out = git_ops::run_git_checked(&path, &["tag", "--sort=-creatordate"])?;
        Ok(out
            .lines()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect())
    })
    .await
}

#[tauri::command]
async fn create_tag(path: String, name: String, message: String) -> Result<String, String> {
    bg_res(move || {
        let n = name.trim().to_string();
        let m = message.trim().to_string();
        if m.is_empty() {
            git_ops::run_git_checked(&path, &["tag", &n])
        } else {
            git_ops::run_git_checked(&path, &["tag", "-a", &n, "-m", &m])
        }
    })
    .await
}

#[tauri::command]
async fn delete_tag(path: String, name: String) -> Result<String, String> {
    bg_res(move || git_ops::run_git_checked(&path, &["tag", "-d", name.trim()])).await
}

#[tauri::command]
async fn push_tag(
    path: String,
    name: String,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || {
        git_ops::run_git_for_account(
            &path,
            &["push", "origin", name.trim()],
            account.as_deref(),
        )
    })
    .await
}

#[tauri::command]
async fn create_pr(
    path: String,
    title: String,
    body: String,
    base: String,
    head: Option<String>,
    draft: bool,
    reviewers: Option<String>,
    labels: Option<String>,
    assignees: Option<String>,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || {
        let mut args = vec!["pr".to_string(), "create".to_string(), "--title".to_string(), title, "--body".to_string(), body];
        let base_t = base.trim().to_string();
        if !base_t.is_empty() {
            args.push("--base".into());
            args.push(base_t);
        }
        if let Some(h) = head.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
            args.push("--head".into());
            args.push(h);
        }
        if draft {
            args.push("--draft".into());
        }
        for (flag, raw) in [("--reviewer", reviewers), ("--label", labels), ("--assignee", assignees)] {
            if let Some(list) = raw {
                for item in list.split(',').map(str::trim).filter(|s| !s.is_empty()) {
                    args.push(flag.into());
                    args.push(item.into());
                }
            }
        }
        let out = git_ops::silent_gh_for(account.as_deref())
            .current_dir(&path)
            .args(&args)
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    })
    .await
}

#[tauri::command]
async fn reset_to_ref(
    path: String,
    target: String,
    mode: String,
) -> Result<String, String> {
    bg_res(move || {
        let flag = match mode.as_str() {
            "soft" => "--soft",
            "hard" => "--hard",
            _ => "--mixed",
        };
        git_ops::run_git_checked(&path, &["reset", flag, target.trim()])
    })
    .await
}

#[tauri::command]
async fn list_commits_graph(
    path: String,
    all_refs: Option<bool>,
    limit: Option<usize>,
) -> Result<Vec<git_ops::CommitItem>, String> {
    bg(move || {
        git_ops::get_commits_graph(
            std::path::Path::new(&path),
            all_refs.unwrap_or(false),
            limit.unwrap_or(100),
        )
    })
    .await
}

#[tauri::command]
async fn apply_hunk_patch(
    path: String,
    patch: String,
    cached: bool,
    reverse: bool,
) -> Result<String, String> {
    bg_res(move || git_ops::apply_hunk_patch(&path, &patch, cached, reverse)).await
}

#[tauri::command]
async fn stash_diff(path: String, idx: usize) -> Result<DiffResult, String> {
    bg(move || git_ops::get_stash_diff(&path, idx)).await
}

#[tauri::command]
async fn file_blame(path: String, file_path: String) -> Result<Vec<git_ops::BlameLine>, String> {
    bg_res(move || git_ops::get_file_blame(&path, &file_path)).await
}

#[tauri::command]
async fn file_history(path: String, file_path: String) -> Result<Vec<git_ops::CommitItem>, String> {
    bg(move || git_ops::get_file_history(&path, &file_path)).await
}

#[tauri::command]
async fn compare_refs(
    path: String,
    base_ref: String,
    head_ref: String,
) -> Result<git_ops::CompareResult, String> {
    bg_res(move || git_ops::compare_refs(&path, &base_ref, &head_ref)).await
}

#[tauri::command]
async fn conflict_preflight(path: String, target_branch: String) -> Result<bool, String> {
    bg_res(move || git_ops::conflict_preflight(&path, &target_branch)).await
}

#[tauri::command]
async fn list_worktrees(path: String) -> Result<Vec<git_ops::WorktreeItem>, String> {
    bg(move || git_ops::list_worktrees(&path)).await
}

#[tauri::command]
async fn add_worktree(path: String, dir: String, branch: String) -> Result<String, String> {
    bg_res(move || {
        git_ops::run_git_checked(&path, &["worktree", "add", dir.trim(), branch.trim()])
    })
    .await
}

#[tauri::command]
async fn remove_worktree(path: String, dir: String) -> Result<String, String> {
    bg_res(move || git_ops::run_git_checked(&path, &["worktree", "remove", dir.trim()])).await
}

#[tauri::command]
async fn list_submodules(path: String) -> Result<Vec<git_ops::SubmoduleItem>, String> {
    bg(move || git_ops::list_submodules(&path)).await
}

#[tauri::command]
async fn update_submodules(path: String) -> Result<String, String> {
    bg_res(move || {
        git_ops::run_git_checked(&path, &["submodule", "update", "--init", "--recursive"])
    })
    .await
}

#[tauri::command]
async fn pr_checks(
    path: String,
    number: i64,
    account: Option<String>,
) -> Result<Vec<git_ops::PrCheckItem>, String> {
    bg_res(move || git_ops::get_pr_checks(&path, number, account.as_deref())).await
}

#[tauri::command]
async fn merge_pr(
    path: String,
    number: i64,
    method: String,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::merge_pr(&path, number, &method, account.as_deref())).await
}

#[tauri::command]
async fn pr_detail(
    path: String,
    number: i64,
    account: Option<String>,
) -> Result<git_ops::PrDetail, String> {
    bg_res(move || git_ops::get_pr_detail(&path, number, account.as_deref())).await
}

#[tauri::command]
async fn edit_pr(
    path: String,
    number: i64,
    title: String,
    body: String,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::edit_pr(&path, number, &title, &body, account.as_deref())).await
}

#[tauri::command]
async fn close_pr(
    path: String,
    number: i64,
    comment: Option<String>,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::close_pr(&path, number, comment.as_deref(), account.as_deref())).await
}

#[tauri::command]
async fn reopen_pr(
    path: String,
    number: i64,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::reopen_pr(&path, number, account.as_deref())).await
}

#[tauri::command]
async fn comment_pr(
    path: String,
    number: i64,
    body: String,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::comment_pr(&path, number, &body, account.as_deref())).await
}

#[tauri::command]
async fn ready_pr(
    path: String,
    number: i64,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::ready_pr(&path, number, account.as_deref())).await
}

#[tauri::command]
async fn list_issues(
    path: String,
    state: String,
    account: Option<String>,
) -> Result<Vec<git_ops::IssueItem>, String> {
    bg_res(move || git_ops::list_issues(&path, &state, account.as_deref())).await
}

#[tauri::command]
async fn create_issue(
    path: String,
    title: String,
    body: String,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::create_issue(&path, &title, &body, account.as_deref())).await
}

#[tauri::command]
async fn comment_issue(
    path: String,
    number: i64,
    body: String,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::comment_issue(&path, number, &body, account.as_deref())).await
}

#[tauri::command]
async fn close_issue(
    path: String,
    number: i64,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::close_issue(&path, number, account.as_deref())).await
}

#[tauri::command]
async fn reopen_issue(
    path: String,
    number: i64,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::reopen_issue(&path, number, account.as_deref())).await
}

#[tauri::command]
async fn list_workflow_runs(
    path: String,
    account: Option<String>,
) -> Result<Vec<git_ops::WorkflowRunItem>, String> {
    bg_res(move || git_ops::list_workflow_runs(&path, account.as_deref())).await
}

#[tauri::command]
async fn get_run_failed_log(
    path: String,
    run_id: i64,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::get_run_failed_log(&path, run_id, account.as_deref())).await
}

#[tauri::command]
async fn rerun_workflow_run(
    path: String,
    run_id: i64,
    failed_only: bool,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || {
        git_ops::rerun_workflow_run(&path, run_id, failed_only, account.as_deref())
    })
    .await
}

#[tauri::command]
async fn cancel_workflow_run(
    path: String,
    run_id: i64,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::cancel_workflow_run(&path, run_id, account.as_deref())).await
}

#[tauri::command]
async fn get_run_jobs(
    path: String,
    run_id: i64,
    account: Option<String>,
) -> Result<Vec<git_ops::WorkflowJobItem>, String> {
    bg_res(move || git_ops::get_run_jobs(&path, run_id, account.as_deref())).await
}

#[tauri::command]
async fn bisect_status(path: String) -> Result<bool, String> {
    bg(move || git_ops::bisect_status(&path)).await
}

#[tauri::command]
async fn bisect_start(path: String, bad: String, good: String) -> Result<String, String> {
    bg_res(move || git_ops::bisect_start(&path, &bad, &good)).await
}

#[tauri::command]
async fn bisect_mark(path: String, verdict: String) -> Result<String, String> {
    bg_res(move || git_ops::bisect_mark(&path, &verdict)).await
}

#[tauri::command]
async fn bisect_reset(path: String) -> Result<String, String> {
    bg_res(move || git_ops::bisect_reset(&path)).await
}

#[tauri::command]
async fn is_head_pushed(path: String) -> Result<bool, String> {
    bg(move || git_ops::is_head_pushed(&path)).await
}

#[tauri::command]
async fn load_custom_workflows(path: String) -> Result<Option<String>, String> {
    bg(move || git_ops::load_custom_workflows(&path)).await
}

#[tauri::command]
async fn run_workflow_command(
    path: String,
    command: String,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || git_ops::run_workflow_command(&path, &command, account.as_deref())).await
}

#[tauri::command]
async fn stash_list_detailed(path: String) -> Result<Vec<git_ops::StashItem>, String> {
    bg(move || git_ops::stash_list_detailed(&path)).await
}

#[tauri::command]
async fn stash_apply_at(path: String, index: usize) -> Result<String, String> {
    bg_res(move || {
        let r = format!("stash@{{{index}}}");
        git_ops::run_git_checked(&path, &["stash", "apply", &r])
    })
    .await
}

#[tauri::command]
async fn stash_pop_at(path: String, index: usize) -> Result<String, String> {
    bg_res(move || {
        let r = format!("stash@{{{index}}}");
        git_ops::run_git_checked(&path, &["stash", "pop", &r])
    })
    .await
}

#[tauri::command]
async fn stash_drop_at(path: String, index: usize) -> Result<String, String> {
    bg_res(move || {
        let r = format!("stash@{{{index}}}");
        git_ops::run_git_checked(&path, &["stash", "drop", &r])
    })
    .await
}

#[tauri::command]
async fn list_releases(
    path: String,
    account: Option<String>,
) -> Result<Vec<git_ops::ReleaseItem>, String> {
    bg_res(move || git_ops::list_releases(&path, account.as_deref())).await
}

#[tauri::command]
async fn create_release(
    path: String,
    tag: String,
    title: String,
    notes: String,
    is_draft: bool,
    prerelease: bool,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || {
        git_ops::create_release(
            &path,
            &tag,
            &title,
            &notes,
            is_draft,
            prerelease,
            account.as_deref(),
        )
    })
    .await
}

#[tauri::command]
async fn cherry_pick(path: String, hash: String) -> Result<String, String> {
    bg_res(move || git_ops::run_git_checked(&path, &["cherry-pick", hash.trim()])).await
}

#[tauri::command]
async fn abort_cherry_pick(path: String) -> Result<String, String> {
    bg_res(move || git_ops::run_git_checked(&path, &["cherry-pick", "--abort"])).await
}

#[tauri::command]
async fn continue_cherry_pick(path: String) -> Result<String, String> {
    bg_res(move || git_ops::run_git_checked(&path, &["cherry-pick", "--continue"])).await
}

#[tauri::command]
async fn list_reflog(path: String) -> Result<Vec<String>, String> {
    bg_res(move || {
        let out = git_ops::run_git_checked(
            &path,
            &["reflog", "-n", "30", "--pretty=format:%h  %gd  %gs  (%cr)"],
        )?;
        Ok(out
            .lines()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect())
    })
    .await
}

#[tauri::command]
async fn merge_branch(path: String, branch: String) -> Result<String, String> {
    bg_res(move || git_ops::run_git_checked(&path, &["merge", "--no-edit", &branch])).await
}

#[tauri::command]
async fn abort_merge(path: String) -> Result<String, String> {
    bg_res(move || git_ops::run_git_checked(&path, &["merge", "--abort"])).await
}

#[tauri::command]
async fn abort_rebase(path: String) -> Result<String, String> {
    bg_res(move || git_ops::run_git_checked(&path, &["rebase", "--abort"])).await
}

#[tauri::command]
async fn continue_rebase(path: String) -> Result<String, String> {
    bg_res(move || git_ops::run_git_checked(&path, &["rebase", "--continue"])).await
}

#[tauri::command]
async fn checkout_remote_branch(
    path: String,
    remote_branch: String,
) -> Result<String, String> {
    bg_res(move || git_ops::run_git_checked(&path, &["checkout", "--track", &remote_branch]))
        .await
}

#[tauri::command]
async fn unstage_all(path: String) -> Result<String, String> {
    bg_res(move || {
        if git_ops::has_head_commit(&path) {
            git_ops::run_git_checked(&path, &["reset", "HEAD"])
        } else {
            git_ops::run_git_checked(&path, &["rm", "-r", "--cached", "."])
        }
    })
    .await
}

#[tauri::command]
async fn resolve_conflict(
    path: String,
    file_path: String,
    strategy: String,
) -> Result<String, String> {
    bg_res(move || match strategy.as_str() {
        "ours" => {
            git_ops::run_git_checked(&path, &["checkout", "--ours", "--", &file_path])?;
            git_ops::run_git_checked(&path, &["add", "--", &file_path])
        }
        "theirs" => {
            git_ops::run_git_checked(&path, &["checkout", "--theirs", "--", &file_path])?;
            git_ops::run_git_checked(&path, &["add", "--", &file_path])
        }
        other => Err(format!("Unknown strategy: {other}")),
    })
    .await
}

#[tauri::command]
async fn discard_file(path: String, file_path: String, untracked: bool) -> Result<String, String> {
    bg_res(move || {
        if untracked {
            let full = std::path::Path::new(&path).join(&file_path);
            trash::delete(&full).map_err(|e| format!("Recycle Bin failed: {e}"))?;
            Ok(format!("Moved {file_path} to Recycle Bin"))
        } else {
            git_ops::run_git_checked(&path, &["checkout", "--", &file_path])
        }
    })
    .await
}

#[tauri::command]
async fn discard_all(path: String) -> Result<String, String> {
    bg_res(move || {
        if git_ops::has_head_commit(&path) {
            git_ops::run_git_checked(&path, &["reset", "--hard", "HEAD"])?;
        } else {
            let _ = git_ops::run_git_checked(&path, &["rm", "-rf", "--cached", "."]);
        }
        git_ops::run_git_checked(&path, &["clean", "-fd"])
    })
    .await
}

#[tauri::command]
async fn commit_changes(
    path: String,
    summary: String,
    description: Option<String>,
    amend: Option<bool>,
    no_verify: Option<bool>,
    sign: Option<bool>,
    push_after: bool,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || {
        let sum = summary.trim();
        if sum.is_empty() {
            return Err("Commit summary is required".into());
        }
        let is_amend = amend.unwrap_or(false);
        let mut args = vec!["commit"];
        if is_amend {
            args.push("--amend");
        }
        if no_verify.unwrap_or(false) {
            args.push("--no-verify");
        }
        if sign.unwrap_or(false) {
            args.push("-S");
        }
        args.push("-m");
        args.push(sum);
        let desc_owned = description.unwrap_or_default();
        let desc = desc_owned.trim();
        if !desc.is_empty() {
            args.push("-m");
            args.push(desc);
        }
        let res = git_ops::run_git_checked(&path, &args)?;
        if push_after {
            let push_args = if is_amend {
                vec!["push", "--force-with-lease"]
            } else {
                vec!["push"]
            };
            let push_res =
                git_ops::run_git_for_account(&path, &push_args, account.as_deref())?;
            return Ok(format!("{res} · {push_res}"));
        }
        Ok(res)
    })
    .await
}

#[tauri::command]
async fn undo_last_commit(path: String) -> Result<String, String> {
    bg_res(move || {
        let count = git_ops::commit_count(&path);
        if count == 0 {
            return Err("Repository has no commits to undo".into());
        }
        if count == 1 {
            git_ops::run_git_checked(&path, &["update-ref", "-d", "HEAD"])?;
            Ok("Undid initial commit (changes kept staged)".into())
        } else {
            git_ops::run_git_checked(&path, &["reset", "--soft", "HEAD~1"])
        }
    })
    .await
}

#[tauri::command]
async fn revert_commit(path: String, hash: String) -> Result<String, String> {
    bg_res(move || git_ops::run_git_checked(&path, &["revert", "--no-edit", &hash])).await
}

#[tauri::command]
async fn checkout_branch(path: String, branch: String, create_new: bool) -> Result<String, String> {
    bg_res(move || {
        if create_new {
            git_ops::run_git_checked(&path, &["checkout", "-b", &branch])
        } else {
            git_ops::run_git_checked(&path, &["checkout", &branch])
        }
    })
    .await
}

#[tauri::command]
async fn delete_branch(path: String, branch: String, force: bool) -> Result<String, String> {
    bg_res(move || {
        let flag = if force { "-D" } else { "-d" };
        git_ops::run_git_checked(&path, &["branch", flag, &branch])
    })
    .await
}

#[tauri::command]
async fn git_action(
    path: String,
    action: String,
    account: Option<String>,
) -> Result<String, String> {
    bg_res(move || match action.as_str() {
        "fetch" => {
            git_ops::run_git_for_account(&path, &["fetch", "--all", "--prune"], account.as_deref())
        }
        "pull_ff" => {
            git_ops::run_git_for_account(&path, &["pull", "--ff-only"], account.as_deref())
        }
        "pull_merge" => {
            git_ops::run_git_for_account(&path, &["pull", "--no-rebase"], account.as_deref())
        }
        "pull_rebase" => {
            git_ops::run_git_for_account(&path, &["pull", "--rebase"], account.as_deref())
        }
        "push" => git_ops::run_git_for_account(&path, &["push"], account.as_deref()),
        "push_force_lease" => git_ops::run_git_for_account(
            &path,
            &["push", "--force-with-lease"],
            account.as_deref(),
        ),
        "publish" => git_ops::run_git_for_account(
            &path,
            &["push", "-u", "origin", "HEAD"],
            account.as_deref(),
        ),
        "stash" => git_ops::run_git_checked(&path, &["stash", "push", "-u"]),
        "stash_pop" => git_ops::run_git_checked(&path, &["stash", "pop"]),
        "stash_drop" => git_ops::run_git_checked(&path, &["stash", "drop"]),
        other => Err(format!("Unknown action: {other}")),
    })
    .await
}

#[tauri::command]
async fn set_identity(path: String, name: String, email: String) -> Result<String, String> {
    bg_res(move || {
        git_ops::run_git_checked(&path, &["config", "user.name", &name])?;
        git_ops::run_git_checked(&path, &["config", "user.email", &email])?;
        Ok(format!("Set repo identity to {name} <{email}>"))
    })
    .await
}

#[tauri::command]
async fn bulk_action(
    paths: Vec<String>,
    action: String,
    accounts_map: Option<BTreeMap<String, String>>,
) -> Result<BulkResult, String> {
    bg(move || {
        let map = accounts_map.unwrap_or_default();
        let pairs: Vec<(String, Option<String>)> = paths
            .into_iter()
            .map(|p| {
                let acct = map.get(&p).cloned();
                (p, acct)
            })
            .collect();
        git_ops::bulk_git_action(pairs, &action)
    })
    .await
}

#[tauri::command]
async fn open_external(target: String, kind: String) -> Result<(), String> {
    bg_res(move || git_ops::open_external(&target, &kind)).await
}

#[tauri::command]
async fn pick_folder(title: Option<String>) -> Result<Option<String>, String> {
    bg_res(move || git_ops::pick_folder(&title.unwrap_or_else(|| "Select folder".into()))).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(WatcherState::default())
        .setup(|app| {
            use tauri::Manager;
            // Restore persisted window geometry & maximized state before first reveal
            if let Some(win) = app.get_webview_window("main") {
                let ws = WindowState::load();
                if let (Some(w), Some(h)) = (ws.width, ws.height) {
                    if w >= 800 && h >= 500 {
                        let _ = win.set_size(tauri::PhysicalSize::new(w, h));
                    }
                }
                if let (Some(x), Some(y)) = (ws.x, ws.y) {
                    if x > -4000 && y > -4000 && x < 10000 && y < 10000 {
                        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
                    }
                }
                if ws.maximized {
                    let _ = win.maximize();
                }
                let win_state = std::sync::Arc::new(std::sync::Mutex::new(ws));
                let win_for_evt = win.clone();
                win.on_window_event(move |event| match event {
                    tauri::WindowEvent::CloseRequested { .. } => {
                        if let Ok(mut guard) = win_state.lock() {
                            update_window_state(&win_for_evt, &mut guard);
                            guard.save();
                        }
                    }
                    tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_) => {
                        if let Ok(mut guard) = win_state.lock() {
                            let prev_max = guard.maximized;
                            if update_window_state(&win_for_evt, &mut guard)
                                && guard.maximized != prev_max
                            {
                                guard.save();
                            }
                        }
                    }
                    _ => {}
                });
            }
            // Safety fallback: guarantee the window becomes visible within 900ms even if JS fails.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(900));
                if let Some(win) = handle.get_webview_window("main") {
                    if !win.is_visible().unwrap_or(true) {
                        reveal_window(&win);
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            show_main_window,
            watch_repo,
            read_conflict_file,
            save_resolved_conflict,
            interactive_rebase,
            image_diff,
            binary_diff,
            load_config,
            save_config,
            load_cache,
            save_cache,
            list_accounts,
            switch_account,
            discover_roots,
            get_global_identity,
            set_global_identity,
            list_remote_repos,
            clone_repo,
            clone_by_url,
            create_repo,
            scan_local,
            refresh_repos_batch,
            refresh_single_repo,
            repo_detail,
            list_prs,
            pr_diff,
            checkout_pr,
            file_diff,
            commit_diff,
            commit_detail,
            commit_file_diff,
            stage_file,
            unstage_file,
            stage_all,
            stage_files,
            add_to_gitignore,
            stash_save_named,
            stash_apply_idx,
            stash_pop_idx,
            stash_drop_idx,
            list_tags,
            create_tag,
            delete_tag,
            push_tag,
            create_pr,
            reset_to_ref,
            list_commits_graph,
            apply_hunk_patch,
            stash_diff,
            file_blame,
            file_history,
            compare_refs,
            conflict_preflight,
            list_worktrees,
            add_worktree,
            remove_worktree,
            list_submodules,
            update_submodules,
            pr_checks,
            merge_pr,
            pr_detail,
            edit_pr,
            close_pr,
            reopen_pr,
            comment_pr,
            ready_pr,
            list_issues,
            create_issue,
            comment_issue,
            close_issue,
            reopen_issue,
            list_workflow_runs,
            get_run_failed_log,
            rerun_workflow_run,
            cancel_workflow_run,
            get_run_jobs,
            bisect_status,
            bisect_start,
            bisect_mark,
            bisect_reset,
            is_head_pushed,
            load_custom_workflows,
            run_workflow_command,
            stash_list_detailed,
            stash_apply_at,
            stash_pop_at,
            stash_drop_at,
            list_releases,
            create_release,
            cherry_pick,
            abort_cherry_pick,
            continue_cherry_pick,
            list_reflog,
            merge_branch,
            abort_merge,
            abort_rebase,
            continue_rebase,
            checkout_remote_branch,
            unstage_all,
            resolve_conflict,
            discard_file,
            discard_all,
            commit_changes,
            undo_last_commit,
            revert_commit,
            checkout_branch,
            delete_branch,
            git_action,
            set_identity,
            bulk_action,
            open_external,
            pick_folder
        ])
        .run(tauri::generate_context!())
        .expect("error while running Git Radar");
}
