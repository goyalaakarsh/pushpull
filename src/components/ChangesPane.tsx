import React from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  Code2,
  ExternalLink,
  FolderOpen,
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
  const conflicted = files.filter((f) => f.conflicted);
  const staged = files.filter((f) => f.staged && !f.conflicted);
  const unstaged = files.filter((f) => (f.unstaged || f.untracked) && !f.conflicted);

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
          if (section === "staged") onDiffModeChange("staged");
          else onDiffModeChange("working");
        }}
        className={`flex cursor-pointer items-center gap-2 border-b border-zinc-800/50 px-2.5 py-1.5 text-[11px] ${
          active ? "bg-sky-600/20" : "hover:bg-zinc-800/50"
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
          className={`w-5 shrink-0 font-mono text-[10px] font-bold ${
            section === "conflict"
              ? "text-rose-400"
              : f.untracked
              ? "text-emerald-400"
              : section === "staged"
              ? "text-sky-300"
              : "text-amber-300"
          }`}
        >
          {f.code}
        </span>
        <span
          className="min-w-0 flex-1 truncate font-mono text-zinc-200"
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
              title="Accept incoming version (theirs)"
            >
              Theirs
            </button>
          </div>
        ) : (
          section === "unstaged" && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                askConfirm({
                  title: f.untracked ? "Move untracked file to Recycle Bin?" : "Discard local changes?",
                  description: f.untracked
                    ? `"${f.path}" will be moved to the Windows Recycle Bin so you can recover it if needed.`
                    : `All unstaged changes to "${f.path}" will be permanently reverted.`,
                  confirmLabel: f.untracked ? "Move to Recycle Bin" : "Discard",
                  danger: true,
                  onConfirm: () =>
                    safeInvoke(
                      "discard_file",
                      { path: repo.path, filePath: f.path, untracked: f.untracked },
                      f.untracked ? `Moved ${f.path} to Recycle Bin` : `Discarded ${f.path}`
                    ),
                });
              }}
              className="shrink-0 text-zinc-500 hover:text-rose-400"
              title={f.untracked ? "Move to Recycle Bin" : "Discard changes"}
            >
              <Trash2 size={11} />
            </button>
          )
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
    <div className="flex h-full gap-3">
      {/* Left file list + commit box */}
      <div className="flex w-80 shrink-0 flex-col gap-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-zinc-300">
            {files.length} changed file{files.length === 1 ? "" : "s"}
          </span>
          <div className="flex gap-1">
            <button
              onClick={() => safeInvoke("stage_all", { path: repo.path })}
              className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] hover:bg-zinc-700"
            >
              Stage All
            </button>
            <button
              onClick={() => safeInvoke("unstage_all", { path: repo.path })}
              className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] hover:bg-zinc-700"
            >
              Unstage
            </button>
            {files.length > 0 && (
              <button
                onClick={() =>
                  askConfirm({
                    title: `Discard ALL changes in ${repo.name}?`,
                    description:
                      "This runs `git reset --hard HEAD` and `git clean -fd` (permanently deletes untracked files and reverts all staged & unstaged edits).",
                    confirmLabel: "Discard All",
                    danger: true,
                    onConfirm: () =>
                      safeInvoke("discard_all", { path: repo.path }, "Discarded all changes"),
                  })
                }
                className="rounded bg-rose-950/70 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-900"
                title="Discard all changes"
              >
                <Trash2 size={10} />
              </button>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/40">
          {files.length === 0 ? (
            <div className="p-6 text-center text-xs text-emerald-400">
              No local changes
            </div>
          ) : (
            <>
              {conflicted.length > 0 && (
                <>
                  <div className="border-b border-rose-500/20 bg-rose-500/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-rose-300">
                    Conflicts ({conflicted.length})
                  </div>
                  {conflicted.map((f) => renderFileRow(f, "conflict"))}
                </>
              )}
              {staged.length > 0 && (
                <>
                  <div className="border-b border-zinc-800/70 bg-zinc-900/80 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                    Staged ({staged.length})
                  </div>
                  {staged.map((f) => renderFileRow(f, "staged"))}
                </>
              )}
              {unstaged.length > 0 && (
                <>
                  <div className="border-b border-zinc-800/70 bg-zinc-900/80 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    Changes ({unstaged.length})
                  </div>
                  {unstaged.map((f) => renderFileRow(f, "unstaged"))}
                </>
              )}
            </>
          )}
        </div>

        {/* Commit Box */}
        <div className="flex flex-col gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5">
          <input
            value={commitSummary}
            onChange={(e) => onCommitSummaryChange(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                onCommit(false);
              }
            }}
            placeholder="Summary (required, Ctrl+Enter)"
            className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs outline-none focus:border-sky-500"
          />
          <textarea
            rows={2}
            value={commitDesc}
            onChange={(e) => onCommitDescChange(e.target.value)}
            placeholder="Description (optional)"
            className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs outline-none focus:border-sky-500"
          />
          <div className="flex items-center justify-between text-[10px] text-zinc-400">
            <label className="flex cursor-pointer items-center gap-1">
              <input
                type="checkbox"
                checked={commitAmend}
                onChange={(e) => onCommitAmendChange(e.target.checked)}
              />
              Amend last
            </label>
            <button
              onClick={() =>
                safeInvoke("undo_last_commit", { path: repo.path })
              }
              className="flex items-center gap-1 hover:text-zinc-100"
              title="Undo last commit (keeps changes staged; safe on initial commit)"
            >
              <Undo2 size={10} /> Undo last commit
            </button>
          </div>
          <div className="flex gap-1.5">
            <button
              disabled={!commitSummary.trim()}
              onClick={() => onCommit(false)}
              className="flex-1 truncate rounded bg-zinc-800 px-2 py-1.5 text-xs font-medium hover:bg-zinc-700 disabled:opacity-40"
            >
              {commitTargetLabel}
            </button>
            <button
              disabled={!commitSummary.trim() || !repo.remote_url || repo.is_detached}
              onClick={() => onCommit(true)}
              className="flex-1 rounded bg-sky-600 px-2 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
              title={
                commitAmend
                  ? "Commits with --amend and pushes with --force-with-lease (will confirm)"
                  : "Commit and push"
              }
            >
              {commitAmend ? "Amend & Push" : "Commit & Push"}
            </button>
          </div>
        </div>
      </div>

      {/* Right diff viewer or empty quick actions */}
      <div className="min-w-0 flex-1">
        {files.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900/30 p-8">
            <h3 className="text-lg font-semibold">No local changes</h3>
            <p className="mb-5 mt-1 text-xs text-zinc-400">
              Working tree is clean on <b>{repo.branch}</b>.
            </p>
            <div className="flex w-full max-w-md flex-col gap-2">
              <button
                onClick={() =>
                  invoke("open_external", { target: repo.path, kind: "vscode" })
                }
                className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900 px-4 py-3 text-left text-xs hover:border-sky-500/40"
              >
                <span>Open repository in Visual Studio Code</span>
                <Code2 size={14} className="text-sky-400" />
              </button>
              <button
                onClick={() =>
                  invoke("open_external", { target: repo.path, kind: "explorer" })
                }
                className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900 px-4 py-3 text-left text-xs hover:border-sky-500/40"
              >
                <span>Show repository files in Explorer</span>
                <FolderOpen size={14} className="text-sky-400" />
              </button>
              {repo.github_web_url && (
                <button
                  onClick={() =>
                    invoke("open_external", {
                      target: repo.github_web_url,
                      kind: "browser",
                    })
                  }
                  className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900 px-4 py-3 text-left text-xs hover:border-sky-500/40"
                >
                  <span>View repository on GitHub</span>
                  <ExternalLink size={14} className="text-sky-400" />
                </button>
              )}
            </div>
          </div>
        ) : (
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
        )}
      </div>
    </div>
  );
};
