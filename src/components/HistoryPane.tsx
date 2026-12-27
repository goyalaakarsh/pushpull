import React, { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Copy, CopyPlus, GitBranch, RotateCcw } from "lucide-react";
import { ContextMenu, type ContextMenuState } from "./ContextMenu";
import { DiffViewer } from "./DiffViewer";
import { InteractiveRebaseModal } from "./InteractiveRebaseModal";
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

const LANE_COLORS = [
  "#0fbf75", // emerald
  "#38bdf8", // sky
  "#a78bfa", // violet
  "#f59e0b", // amber
  "#f43f5e", // rose
  "#ec4899", // pink
  "#22d3ee", // cyan
  "#84cc16", // lime
];

// Immutable commit caches (commits never change once created -> 0ms instant switching!)
const commitDetailCache = new Map<string, CommitDetail>();
const commitFileDiffCache = new Map<string, DiffResult>();
const graphCache = new Map<string, CommitItem[]>();

interface GraphRow {
  commit: CommitItem;
  lane: number;
  color: string;
  lanesBefore: (string | null)[];
  lanesAfter: (string | null)[];
}

function buildCommitGraph(commits: CommitItem[]): { rows: GraphRow[]; maxLanes: number } {
  const lanes: (string | null)[] = [];
  let maxLanes = 1;
  const rows: GraphRow[] = [];

  for (const c of commits) {
    const lanesBefore = [...lanes];
    let lane = lanes.indexOf(c.hash);
    if (lane === -1) {
      lane = lanes.indexOf(null);
      if (lane === -1) {
        lane = lanes.length;
        lanes.push(c.hash);
      } else {
        lanes[lane] = c.hash;
      }
    }
    const color = LANE_COLORS[lane % LANE_COLORS.length];
    const parents = c.parents ?? [];

    // Replace current commit slot with first parent (or clear if root commit)
    lanes[lane] = parents[0] ?? null;

    // Place additional merge parents into lanes if not already tracked
    for (let i = 1; i < parents.length; i++) {
      const p = parents[i];
      if (!lanes.includes(p)) {
        const free = lanes.indexOf(null);
        if (free === -1) lanes.push(p);
        else lanes[free] = p;
      }
    }

    // Trim trailing empty lanes
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop();
    }
    maxLanes = Math.max(maxLanes, lanesBefore.length, lanes.length, lane + 1);
    rows.push({ commit: c, lane, color, lanesBefore, lanesAfter: [...lanes] });
  }

  return { rows, maxLanes: Math.min(maxLanes, 8) };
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
  const [allRefs, setAllRefs] = useState<boolean>(() => {
    try {
      return localStorage.getItem("pp_history_all_refs") !== "0";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("pp_history_all_refs", allRefs ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [allRefs]);
  const [graphCommits, setGraphCommits] = useState<CommitItem[]>(commits);
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileDiff, setFileDiff] = useState<DiffResult | null>(null);
  const [fullDiff, setFullDiff] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [rebaseBase, setRebaseBase] = useState<CommitItem | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const [listScrollTop, setListScrollTop] = useState(0);
  const [listHeight, setListHeight] = useState(640);

  useEffect(() => {
    const el = listScrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    setListHeight(el.clientHeight || 640);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.height > 0) setListHeight(entry.contentRect.height);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Load graph commits (`--all` toggle!) — instant cache hit + reuse repo_detail commits on HEAD!
  useEffect(() => {
    if (!allRefs && commits.length > 0) {
      setGraphCommits(commits);
      return;
    }
    const gKey = `${repoPath}::${allRefs ? 1 : 0}`;
    const cachedGraph = graphCache.get(gKey);
    if (cachedGraph) setGraphCommits(cachedGraph);
    let cancelled = false;
    invoke<CommitItem[]>("list_commits_graph", {
      path: repoPath,
      allRefs,
      limit: 120,
    })
      .then((list) => {
        if (cancelled) return;
        graphCache.set(gKey, list);
        setGraphCommits(list);
      })
      .catch(() => {
        if (!cancelled && !cachedGraph) setGraphCommits(commits);
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, allRefs, commits]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return graphCommits;
    return graphCommits.filter(
      (c) =>
        c.subject.toLowerCase().includes(q) ||
        c.author.toLowerCase().includes(q) ||
        c.short_hash.toLowerCase().includes(q) ||
        c.refs.toLowerCase().includes(q)
    );
  }, [graphCommits, filter]);

  const { rows: graphRows, maxLanes } = useMemo(() => buildCommitGraph(filtered), [filtered]);
  const laneW = 12;
  const graphWidth = Math.max(22, maxLanes * laneW + 8);
  const GRAPH_ROW_H = 44;
  const GRAPH_OVERSCAN = 10;
  const graphStart = Math.max(0, Math.floor(listScrollTop / GRAPH_ROW_H) - GRAPH_OVERSCAN);
  const graphEnd = Math.min(
    graphRows.length,
    Math.ceil((listScrollTop + listHeight) / GRAPH_ROW_H) + GRAPH_OVERSCAN
  );
  const visibleGraphRows = useMemo(
    () => graphRows.slice(graphStart, graphEnd),
    [graphRows, graphStart, graphEnd]
  );

  useEffect(() => {
    if (!selectedCommit && graphCommits.length > 0) {
      onSelectCommit(graphCommits[0]);
    }
  }, [graphCommits, selectedCommit, onSelectCommit]);

  useEffect(() => {
    if (!selectedCommit) {
      setDetail(null);
      setSelectedFile(null);
      setFileDiff(null);
      return;
    }
    setFullDiff(false);
    const dKey = `${repoPath}::${selectedCommit.hash}`;
    const cachedDetail = commitDetailCache.get(dKey);
    if (cachedDetail) {
      setDetailError(null);
      setDetail(cachedDetail);
      setSelectedFile(cachedDetail.files[0]?.path ?? null);
      return;
    }
    let cancelled = false;
    invoke<CommitDetail>("commit_detail", {
      path: repoPath,
      hash: selectedCommit.hash,
    })
      .then((d) => {
        if (cancelled) return;
        commitDetailCache.set(dKey, d);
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

  useEffect(() => {
    if (!selectedCommit || !selectedFile) {
      setFileDiff(null);
      return;
    }
    const fKey = `${repoPath}::${selectedCommit.hash}::${selectedFile}::${fullDiff ? 1 : 0}`;
    const cachedDiff = commitFileDiffCache.get(fKey);
    if (cachedDiff) {
      setDiffError(null);
      setFileDiff(cachedDiff);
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
          commitFileDiffCache.set(fKey, d);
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

  const openCommitMenu = (e: React.MouseEvent, c: CommitItem) => {
    e.preventDefault();
    setCtxMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          label: `Copy SHA (${c.short_hash})`,
          onClick: () => {
            navigator.clipboard.writeText(c.hash);
            notify(`Copied ${c.short_hash}`);
          },
        },
        {
          label: "Copy commit subject",
          onClick: () => {
            navigator.clipboard.writeText(c.subject);
            notify("Copied commit message");
          },
        },
        { divider: true, label: "" },
        {
          label: "Cherry-pick onto HEAD",
          onClick: () =>
            askConfirm({
              title: `Cherry-pick ${c.short_hash}?`,
              description: `Applies "${c.subject}" on top of the current branch.`,
              confirmLabel: "Cherry-pick",
              onConfirm: async () => {
                try {
                  notify(await invoke<string>("cherry_pick", { path: repoPath, hash: c.hash }));
                  await onRefresh();
                } catch (err) {
                  notify(String(err));
                }
              },
            }),
        },
        {
          label: "Revert commit",
          onClick: () =>
            askConfirm({
              title: `Revert ${c.short_hash}?`,
              description: `Creates a revert commit undoing "${c.subject}".`,
              confirmLabel: "Revert",
              danger: true,
              onConfirm: async () => {
                try {
                  notify(await invoke<string>("revert_commit", { path: repoPath, hash: c.hash }));
                  await onRefresh();
                } catch (err) {
                  notify(String(err));
                }
              },
            }),
        },
        { divider: true, label: "" },
        {
          label: "Soft reset HEAD here",
          onClick: () =>
            askConfirm({
              title: `Soft reset to ${c.short_hash}?`,
              description: "Moves HEAD here and keeps changes staged.",
              confirmLabel: "Soft Reset",
              onConfirm: async () => {
                try {
                  notify(
                    await invoke<string>("reset_to_ref", {
                      path: repoPath,
                      target: c.hash,
                      mode: "soft",
                    })
                  );
                  await onRefresh();
                } catch (err) {
                  notify(String(err));
                }
              },
            }),
        },
        {
          label: "Hard reset HEAD here",
          danger: true,
          onClick: () =>
            askConfirm({
              title: `Hard reset to ${c.short_hash}?`,
              description: "Moves HEAD here and DISCARDS all uncommitted changes.",
              confirmLabel: "Hard Reset",
              danger: true,
              onConfirm: async () => {
                try {
                  notify(
                    await invoke<string>("reset_to_ref", {
                      path: repoPath,
                      target: c.hash,
                      mode: "hard",
                    })
                  );
                  await onRefresh();
                } catch (err) {
                  notify(String(err));
                }
              },
            }),
        },
        { divider: true, label: "" },
        {
          label: "Interactive rebase from here…",
          onClick: () => setRebaseBase(c),
        },
      ],
    });
  };

  return (
    <div className="flex h-full min-h-0 gap-2">
      {/* Column 1: SVG Commit Graph + Commits List */}
      <div className="flex w-80 shrink-0 flex-col gap-2">
        <div className="flex items-center gap-1.5">
          <input
            value={filter}
            onChange={(e) => onFilterChange(e.target.value)}
            placeholder="Search commits, refs, hashes…"
            className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs outline-none focus:border-sky-500"
          />
          <button
            onClick={() => setAllRefs((v) => !v)}
            className={`flex shrink-0 items-center gap-1 rounded-md border px-2 py-1.5 text-[10px] font-medium transition ${
              allRefs
                ? "border-sky-500/40 bg-sky-600/20 text-sky-300"
                : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
            }`}
            title="Toggle showing all branches & tags (--all) vs current branch"
          >
            <GitBranch size={11} /> {allRefs ? "All" : "HEAD"}
          </button>
        </div>

        <div
          ref={listScrollRef}
          onScroll={(e) => setListScrollTop(e.currentTarget.scrollTop)}
          style={{ contain: "layout style" }}
          className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/40"
        >
          {graphStart > 0 && <div style={{ height: graphStart * GRAPH_ROW_H }} />}
          {visibleGraphRows.map((row) => {
            const c = row.commit;
            const active = selectedCommit?.hash === c.hash;
            const cx = row.lane * laneW + 10;
            const isMerge = (c.parents?.length ?? 0) > 1;
            const rowH = GRAPH_ROW_H;
            const cy = rowH / 2;

            return (
              <div
                key={c.hash}
                onClick={() => onSelectCommit(c)}
                onContextMenu={(e) => openCommitMenu(e, c)}
                style={{ height: rowH }}
                className={`group flex cursor-pointer items-center border-b border-zinc-800/50 pr-2 text-xs transition ${
                  active ? "bg-sky-600/20" : "hover:bg-zinc-800/50"
                }`}
              >
                {/* SVG Swimlane Graph */}
                <svg
                  width={graphWidth}
                  height={rowH}
                  className="shrink-0"
                  aria-hidden="true"
                >
                  {/* Pass-through vertical lines from previous row */}
                  {row.lanesBefore.map((h, i) => {
                    if (!h) return null;
                    const x = i * laneW + 10;
                    const col = LANE_COLORS[i % LANE_COLORS.length];
                    return (
                      <line
                        key={`in-${i}`}
                        x1={x}
                        y1={0}
                        x2={x}
                        y2={i === row.lane ? cy : rowH}
                        stroke={col}
                        strokeWidth={1.6}
                        strokeOpacity={0.7}
                      />
                    );
                  })}
                  {/* Outgoing lines to next row */}
                  {row.lanesAfter.map((h, i) => {
                    if (!h) return null;
                    const x = i * laneW + 10;
                    const col = LANE_COLORS[i % LANE_COLORS.length];
                    const isParent = (c.parents ?? []).includes(h);
                    if (isParent && i !== row.lane) {
                      return (
                        <path
                          key={`out-${i}`}
                          d={`M ${cx} ${cy} C ${cx} ${rowH * 0.72}, ${x} ${rowH * 0.45}, ${x} ${rowH}`}
                          fill="none"
                          stroke={col}
                          strokeWidth={1.6}
                          strokeOpacity={0.75}
                        />
                      );
                    }
                    if (i === row.lane) {
                      return (
                        <line
                          key={`out-${i}`}
                          x1={x}
                          y1={cy}
                          x2={x}
                          y2={rowH}
                          stroke={row.color}
                          strokeWidth={1.6}
                          strokeOpacity={0.85}
                        />
                      );
                    }
                    return null;
                  })}
                  {/* Commit dot */}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isMerge ? 4.2 : 3.2}
                    fill={isMerge ? "#0f100f" : row.color}
                    stroke={row.color}
                    strokeWidth={isMerge ? 2 : 1.2}
                  />
                </svg>

                <div className="min-w-0 flex-1 pl-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-medium text-zinc-100">{c.subject}</span>
                    <div className="flex shrink-0 gap-1 opacity-0 transition group-hover:opacity-100">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          navigator.clipboard.writeText(c.hash);
                          notify(`Copied ${c.short_hash}`);
                        }}
                        className="text-zinc-500 hover:text-zinc-200"
                        title="Copy full SHA"
                      >
                        <Copy size={11} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          askConfirm({
                            title: `Cherry-pick ${c.short_hash}?`,
                            description: `Applies "${c.subject}" on top of the current branch.`,
                            confirmLabel: "Cherry-pick",
                            onConfirm: async () => {
                              try {
                                notify(
                                  await invoke<string>("cherry_pick", {
                                    path: repoPath,
                                    hash: c.hash,
                                  })
                                );
                                await onRefresh();
                              } catch (err) {
                                notify(String(err));
                              }
                            },
                          });
                        }}
                        className="text-zinc-500 hover:text-emerald-300"
                        title="Cherry-pick commit"
                      >
                        <CopyPlus size={11} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          askConfirm({
                            title: `Revert ${c.short_hash}?`,
                            description: `"${c.subject}" will be undone with a new revert commit.`,
                            confirmLabel: "Revert",
                            danger: true,
                            onConfirm: async () => {
                              try {
                                notify(
                                  await invoke<string>("revert_commit", {
                                    path: repoPath,
                                    hash: c.hash,
                                  })
                                );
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
                  <div className="flex items-center gap-1.5 truncate text-[10px] text-zinc-500">
                    <span className="font-mono text-sky-300">{c.short_hash}</span>
                    <span className="truncate">{c.author}</span>
                    <span>·</span>
                    <span className="shrink-0">{c.rel_time}</span>
                    {c.refs && (
                      <span className="truncate rounded bg-zinc-800 px-1 text-[9px] text-emerald-300">
                        {c.refs.split(",")[0].trim()}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {graphEnd < graphRows.length && (
            <div style={{ height: (graphRows.length - graphEnd) * GRAPH_ROW_H }} />
          )}
          {graphRows.length === 0 && (
            <div className="p-6 text-center text-xs text-zinc-500">No matching commits.</div>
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
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-emerald-300">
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
          <div className="flex w-60 shrink-0 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40">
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
                      active ? "bg-sky-600/20 text-white" : "text-zinc-300 hover:bg-zinc-800/50"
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
                persistKey="pp_diff_split_history"
              />
            )}
          </div>
        </div>
      </div>

      <ContextMenu state={ctxMenu} onClose={() => setCtxMenu(null)} />
      {rebaseBase && (
        <InteractiveRebaseModal
          repoPath={repoPath}
          baseCommit={rebaseBase}
          commitsAboveBase={(() => {
            const idx = graphCommits.findIndex((x) => x.hash === rebaseBase.hash);
            return idx > 0 ? graphCommits.slice(0, idx) : [];
          })()}
          onClose={() => setRebaseBase(null)}
          onComplete={onRefresh}
          notify={notify}
        />
      )}
    </div>
  );
};
