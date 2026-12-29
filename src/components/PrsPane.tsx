import React, { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  Loader2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Send,
  XCircle,
} from "lucide-react";
import { Avatar } from "./Avatar";
import { DiffViewer } from "./DiffViewer";
import { NewPrModal } from "./NewPrModal";
import { ResizeHandle, useResizablePanel } from "./ResizableSplit";
import type { DiffResult, GhAccount, LocalRepo, PullRequestItem } from "../types";

interface PrCommentItem {
  author: string;
  body: string;
  created_at: string;
}

interface PrDetail {
  number: number;
  title: string;
  body: string;
  state: string;
  is_draft: boolean;
  base_ref: string;
  head_ref: string;
  author: string;
  url: string;
  mergeable: string;
  created_at: string;
  updated_at: string;
  additions: number;
  deletions: number;
  changed_files: number;
  labels: string[];
  comments: PrCommentItem[];
}

interface PrCheckItem {
  name: string;
  state: string;
  conclusion: string;
  link: string;
}

interface PrFileChunk {
  path: string;
  text: string;
  additions: number;
  deletions: number;
  isBinary: boolean;
}

function splitPrDiffByFile(diff: DiffResult | null): PrFileChunk[] {
  if (!diff || !diff.text.trim()) return [];
  const raw = diff.text;
  const parts = raw.split(/(?=^diff --git )/m).filter((p) => p.trim().length > 0);
  if (parts.length === 0) return [];
  return parts.map((chunk, idx) => {
    const firstLine = chunk.split("\n", 1)[0] ?? "";
    const match = firstLine.match(/^diff --git a\/(.+?) b\/(.+)$/);
    const path = match ? match[2] : `file-${idx + 1}`;
    let additions = 0;
    let deletions = 0;
    let isBinary = false;
    for (const l of chunk.split("\n")) {
      if (l.startsWith("+") && !l.startsWith("+++")) additions++;
      else if (l.startsWith("-") && !l.startsWith("---")) deletions++;
      else if (l.startsWith("Binary files ") || l.includes("GIT binary patch")) isBinary = true;
    }
    return { path, text: chunk, additions, deletions, isBinary };
  });
}

interface Props {
  repo: LocalRepo;
  account?: string | null;
  accounts?: GhAccount[];
  branches?: string[];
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
  compact?: boolean;
  notify: (msg: string) => void;
}

export const PrsPane: React.FC<Props> = ({
  repo,
  account,
  accounts = [],
  branches = [],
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
  compact = false,
  notify,
}) => {
  const [stateFilter, setStateFilter] = useState<"ALL" | "OPEN" | "MERGED" | "CLOSED">("ALL");
  const [search, setSearch] = useState("");
  const [fileFilter, setFileFilter] = useState("");
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [showFullCombined, setShowFullCombined] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [prTab, setPrTab] = useState<"files" | "overview">("files");
  const [mergeMethod, setMergeMethod] = useState<"squash" | "merge" | "rebase">("squash");
  const [busyPrAction, setBusyPrAction] = useState<
    "checkout" | "merge" | "close" | "reopen" | "ready" | "edit" | "comment" | null
  >(null);

  // Full PR detail, CI checks, edit mode & comments
  const [prDetail, setPrDetail] = useState<PrDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [checks, setChecks] = useState<PrCheckItem[]>([]);
  const [loadingChecks, setLoadingChecks] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [commentText, setCommentText] = useState("");

  const searchRef = useRef<HTMLInputElement>(null);
  const prListRef = useRef<HTMLDivElement>(null);
  const prFileListRef = useRef<HTMLDivElement>(null);

  const listSplit = useResizablePanel({
    storageKey: "pp_w_prs_list",
    defaultWidth: 310,
    minWidth: 220,
    maxWidth: 480,
  });
  const filesSplit = useResizablePanel({
    storageKey: "pp_w_prs_files",
    defaultWidth: 240,
    minWidth: 160,
    maxWidth: 440,
  });

  const visiblePrs = prs.filter((pr) => {
    if (stateFilter !== "ALL" && pr.state !== stateFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      pr.title.toLowerCase().includes(q) ||
      String(pr.number).includes(q) ||
      pr.author.toLowerCase().includes(q) ||
      pr.head_ref.toLowerCase().includes(q)
    );
  });

  const prFiles = useMemo(() => splitPrDiffByFile(prDiff), [prDiff]);
  const visibleFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    if (!q) return prFiles;
    return prFiles.filter((f) => f.path.toLowerCase().includes(q));
  }, [prFiles, fileFilter]);

  useEffect(() => {
    if (prFiles.length > 0 && (!selectedFile || !prFiles.some((f) => f.path === selectedFile))) {
      setSelectedFile(prFiles[0].path);
      setShowFullCombined(false);
    } else if (prFiles.length === 0) {
      setSelectedFile(null);
    }
  }, [prFiles, selectedFile]);

  const loadDetailAndChecks = (prNum: number) => {
    setLoadingDetail(true);
    invoke<PrDetail>("pr_detail", {
      path: repo.path,
      number: prNum,
      account: account ?? null,
    })
      .then((d) => {
        setPrDetail(d);
        setEditTitle(d.title);
        setEditBody(d.body);
      })
      .catch(() => setPrDetail(null))
      .finally(() => setLoadingDetail(false));

    setLoadingChecks(true);
    invoke<PrCheckItem[]>("pr_checks", {
      path: repo.path,
      number: prNum,
      account: account ?? null,
    })
      .then((list) => setChecks(list))
      .catch(() => setChecks([]))
      .finally(() => setLoadingChecks(false));
  };

  useEffect(() => {
    setEditing(false);
    setCommentText("");
    setPrDetail(null);
    setChecks([]);
    if (!selectedPr) return;
    loadDetailAndChecks(selectedPr.number);
  }, [repo.path, selectedPr?.number, account]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeFileChunk = useMemo(
    () => prFiles.find((f) => f.path === selectedFile) ?? null,
    [prFiles, selectedFile]
  );

  const displayedDiff: DiffResult | null = useMemo(() => {
    if (showFullCombined || !activeFileChunk) return prDiff;
    return {
      text: activeFileChunk.text,
      truncated: false,
      total_lines: activeFileChunk.text.split("\n").length,
      additions: activeFileChunk.additions,
      deletions: activeFileChunk.deletions,
      is_binary: activeFileChunk.isBinary,
    };
  }, [showFullCombined, activeFileChunk, prDiff]);

  useEffect(() => {
    if (!selectedPr) return;
    const el = prListRef.current?.querySelector(`[data-pr-num="${selectedPr.number}"]`);
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [selectedPr?.number]);

  useEffect(() => {
    if (!selectedFile) return;
    const el = prFileListRef.current?.querySelector(
      `[data-pr-file="${CSS.escape(selectedFile)}"]`
    );
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [selectedFile]);

  const stepFile = (delta: number) => {
    if (visibleFiles.length === 0) return;
    const idx = visibleFiles.findIndex((f) => f.path === selectedFile);
    const nextIdx =
      idx === -1 ? 0 : (idx + delta + visibleFiles.length) % visibleFiles.length;
    setSelectedFile(visibleFiles[nextIdx].path);
    setShowFullCombined(false);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "ArrowDown" || e.key === "j") {
        if (visiblePrs.length === 0) return;
        e.preventDefault();
        const idx = selectedPr ? visiblePrs.findIndex((p) => p.number === selectedPr.number) : -1;
        onSelectPr(visiblePrs[(idx + 1) % visiblePrs.length]);
      } else if (e.key === "ArrowUp" || e.key === "k") {
        if (visiblePrs.length === 0) return;
        e.preventDefault();
        const idx = selectedPr ? visiblePrs.findIndex((p) => p.number === selectedPr.number) : 0;
        onSelectPr(visiblePrs[(idx <= 0 ? visiblePrs.length : idx) - 1]);
      } else if (e.key === "[") {
        e.preventDefault();
        stepFile(-1);
      } else if (e.key === "]") {
        e.preventDefault();
        stepFile(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const displayTitle = prDetail?.title ?? selectedPr?.title ?? "";
  const displayState = prDetail?.state ?? selectedPr?.state ?? "";
  const stateCls =
    displayState === "OPEN"
      ? prDetail?.is_draft
        ? "bg-zinc-700/60 text-zinc-200"
        : "bg-emerald-500/15 text-emerald-300"
      : displayState === "MERGED"
      ? "bg-purple-500/15 text-purple-300"
      : "bg-rose-500/15 text-rose-300";

  const checksPassed = checks.filter(
    (c) => c.conclusion === "SUCCESS" || c.state === "SUCCESS"
  ).length;
  const checksFailed = checks.filter(
    (c) =>
      c.conclusion === "FAILURE" ||
      c.conclusion === "ERROR" ||
      c.state === "FAILURE"
  ).length;

  return (
    <div className="flex h-full min-h-0">
      {/* Panel 1: PR List */}
      {!listSplit.collapsed && (
        <div className="flex shrink-0 flex-col gap-2 pr-1.5" style={{ width: listSplit.width }}>
          <div className="flex items-center justify-between gap-1.5">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <GitPullRequest size={14} className="text-sky-400" /> Pull Requests ({visiblePrs.length})
            </h3>
            <div className="flex items-center gap-1">
              <button
                onClick={() => void onRefresh()}
                className="rounded-md border border-zinc-800 bg-zinc-900 p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                title="Refresh pull requests"
                aria-label="Refresh pull requests"
              >
                <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
              </button>
              {!repo.is_detached && (
                <button
                  onClick={() => setShowCreate(true)}
                  className="rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-500"
                >
                  + New PR
                </button>
              )}
            </div>
          </div>

          <input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search PRs… (/)"
            aria-label="Search pull requests"
            className="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-[11.5px] outline-none focus:border-sky-500"
          />
          <div className="flex gap-1">
            {(["ALL", "OPEN", "MERGED", "CLOSED"] as const).map((st) => (
              <button
                key={st}
                onClick={() => setStateFilter(st)}
                aria-pressed={stateFilter === st}
                className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                  stateFilter === st
                    ? "bg-sky-600 text-white"
                    : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div
            ref={prListRef}
            className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/40"
          >
            {loading ? (
              <div className="p-6 text-center text-xs text-zinc-500">Loading PRs…</div>
            ) : error ? (
              <div className="p-4 text-xs text-rose-300">{error}</div>
            ) : visiblePrs.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500">
                {search.trim() || stateFilter !== "ALL"
                  ? "No matching pull requests found."
                  : "No pull requests yet."}
              </div>
            ) : (
              visiblePrs.map((pr) => {
                const active = selectedPr?.number === pr.number;
                const sCls =
                  pr.state === "OPEN"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : pr.state === "MERGED"
                    ? "bg-purple-500/15 text-purple-300"
                    : "bg-zinc-800 text-zinc-400";
                return (
                  <div
                    key={pr.number}
                    data-pr-num={pr.number}
                    onClick={() => onSelectPr(pr)}
                    className={`cursor-pointer border-b border-zinc-800/60 px-3 text-xs ${
                      compact ? "py-1.5" : "py-2.5"
                    } ${active ? "bg-sky-600/20" : "hover:bg-zinc-800/50"}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-zinc-100">
                        #{pr.number} {pr.title}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${sCls}`}
                      >
                        {pr.state}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[10px] text-zinc-500">
                      <span className="flex min-w-0 items-center gap-1.5 truncate">
                        <Avatar username={pr.author} name={pr.author} size={15} />
                        <span className="truncate">
                          {pr.author} · {pr.head_ref} · {pr.updated_at.slice(0, 10)}
                        </span>
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
      <ResizeHandle
        collapsed={listSplit.collapsed}
        onToggleCollapse={listSplit.toggleCollapsed}
        handleProps={listSplit.handleProps}
        label="pull requests panel"
      />

      {/* Right Dedicated PR Workspace */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 pl-2">
        {!selectedPr ? (
          <div className="flex h-full items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-500">
            Select a pull request to view its conversation, checks, and changed files.
          </div>
        ) : (
          <>
            {/* Spacious Dedicated PR Header Banner (Zero crowding!) */}
            <div className="shrink-0 rounded-lg border border-zinc-800 bg-zinc-900/60 px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-zinc-500">#{selectedPr.number}</span>
                    <h2 className="break-words text-sm font-semibold text-zinc-100">
                      {displayTitle}
                    </h2>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold uppercase ${stateCls}`}
                    >
                      {prDetail?.is_draft ? "Draft" : displayState}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                    <Avatar username={selectedPr.author} name={selectedPr.author} size={16} />
                    <span className="font-medium text-zinc-200">{selectedPr.author}</span>
                    <span>wants to merge</span>
                    <code className="rounded bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                      {prDetail?.head_ref ?? selectedPr.head_ref}
                    </code>
                    {prDetail?.base_ref && (
                      <>
                        <span>→</span>
                        <code className="rounded bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                          {prDetail.base_ref}
                        </code>
                      </>
                    )}
                    {prDetail && (
                      <span className="flex items-center gap-1.5 font-mono text-[10.5px]">
                        <span className="text-emerald-400">+{prDetail.additions}</span>
                        <span className="text-rose-400">-{prDetail.deletions}</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Clean Action Row */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    disabled={busyPrAction !== null}
                    onClick={async () => {
                      setBusyPrAction("checkout");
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
                      } finally {
                        setBusyPrAction(null);
                      }
                    }}
                    className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium text-white transition ${
                      busyPrAction === "checkout"
                        ? "pp-shimmer-btn cursor-wait"
                        : "bg-sky-600 hover:bg-sky-500 disabled:opacity-50"
                    }`}
                  >
                    {busyPrAction === "checkout" ? (
                      <Loader2 size={11} className="animate-spin" />
                    ) : (
                      <GitBranch size={11} />
                    )}
                    {busyPrAction === "checkout" ? "Checking out…" : "Checkout"}
                  </button>

                  {displayState === "OPEN" && (
                    <>
                      <button
                        onClick={() => {
                          setPrTab("overview");
                          setEditing((v) => !v);
                          if (prDetail) {
                            setEditTitle(prDetail.title);
                            setEditBody(prDetail.body);
                          }
                        }}
                        className="flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
                      >
                        <Edit3 size={11} /> Edit
                      </button>

                      {prDetail?.is_draft && (
                        <button
                          disabled={busyPrAction !== null}
                          onClick={async () => {
                            setBusyPrAction("ready");
                            try {
                              notify(
                                await invoke<string>("ready_pr", {
                                  path: repo.path,
                                  number: selectedPr.number,
                                  account: account ?? null,
                                })
                              );
                              loadDetailAndChecks(selectedPr.number);
                            } catch (err) {
                              notify(`Ready failed: ${String(err)}`);
                            } finally {
                              setBusyPrAction(null);
                            }
                          }}
                          className="rounded-md border border-sky-500/40 bg-sky-600/20 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-600/30 disabled:opacity-50"
                        >
                          Mark Ready
                        </button>
                      )}

                      <div className="flex overflow-hidden rounded-md border border-emerald-500/40">
                        <select
                          aria-label="Merge method"
                          value={mergeMethod}
                          onChange={(e) =>
                            setMergeMethod(e.target.value as "squash" | "merge" | "rebase")
                          }
                          className="bg-zinc-950 px-1.5 py-1 text-[10.5px] text-zinc-200 outline-none"
                        >
                          <option value="squash">Squash</option>
                          <option value="merge">Merge</option>
                          <option value="rebase">Rebase</option>
                        </select>
                        <button
                          disabled={busyPrAction !== null}
                          onClick={async () => {
                            setBusyPrAction("merge");
                            try {
                              notify(
                                await invoke<string>("merge_pr", {
                                  path: repo.path,
                                  number: selectedPr.number,
                                  method: mergeMethod,
                                  account: account ?? null,
                                })
                              );
                              await onRefresh();
                              loadDetailAndChecks(selectedPr.number);
                            } catch (err) {
                              notify(`Merge failed: ${String(err)}`);
                            } finally {
                              setBusyPrAction(null);
                            }
                          }}
                          className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white transition ${
                            busyPrAction === "merge"
                              ? "pp-shimmer-btn cursor-wait"
                              : "bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50"
                          }`}
                        >
                          {busyPrAction === "merge" && (
                            <Loader2 size={11} className="animate-spin" />
                          )}
                          {busyPrAction === "merge" ? "Merging…" : "Merge PR"}
                        </button>
                      </div>

                      <button
                        disabled={busyPrAction !== null}
                        onClick={async () => {
                          setBusyPrAction("close");
                          try {
                            notify(
                              await invoke<string>("close_pr", {
                                path: repo.path,
                                number: selectedPr.number,
                                comment: null,
                                account: account ?? null,
                              })
                            );
                            await onRefresh();
                            loadDetailAndChecks(selectedPr.number);
                          } catch (err) {
                            notify(`Close failed: ${String(err)}`);
                          } finally {
                            setBusyPrAction(null);
                          }
                        }}
                        className="rounded-md border border-rose-500/40 bg-rose-950/50 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-900/60 disabled:opacity-50"
                      >
                        {busyPrAction === "close" ? "Closing…" : "Close PR"}
                      </button>
                    </>
                  )}

                  {displayState === "CLOSED" && (
                    <button
                      disabled={busyPrAction !== null}
                      onClick={async () => {
                        setBusyPrAction("reopen");
                        try {
                          notify(
                            await invoke<string>("reopen_pr", {
                              path: repo.path,
                              number: selectedPr.number,
                              account: account ?? null,
                            })
                          );
                          await onRefresh();
                          loadDetailAndChecks(selectedPr.number);
                        } catch (err) {
                          notify(`Reopen failed: ${String(err)}`);
                        } finally {
                          setBusyPrAction(null);
                        }
                      }}
                      className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-600/20 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-600/30 disabled:opacity-50"
                    >
                      <RotateCcw size={11} /> Reopen
                    </button>
                  )}

                  <button
                    onClick={() =>
                      invoke("open_external", {
                        target: selectedPr.url,
                        kind: "browser",
                      })
                    }
                    className="flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
                  >
                    <ExternalLink size={11} /> GitHub
                  </button>
                </div>
              </div>

              {/* Sub-tabs: Overview | Files Changed */}
              <div className="mt-3 flex items-center gap-2 border-t border-zinc-800/80 pt-2 text-[11px]">
                <button
                  onClick={() => setPrTab("overview")}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                    prTab === "overview"
                      ? "bg-sky-600/20 text-sky-300"
                      : "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200"
                  }`}
                >
                  <MessageSquare size={12} /> Overview
                  {prDetail && prDetail.comments.length > 0 && (
                    <span className="rounded bg-zinc-800 px-1.5 text-[9.5px] text-zinc-300">
                      {prDetail.comments.length}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => setPrTab("files")}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                    prTab === "files"
                      ? "bg-sky-600/20 text-sky-300"
                      : "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200"
                  }`}
                >
                  Files Changed
                  <span className="rounded bg-zinc-800 px-1.5 text-[9.5px] text-zinc-300">
                    {prFiles.length}
                  </span>
                </button>
                {checks.length > 0 && (
                  <span className="ml-auto flex items-center gap-2 text-[10.5px]">
                    <span className="text-emerald-400">{checksPassed} passed</span>
                    {checksFailed > 0 && (
                      <span className="text-rose-400">{checksFailed} failed</span>
                    )}
                  </span>
                )}
              </div>
            </div>

            {/* Tab Content */}
            {prTab === "overview" ? (
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
                {editing ? (
                  <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-4 space-y-2.5">
                    <h3 className="text-xs font-semibold text-zinc-200">Edit Pull Request</h3>
                    <input
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="PR Title"
                      className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs outline-none focus:border-sky-500"
                    />
                    <textarea
                      rows={6}
                      value={editBody}
                      onChange={(e) => setEditBody(e.target.value)}
                      placeholder="PR Description (Markdown supported)"
                      className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-[11.5px] outline-none focus:border-sky-500"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => setEditing(false)}
                        className="rounded-md border border-zinc-700 bg-zinc-950 px-3 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
                      >
                        Cancel
                      </button>
                      <button
                        disabled={!editTitle.trim() || busyPrAction === "edit"}
                        onClick={async () => {
                          setBusyPrAction("edit");
                          try {
                            notify(
                              await invoke<string>("edit_pr", {
                                path: repo.path,
                                number: selectedPr.number,
                                title: editTitle,
                                body: editBody,
                                account: account ?? null,
                              })
                            );
                            setEditing(false);
                            loadDetailAndChecks(selectedPr.number);
                            await onRefresh();
                          } catch (err) {
                            notify(`Update failed: ${String(err)}`);
                          } finally {
                            setBusyPrAction(null);
                          }
                        }}
                        className="rounded-md bg-sky-600 px-3 py-1 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                      >
                        {busyPrAction === "edit" ? "Saving…" : "Save Changes"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
                    <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                      Description
                    </h3>
                    {loadingDetail ? (
                      <div className="text-xs text-zinc-500">Loading PR details…</div>
                    ) : prDetail?.body?.trim() ? (
                      <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-zinc-200">
                        {prDetail.body}
                      </pre>
                    ) : (
                      <div className="text-xs italic text-zinc-500">No description provided.</div>
                    )}
                    {prDetail && prDetail.labels.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {prDetail.labels.map((l) => (
                          <span
                            key={l}
                            className="rounded-full border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[10px] text-zinc-300"
                          >
                            {l}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* CI Checks */}
                <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
                  <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                    CI Checks ({checks.length})
                  </h3>
                  {loadingChecks ? (
                    <div className="text-xs text-zinc-500">Checking GitHub Actions…</div>
                  ) : checks.length === 0 ? (
                    <div className="text-xs text-zinc-500">No CI checks reported for this PR.</div>
                  ) : (
                    <div className="divide-y divide-zinc-800/70">
                      {checks.map((c) => {
                        const ok = c.conclusion === "SUCCESS" || c.state === "SUCCESS";
                        const fail =
                          c.conclusion === "FAILURE" ||
                          c.conclusion === "ERROR" ||
                          c.state === "FAILURE";
                        return (
                          <div
                            key={c.name}
                            className="flex items-center justify-between gap-2 py-1.5 text-xs"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              {ok ? (
                                <CheckCircle2 size={13} className="shrink-0 text-emerald-400" />
                              ) : fail ? (
                                <XCircle size={13} className="shrink-0 text-rose-400" />
                              ) : (
                                <Clock size={13} className="shrink-0 text-amber-400" />
                              )}
                              <span className="truncate text-zinc-200">{c.name}</span>
                            </div>
                            <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                              {c.conclusion || c.state}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Conversation Comments + Post Comment */}
                <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4 space-y-3">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                    Conversation ({prDetail?.comments.length ?? 0})
                  </h3>
                  {prDetail && prDetail.comments.length > 0 ? (
                    <div className="space-y-2.5">
                      {prDetail.comments.map((cm, i) => (
                        <div
                          key={`${cm.author}-${i}`}
                          className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3"
                        >
                          <div className="mb-1.5 flex items-center gap-2 text-[11px]">
                            <Avatar username={cm.author} name={cm.author} size={16} />
                            <span className="font-semibold text-zinc-200">{cm.author}</span>
                            <span className="text-zinc-500">
                              {cm.created_at.slice(0, 10)}
                            </span>
                          </div>
                          <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-zinc-300">
                            {cm.body}
                          </pre>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-xs text-zinc-500">No comments yet.</div>
                  )}

                  <div className="flex flex-col gap-2 border-t border-zinc-800/80 pt-3">
                    <textarea
                      rows={2}
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                      placeholder="Write a comment on this PR…"
                      className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs outline-none focus:border-sky-500"
                    />
                    <div className="flex justify-end">
                      <button
                        disabled={!commentText.trim() || busyPrAction === "comment"}
                        onClick={async () => {
                          setBusyPrAction("comment");
                          try {
                            notify(
                              await invoke<string>("comment_pr", {
                                path: repo.path,
                                number: selectedPr.number,
                                body: commentText,
                                account: account ?? null,
                              })
                            );
                            setCommentText("");
                            loadDetailAndChecks(selectedPr.number);
                          } catch (err) {
                            notify(`Comment failed: ${String(err)}`);
                          } finally {
                            setBusyPrAction(null);
                          }
                        }}
                        className="flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-sky-500 disabled:opacity-40"
                      >
                        <Send size={11} /> {busyPrAction === "comment" ? "Posting…" : "Post Comment"}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* Files Changed 2-panel split with UNCLUTTERED DiffViewer header! */
              <div className="flex min-h-0 flex-1">
                {!filesSplit.collapsed && (
                  <div
                    className="flex shrink-0 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40"
                    style={{ width: filesSplit.width }}
                  >
                    <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 px-2.5 py-1.5 text-[11px] font-medium text-zinc-300">
                      <span>
                        {prFiles.length} file{prFiles.length === 1 ? "" : "s"}
                      </span>
                      <div className="flex items-center gap-1">
                        {prDiff?.truncated && (
                          <button
                            onClick={onLoadFullDiff}
                            className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] text-amber-300 hover:bg-amber-500/30"
                          >
                            Load all
                          </button>
                        )}
                        {visibleFiles.length > 1 && (
                          <>
                            <button
                              onClick={() => stepFile(-1)}
                              aria-label="Previous PR file"
                              title="Previous file ([)"
                              className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                            >
                              <ChevronLeft size={12} />
                            </button>
                            <button
                              onClick={() => stepFile(1)}
                              aria-label="Next PR file"
                              title="Next file (])"
                              className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                            >
                              <ChevronRight size={12} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {prFiles.length > 5 && (
                      <div className="shrink-0 border-b border-zinc-800 px-2 py-1.5">
                        <input
                          value={fileFilter}
                          onChange={(e) => setFileFilter(e.target.value)}
                          placeholder="Filter PR files…"
                          aria-label="Filter PR changed files"
                          className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] outline-none focus:border-sky-500"
                        />
                      </div>
                    )}
                    <div ref={prFileListRef} className="min-h-0 flex-1 overflow-y-auto">
                      {loadingDiff ? (
                        <div className="p-4 text-center text-[11px] text-zinc-500">
                          Loading files…
                        </div>
                      ) : visibleFiles.length === 0 ? (
                        <div className="p-4 text-center text-[11px] text-zinc-500">
                          No file diffs parsed.
                        </div>
                      ) : (
                        visibleFiles.map((f) => {
                          const active = !showFullCombined && selectedFile === f.path;
                          return (
                            <button
                              key={f.path}
                              data-pr-file={f.path}
                              onClick={() => {
                                setSelectedFile(f.path);
                                setShowFullCombined(false);
                              }}
                              className={`flex w-full items-center justify-between gap-2 border-b border-zinc-800/40 px-2.5 text-left transition ${
                                compact ? "py-0.5 text-[10.5px]" : "py-1.5 text-[11px]"
                              } ${
                                active
                                  ? "bg-sky-600/20 text-white"
                                  : "text-zinc-300 hover:bg-zinc-800/50"
                              }`}
                              title={f.path}
                            >
                              <span className="min-w-0 flex-1 truncate font-mono">{f.path}</span>
                              <span className="flex shrink-0 items-center gap-1 font-mono text-[9.5px]">
                                {f.isBinary ? (
                                  <span className="text-zinc-500">bin</span>
                                ) : (
                                  <>
                                    {f.additions > 0 && (
                                      <span className="text-emerald-400">+{f.additions}</span>
                                    )}
                                    {f.deletions > 0 && (
                                      <span className="text-rose-400">-{f.deletions}</span>
                                    )}
                                  </>
                                )}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
                <ResizeHandle
                  collapsed={filesSplit.collapsed}
                  onToggleCollapse={filesSplit.toggleCollapsed}
                  handleProps={filesSplit.handleProps}
                  label="PR files panel"
                />
                <div className="min-w-0 flex-1 pl-2">
                  {loadingDiff ? (
                    <div className="flex h-full items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-500">
                      Loading PR diff…
                    </div>
                  ) : (
                    <DiffViewer
                      diff={displayedDiff}
                      wrap={wrap}
                      onToggleWrap={onToggleWrap}
                      onLoadFull={onLoadFullDiff}
                      title={
                        showFullCombined || !activeFileChunk
                          ? `PR #${selectedPr.number} — Full Diff`
                          : activeFileChunk.path
                      }
                      emptyText="No diff output available for this PR."
                      headerExtra={
                        prFiles.length > 1 ? (
                          <button
                            onClick={() => setShowFullCombined((v) => !v)}
                            className={`rounded px-2 py-0.5 text-[10px] ${
                              showFullCombined
                                ? "bg-sky-600/30 text-sky-200"
                                : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                            }`}
                          >
                            {showFullCombined ? "Single File" : "Full PR Diff"}
                          </button>
                        ) : undefined
                      }
                    />
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <NewPrModal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        repo={repo}
        branches={branches.length > 0 ? branches : [repo.branch]}
        accounts={accounts}
        defaultAccount={account}
        onCreated={onRefresh}
        notify={notify}
      />
    </div>
  );
};
