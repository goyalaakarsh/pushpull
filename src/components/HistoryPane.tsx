import React, { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Copy, CopyPlus, GitCommitHorizontal, RotateCcw } from "lucide-react";
import { DiffViewer } from "./DiffViewer";
import type { CommitDetail, CommitItem, ConfirmState, DiffResult } from "../types";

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

const fileStatusColor = (s: string) => {
  if (s === "A") return "text-emerald-400";
  if (s === "D") return "text-rose-400";
  if (s === "R" || s === "C") return "text-purple-400";
  return "text-amber-300";
};

export const HistoryPane: React.FC<Props> = ({
  repoPath,
  commits,
  filter,
  onFilterChange,
  selectedCommit,
  onSelectCommit,
  wrap,
  onToggleWrap,
  onRefresh,
  notify,
  askConfirm,
}) => {
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileDiff, setFileDiff] = useState<DiffResult | null>(null);
  const [fullDiff, setFullDiff] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);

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

  // Auto-select first commit on load
  useEffect(() => {
    if (!selectedCommit && commits.length > 0) {
      onSelectCommit(commits[0]);
    }
  }, [commits, selectedCommit, onSelectCommit]);

  // Load commit metadata & changed files list (fast, supports merge commits!)
  useEffect(() => {
    if (!selectedCommit) {
      setDetail(null);
      setSelectedFile(null);
      setFileDiff(null);
      return;
    }
    let cancelled = false;
    setFullDiff(false);
    invoke<CommitDetail>("commit_detail", {
      path: repoPath,
      hash: selectedCommit.hash,
    })
      .then((d) => {
        if (cancelled) return;
        setDetailError(null);
        setDetail(d);
        setSelectedFile(d.files[0]?.path ?? null);
      })
      .catch((err) => {
        if (!cancelled) {
          setDetail(null);
          setSelectedFile(null);
          setDetailError(String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, selectedCommit?.hash]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load per-file diff for the selected commit file
  useEffect(() => {
    if (!selectedCommit || !selectedFile) {
      setFileDiff(null);
      return;
    }
    let cancelled = false;
    invoke<DiffResult>("commit_file_diff", {
      path: repoPath,
      hash: selectedCommit.hash,
      filePath: selectedFile,
      full: fullDiff,
    })
      .then((d) => {
        if (!cancelled) {
          setDiffError(null);
          setFileDiff(d);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setFileDiff(null);
          setDiffError(String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, selectedCommit?.hash, selectedFile, fullDiff]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex h-full min-h-0 gap-2">
      {/* Column 1: Commits List */}
      <div className="flex w-72 shrink-0 flex-col gap-2">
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
                className={`cursor-pointer border-b border-zinc-800/60 px-3 py-2 text-xs transition ${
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
                          title: `Cherry-pick commit ${c.short_hash}?`,
                          description: `Applies "${c.subject}" on top of the current branch.`,
                          confirmLabel: "Cherry-pick",
                          onConfirm: async () => {
                            try {
                              const msg = await invoke<string>("cherry_pick", {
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
                      className="text-zinc-500 hover:text-emerald-300"
                      title="Cherry-pick commit onto current branch"
                    >
                      <CopyPlus size={11} />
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
                <div className="mt-0.5 truncate text-[10px] text-zinc-500">
                  <span className="font-mono text-sky-300">{c.short_hash}</span> ·{" "}
                  {c.author} · {c.rel_time}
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

      {/* Column 2 + 3: Commit Header over (Changed Files | Per-File Diff) */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        {selectedCommit && (
          <div className="shrink-0 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3.5 py-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold text-zinc-100">
                  {selectedCommit.subject}
                </h3>
                {detail?.body && (
                  <pre className="mt-1 max-h-16 overflow-y-auto whitespace-pre-wrap font-mono text-[10.5px] leading-4 text-zinc-400">
                    {detail.body}
                  </pre>
                )}
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                  <span className="font-medium text-zinc-200">{selectedCommit.author}</span>
                  <span>·</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(selectedCommit.hash);
                      notify(`Copied ${selectedCommit.short_hash}`);
                    }}
                    className="font-mono text-sky-300 hover:underline"
                    title="Copy full commit SHA"
                  >
                    {selectedCommit.short_hash}
                  </button>
                  <span>·</span>
                  <span>{selectedCommit.rel_time}</span>
                  {selectedCommit.refs && (
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-sky-300">
                      {selectedCommit.refs}
                    </span>
                  )}
                </div>
              </div>
              {detail && (
                <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                  <span className="text-emerald-400">+{detail.additions}</span>
                  <span className="text-rose-400">-{detail.deletions}</span>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="flex min-h-0 flex-1 gap-2">
          {/* Column 2: Changed files in this commit */}
          <div className="flex w-64 shrink-0 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40">
            <div className="shrink-0 border-b border-zinc-800 px-3 py-1.5 text-[11px] font-medium text-zinc-300">
              {detail?.files.length ?? 0} changed file
              {(detail?.files.length ?? 0) === 1 ? "" : "s"}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {detailError && (
                <div className="m-2 rounded border border-rose-500/30 bg-rose-500/10 p-2 text-[10.5px] text-rose-300">
                  {detailError}
                </div>
              )}
              {(detail?.files ?? []).map((f) => {
                const active = selectedFile === f.path;
                return (
                  <button
                    key={f.path}
                    onClick={() => {
                      setSelectedFile(f.path);
                      setFullDiff(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 border-b border-zinc-800/40 px-2.5 py-1.5 text-left text-[11px] transition ${
                      active ? "bg-sky-600/20 text-white" : "hover:bg-zinc-800/50 text-zinc-300"
                    }`}
                    title={f.path}
                  >
                    <span className="min-w-0 flex-1 truncate font-mono">{f.path}</span>
                    <span
                      className={`shrink-0 font-mono text-[10px] font-bold ${fileStatusColor(
                        f.status
                      )}`}
                    >
                      {f.status}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Column 3: Per-file DiffViewer with Split/Unified toggle */}
          <div className="min-w-0 flex-1">
            {diffError ? (
              <div className="flex h-full items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
                {diffError}
              </div>
            ) : (
              <DiffViewer
                diff={fileDiff}
                wrap={wrap}
                onToggleWrap={onToggleWrap}
                onLoadFull={() => setFullDiff(true)}
                title={selectedFile ?? "Commit Diff"}
                emptyText="Select a commit and file to inspect its diff."
                defaultSplit={true}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
