import React, { useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Copy, GitCommitHorizontal, RotateCcw } from "lucide-react";
import { DiffViewer } from "./DiffViewer";
import type { CommitItem, ConfirmState, DiffResult } from "../types";

interface Props {
  repoPath: string;
  commits: CommitItem[];
  filter: string;
  onFilterChange: (v: string) => void;
  selectedCommit: CommitItem | null;
  onSelectCommit: (c: CommitItem) => void;
  commitDiff: DiffResult | null;
  wrap: boolean;
  onToggleWrap: () => void;
  onLoadFullDiff: () => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
  askConfirm: (c: ConfirmState) => void;
}

export const HistoryPane: React.FC<Props> = ({
  repoPath,
  commits,
  filter,
  onFilterChange,
  selectedCommit,
  onSelectCommit,
  commitDiff,
  wrap,
  onToggleWrap,
  onLoadFullDiff,
  onRefresh,
  notify,
  askConfirm,
}) => {
  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return commits;
    return commits.filter(
      (c) =>
        c.subject.toLowerCase().includes(q) ||
        c.author.toLowerCase().includes(q) ||
        c.short_hash.toLowerCase().includes(q)
    );
  }, [commits, filter]);

  return (
    <div className="flex h-full gap-3">
      <div className="flex w-96 shrink-0 flex-col gap-2">
        <input
          value={filter}
          onChange={(e) => onFilterChange(e.target.value)}
          placeholder="Search commits, authors, hashes…"
          className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs outline-none focus:border-sky-500"
        />
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/40">
          {filtered.map((c) => {
            const active = selectedCommit?.hash === c.hash;
            return (
              <div
                key={c.hash}
                onClick={() => onSelectCommit(c)}
                className={`cursor-pointer border-b border-zinc-800/60 px-3 py-2 text-xs ${
                  active ? "bg-sky-600/20" : "hover:bg-zinc-800/50"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <GitCommitHorizontal size={12} className="shrink-0 text-sky-400" />
                    <span className="truncate font-medium text-zinc-100">
                      {c.subject}
                    </span>
                  </span>
                  <div className="flex shrink-0 gap-1">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        navigator.clipboard.writeText(c.hash);
                        notify(`Copied ${c.short_hash}`);
                      }}
                      className="text-zinc-500 hover:text-zinc-200"
                      title="Copy full commit hash"
                    >
                      <Copy size={11} />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        askConfirm({
                          title: `Revert commit ${c.short_hash}?`,
                          description: `"${c.subject}" will be undone with a new revert commit.`,
                          confirmLabel: "Revert",
                          danger: true,
                          onConfirm: async () => {
                            try {
                              const msg = await invoke<string>("revert_commit", {
                                path: repoPath,
                                hash: c.hash,
                              });
                              notify(msg);
                              await onRefresh();
                            } catch (err) {
                              notify(String(err));
                            }
                          },
                        });
                      }}
                      className="text-zinc-500 hover:text-amber-300"
                      title="Revert commit"
                    >
                      <RotateCcw size={11} />
                    </button>
                  </div>
                </div>
                <div className="mt-0.5 text-[10px] text-zinc-500">
                  <span className="font-mono text-sky-300">{c.short_hash}</span> ·{" "}
                  {c.author} · {c.rel_time}
                  {c.refs ? ` · [${c.refs}]` : ""}
                </div>
              </div>
            );
          })}
          {filtered.length === 0 && (
            <div className="p-6 text-center text-xs text-zinc-500">
              No matching commits.
            </div>
          )}
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <DiffViewer
          diff={commitDiff}
          wrap={wrap}
          onToggleWrap={onToggleWrap}
          onLoadFull={onLoadFullDiff}
          title={selectedCommit ? `${selectedCommit.short_hash} — ${selectedCommit.subject}` : "Commit Diff"}
          emptyText="Select a commit to inspect its diff."
        />
      </div>
    </div>
  );
};
