import React, { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  CopyPlus,
  GitBranch,
  PanelLeft,
  PanelRight,
  RotateCcw,
} from "lucide-react";
import { Avatar } from "./Avatar";
import { ContextMenu, type ContextMenuState } from "./ContextMenu";
import { DiffViewer } from "./DiffViewer";
import { InteractiveRebaseModal } from "./InteractiveRebaseModal";
import { ResizeHandle, useResizablePanel } from "./ResizableSplit";
import type { CommitDetail, CommitItem, ConfirmState, DiffResult } from "../types";

interface Props {
  repoPath: string;
  activeAccount?: string | null;
  repoUserEmail?: string | null;
  accountEmails?: Record<string, string>;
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
  onOpenCompare?: () => void;
  dirtyCount?: number;
  stagedCount?: number;
  aheadCount?: number;
  onJumpToChanges?: () => void;
  compact?: boolean;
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
  activeAccount = null,
  repoUserEmail = null,
  accountEmails,
  commits,
  filter,
  onFilterChange,
  selectedCommit,
  onSelectCommit,
  wrap,
  onToggleWrap,
  onRefresh,
  onOpenCompare,
  dirtyCount = 0,
  stagedCount = 0,
  aheadCount = 0,
  onJumpToChanges,
  compact = false,
  notify,
  askConfirm,
}) => {
  const [showGraph, setShowGraph] = useState<boolean>(() => {
    try {
      return localStorage.getItem("pp_graph_show") !== "0";
    } catch {
      return true;
    }
  });
  const [graphPos, setGraphPos] = useState<"left" | "right">(() => {
    try {
      return localStorage.getItem("pp_graph_pos") === "left" ? "left" : "right";
    } catch {
      return "right";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("pp_graph_show", showGraph ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [showGraph]);
  useEffect(() => {
    try {
      localStorage.setItem("pp_graph_pos", graphPos);
    } catch {
      /* ignore */
    }
  }, [graphPos]);

  const commitsSplit = useResizablePanel({
    storageKey: "pp_w_history_commits",
    defaultWidth: 330,
    minWidth: 220,
    maxWidth: 600,
  });
  const filesSplit = useResizablePanel({
    storageKey: "pp_w_history_files",
    defaultWidth: 240,
    minWidth: 160,
    maxWidth: 460,
  });
  const filterRef = useRef<HTMLInputElement>(null);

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
  const [diffLoading, setDiffLoading] = useState(false);
  const [fullDiff, setFullDiff] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [rebaseBase, setRebaseBase] = useState<CommitItem | null>(null);
  const [bodyExpanded, setBodyExpanded] = useState(false);
  const [bisectActive, setBisectActive] = useState(false);
  const [bisectOpen, setBisectOpen] = useState(false);
  const [bisectGood, setBisectGood] = useState("");
  const [bisectMsg, setBisectMsg] = useState<string | null>(null);
  const [dragSrc, setDragSrc] = useState<CommitItem | null>(null);
  const [dragOverHash, setDragOverHash] = useState<string | null>(null);

  useEffect(() => {
    invoke<boolean>("bisect_status", { path: repoPath })
      .then((active) => {
        setBisectActive(active);
        if (active) setBisectOpen(true);
      })
      .catch(() => {});
  }, [repoPath]);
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

  // Identify unpushed commits on current branch (walks from HEAD following first-parent up to aheadCount)
  const unpushedHashes = useMemo(() => {
    const set = new Set<string>();
    if (aheadCount <= 0 || graphCommits.length === 0) return set;
    const byHash = new Map(graphCommits.map((c) => [c.hash, c]));
    let cur: CommitItem | undefined =
      graphCommits.find((c) => c.refs.includes("HEAD")) ?? graphCommits[0];
    let steps = 0;
    while (cur && steps < aheadCount) {
      if (cur.refs.includes("origin/") && steps > 0) break;
      set.add(cur.hash);
      steps++;
      const nextParent: string | undefined = cur.parents?.[0];
      cur = nextParent ? byHash.get(nextParent) : undefined;
    }
    return set;
  }, [graphCommits, aheadCount]);

  const { rows: graphRows, maxLanes } = useMemo(() => buildCommitGraph(filtered), [filtered]);
  const laneW = 12;
  const graphWidth = Math.max(22, maxLanes * laneW + 8);
  const GRAPH_ROW_H = compact ? 36 : 44;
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
    setDetail(null);
    setSelectedFile(null);
    setFileDiff(null);
    setDetailError(null);
    setDiffError(null);
    setBodyExpanded(false);
    setFullDiff(false);
  }, [repoPath]);

  // Keyboard navigation for commits (Up/Down/j/k), changed files ([/]), and search (/)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        el?.isContentEditable ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      ) {
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        filterRef.current?.focus();
      } else if (e.key === "ArrowDown" || e.key === "j") {
        if (filtered.length === 0) return;
        e.preventDefault();
        const idx = selectedCommit ? filtered.findIndex((c) => c.hash === selectedCommit.hash) : -1;
        onSelectCommit(filtered[(idx + 1) % filtered.length]);
      } else if (e.key === "ArrowUp" || e.key === "k") {
        if (filtered.length === 0) return;
        e.preventDefault();
        const idx = selectedCommit ? filtered.findIndex((c) => c.hash === selectedCommit.hash) : 0;
        onSelectCommit(filtered[(idx <= 0 ? filtered.length : idx) - 1]);
      } else if (e.key === "[" || e.key === "]") {
        const fs = detail?.files ?? [];
        if (fs.length === 0) return;
        e.preventDefault();
        const idx = fs.findIndex((x) => x.path === selectedFile);
        const next = e.key === "]" ? (idx + 1) % fs.length : (idx <= 0 ? fs.length : idx) - 1;
        setSelectedFile(fs[next].path);
        setFullDiff(false);
    setBodyExpanded(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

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
    setBodyExpanded(false);
    const dKey = `${repoPath}::${selectedCommit.hash}`;
    const cachedDetail = commitDetailCache.get(dKey);
    if (cachedDetail) {
      setDetailError(null);
      setDetail(cachedDetail);
      setSelectedFile(cachedDetail.files[0]?.path ?? null);
      // Warm file diff cache in background for instant switching
      for (const f of cachedDetail.files.slice(0, 24)) {
        const fk = `${repoPath}::${selectedCommit.hash}::${f.path}::0`;
        if (!commitFileDiffCache.has(fk)) {
          invoke<DiffResult>("commit_file_diff", {
            path: repoPath,
            hash: selectedCommit.hash,
            filePath: f.path,
            full: false,
          })
            .then((fd) => commitFileDiffCache.set(fk, fd))
            .catch(() => {});
        }
      }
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
        // Prefetch up to 24 changed file diffs in parallel for 0ms switching
        for (const f of d.files.slice(0, 24)) {
          const fk = `${repoPath}::${selectedCommit.hash}::${f.path}::0`;
          if (!commitFileDiffCache.has(fk)) {
            invoke<DiffResult>("commit_file_diff", {
              path: repoPath,
              hash: selectedCommit.hash,
              filePath: f.path,
              full: false,
            })
              .then((fd) => commitFileDiffCache.set(fk, fd))
              .catch(() => {});
          }
        }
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
      setDiffLoading(false);
      return;
    }
    const fKey = `${repoPath}::${selectedCommit.hash}::${selectedFile}::${fullDiff ? 1 : 0}`;
    const cachedDiff = commitFileDiffCache.get(fKey);
    if (cachedDiff) {
      setDiffError(null);
      setFileDiff(cachedDiff);
      setDiffLoading(false);
      return;
    }
    let cancelled = false;
    setDiffLoading(true);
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
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, selectedCommit?.hash, selectedFile, fullDiff]); // eslint-disable-line react-hooks/exhaustive-deps

  const resolveCommitUsername = (c: CommitItem): string | undefined => {
    const em = (c.email ?? "").trim().toLowerCase();
    if (em && accountEmails) {
      for (const [acct, cfgEmail] of Object.entries(accountEmails)) {
        if (cfgEmail.trim().toLowerCase() === em) return acct;
      }
    }
    if (em && repoUserEmail && em === repoUserEmail.trim().toLowerCase() && activeAccount) {
      return activeAccount;
    }
    return undefined;
  };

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
    <div className="flex h-full min-h-0">
      {/* Column 1: Commits List + Toggleable/Positionable SVG Graph (Resizable & Collapsible) */}
      {!commitsSplit.collapsed && (
      <div
        className="flex shrink-0 flex-col gap-2 pr-1"
        style={{ width: commitsSplit.width }}
      >
        {onOpenCompare && (
          <div className="flex items-center gap-1">
            <button
              onClick={onOpenCompare}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900/70 px-2.5 py-1.5 text-left text-[11px] text-zinc-400 transition hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100"
            >
              <GitBranch size={12} className="shrink-0 text-sky-400" />
              <span className="truncate">Compare to branch…</span>
            </button>
            <button
              onClick={() => setBisectOpen((v) => !v)}
              aria-pressed={bisectOpen || bisectActive}
              className={`shrink-0 rounded-md border px-2 py-1.5 text-[10.5px] font-medium transition ${
                bisectActive
                  ? "border-amber-500/50 bg-amber-500/20 text-amber-300"
                  : bisectOpen
                  ? "border-sky-500/40 bg-sky-600/20 text-sky-300"
                  : "border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              }`}
              title="Interactive Git bisect to find regression commit"
            >
              Bisect
            </button>
          </div>
        )}
        {bisectOpen && (
          <div className="space-y-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-[10.5px]">
            {!bisectActive ? (
              <div className="flex items-center gap-1.5">
                <input
                  value={bisectGood}
                  onChange={(e) => setBisectGood(e.target.value)}
                  placeholder="Known good ref/SHA…"
                  className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-[10.5px] outline-none focus:border-amber-500"
                />
                <button
                  disabled={!bisectGood.trim()}
                  onClick={async () => {
                    try {
                      const msg = await invoke<string>("bisect_start", {
                        path: repoPath,
                        bad: "HEAD",
                        good: bisectGood.trim(),
                      });
                      setBisectActive(true);
                      setBisectMsg(msg);
                      await onRefresh();
                    } catch (err) {
                      notify(`Bisect start failed: ${String(err)}`);
                    }
                  }}
                  className="shrink-0 rounded bg-amber-600 px-2 py-1 font-medium text-white hover:bg-amber-500 disabled:opacity-40"
                >
                  Start
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1">
                <button
                  onClick={async () => {
                    try {
                      setBisectMsg(
                        await invoke<string>("bisect_mark", { path: repoPath, verdict: "good" })
                      );
                      await onRefresh();
                    } catch (err) {
                      notify(String(err));
                    }
                  }}
                  className="rounded bg-emerald-600/25 px-2 py-0.5 font-medium text-emerald-300 hover:bg-emerald-600/40"
                >
                  Good
                </button>
                <button
                  onClick={async () => {
                    try {
                      setBisectMsg(
                        await invoke<string>("bisect_mark", { path: repoPath, verdict: "bad" })
                      );
                      await onRefresh();
                    } catch (err) {
                      notify(String(err));
                    }
                  }}
                  className="rounded bg-rose-600/25 px-2 py-0.5 font-medium text-rose-300 hover:bg-rose-600/40"
                >
                  Bad
                </button>
                <button
                  onClick={async () => {
                    try {
                      setBisectMsg(
                        await invoke<string>("bisect_mark", { path: repoPath, verdict: "skip" })
                      );
                      await onRefresh();
                    } catch (err) {
                      notify(String(err));
                    }
                  }}
                  className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-300 hover:bg-zinc-700"
                >
                  Skip
                </button>
                <button
                  onClick={async () => {
                    try {
                      await invoke<string>("bisect_reset", { path: repoPath });
                      setBisectActive(false);
                      setBisectMsg(null);
                      setBisectOpen(false);
                      notify("Bisect reset");
                      await onRefresh();
                    } catch (err) {
                      notify(String(err));
                    }
                  }}
                  className="ml-auto rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-zinc-300 hover:bg-zinc-800"
                >
                  Reset
                </button>
              </div>
            )}
            {bisectMsg && (
              <div className="max-h-16 overflow-y-auto whitespace-pre-wrap font-mono text-[10px] text-amber-200/90">
                {bisectMsg}
              </div>
            )}
          </div>
        )}
        <div className="flex items-center gap-1">
          <input
            ref={filterRef}
            value={filter}
            onChange={(e) => onFilterChange(e.target.value)}
            placeholder="Search commits… (/)"
            aria-label="Search commits"
            className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-xs outline-none focus:border-sky-500"
          />
          <button
            onClick={() => setAllRefs((v) => !v)}
            className={`flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-1.5 text-[10px] font-medium transition ${
              allRefs
                ? "border-sky-500/40 bg-sky-600/20 text-sky-300"
                : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
            }`}
            aria-pressed={allRefs}
            title="Toggle showing all branches & tags (--all) vs current branch"
          >
            <GitBranch size={11} /> {allRefs ? "All" : "HEAD"}
          </button>
          <button
            onClick={() => setShowGraph((v) => !v)}
            className={`shrink-0 rounded-md border px-1.5 py-1.5 text-[10px] font-medium transition ${
              showGraph
                ? "border-emerald-500/40 bg-emerald-600/15 text-emerald-300"
                : "border-zinc-700 bg-zinc-900 text-zinc-500 hover:text-zinc-200"
            }`}
            aria-pressed={showGraph}
            aria-label={showGraph ? "Hide commit graph" : "Show commit graph"}
            title={showGraph ? "Hide commit graph" : "Show commit graph"}
          >
            Graph
          </button>
          {showGraph && (
            <button
              onClick={() => setGraphPos((p) => (p === "right" ? "left" : "right"))}
              className="shrink-0 rounded-md border border-zinc-700 bg-zinc-900 p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
              aria-label={`Move commit graph to ${graphPos === "right" ? "left" : "right"} side`}
              title={`Commit graph on ${graphPos} — click to move ${graphPos === "right" ? "left" : "right"}`}
            >
              {graphPos === "right" ? <PanelRight size={12} /> : <PanelLeft size={12} />}
            </button>
          )}
        </div>

        <div
          ref={listScrollRef}
          onScroll={(e) => setListScrollTop(e.currentTarget.scrollTop)}
          style={{ contain: "layout style" }}
          className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/40"
        >
          {dirtyCount > 0 && onJumpToChanges && (
            <button
              onClick={onJumpToChanges}
              className="flex w-full items-center gap-2 border-b border-zinc-800 bg-sky-600/10 px-3 py-2 text-left text-xs transition hover:bg-sky-600/20"
            >
              <span className="rounded bg-sky-600 px-1.5 py-0.5 font-mono text-[9px] font-bold text-white">
                WIP
              </span>
              <span className="min-w-0 flex-1 truncate font-medium text-zinc-100">
                Working directory
              </span>
              <span className="shrink-0 text-[10px] text-amber-300">
                {dirtyCount} changed
                {stagedCount > 0 ? ` (${stagedCount} staged)` : ""}
              </span>
            </button>
          )}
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
                draggable
                onDragStart={(e) => {
                  setDragSrc(c);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", c.hash);
                }}
                onDragOver={(e) => {
                  if (dragSrc && dragSrc.hash !== c.hash) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dragOverHash !== c.hash) setDragOverHash(c.hash);
                  }
                }}
                onDragLeave={() => {
                  if (dragOverHash === c.hash) setDragOverHash(null);
                }}
                onDragEnd={() => {
                  setDragSrc(null);
                  setDragOverHash(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const src = dragSrc;
                  setDragSrc(null);
                  setDragOverHash(null);
                  if (!src || src.hash === c.hash) return;
                  const rawRef = src.refs
                    .split(",")[0]
                    ?.replace(/^HEAD\s*->\s*/, "")
                    .trim();
                  const srcRef =
                    rawRef && !rawRef.startsWith("tag:") && !rawRef.includes("->")
                      ? rawRef
                      : "";
                  setCtxMenu({
                    x: e.clientX,
                    y: e.clientY,
                    items: [
                      {
                        label: `Cherry-pick ${src.short_hash} ("${src.subject.slice(0, 28)}")`,
                        onClick: () =>
                          askConfirm({
                            title: `Cherry-pick ${src.short_hash}?`,
                            description: `Applies "${src.subject}" onto the current branch.`,
                            confirmLabel: "Cherry-pick",
                            onConfirm: async () => {
                              try {
                                notify(
                                  await invoke<string>("cherry_pick", {
                                    path: repoPath,
                                    hash: src.hash,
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
                        label: `Rebase current branch onto ${c.short_hash}`,
                        onClick: () => setRebaseBase(c),
                      },
                      ...(srcRef
                        ? [
                            {
                              label: `Merge "${srcRef}" into current branch`,
                              onClick: () =>
                                askConfirm({
                                  title: `Merge "${srcRef}" into current branch?`,
                                  description: `Runs git merge on "${srcRef}".`,
                                  confirmLabel: "Merge",
                                  onConfirm: async () => {
                                    try {
                                      notify(
                                        await invoke<string>("merge_branch", {
                                          path: repoPath,
                                          branch: srcRef,
                                        })
                                      );
                                      await onRefresh();
                                    } catch (err) {
                                      notify(String(err));
                                    }
                                  },
                                }),
                            },
                          ]
                        : []),
                      { divider: true, label: "" },
                      {
                        label: `Reset current branch to ${c.short_hash} (soft)`,
                        danger: true,
                        onClick: () =>
                          askConfirm({
                            title: `Soft reset HEAD to ${c.short_hash}?`,
                            description: `Moves HEAD to "${c.subject}" while keeping all changes staged.`,
                            confirmLabel: "Soft Reset",
                            danger: true,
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
                    ],
                  });
                }}
                onClick={() => onSelectCommit(c)}
                onContextMenu={(e) => openCommitMenu(e, c)}
                style={{ height: rowH }}
                className={`group flex cursor-pointer items-center border-b border-zinc-800/50 text-xs transition ${
                  unpushedHashes.has(c.hash) ? "border-l-2 border-l-sky-400" : ""
                } ${
                  graphPos === "right" ? "flex-row-reverse pl-2" : "pr-2"
                } ${
                  dragOverHash === c.hash
                    ? "bg-sky-600/30 ring-1 ring-inset ring-sky-400"
                    : active
                    ? "bg-sky-600/20"
                    : "hover:bg-zinc-800/50"
                }`}
              >
                {/* SVG Swimlane Graph (optional, left or right — mirrored on right!) */}
                {showGraph && (
                <svg
                  width={graphWidth}
                  height={rowH}
                  className="shrink-0"
                  style={graphPos === "right" ? { transform: "scaleX(-1)" } : undefined}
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
                )}

                <div className={`min-w-0 flex-1 ${showGraph ? "px-1.5" : "px-2.5"}`}>
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-medium text-zinc-100">{c.subject}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      {unpushedHashes.has(c.hash) && (
                        <span
                          className="rounded-full bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold leading-none text-sky-300 ring-1 ring-sky-500/35"
                          title="Unpushed local commit — click Push origin to send to GitHub"
                        >
                          ↑
                        </span>
                      )}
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
                  </div>
                  <div className="flex items-center gap-1.5 truncate text-[10px] text-zinc-500">
                    <Avatar
                      username={resolveCommitUsername(c)}
                      email={c.email}
                      name={c.author}
                      size={15}
                    />
                    <span className="truncate">{c.author}</span>
                    <span>·</span>
                    <span className="font-mono text-sky-300">{c.short_hash}</span>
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
      )}
      <ResizeHandle
        collapsed={commitsSplit.collapsed}
        onToggleCollapse={commitsSplit.toggleCollapsed}
        handleProps={commitsSplit.handleProps}
        label="commits panel"
      />

      {/* Column 2 + 3: Commit Header over (Changed Files | Per-File Diff) */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 pl-2">
        {selectedCommit && (
          <div className="shrink-0 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3.5 py-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="break-words text-sm font-semibold leading-snug text-zinc-100">
                  {selectedCommit.subject}
                </h3>
                {detail?.body && (() => {
                  const isLong = detail.body.length > 180 || detail.body.split("\n").length > 3;
                  return (
                    <div className="mt-1.5">
                      <pre
                        className={`overflow-y-auto whitespace-pre-wrap break-words font-mono text-[10.5px] leading-4 text-zinc-400 ${
                          bodyExpanded ? "max-h-56" : "max-h-14 overflow-hidden"
                        }`}
                      >
                        {detail.body}
                      </pre>
                      {isLong && (
                        <button
                          onClick={() => setBodyExpanded((v) => !v)}
                          className="mt-1 text-[10.5px] font-medium text-sky-400 hover:text-sky-300 hover:underline"
                        >
                          {bodyExpanded ? "Show less" : "Show full description"}
                        </button>
                      )}
                    </div>
                  );
                })()}
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                  <Avatar
                    username={resolveCommitUsername(selectedCommit)}
                    email={selectedCommit.email}
                    name={selectedCommit.author}
                    size={18}
                  />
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
                  <button
                    onClick={() => {
                      const msg = detail?.body
                        ? `${selectedCommit.subject}\n\n${detail.body}`
                        : selectedCommit.subject;
                      navigator.clipboard.writeText(msg);
                      notify("Copied full commit message");
                    }}
                    className="ml-1 inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800 hover:text-white"
                    title="Copy full commit title & description"
                  >
                    <Copy size={9} /> Copy msg
                  </button>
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

        <div className="flex min-h-0 flex-1">
          {!filesSplit.collapsed && (
          <div
            className="flex shrink-0 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40"
            style={{ width: filesSplit.width }}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 px-3 py-1.5 text-[11px] font-medium text-zinc-300">
              <span>
                {detail?.files.length ?? 0} changed file
                {(detail?.files.length ?? 0) === 1 ? "" : "s"}
              </span>
              {(detail?.files.length ?? 0) > 1 && (
                <div className="flex items-center gap-0.5">
                  <button
                    onClick={() => {
                      const fs = detail?.files ?? [];
                      if (fs.length === 0) return;
                      const idx = fs.findIndex((x) => x.path === selectedFile);
                      setSelectedFile(fs[(idx <= 0 ? fs.length : idx) - 1].path);
                      setFullDiff(false);
    setBodyExpanded(false);
                    }}
                    aria-label="Previous commit file"
                    title="Previous file ([)"
                    className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                  >
                    <ChevronLeft size={12} />
                  </button>
                  <button
                    onClick={() => {
                      const fs = detail?.files ?? [];
                      if (fs.length === 0) return;
                      const idx = fs.findIndex((x) => x.path === selectedFile);
                      setSelectedFile(fs[(idx + 1) % fs.length].path);
                      setFullDiff(false);
    setBodyExpanded(false);
                    }}
                    aria-label="Next commit file"
                    title="Next file (])"
                    className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                  >
                    <ChevronRight size={12} />
                  </button>
                </div>
              )}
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
    setBodyExpanded(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 border-b border-zinc-800/40 px-2.5 text-left transition ${
                      compact ? "py-0.5 text-[10.5px]" : "py-1.5 text-[11px]"
                    } ${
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
          )}
          <ResizeHandle
            collapsed={filesSplit.collapsed}
            onToggleCollapse={filesSplit.toggleCollapsed}
            handleProps={filesSplit.handleProps}
            label="commit files panel"
          />

          <div className="min-w-0 flex-1 pl-2">
            {diffError ? (
              <div className="flex h-full items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
                {diffError}
              </div>
            ) : (
              <DiffViewer
                diff={fileDiff}
                loading={diffLoading}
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
