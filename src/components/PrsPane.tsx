import React from "react";
import { invoke } from "@tauri-apps/api/core";
import { ExternalLink, GitBranch, GitPullRequest } from "lucide-react";
import { DiffViewer } from "./DiffViewer";
import type { DiffResult, LocalRepo, PullRequestItem } from "../types";

interface Props {
  repo: LocalRepo;
  account?: string | null;
  prs: PullRequestItem[];
  loading: boolean;
  error: string | null;
  selectedPr: PullRequestItem | null;
  onSelectPr: (pr: PullRequestItem) => void;
  prDiff: DiffResult | null;
  loadingDiff: boolean;
  wrap: boolean;
  onToggleWrap: () => void;
  onLoadFullDiff: () => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

export const PrsPane: React.FC<Props> = ({
  repo,
  account,
  prs,
  loading,
  error,
  selectedPr,
  onSelectPr,
  prDiff,
  loadingDiff,
  wrap,
  onToggleWrap,
  onLoadFullDiff,
  onRefresh,
  notify,
}) => {
  return (
    <div className="flex h-full gap-3">
      <div className="flex w-96 shrink-0 flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <GitPullRequest size={14} className="text-sky-400" /> Pull Requests
          </h3>
          {repo.github_web_url && !repo.is_detached && (
            <button
              onClick={() =>
                invoke("open_external", {
                  target: `${repo.github_web_url}/compare/${encodeURIComponent(repo.branch)}?expand=1`,
                  kind: "browser",
                })
              }
              className="rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-500"
            >
              Create PR
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/40">
          {loading ? (
            <div className="p-6 text-center text-xs text-zinc-500">Loading PRs…</div>
          ) : error ? (
            <div className="p-4 text-xs text-rose-300">{error}</div>
          ) : prs.length === 0 ? (
            <div className="p-6 text-center text-xs text-zinc-500">
              No pull requests found for this repo.
            </div>
          ) : (
            prs.map((pr) => {
              const active = selectedPr?.number === pr.number;
              const stateCls =
                pr.state === "OPEN"
                  ? "bg-emerald-500/15 text-emerald-300"
                  : pr.state === "MERGED"
                  ? "bg-purple-500/15 text-purple-300"
                  : "bg-zinc-800 text-zinc-400";
              return (
                <div
                  key={pr.number}
                  onClick={() => onSelectPr(pr)}
                  className={`cursor-pointer border-b border-zinc-800/60 px-3 py-2.5 text-xs ${
                    active ? "bg-sky-600/20" : "hover:bg-zinc-800/50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium text-zinc-100">
                      #{pr.number} {pr.title}
                    </span>
                    <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${stateCls}`}>
                      {pr.state}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-zinc-500">
                    <span className="truncate">
                      {pr.author} · {pr.head_ref} · {pr.updated_at.slice(0, 10)}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="min-w-0 flex-1">
        {loadingDiff ? (
          <div className="flex h-full items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-500">
            Loading PR diff…
          </div>
        ) : (
          <DiffViewer
            diff={prDiff}
            wrap={wrap}
            onToggleWrap={onToggleWrap}
            onLoadFull={onLoadFullDiff}
            title={selectedPr ? `PR #${selectedPr.number} — ${selectedPr.title}` : "PR Diff"}
            emptyText="Select a pull request to preview its diff or check it out."
            headerExtra={
              selectedPr && (
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={async () => {
                      try {
                        const msg = await invoke<string>("checkout_pr", {
                          path: repo.path,
                          number: selectedPr.number,
                          account: account ?? null,
                        });
                        notify(msg);
                        await onRefresh();
                      } catch (err) {
                        notify(`Checkout failed: ${String(err)}`);
                      }
                    }}
                    className="flex items-center gap-1 rounded bg-sky-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-sky-500"
                  >
                    <GitBranch size={10} /> Checkout PR
                  </button>
                  <button
                    onClick={() =>
                      invoke("open_external", {
                        target: selectedPr.url,
                        kind: "browser",
                      })
                    }
                    className="flex items-center gap-1 rounded bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-zinc-700"
                  >
                    <ExternalLink size={10} /> GitHub
                  </button>
                </div>
              )
            }
          />
        )}
      </div>
    </div>
  );
};
