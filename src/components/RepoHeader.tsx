import React from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Code2,
  ExternalLink,
  FolderOpen,
  GitBranch,
  RefreshCw,
  Terminal,
  Upload,
} from "lucide-react";
import type { LocalRepo } from "../types";

interface Props {
  repo: LocalRepo;
  identityMismatch: boolean;
  expectedEmail?: string;
  onFixIdentity: () => void;
  onAction: (action: string) => void;
  busy?: boolean;
}

export const RepoHeader: React.FC<Props> = ({
  repo,
  identityMismatch,
  expectedEmail,
  onFixIdentity,
  onAction,
  busy,
}) => {
  // Smart GitHub Desktop-style primary sync button
  const hasRemote = Boolean(repo.remote_url);
  const canPublish = hasRemote && !repo.has_upstream && !repo.is_detached && !repo.is_unborn;
  const shouldPull = hasRemote && repo.behind > 0;
  const shouldPush = hasRemote && repo.ahead > 0 && !shouldPull;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-4 py-2.5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="truncate text-base font-semibold">{repo.name}</h2>
          <span className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-300">
            {repo.owner}
          </span>
          <span
            className={`flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
              repo.is_detached
                ? "bg-amber-500/15 text-amber-300"
                : "bg-sky-500/15 text-sky-300"
            }`}
          >
            <GitBranch size={11} /> {repo.branch}
          </span>
          {repo.ahead > 0 && (
            <span className="flex items-center gap-0.5 text-[11px] text-sky-300">
              <ArrowUp size={11} /> {repo.ahead}
            </span>
          )}
          {repo.behind > 0 && (
            <span className="flex items-center gap-0.5 text-[11px] text-rose-300">
              <ArrowDown size={11} /> {repo.behind}
            </span>
          )}
          {identityMismatch && (
            <button
              onClick={onFixIdentity}
              className="flex items-center gap-1 rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300 hover:bg-amber-500/30"
              title={`Expected ${expectedEmail} for ${repo.owner}`}
            >
              <AlertTriangle size={10} /> Wrong email · Fix
            </button>
          )}
        </div>
        <p className="truncate text-[11px] text-zinc-500">
          {repo.path}
          {repo.user_name || repo.user_email
            ? ` · ${repo.user_name} <${repo.user_email}>`
            : ""}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {hasRemote && (
          <>
            {canPublish ? (
              <button
                disabled={busy}
                onClick={() => onAction("publish")}
                className="flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
              >
                <Upload size={12} /> Publish branch
              </button>
            ) : shouldPull ? (
              <button
                disabled={busy}
                onClick={() => onAction("pull_ff")}
                className="flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
              >
                <ArrowDown size={12} /> Pull origin ({repo.behind})
              </button>
            ) : shouldPush ? (
              <button
                disabled={busy}
                onClick={() => onAction("push")}
                className="flex items-center gap-1 rounded-md bg-sky-600 px-3 py-1 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
              >
                <ArrowUp size={12} /> Push origin ({repo.ahead})
              </button>
            ) : (
              <button
                disabled={busy}
                onClick={() => onAction("fetch")}
                className="flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1 font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
              >
                <RefreshCw size={12} className={busy ? "animate-spin" : ""} /> Fetch origin
              </button>
            )}
            {(shouldPull || shouldPush) && (
              <button
                disabled={busy}
                onClick={() => onAction("fetch")}
                className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-zinc-300 hover:bg-zinc-800"
                title="Fetch origin"
              >
                Fetch
              </button>
            )}
          </>
        )}
        <button
          onClick={() =>
            invoke("open_external", { target: repo.path, kind: "vscode" })
          }
          className="rounded-md border border-zinc-700 bg-zinc-900 p-1.5 hover:bg-zinc-800"
          title="Open in VS Code"
        >
          <Code2 size={13} />
        </button>
        <button
          onClick={() =>
            invoke("open_external", { target: repo.path, kind: "terminal" })
          }
          className="rounded-md border border-zinc-700 bg-zinc-900 p-1.5 hover:bg-zinc-800"
          title="Open Terminal"
        >
          <Terminal size={13} />
        </button>
        <button
          onClick={() =>
            invoke("open_external", { target: repo.path, kind: "explorer" })
          }
          className="rounded-md border border-zinc-700 bg-zinc-900 p-1.5 hover:bg-zinc-800"
          title="Open Folder"
        >
          <FolderOpen size={13} />
        </button>
        {repo.github_web_url && (
          <button
            onClick={() =>
              invoke("open_external", {
                target: repo.github_web_url,
                kind: "browser",
              })
            }
            className="rounded-md border border-zinc-700 bg-zinc-900 p-1.5 hover:bg-zinc-800"
            title="Open on GitHub"
          >
            <ExternalLink size={13} />
          </button>
        )}
      </div>
    </div>
  );
};
