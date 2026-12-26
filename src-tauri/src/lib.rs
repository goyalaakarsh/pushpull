mod git_ops;

use git_ops::{BulkResult, GhAccount, LocalRepo, RemoteRepo, RepoDetail};

#[tauri::command]
fn list_accounts() -> Vec<GhAccount> {
    git_ops::list_gh_accounts()
}

#[tauri::command]
fn switch_account(username: String) -> Result<String, String> {
    git_ops::switch_gh_account(&username)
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
fn create_repo(
    account: String,
    name: String,
    description: String,
    is_private: bool,
) -> Result<String, String> {
    git_ops::create_github_repo(&account, &name, &description, is_private)
}

#[tauri::command]
fn scan_local(root: String) -> Result<Vec<LocalRepo>, String> {
    git_ops::scan_local_repos(&root)
}

#[tauri::command]
fn repo_detail(path: String) -> RepoDetail {
    git_ops::get_repo_detail(&path)
}

#[tauri::command]
fn file_diff(path: String, file_path: String, staged: bool, untracked: bool) -> String {
    git_ops::get_file_diff(&path, &file_path, staged, untracked)
}

#[tauri::command]
fn commit_diff(path: String, hash: String) -> String {
    git_ops::get_commit_diff(&path, &hash)
}

#[tauri::command]
fn stage_file(path: String, file_path: String) -> Result<String, String> {
    git_ops::run_git_checked(&path, &["add", "--", &file_path])
}

#[tauri::command]
fn unstage_file(path: String, file_path: String) -> Result<String, String> {
    git_ops::run_git_checked(&path, &["reset", "HEAD", "--", &file_path])
}

#[tauri::command]
fn stage_all(path: String) -> Result<String, String> {
    git_ops::run_git_checked(&path, &["add", "-A"])
}

#[tauri::command]
fn unstage_all(path: String) -> Result<String, String> {
    git_ops::run_git_checked(&path, &["reset", "HEAD"])
}

#[tauri::command]
fn discard_file(path: String, file_path: String, untracked: bool) -> Result<String, String> {
    if untracked {
        let full = std::path::Path::new(&path).join(&file_path);
        std::fs::remove_file(&full)
            .or_else(|_| std::fs::remove_dir_all(&full))
            .map_err(|e| e.to_string())?;
        Ok(format!("Removed {file_path}"))
    } else {
        git_ops::run_git_checked(&path, &["checkout", "--", &file_path])
    }
}

#[tauri::command]
fn commit_changes(path: String, message: String, push_after: bool) -> Result<String, String> {
    let msg = message.trim();
    if msg.is_empty() {
        return Err("Commit message cannot be empty".into());
    }
    let res = git_ops::run_git_checked(&path, &["commit", "-m", msg])?;
    if push_after {
        let push_res = git_ops::run_git_checked(&path, &["push"])?;
        return Ok(format!("{res} · {push_res}"));
    }
    Ok(res)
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
fn git_action(path: String, action: String) -> Result<String, String> {
    match action.as_str() {
        "fetch" => git_ops::run_git_checked(&path, &["fetch", "--all", "--prune"]),
        "pull_ff" => git_ops::run_git_checked(&path, &["pull", "--ff-only"]),
        "push" => git_ops::run_git_checked(&path, &["push"]),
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            list_accounts,
            switch_account,
            list_remote_repos,
            clone_repo,
            create_repo,
            scan_local,
            repo_detail,
            file_diff,
            commit_diff,
            stage_file,
            unstage_file,
            stage_all,
            unstage_all,
            discard_file,
            commit_changes,
            checkout_branch,
            git_action,
            set_identity,
            bulk_action,
            open_external
        ])
        .run(tauri::generate_context!())
        .expect("error while running Git Radar");
}

