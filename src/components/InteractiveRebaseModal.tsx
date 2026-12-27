import React, { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowDown, ArrowUp, GitCommitHorizontal, Play, X } from "lucide-react";
import type { CommitItem } from "../types";

interface Props {
  repoPath: string;
  baseCommit: CommitItem;
  commitsAboveBase: CommitItem[];
  onClose: () => void;
  onComplete: () => Promise<void>;
  notify: (msg: string) => void;
}

type RebaseAction = "pick" | "reword" | "squash" | "fixup" | "drop";

interface PlanItem {
  hash: string;
  short_hash: string;
  action: RebaseAction;
  message: string;
}

const ACTION_COLORS: Record<RebaseAction, string> = {
  pick: "text-emerald-300 border-emerald-500/40 bg-emerald-500/10",
  reword: "text-sky-300 border-sky-500/40 bg-sky-500/10",
  squash: "text-amber-300 border-amber-500/40 bg-amber-500/10",
  fixup: "text-purple-300 border-purple-500/40 bg-purple-500/10",
  drop: "text-rose-300 border-rose-500/40 bg-rose-500/10",
};

export const InteractiveRebaseModal: React.FC<Props> = ({
  repoPath,
  baseCommit,
  commitsAboveBase,
  onClose,
  onComplete,
  notify,
}) => {
  // Oldest commit first for git rebase todo order
  const [plan, setPlan] = useState<PlanItem[]>(() =>
    [...commitsAboveBase].reverse().map((c) => ({
      hash: c.hash,
      short_hash: c.short_hash,
      action: "pick",
      message: c.subject,
    }))
  );
  const [busy, setBusy] = useState(false);

  const move = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= plan.length) return;
    setPlan((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const update = (idx: number, patch: Partial<PlanItem>) => {
    setPlan((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const runRebase = async () => {
    setBusy(true);
    try {
      const msg = await invoke<string>("interactive_rebase", {
        path: repoPath,
        baseHash: baseCommit.hash,
        entries: plan.map((p) => ({
          hash: p.hash,
          action: p.action,
          message: p.message,
        })),
      });
      notify(msg);
      await onComplete();
      onClose();
    } catch (err) {
      notify(`Rebase paused/failed: ${String(err)}`);
      await onComplete();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-zinc-700 bg-zinc-950 shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <GitCommitHorizontal size={15} className="text-sky-400" />
            <span className="text-xs font-semibold text-zinc-100">
              Interactive Rebase onto{" "}
              <span className="font-mono text-sky-300">{baseCommit.short_hash}</span>
            </span>
          </div>
          <button
            onClick={onClose}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X size={15} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {plan.length === 0 ? (
            <div className="p-8 text-center text-xs text-zinc-500">
              No commits above {baseCommit.short_hash} to rebase.
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <div className="mb-1 text-[11px] text-zinc-400">
                Top commit applies first (oldest → newest). Reorder or pick actions below.
              </div>
              {plan.map((item, idx) => (
                <div
                  key={item.hash}
                  className={`flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 px-2.5 py-2 ${
                    item.action === "drop" ? "opacity-50" : ""
                  }`}
                >
                  <div className="flex shrink-0 flex-col gap-0.5">
                    <button
                      onClick={() => move(idx, -1)}
                      disabled={idx === 0}
                      className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-25"
                      title="Move earlier"
                    >
                      <ArrowUp size={11} />
                    </button>
                    <button
                      onClick={() => move(idx, 1)}
                      disabled={idx === plan.length - 1}
                      className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-25"
                      title="Move later"
                    >
                      <ArrowDown size={11} />
                    </button>
                  </div>

                  <select
                    value={item.action}
                    onChange={(e) =>
                      update(idx, { action: e.target.value as RebaseAction })
                    }
                    className={`w-24 shrink-0 rounded border px-2 py-1 text-[11px] font-semibold outline-none ${ACTION_COLORS[item.action]}`}
                  >
                    <option value="pick">pick</option>
                    <option value="reword">reword</option>
                    <option value="squash">squash</option>
                    <option value="fixup">fixup</option>
                    <option value="drop">drop</option>
                  </select>

                  <span className="w-16 shrink-0 font-mono text-[11px] text-sky-300">
                    {item.short_hash}
                  </span>

                  <input
                    value={item.message}
                    onChange={(e) => update(idx, { message: e.target.value })}
                    disabled={item.action === "drop" || item.action === "fixup"}
                    className="min-w-0 flex-1 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-sky-500 disabled:text-zinc-500"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between border-t border-zinc-800 bg-zinc-900 px-4 py-2.5">
          <span className="text-[11px] text-zinc-400">
            Conflicts pause cleanly so you can resolve them in the 3-Pane Resolver.
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="rounded border border-zinc-700 bg-zinc-800 px-3 py-1 text-xs text-zinc-300 hover:bg-zinc-700"
            >
              Cancel
            </button>
            <button
              onClick={runRebase}
              disabled={busy || plan.length === 0}
              className="flex items-center gap-1.5 rounded bg-sky-600 px-3.5 py-1 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-45"
            >
              <Play size={12} /> {busy ? "Rebasing…" : "Run Rebase"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
