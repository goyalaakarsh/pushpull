mod config;
mod git_ops;

use config::{AppConfig, CachedSnapshot};
use git_ops::{
    BulkResult, DiffResult, GhAccount, GlobalIdentity, LocalRepo, PullRequestItem, RemoteRepo,
    RepoDetail,
};
use std::collections::BTreeMap;

#[tauri::command]
fn load_config() -> AppConfig {
    AppConfig::load()
}

#[tauri::command]
fn save_config(cfg: AppConfig) -> Result<(), String> {
    cfg.save()
}

#[tauri::command]
fn load_cache() -> CachedSnapshot {
    CachedSnapshot::load()
}

#[tauri::command]
fn save_cache(
    accounts: Vec<GhAccount>,
    local_repos: Vec<LocalRepo>,
    remote_by_account: BTreeMap<String, Vec<RemoteRepo>>,
) {
    CachedSnapshot {
        accounts,
        local_repos,
        remote_by_account,
    }
    .save();
}

#[tauri::command]
fn list_accounts() -> Vec<GhAccount> {
    git_ops::list_gh_accounts()
}

#[tauri::command]
fn switch_account(username: String) -> Result<String, String> {
    git_ops::switch_gh_account(&username)
}

#[tauri::command]
fn get_global_identity() -> GlobalIdentity {
    git_ops::get_global_identity()
}

#[tauri::command]
fn set_global_identity(name: String, email: String) -> Result<String, String> {
    git_ops::set_global_identity(&name, &email)
}

#[tauri::command]
fn list_remote_repos(account: String) -> Result<Vec<RemoteRepo>, String> {
    git_ops::list_remote_repos(&account)
}

#[tauri::command]
fn clone_repo(name_with_owner: String, target_root: String) -> Result<String, String> {
    git_ops::clone_remote_repo(&name_with_owner, &target_root)
}

#[tauri::command]
fn clone_by_url(url: String, target_root: String) -> Result<String, String> {
    git_ops::clone_by_url(&url, &target_root)
}

#[tauri::command]
fn create_repo(
    account: String,
    name: String,
    description: String,
    is_private: bool,
) -> Result<String, String> {
    git_ops::create_github_repo(&account, &name, &description, is_private)
}

#[tauri::command]
fn scan_local(roots: Vec<String>, manual_repos: Vec<String>) -> Result<Vec<LocalRepo>, String> {
    git_ops::scan_local_roots(&roots, &manual_repos)
}

#[tauri::command]
fn refresh_single_repo(path: String) -> Result<LocalRepo, String> {
    git_ops::refresh_one_repo(&path)
}

#[tauri::command]
fn repo_detail(path: String) -> RepoDetail {
    git_ops::get_repo_detail(&path)
}

#[tauri::command]
fn list_prs(path: String) -> Result<Vec<PullRequestItem>, String> {
    git_ops::list_pull_requests(&path)
}

#[tauri::command]
fn pr_diff(path: String, number: i64, full: Option<bool>) -> Result<DiffResult, String> {
    git_ops::get_pr_diff(&path, number, full.unwrap_or(false))
}

#[tauri::command]
fn checkout_pr(path: String, number: i64) -> Result<String, String> {
    git_ops::checkout_pr(&path, number)
}

#[tauri::command]
fn file_diff(
    path: String,
    file_path: String,
    staged: bool,
    untracked: bool,
    full: Option<bool>,
) -> DiffResult {
    git_ops::get_file_diff(&path, &file_path, staged, untracked, full.unwrap_or(false))
}

#[tauri::command]
fn commit_diff(path: String, hash: String, full: Option<bool>) -> DiffResult {
    git_ops::get_commit_diff(&path, &hash, full.unwrap_or(false))
}

#[tauri::command]
fn stage_file(path: String, file_path: String) -> Result<String, String> {
    git_ops::run_git_checked(&path, &["add", "--", &file_path])
}

#[tauri::command]
fn unstage_file(path: String, file_path: String) -> Result<String, String> {
    if git_ops::has_head_commit(&path) {
        git_ops::run_git_checked(&path, &["reset", "HEAD", "--", &file_path])
    } else {
        git_ops::run_git_checked(&path, &["rm", "--cached", "--", &file_path])
    }
}

#[tauri::command]
fn stage_all(path: String) -> Result<String, String> {
    git_ops::run_git_checked(&path, &["add", "-A"])
}

#[tauri::command]
fn unstage_all(path: String) -> Result<String, String> {
    if git_ops::has_head_commit(&path) {
        git_ops::run_git_checked(&path, &["reset", "HEAD"])
    } else {
        git_ops::run_git_checked(&path, &["rm", "-r", "--cached", "."])
    }
}

#[tauri::command]
fn resolve_conflict(path: String, file_path: String, strategy: String) -> Result<String, String> {
    match strategy.as_str() {
        "ours" => {
            git_ops::run_git_checked(&path, &["checkout", "--ours", "--", &file_path])?;
            git_ops::run_git_checked(&path, &["add", "--", &file_path])
        }
        "theirs" => {
            git_ops::run_git_checked(&path, &["checkout", "--theirs", "--", &file_path])?;
            git_ops::run_git_checked(&path, &["add", "--", &file_path])
        }
        other => Err(format!("Unknown strategy: {other}")),
    }
}

#[tauri::command]
fn discard_file(path: String, file_path: String, untracked: bool) -> Result<String, String> {
    if untracked {
        let full = std::path::Path::new(&path).join(&file_path);
        // Safe Recycle Bin deletion via `trash` crate (never silently nuke untracked files!)
        trash::delete(&full).map_err(|e| format!("Recycle Bin failed: {e}"))?;
        Ok(format!("Moved {file_path} to Recycle Bin"))
    } else {
        git_ops::run_git_checked(&path, &["checkout", "--", &file_path])
    }
}

#[tauri::command]
fn discard_all(path: String) -> Result<String, String> {
    if git_ops::has_head_commit(&path) {
        git_ops::run_git_checked(&path, &["reset", "--hard", "HEAD"])?;
    } else {
        let _ = git_ops::run_git_checked(&path, &["rm", "-rf", "--cached", "."]);
    }
    git_ops::run_git_checked(&path, &["clean", "-fd"])
}

#[tauri::command]
fn commit_changes(
    path: String,
    summary: String,
    description: Option<String>,
    amend: Option<bool>,
    push_after: bool,
) -> Result<String, String> {
    let sum = summary.trim();
    if sum.is_empty() {
        return Err("Commit summary is required".into());
    }
    let is_amend = amend.unwrap_or(false);
    let mut args = vec!["commit"];
    if is_amend {
        args.push("--amend");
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
        let push_res = git_ops::run_git_checked(&path, &push_args)?;
        return Ok(format!("{res} · {push_res}"));
    }
    Ok(res)
}

#[tauri::command]
fn undo_last_commit(path: String) -> Result<String, String> {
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
}

#[tauri::command]
fn revert_commit(path: String, hash: String) -> Result<String, String> {
    git_ops::run_git_checked(&path, &["revert", "--no-edit", &hash])
}

#[tauri::command]
fn checkout_branch(path: String, branch: String, create_new: bool) -> Result<String, String> {
    if create_new {
        git_ops::run_git_checked(&path, &["checkout", "-b", &branch])
    } else {
        git_ops::run_git_checked(&path, &["checkout", &branch])
    }
}

#[tauri::command]
fn delete_branch(path: String, branch: String, force: bool) -> Result<String, String> {
    let flag = if force { "-D" } else { "-d" };
    git_ops::run_git_checked(&path, &["branch", flag, &branch])
}

#[tauri::command]
fn git_action(path: String, action: String) -> Result<String, String> {
    match action.as_str() {
        "fetch" => git_ops::run_git_checked(&path, &["fetch", "--all", "--prune"]),
        "pull_ff" => git_ops::run_git_checked(&path, &["pull", "--ff-only"]),
        "push" => git_ops::run_git_checked(&path, &["push"]),
        "publish" => git_ops::run_git_checked(&path, &["push", "-u", "origin", "HEAD"]),
        "stash" => git_ops::run_git_checked(&path, &["stash", "push", "-u"]),
        "stash_pop" => git_ops::run_git_checked(&path, &["stash", "pop"]),
        "stash_drop" => git_ops::run_git_checked(&path, &["stash", "drop"]),
        other => Err(format!("Unknown action: {other}")),
    }
}

#[tauri::command]
fn set_identity(path: String, name: String, email: String) -> Result<String, String> {
    git_ops::run_git_checked(&path, &["config", "user.name", &name])?;
    git_ops::run_git_checked(&path, &["config", "user.email", &email])?;
    Ok(format!("Set repo identity to {name} <{email}>"))
}

#[tauri::command]
fn bulk_action(paths: Vec<String>, action: String) -> BulkResult {
    git_ops::bulk_git_action(paths, &action)
}

#[tauri::command]
fn open_external(target: String, kind: String) -> Result<(), String> {
    git_ops::open_external(&target, &kind)
}

#[tauri::command]
fn pick_folder(title: Option<String>) -> Result<Option<String>, String> {
    git_ops::pick_folder(&title.unwrap_or_else(|| "Select folder".into()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            load_config,
            save_config,
            load_cache,
            save_cache,
            list_accounts,
            switch_account,
            get_global_identity,
            set_global_identity,
            list_remote_repos,
            clone_repo,
            clone_by_url,
            create_repo,
            scan_local,
            refresh_single_repo,
            repo_detail,
            list_prs,
            pr_diff,
            checkout_pr,
            file_diff,
            commit_diff,
            stage_file,
            unstage_file,
            stage_all,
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
