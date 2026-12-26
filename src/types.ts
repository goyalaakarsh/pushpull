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

export interface BulkResult {
  succeeded: number;
  failed: number;
  messages: string[];
}

