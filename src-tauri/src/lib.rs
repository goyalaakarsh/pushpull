mod config;
mod git_ops;

use config::{AppConfig, CachedSnapshot};
use git_ops::{
    BulkResult, CommitDetail, DiffResult, GhAccount, GlobalIdentity, LocalRepo, PullRequestItem,
    RemoteRepo, RepoDetail,
};
use std::collections::BTreeMap;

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
) -> Result<String, String> {
    bg_res(move || git_ops::create_github_repo(&account, &name, &description, is_private)).await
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
        let mut args: Vec<&str> = vec!["add", "--"];
        for p in &file_paths {
            args.push(p.as_str());
        }
        git_ops::run_git_checked(&path, &args)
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
        .invoke_handler(tauri::generate_handler![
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
