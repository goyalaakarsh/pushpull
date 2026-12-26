import React, { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  Search,
  Trash2,
  Undo2,
} from "lucide-react";
import { DiffViewer } from "./DiffViewer";
import type { ConfirmState, DiffResult, LocalRepo, StatusFile } from "../types";

interface Props {
  repo: LocalRepo;
  files: StatusFile[];
  selectedFile: StatusFile | null;
  onSelectFile: (file: StatusFile) => void;
  diffMode: "staged" | "working";
  onDiffModeChange: (m: "staged" | "working") => void;
  diff: DiffResult | null;
  wrap: boolean;
  onToggleWrap: () => void;
  onLoadFullDiff: () => void;
  commitSummary: string;
  onCommitSummaryChange: (v: string) => void;
  commitDesc: string;
  onCommitDescChange: (v: string) => void;
  commitAmend: boolean;
  onCommitAmendChange: (v: boolean) => void;
  onCommit: (pushAfter: boolean) => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
  askConfirm: (c: ConfirmState) => void;
}

export const ChangesPane: React.FC<Props> = ({
  repo,
  files,
  selectedFile,
  onSelectFile,
  diffMode,
  onDiffModeChange,
  diff,
  wrap,
  onToggleWrap,
  onLoadFullDiff,
  commitSummary,
  onCommitSummaryChange,
  commitDesc,
  onCommitDescChange,
  commitAmend,
  onCommitAmendChange,
  onCommit,
  onRefresh,
  notify,
  askConfirm,
}) => {
  const [fileFilter, setFileFilter] = useState("");

  const filteredFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, fileFilter]);

  const conflicted = filteredFiles.filter((f) => f.conflicted);
  const staged = filteredFiles.filter((f) => f.staged && !f.conflicted);
  const unstaged = filteredFiles.filter((f) => (f.unstaged || f.untracked) && !f.conflicted);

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

  const renderFileRow = (f: StatusFile, section: "staged" | "unstaged" | "conflict") => {
    const active = selectedFile?.path === f.path;
    const isChecked = section === "staged";
    return (
      <div
        key={`${section}-${f.path}`}
        onClick={() => {
          onSelectFile(f);
          onDiffModeChange(section === "staged" ? "staged" : "working");
        }}
        className={`flex cursor-pointer items-center gap-2 border-b border-zinc-800/40 px-2.5 py-1.5 text-[11.5px] ${
          active ? "bg-sky-600/20 text-white" : "hover:bg-zinc-800/50"
        }`}
      >
        {section !== "conflict" ? (
          <input
            type="checkbox"
            checked={isChecked}
            onClick={(e) => e.stopPropagation()}
            onChange={() =>
              safeInvoke(isChecked ? "unstage_file" : "stage_file", {
                path: repo.path,
                filePath: f.path,
              })
            }
          />
        ) : (
          <AlertTriangle size={12} className="shrink-0 text-rose-400" />
        )}
        <span
          className="min-w-0 flex-1 truncate font-mono"
          title={f.orig_path ? `${f.orig_path} → ${f.path}` : f.path}
        >
          {f.orig_path ? `${f.orig_path} → ${f.path}` : f.path}
        </span>
        {section === "conflict" ? (
          <div className="flex shrink-0 gap-1" onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() =>
                safeInvoke(
                  "resolve_conflict",
                  { path: repo.path, filePath: f.path, strategy: "ours" },
                  `Accepted ours for ${f.path}`
                )
              }
              className="rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] text-sky-300 hover:bg-zinc-700"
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
            >
              Theirs
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className={`font-mono text-[10px] font-bold ${
                f.untracked
                  ? "text-emerald-400"
                  : section === "staged"
                  ? "text-sky-300"
                  : "text-amber-300"
              }`}
            >
              {f.code}
            </span>
            {section === "unstaged" && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  askConfirm({
                    title: f.untracked
                      ? "Move untracked file to Recycle Bin?"
                      : "Discard local changes?",
                    description: f.untracked
                      ? `"${f.path}" will be moved to the Windows Recycle Bin so you can recover it if needed.`
                      : `All unstaged changes to "${f.path}" will be permanently reverted.`,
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
                className="text-zinc-500 hover:text-rose-400"
                title={f.untracked ? "Move to Recycle Bin" : "Discard changes"}
              >
                <Trash2 size={11} />
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const canToggleStaged =
    selectedFile && selectedFile.staged && (selectedFile.unstaged || selectedFile.untracked);

  const commitTargetLabel = repo.is_detached
    ? `Commit (${repo.branch})`
    : `Commit to ${repo.branch}`;

  return (
    <div className="flex h-full min-h-0">
      {/* LEFT COLUMN (GitHub Desktop exact ergonomics) */}
      <div className="flex w-[286px] shrink-0 flex-col overflow-hidden border-r border-zinc-800 bg-zinc-900/40">
        <div className="shrink-0 border-b border-zinc-800 px-3 py-2">
          <div className="relative">
            <Search
              size={12}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
            />
            <input
              value={fileFilter}
              onChange={(e) => setFileFilter(e.target.value)}
              placeholder="Filter"
              className="w-full rounded-md border border-zinc-700 bg-zinc-950 py-1 pl-7 pr-2 text-xs outline-none focus:border-sky-500"
            />
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-400">
            <span className="font-medium">
              {files.length} changed file{files.length === 1 ? "" : "s"}
            </span>
            {files.length > 0 && (
              <div className="flex items-center gap-1">
                <button
                  onClick={() => safeInvoke("stage_all", { path: repo.path })}
                  className="rounded px-1.5 py-0.5 text-[10px] hover:bg-zinc-800 hover:text-zinc-100"
                >
                  All
                </button>
                <button
                  onClick={() => safeInvoke("unstage_all", { path: repo.path })}
                  className="rounded px-1.5 py-0.5 text-[10px] hover:bg-zinc-800 hover:text-zinc-100"
                >
                  None
                </button>
                <button
                  onClick={() =>
                    askConfirm({
                      title: `Discard ALL changes in ${repo.name}?`,
                      description:
                        "Runs `git reset --hard HEAD` and `git clean -fd`. All uncommitted work will be lost.",
                      confirmLabel: "Discard All",
                      danger: true,
                      onConfirm: () =>
                        safeInvoke("discard_all", { path: repo.path }, "Discarded all changes"),
                    })
                  }
                  className="rounded p-1 text-rose-400/80 hover:bg-rose-950 hover:text-rose-300"
                  title="Discard all changes"
                >
                  <Trash2 size={10} />
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {conflicted.length > 0 && (
            <>
              <div className="border-b border-rose-500/20 bg-rose-500/10 px-2.5 py-1 text-[9px] font-semibold uppercase tracking-wider text-rose-300">
                Conflicts ({conflicted.length})
              </div>
              {conflicted.map((f) => renderFileRow(f, "conflict"))}
            </>
          )}
          {staged.length > 0 && (
            <>
              <div className="border-b border-zinc-800/70 bg-zinc-900/90 px-2.5 py-1 text-[9px] font-semibold uppercase tracking-wider text-sky-300">
                Staged ({staged.length})
              </div>
              {staged.map((f) => renderFileRow(f, "staged"))}
            </>
          )}
          {unstaged.length > 0 && (
            <>
              <div className="border-b border-zinc-800/70 bg-zinc-900/90 px-2.5 py-1 text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                Changes ({unstaged.length})
              </div>
              {unstaged.map((f) => renderFileRow(f, "unstaged"))}
            </>
          )}
        </div>

        {/* Pinned Commit Box */}
        <div className="flex shrink-0 flex-col gap-1.5 border-t border-zinc-800 bg-zinc-900/80 px-3 py-2.5">
          <input
            value={commitSummary}
            onChange={(e) => onCommitSummaryChange(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") onCommit(false);
            }}
            placeholder="Summary (required)"
            className="rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs outline-none focus:border-sky-500"
          />
          <textarea
            rows={2}
            value={commitDesc}
            onChange={(e) => onCommitDescChange(e.target.value)}
            placeholder="Description"
            className="resize-none rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs outline-none focus:border-sky-500"
          />
          <div className="flex items-center justify-between text-[10px] text-zinc-400">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={commitAmend}
                onChange={(e) => onCommitAmendChange(e.target.checked)}
              />
              Amend last
            </label>
            <button
              onClick={() => safeInvoke("undo_last_commit", { path: repo.path })}
              className="flex items-center gap-1 hover:text-zinc-100"
              title="Undo last commit (safe on initial commit)"
            >
              <Undo2 size={10} /> Undo last
            </button>
          </div>
          <div className="flex gap-1.5">
            <button
              disabled={!commitSummary.trim()}
              onClick={() => onCommit(false)}
              className="flex-1 truncate rounded-md bg-sky-600 px-2 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:bg-zinc-800 disabled:text-zinc-500"
            >
              {commitTargetLabel}
            </button>
            <button
              disabled={!commitSummary.trim() || !repo.remote_url || repo.is_detached}
              onClick={() => onCommit(true)}
              className="shrink-0 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
              title={
                commitAmend
                  ? "Amend & force-push with lease (will confirm)"
                  : "Commit and push"
              }
            >
              {commitAmend ? "Force ↑" : "& Push"}
            </button>
          </div>
        </div>
      </div>

      {/* RIGHT MAIN CANVAS */}
      <div className="min-w-0 flex-1 bg-zinc-950">
        {files.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-10">
            <div className="w-full max-w-xl">
              <h2 className="text-3xl font-light tracking-tight text-zinc-100">
                No local changes
              </h2>
              <p className="mb-7 mt-1.5 text-xs text-zinc-400">
                There are no uncommitted changes in <b className="text-zinc-200">{repo.name}</b>{" "}
                on <b className="text-sky-300">{repo.branch}</b>. Here are quick actions for what to do next.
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
            <DiffViewer
              diff={diff}
              wrap={wrap}
              onToggleWrap={onToggleWrap}
              onLoadFull={onLoadFullDiff}
              title={selectedFile?.path}
              headerExtra={
                canToggleStaged && (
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
                )
              }
            />
          </div>
        )}
      </div>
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
    <div>
      <div className="text-[13px] font-medium text-zinc-100">{title}</div>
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
