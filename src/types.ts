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
  is_detached?: boolean;
  is_unborn?: boolean;
  has_upstream?: boolean;
  is_merging?: boolean;
  is_rebasing?: boolean;
  is_cherry_picking?: boolean;
  dirty_count: number;
  staged_count: number;
  conflict_count?: number;
  ahead: number;
  behind: number;
  stash_count: number;
  last_commit_msg: string;
  last_commit_author: string;
  days_since_commit: number;
  last_commit_ts?: number;
  last_activity_ts?: number;
  remote_url: string;
  github_web_url: string | null;
  user_name: string;
  user_email: string;
}

export interface StatusFile {
  path: string;
  orig_path?: string | null;
  code: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted?: boolean;
}

export interface CommitItem {
  hash: string;
  short_hash: string;
  parents?: string[];
  author: string;
  email?: string;
  rel_time: string;
  refs: string;
  subject: string;
}

export interface CommitFileChange {
  path: string;
  status: string;
}

export interface CommitDetail {
  body: string;
  files: CommitFileChange[];
  additions: number;
  deletions: number;
}

export interface RepoDetail {
  files: StatusFile[];
  local_branches: string[];
  remote_branches?: string[];
  stashes: string[];
  commits: CommitItem[];
}

export interface DiffResult {
  text: string;
  truncated: boolean;
  total_lines: number;
  additions: number;
  deletions: number;
  is_binary: boolean;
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
  auto_discover_roots?: boolean;
  manual_repos: string[];
  pinned_repos: string[];
  account_emails: Record<string, string>;
  account_names: Record<string, string>;
  repo_accounts?: Record<string, string>;
  diff_wrap: boolean;
  last_selected_path: string | null;
}

export interface CachedSnapshot {
  accounts: GhAccount[];
  local_repos: LocalRepo[];
  remote_by_account: Record<string, RemoteRepo[]>;
  global_identity?: GlobalIdentity | null;
  last_repo_path?: string | null;
  last_repo_detail?: RepoDetail | null;
  last_fetched_at?: Record<string, number>;
}

export interface ConfirmState {
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}

export type RepoTab = "changes" | "history" | "prs" | "branches";
export type StatusFilter = "all" | "dirty" | "ahead" | "behind" | "remote";

export interface BinaryDiffData {
  kind: "pdf" | "office_text" | "binary";
  before_bytes: number;
  after_bytes: number;
  before_data_url: string | null;
  after_data_url: string | null;
  extracted_diff: DiffResult | null;
  note: string;
}
