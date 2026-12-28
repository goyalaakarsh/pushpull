import React, { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Code2,
  GitMerge,
  Loader2,
  Search,
  Sparkles,
  Trash2,
  Undo2,
} from "lucide-react";
import { Avatar } from "./Avatar";
import { ConflictResolverModal } from "./ConflictResolverModal";
import { ContextMenu, type ContextMenuState } from "./ContextMenu";
import { BinaryDiffView } from "./BinaryDiffView";
import { DiffViewer } from "./DiffViewer";
import { FileBlameModal } from "./FileBlameModal";
import { ImageDiffView } from "./ImageDiffView";
import { ResizeHandle, useResizablePanel } from "./ResizableSplit";

const isImageFile = (path?: string | null) =>
  Boolean(path && /\.(png|jpe?g|webp|gif|bmp|ico|svg|avif|tiff?)$/i.test(path));
const isRichBinaryFile = (path?: string | null) =>
  Boolean(path && /\.(pdf|docx|pptx|xlsx|odt|odp|ods)$/i.test(path));
import type { ConfirmState, DiffResult, LocalRepo, StatusFile } from "../types";

interface Props {
  repo: LocalRepo;
  activeAccount?: string | null;
  files: StatusFile[];
  selectedFile: StatusFile | null;
  onSelectFile: (file: StatusFile) => void;
  includedPaths: Set<string>;
  onToggleInclude: (path: string) => void;
  onIncludeAll: () => void;
  onExcludeAll: () => void;
  diffMode: "staged" | "working";
  onDiffModeChange: (m: "staged" | "working") => void;
  diff: DiffResult | null;
  diffLoading?: boolean;
  wrap: boolean;
  onToggleWrap: () => void;
  onLoadFullDiff: () => void;
  commitSummary: string;
  onCommitSummaryChange: (v: string) => void;
  commitDesc: string;
  onCommitDescChange: (v: string) => void;
  commitAmend: boolean;
  onCommitAmendChange: (v: boolean) => void;
  commitNoVerify?: boolean;
  onCommitNoVerifyChange?: (v: boolean) => void;
  commitSign?: boolean;
  onCommitSignChange?: (v: boolean) => void;
  onUndoLast?: () => void;
  committing?: boolean;
  committingPush?: boolean;
  onCommit: (pushAfter: boolean) => void;
  onRefresh: () => Promise<void>;
  compact?: boolean;
  notify: (msg: string) => void;
  askConfirm: (c: ConfirmState) => void;
}

const statusColor = (f: StatusFile) => {
  if (f.conflicted) return "text-rose-400";
  if (f.untracked || f.code.includes("A")) return "text-emerald-400";
  if (f.code.includes("D")) return "text-rose-400";
  if (f.code.includes("R") || f.code.includes("C")) return "text-purple-400";
  return "text-amber-300";
};

const statusLabel = (f: StatusFile) => {
  if (f.conflicted) return "U";
  if (f.untracked) return "A";
  const c = f.code.replace(/\s+/g, "");
  return c.length > 0 ? c[0] : "M";
};

export const ChangesPane: React.FC<Props> = ({
  repo,
  activeAccount = null,
  files,
  selectedFile,
  onSelectFile,
  includedPaths,
  onToggleInclude,
  onIncludeAll,
  onExcludeAll,
  diffMode,
  onDiffModeChange,
  diff,
  diffLoading = false,
  wrap,
  onToggleWrap,
  onLoadFullDiff,
  commitSummary,
  onCommitSummaryChange,
  commitDesc,
  onCommitDescChange,
  commitAmend,
  onCommitAmendChange,
  commitNoVerify = false,
  onCommitNoVerifyChange,
  commitSign = false,
  onCommitSignChange,
  onUndoLast,
  committing = false,
  committingPush = false,
  onCommit,
  onRefresh,
  compact = false,
  notify,
  askConfirm,
}) => {
  const [fileFilter, setFileFilter] = useState("");
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [blameFile, setBlameFile] = useState<string | null>(null);
  const [resolveFile, setResolveFile] = useState<string | null>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const fileListRef = useRef<HTMLDivElement>(null);
  const sidebar = useResizablePanel({
    storageKey: "pp_w_changes",
    defaultWidth: 286,
    minWidth: 190,
    maxWidth: 520,
  });

  // Sync TopBar Current Repository selector width live at 60fps with dragged sidebar
  useEffect(() => {
    document.documentElement.style.setProperty(
      "--sidebar-w",
      `${Math.max(220, sidebar.width)}px`
    );
  }, [sidebar.width]);

  const filteredFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, fileFilter]);

  const visible = filteredFiles;
  const stepFile = (delta: number) => {
    if (visible.length === 0) return;
    const idx = selectedFile
      ? visible.findIndex((f) => f.path === selectedFile.path)
      : -1;
    const nextIdx =
      idx === -1
        ? delta > 0
          ? 0
          : visible.length - 1
        : (idx + delta + visible.length) % visible.length;
    onSelectFile(visible[nextIdx]);
  };

  useEffect(() => {
    if (!selectedFile) return;
    const el = fileListRef.current?.querySelector(
      `[data-file-path="${CSS.escape(selectedFile.path)}"]`
    );
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [selectedFile?.path]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "/") {
        e.preventDefault();
        filterRef.current?.focus();
      } else if (e.key === "[" || e.key === "ArrowUp" || e.key === "k") {
        if (e.key === "ArrowUp" || e.key === "[") e.preventDefault();
        stepFile(-1);
      } else if (e.key === "]" || e.key === "ArrowDown" || e.key === "j") {
        if (e.key === "ArrowDown" || e.key === "]") e.preventDefault();
        stepFile(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const conflicted = filteredFiles.filter((f) => f.conflicted);
  const nonConflicted = filteredFiles.filter((f) => !f.conflicted);
  const allNonConflicted = files.filter((f) => !f.conflicted);
  const checkedCount = allNonConflicted.filter((f) => includedPaths.has(f.path)).length;
  const allChecked = allNonConflicted.length > 0 && checkedCount === allNonConflicted.length;
  const someChecked = checkedCount > 0 && checkedCount < allNonConflicted.length;

  const safeInvoke = async (cmd: string, args: Record<string, unknown>, okMsg?: string) => {
    try {
      const res = await invoke<string>(cmd, args);
      if (okMsg) notify(okMsg);
      else if (res && !res.startsWith("OK:")) notify(res);
      await onRefresh();
    } catch (err) {
      notify(`Error: ${String(err)}`);
    }
  };

  const canCommit =
    Boolean(commitSummary.trim()) &&
    conflicted.length === 0 &&
    (checkedCount > 0 || commitAmend);

  const commitTargetLabel = commitAmend
    ? checkedCount > 0
      ? `Amend ${checkedCount} file${checkedCount === 1 ? "" : "s"}`
      : "Amend last commit"
    : checkedCount === 0
    ? "Select files to commit"
    : `Commit ${checkedCount} file${checkedCount === 1 ? "" : "s"} to ${repo.branch}`;

  const renderFileRow = (f: StatusFile) => {
    const active = selectedFile?.path === f.path;
    const isChecked = includedPaths.has(f.path);

    return (
      <div
        key={f.path}
        data-file-path={f.path}
        onClick={() => {
          onSelectFile(f);
          onDiffModeChange(f.staged && !f.unstaged && !f.untracked ? "staged" : "working");
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          const dotIdx = f.path.lastIndexOf(".");
          const ext = dotIdx > f.path.lastIndexOf("/") ? f.path.slice(dotIdx) : "";
          const slashIdx = f.path.lastIndexOf("/");
          const folder = slashIdx > 0 ? f.path.slice(0, slashIdx) + "/" : "";
          setCtxMenu({
            x: e.clientX,
            y: e.clientY,
            items: [
              {
                label: isChecked ? "Exclude from commit" : "Include in commit",
                disabled: f.conflicted,
                onClick: () => onToggleInclude(f.path),
              },
              {
                label: "Copy relative path",
                onClick: () => {
                  navigator.clipboard.writeText(f.path);
                  notify(`Copied ${f.path}`);
                },
              },
              {
                label: "Blame & File History",
                disabled: f.untracked,
                onClick: () => setBlameFile(f.path),
              },
              {
                label: "Open in VS Code",
                onClick: () =>
                  invoke("open_external", {
                    target: `${repo.path}\\${f.path.replace(/\//g, "\\")}`,
                    kind: "vscode",
                  }),
              },
              { divider: true, label: "" },
              {
                label: `Ignore "${f.path}"`,
                onClick: () =>
                  safeInvoke("add_to_gitignore", { path: repo.path, pattern: f.path }),
              },
              ...(ext
                ? [
                    {
                      label: `Ignore all "*${ext}"`,
                      onClick: () =>
                        safeInvoke("add_to_gitignore", {
                          path: repo.path,
                          pattern: `*${ext}`,
                        }),
                    },
                  ]
                : []),
              ...(folder
                ? [
                    {
                      label: `Ignore folder "${folder}"`,
                      onClick: () =>
                        safeInvoke("add_to_gitignore", {
                          path: repo.path,
                          pattern: folder,
                        }),
                    },
                  ]
                : []),
              { divider: true, label: "" },
              {
                label: f.untracked ? "Move to Recycle Bin" : "Discard changes",
                danger: true,
                disabled: f.conflicted,
                onClick: () =>
                  askConfirm({
                    title: f.untracked
                      ? "Move untracked file to Recycle Bin?"
                      : "Discard local changes?",
                    description: f.untracked
                      ? `"${f.path}" will be moved to the Windows Recycle Bin.`
                      : `All uncommitted changes to "${f.path}" will be reverted.`,
                    confirmLabel: f.untracked ? "Move to Recycle Bin" : "Discard",
                    danger: true,
                    onConfirm: () =>
                      safeInvoke(
                        "discard_file",
                        { path: repo.path, filePath: f.path, untracked: f.untracked },
                        f.untracked
                          ? `Moved ${f.path} to Recycle Bin`
                          : `Discarded ${f.path}`
                      ),
                  }),
              },
            ],
          });
        }}
        className={`group flex cursor-pointer items-center gap-2 border-b border-zinc-800/40 px-3 ${
          compact ? "py-0.5 text-[11px]" : "py-1.5 text-[11.5px]"
        } transition ${
          active ? "bg-sky-600/20 text-white" : "hover:bg-zinc-800/50"
        }`}
      >
        {f.conflicted ? (
          <AlertTriangle size={12} className="shrink-0 text-rose-400" />
        ) : (
          <input
            type="checkbox"
            checked={isChecked}
            onClick={(e) => e.stopPropagation()}
            onChange={() => onToggleInclude(f.path)}
            className="cursor-pointer accent-sky-500"
            title={isChecked ? "Included in next commit" : "Excluded from next commit"}
          />
        )}
        <span
          className={`min-w-0 flex-1 truncate font-mono ${
            !f.conflicted && !isChecked ? "text-zinc-500" : ""
          }`}
          title={f.orig_path ? `${f.orig_path} → ${f.path}` : f.path}
        >
          {f.orig_path ? `${f.orig_path} → ${f.path}` : f.path}
        </span>

        {f.conflicted ? (
          <div className="flex shrink-0 gap-1" onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => setResolveFile(f.path)}
              className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-rose-200 hover:bg-rose-500/35"
              title="Open 3-pane visual conflict resolver"
            >
              Resolve
            </button>
            <button
              onClick={() =>
                safeInvoke(
                  "resolve_conflict",
                  { path: repo.path, filePath: f.path, strategy: "ours" },
                  `Accepted ours for ${f.path}`
                )
              }
              className="rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] text-sky-300 hover:bg-zinc-700"
              title="Accept current branch version (ours)"
            >
              Ours
            </button>
            <button
              onClick={() =>
                safeInvoke(
                  "resolve_conflict",
                  { path: repo.path, filePath: f.path, strategy: "theirs" },
                  `Accepted theirs for ${f.path}`
                )
              }
              className="rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] text-amber-300 hover:bg-zinc-700"
              title="Accept incoming branch version (theirs)"
            >
              Theirs
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className={`font-mono text-[10px] font-bold ${statusColor(f)}`}
              title={`Git status: ${f.code}`}
            >
              {statusLabel(f)}
            </span>
            {f.untracked && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  safeInvoke(
                    "add_to_gitignore",
                    { path: repo.path, pattern: f.path },
                    `Ignored ${f.path}`
                  );
                }}
                className="rounded px-1 py-0.5 text-[9px] text-zinc-500 opacity-0 transition hover:bg-zinc-800 hover:text-sky-300 group-hover:opacity-100"
                title="Add to .gitignore"
              >
                Ignore
              </button>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                askConfirm({
                  title: f.untracked
                    ? "Move untracked file to Recycle Bin?"
                    : "Discard local changes?",
                  description: f.untracked
                    ? `"${f.path}" will be moved to the Windows Recycle Bin so you can recover it if needed.`
                    : `All uncommitted changes to "${f.path}" will be permanently reverted.`,
                  confirmLabel: f.untracked ? "Move to Recycle Bin" : "Discard",
                  danger: true,
                  onConfirm: () =>
                    safeInvoke(
                      "discard_file",
                      { path: repo.path, filePath: f.path, untracked: f.untracked },
                      f.untracked
                        ? `Moved ${f.path} to Recycle Bin`
                        : `Discarded ${f.path}`
                    ),
                });
              }}
              className="text-zinc-600 opacity-0 transition hover:text-rose-400 group-hover:opacity-100"
              title={f.untracked ? "Move to Recycle Bin" : "Discard changes"}
            >
              <Trash2 size={11} />
            </button>
          </div>
        )}
      </div>
    );
  };

  const canToggleStaged =
    selectedFile && selectedFile.staged && (selectedFile.unstaged || selectedFile.untracked);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* MERGE / REBASE / CHERRY-PICK IN-PROGRESS BANNER */}
      {(repo.is_merging || repo.is_rebasing || repo.is_cherry_picking || conflicted.length > 0) && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <GitMerge size={14} className="shrink-0 text-rose-400" />
            <span>
              <b>
                {repo.is_rebasing
                  ? "Rebase"
                  : repo.is_cherry_picking
                  ? "Cherry-pick"
                  : "Merge"}{" "}
                in progress
              </b>
              {conflicted.length > 0
                ? ` — ${conflicted.length} conflicted file${conflicted.length === 1 ? "" : "s"} remaining. Resolve with Ours / Theirs or VS Code.`
                : " — All conflicts resolved! Continue or commit to finish."}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 text-[11px]">
            <button
              onClick={() => invoke("open_external", { target: repo.path, kind: "vscode" })}
              className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-zinc-200 hover:bg-zinc-800"
            >
              <Code2 size={11} /> Resolve in VS Code
            </button>
            {repo.is_rebasing && conflicted.length === 0 && (
              <button
                onClick={() => safeInvoke("continue_rebase", { path: repo.path }, "Continued rebase")}
                className="rounded bg-sky-600 px-2.5 py-1 font-medium text-white hover:bg-sky-500"
              >
                Continue Rebase
              </button>
            )}
            {repo.is_cherry_picking && conflicted.length === 0 && (
              <button
                onClick={() =>
                  safeInvoke("continue_cherry_pick", { path: repo.path }, "Continued cherry-pick")
                }
                className="rounded bg-sky-600 px-2.5 py-1 font-medium text-white hover:bg-sky-500"
              >
                Continue Cherry-pick
              </button>
            )}
            <button
              onClick={() => {
                const opLabel = repo.is_rebasing
                  ? "rebase"
                  : repo.is_cherry_picking
                  ? "cherry-pick"
                  : "merge";
                const cmd = repo.is_rebasing
                  ? "abort_rebase"
                  : repo.is_cherry_picking
                  ? "abort_cherry_pick"
                  : "abort_merge";
                askConfirm({
                  title: `Abort ${opLabel}?`,
                  description: "Restores the repository to its state before the operation started.",
                  confirmLabel: "Abort",
                  danger: true,
                  onConfirm: () => safeInvoke(cmd, { path: repo.path }, `Aborted ${opLabel}`),
                });
              }}
              className="rounded border border-rose-500/40 bg-rose-950/70 px-2.5 py-1 text-rose-200 hover:bg-rose-900"
            >
              Abort
            </button>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* LEFT COLUMN (Resizable & Collapsible) */}
        {!sidebar.collapsed && (
        <div
          className="flex shrink-0 flex-col overflow-hidden bg-zinc-900/40"
          style={{ width: sidebar.width }}
        >
          <div className="shrink-0 border-b border-zinc-800 px-3 py-2">
            <div className="relative">
              <Search
                size={12}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
              />
              <input
                ref={filterRef}
                value={fileFilter}
                onChange={(e) => setFileFilter(e.target.value)}
                placeholder="Filter files… (/)"
                aria-label="Filter changed files"
                className="w-full rounded-md border border-zinc-700 bg-zinc-950 py-1 pl-7 pr-2 text-xs outline-none focus:border-sky-500"
              />
            </div>

            <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-300">
              <label className="flex cursor-pointer items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={allChecked}
                  ref={(el) => {
                    if (el) el.indeterminate = someChecked;
                  }}
                  onChange={() => (allChecked ? onExcludeAll() : onIncludeAll())}
                  disabled={allNonConflicted.length === 0}
                  className="cursor-pointer accent-sky-500"
                />
                <span>
                  {allNonConflicted.length === 0
                    ? "0 changed files"
                    : `${checkedCount} of ${allNonConflicted.length} selected`}
                </span>
              </label>
              {files.length > 0 && (
                <button
                  onClick={() =>
                    askConfirm({
                      title: `Discard ALL changes in ${repo.name}?`,
                      description:
                        "Runs `git reset --hard HEAD` and `git clean -fd`. All uncommitted edits and untracked files will be discarded.",
                      confirmLabel: "Discard All",
                      danger: true,
                      onConfirm: () =>
                        safeInvoke("discard_all", { path: repo.path }, "Discarded all changes"),
                    })
                  }
                  className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-rose-400/90 hover:bg-rose-950 hover:text-rose-300"
                  title="Discard all uncommitted changes"
                >
                  <Trash2 size={10} /> Discard all
                </button>
              )}
            </div>
          </div>

          <div ref={fileListRef} className="min-h-0 flex-1 overflow-y-auto">
            {conflicted.length > 0 && (
              <>
                <div className="border-b border-rose-500/20 bg-rose-500/10 px-3 py-1 text-[9px] font-semibold uppercase tracking-wider text-rose-300">
                  Conflicts ({conflicted.length})
                </div>
                {conflicted.map(renderFileRow)}
              </>
            )}
            {nonConflicted.map(renderFileRow)}
            {files.length > 0 && filteredFiles.length === 0 && (
              <div className="p-4 text-center text-[11px] text-zinc-500">
                No files match &ldquo;{fileFilter}&rdquo;
              </div>
            )}
          </div>

          {/* Pinned Commit Box */}
          <div className="flex shrink-0 flex-col gap-1.5 border-t border-zinc-800 bg-zinc-900/80 px-3 py-2.5">
            <div className="flex flex-wrap gap-1">
              {["feat:", "fix:", "refactor:", "chore:", "docs:", "perf:"].map((prefix) => (
                <button
                  key={prefix}
                  onClick={() => {
                    const cleaned = commitSummary.replace(
                      /^(feat|fix|refactor|chore|docs|perf|style|test)(\([^)]*\))?:\s*/i,
                      ""
                    );
                    onCommitSummaryChange(`${prefix} ${cleaned}`);
                  }}
                  className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[9.5px] text-zinc-400 hover:bg-zinc-700 hover:text-zinc-100"
                  title={`Prefix summary with ${prefix}`}
                >
                  {prefix}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Avatar
                username={activeAccount || undefined}
                name={repo.user_name || activeAccount || undefined}
                email={repo.user_email}
                size={24}
              />
              <input
                value={commitSummary}
                onChange={(e) => onCommitSummaryChange(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && canCommit) {
                    onCommit(false);
                  }
                }}
                placeholder="Summary (required)"
                className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs outline-none focus:border-sky-500"
              />
            </div>
            <textarea
              rows={2}
              value={commitDesc}
              onChange={(e) => onCommitDescChange(e.target.value)}
              placeholder="Description"
              className="resize-none rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs outline-none focus:border-sky-500"
            />
            <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-zinc-400">
              <div className="flex items-center gap-2.5">
                <label className="flex cursor-pointer items-center gap-1">
                  <input
                    type="checkbox"
                    checked={commitAmend}
                    onChange={(e) => onCommitAmendChange(e.target.checked)}
                  />
                  Amend
                </label>
                {onCommitNoVerifyChange && (
                  <label
                    className="flex cursor-pointer items-center gap-1"
                    title="Pass --no-verify to skip Git hooks"
                  >
                    <input
                      type="checkbox"
                      checked={commitNoVerify}
                      onChange={(e) => onCommitNoVerifyChange(e.target.checked)}
                    />
                    Skip hooks
                  </label>
                )}
                {onCommitSignChange && (
                  <label
                    className="flex cursor-pointer items-center gap-1"
                    title="Sign commit with GPG/SSH (-S)"
                  >
                    <input
                      type="checkbox"
                      checked={commitSign}
                      onChange={(e) => onCommitSignChange(e.target.checked)}
                    />
                    Signed
                  </label>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  disabled={checkedCount === 0}
                  onClick={() => {
                    const picked = allNonConflicted.filter((f) => includedPaths.has(f.path));
                    if (picked.length === 0) return;
                    const names = picked.slice(0, 3).map((f) => {
                      const base = f.path.split("/").pop() ?? f.path;
                      return base.replace(/\.[^.]+$/, "");
                    });
                    const allAdded = picked.every((f) => f.untracked || f.code.includes("A"));
                    const allDocs = picked.every((f) => /\.(md|txt|rst)$/i.test(f.path));
                    const allStyle = picked.every((f) => /\.(css|scss)$/i.test(f.path));
                    const prefix = allDocs
                      ? "docs"
                      : allStyle
                      ? "style"
                      : allAdded
                      ? "feat"
                      : "chore";
                    const suffix = picked.length > 3 ? ` (+${picked.length - 3} more)` : "";
                    onCommitSummaryChange(
                      `${prefix}: update ${names.join(", ")}${suffix}`
                    );
                  }}
                  className="flex items-center gap-0.5 text-sky-400 hover:text-sky-300 disabled:opacity-35"
                  title="Generate a smart commit summary from selected files"
                >
                  <Sparkles size={10} /> Generate
                </button>
                <button
                  onClick={() =>
                    onUndoLast
                      ? onUndoLast()
                      : safeInvoke("undo_last_commit", { path: repo.path })
                  }
                  className="flex items-center gap-1 hover:text-zinc-100"
                  title="Undo last commit (guarded if already pushed)"
                >
                  <Undo2 size={10} /> Undo
                </button>
              </div>
            </div>
            <div className="flex gap-1.5">
              <button
                disabled={!canCommit || committing}
                onClick={() => onCommit(false)}
                className={`flex flex-1 items-center justify-center gap-1.5 truncate rounded-md px-2 py-1.5 text-xs font-semibold text-white transition ${
                  committing && !committingPush
                    ? "pp-shimmer-btn cursor-wait"
                    : "bg-sky-600 hover:bg-sky-500 disabled:bg-zinc-800 disabled:text-zinc-500"
                }`}
              >
                {committing && !committingPush && (
                  <Loader2 size={12} className="shrink-0 animate-spin" />
                )}
                {committing && !committingPush ? "Committing…" : commitTargetLabel}
              </button>
              <button
                disabled={!canCommit || !repo.remote_url || repo.is_detached || committing}
                onClick={() => onCommit(true)}
                className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-3 py-1.5 text-[11px] font-medium transition ${
                  committing && committingPush
                    ? "pp-shimmer-btn cursor-wait border-sky-500/40 text-sky-100"
                    : "border-zinc-700 bg-zinc-950 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
                }`}
                title={
                  commitAmend
                    ? "Amend & force-push with lease (will confirm)"
                    : "Commit selected files and push"
                }
              >
                {committing && committingPush && (
                  <Loader2 size={11} className="animate-spin" />
                )}
                {committing && committingPush
                  ? "Pushing…"
                  : commitAmend
                  ? "Force ↑"
                  : "& Push"}
              </button>
            </div>
          </div>
        </div>

        )}
        <ResizeHandle
          collapsed={sidebar.collapsed}
          onToggleCollapse={sidebar.toggleCollapsed}
          handleProps={sidebar.handleProps}
          label="changed files panel"
        />

        {/* RIGHT MAIN CANVAS */}
        <div className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-zinc-950">
          {files.length === 0 ? (
            <div className="flex min-h-full flex-col items-center justify-center p-6 lg:p-10">
              <div className="w-full max-w-xl">
                <h2 className="text-3xl font-light tracking-tight text-zinc-100">
                  No local changes
                </h2>
                <p className="mb-7 mt-1.5 text-xs text-zinc-400">
                  There are no uncommitted changes in{" "}
                  <b className="text-zinc-200">{repo.name}</b> on{" "}
                  <b className="text-sky-300">{repo.branch}</b>. Here are quick actions for
                  what to do next.
                </p>

                <div className="flex flex-col divide-y divide-zinc-800 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/50">
                  <ActionCard
                    title="Open the repository in Visual Studio Code"
                    shortcut={["Ctrl", "Shift", "A"]}
                    btnLabel="Open in VS Code"
                    onClick={() =>
                      invoke("open_external", { target: repo.path, kind: "vscode" })
                    }
                  />
                  <ActionCard
                    title="View the files of your repository in Explorer"
                    shortcut={["Ctrl", "Shift", "F"]}
                    btnLabel="Show in Explorer"
                    onClick={() =>
                      invoke("open_external", { target: repo.path, kind: "explorer" })
                    }
                  />
                  <ActionCard
                    title="Open PowerShell terminal in this repository"
                    shortcut={["Ctrl", "Shift", "T"]}
                    btnLabel="Open Terminal"
                    onClick={() =>
                      invoke("open_external", { target: repo.path, kind: "terminal" })
                    }
                  />
                  {repo.github_web_url && (
                    <ActionCard
                      title="Open the repository page on GitHub in your browser"
                      shortcut={["Ctrl", "Shift", "G"]}
                      btnLabel="View on GitHub"
                      onClick={() =>
                        invoke("open_external", {
                          target: repo.github_web_url,
                          kind: "browser",
                        })
                      }
                    />
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="h-full min-h-0 min-w-0 p-2">
              {selectedFile && isImageFile(selectedFile.path) ? (
                <ImageDiffView
                  repoPath={repo.path}
                  filePath={selectedFile.path}
                  staged={diffMode === "staged"}
                />
              ) : selectedFile && (isRichBinaryFile(selectedFile.path) || diff?.is_binary) ? (
                <BinaryDiffView
                  repoPath={repo.path}
                  filePath={selectedFile.path}
                  staged={diffMode === "staged"}
                />
              ) : (
              <DiffViewer
                diff={diff}
                loading={diffLoading}
                wrap={wrap}
                onToggleWrap={onToggleWrap}
                onLoadFull={onLoadFullDiff}
                title={selectedFile?.path}
                hunkMode={
                  selectedFile && !selectedFile.untracked && !selectedFile.conflicted
                    ? diffMode
                    : undefined
                }
                onApplyHunk={
                  selectedFile && !selectedFile.untracked && !selectedFile.conflicted
                    ? (patch, reverse) =>
                        safeInvoke("apply_hunk_patch", {
                          path: repo.path,
                          patch,
                          cached: diffMode === "staged" || !reverse,
                          reverse,
                        })
                    : undefined
                }
                headerExtra={
                  <div className="flex items-center gap-1.5">
                    {visible.length > 1 && (
                      <div className="flex overflow-hidden rounded border border-zinc-700 bg-zinc-900 text-[10px]">
                        <button
                          onClick={() => stepFile(-1)}
                          aria-label="Previous changed file"
                          title="Previous file ([)"
                          className="px-1.5 py-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                        >
                          <ChevronLeft size={12} />
                        </button>
                        <button
                          onClick={() => stepFile(1)}
                          aria-label="Next changed file"
                          title="Next file (])"
                          className="border-l border-zinc-700 px-1.5 py-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                        >
                          <ChevronRight size={12} />
                        </button>
                      </div>
                    )}
                    {selectedFile && !selectedFile.untracked && (
                      <button
                        onClick={() => setBlameFile(selectedFile.path)}
                        className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-700 hover:text-white"
                        title="Open Blame & File History"
                      >
                        Blame
                      </button>
                    )}
                    {canToggleStaged && (
                      <div className="flex overflow-hidden rounded border border-zinc-700 text-[10px]">
                        <button
                          onClick={() => onDiffModeChange("staged")}
                          className={`px-2 py-0.5 ${
                            diffMode === "staged"
                              ? "bg-sky-600 text-white"
                              : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          Staged
                        </button>
                        <button
                          onClick={() => onDiffModeChange("working")}
                          className={`px-2 py-0.5 ${
                            diffMode === "working"
                              ? "bg-sky-600 text-white"
                              : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          Working
                        </button>
                      </div>
                    )}
                  </div>
                }
              />
              )}
            </div>
          )}
        </div>
      </div>
      <ContextMenu state={ctxMenu} onClose={() => setCtxMenu(null)} />
      <FileBlameModal
        open={Boolean(blameFile)}
        onClose={() => setBlameFile(null)}
        repoPath={repo.path}
        filePath={blameFile}
      />
      {resolveFile && (
        <ConflictResolverModal
          repoPath={repo.path}
          filePath={resolveFile}
          onClose={() => setResolveFile(null)}
          onResolved={onRefresh}
          notify={notify}
        />
      )}
    </div>
  );
};

const ActionCard: React.FC<{
  title: string;
  shortcut: string[];
  btnLabel: string;
  onClick: () => void;
}> = ({ title, shortcut, btnLabel, onClick }) => (
  <div className="flex items-center justify-between gap-4 px-5 py-4">
    <div className="min-w-0 flex-1">
      <div className="truncate text-[13px] font-medium text-zinc-100">{title}</div>
      <div className="mt-1 flex items-center gap-1 text-[11px] text-zinc-500">
        Shortcut:
        {shortcut.map((k) => (
          <kbd
            key={k}
            className="rounded border border-zinc-700 bg-zinc-950 px-1.5 py-[1px] font-mono text-[10px] text-zinc-300"
          >
            {k}
          </kbd>
        ))}
      </div>
    </div>
    <button
      onClick={onClick}
      className="shrink-0 rounded-md border border-zinc-700 bg-zinc-950 px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-sky-500/50 hover:bg-zinc-800"
    >
      {btnLabel}
    </button>
  </div>
);
