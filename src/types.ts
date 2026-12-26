export interface GhAccount {
  username: string;
  active: boolean;
}

export interface RemoteRepo {
  name: string;
  name_with_owner: string;
  owner: string;
  description: string;
  is_private: boolean;
  url: string;
  language: string;
  stars: number;
  pushed_at: string;
  default_branch: string;
}

export interface LocalRepo {
  name: string;
  path: string;
  owner: string;
  branch: string;
  dirty_count: number;
  staged_count: number;
  ahead: number;
  behind: number;
  stash_count: number;
  last_commit_msg: string;
  last_commit_author: string;
  days_since_commit: number;
  remote_url: string;
  github_web_url: string | null;
  user_name: string;
  user_email: string;
}

export interface StatusFile {
  path: string;
  code: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
}

export interface CommitItem {
  hash: string;
  short_hash: string;
  author: string;
  rel_time: string;
  refs: string;
  subject: string;
}

export interface RepoDetail {
  files: StatusFile[];
  local_branches: string[];
  stashes: string[];
  commits: CommitItem[];
}

export interface PullRequestItem {
  number: number;
  title: string;
  author: string;
  state: string;
  url: string;
  head_ref: string;
  updated_at: string;
}

export interface BulkResult {
  succeeded: number;
  failed: number;
  messages: string[];
}

export interface GlobalIdentity {
  name: string;
  email: string;
}

export interface AppConfig {
  scan_roots: string[];
  manual_repos: string[];
  pinned_repos: string[];
  account_emails: Record<string, string>;
  account_names: Record<string, string>;
  diff_wrap: boolean;
  last_selected_path: string | null;
}

export interface CachedSnapshot {
  accounts: GhAccount[];
  local_repos: LocalRepo[];
  remote_by_account: Record<string, RemoteRepo[]>;
}
