import React, { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Layers, Loader2 } from "lucide-react";
import type { BulkResult, LocalRepo } from "../types";

interface Props {
  open: boolean;
  onClose: () => void;
  repos: LocalRepo[];
  resolveAccount?: (repo: LocalRepo) => string | null;
  onDone: () => Promise<void>;
  notify: (msg: string) => void;
}

export const BulkModal: React.FC<Props> = ({
  open,
  onClose,
  repos,
  resolveAccount,
  onDone,
  notify,
}) => {
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [busyAction, setBusyAction] = useState<"fetch" | "pull_ff" | "push" | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const busy = busyAction !== null;

  if (!open) return null;

  const runBulk = async (action: "fetch" | "pull_ff" | "push") => {
    const checked = Object.entries(selected)
      .filter(([, v]) => v)
      .map(([p]) => p);
    const targets =
      checked.length > 0
        ? checked
        : repos
            .filter((r) =>
              action === "pull_ff"
                ? r.dirty_count === 0 && r.behind > 0
                : action === "push"
                ? r.ahead > 0
                : Boolean(r.remote_url)
            )
            .map((r) => r.path);

    if (targets.length === 0) {
      notify("No matching repos for this bulk action.");
      return;
    }

    setBusyAction(action);
    try {
      const accountsMap: Record<string, string> = {};
      if (resolveAccount) {
        for (const p of targets) {
          const r = repos.find((x) => x.path === p);
          const acct = r ? resolveAccount(r) : null;
          if (acct) accountsMap[p] = acct;
        }
      }
      const res = await invoke<BulkResult>("bulk_action", {
        paths: targets,
        action,
        accountsMap,
      });
      setLog(res.messages);
      notify(`Bulk ${action}: ${res.succeeded} ok, ${res.failed} failed`);
      await onDone();
    } catch (err) {
      notify(`Bulk error: ${String(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const selectAll = () => {
    const next: Record<string, boolean> = {};
    repos.forEach((r) => {
      next[r.path] = true;
    });
    setSelected(next);
  };

  return (
    <div
      className="fixed inset-x-0 top-[74px] bottom-[24px] z-40 flex flex-col bg-zinc-950 text-xs"
      role="region"
      aria-label="Bulk Operations"
    >
      <div className="relative flex shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900/70 px-6 py-3">
        {busy && (
          <div className="pp-progress-track pointer-events-none absolute inset-x-0 bottom-0 h-[2px]" />
        )}
        <div className="flex items-center gap-2.5">
          <Layers size={16} className="text-sky-400" />
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Bulk Operations</h2>
            <p className="text-[10.5px] text-zinc-500">
              Fetch, fast-forward pull clean repos, or push ahead commits across multiple repositories
            </p>
          </div>
        </div>
        <span className="hidden rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-500 sm:inline">
          Click Bulk or press Esc to close
        </span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5 text-[11px]">
            <button
              onClick={selectAll}
              className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 hover:bg-zinc-800"
            >
              Select All
            </button>
            <button
              onClick={() => setSelected({})}
              className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 hover:bg-zinc-800"
            >
              Clear
            </button>
          </div>
          <div className="flex gap-1.5 text-[11px]">
            <button
              disabled={busy}
              onClick={() => runBulk("fetch")}
              className={`flex items-center gap-1.5 rounded px-3 py-1.5 font-medium transition ${
                busyAction === "fetch"
                  ? "pp-shimmer-btn text-sky-100"
                  : "bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50"
              }`}
            >
              {busyAction === "fetch" && <Loader2 size={12} className="animate-spin" />}
              {busyAction === "fetch" ? "Fetching…" : "Fetch All"}
            </button>
            <button
              disabled={busy}
              onClick={() => runBulk("pull_ff")}
              className={`flex items-center gap-1.5 rounded px-3 py-1.5 font-medium text-white transition ${
                busyAction === "pull_ff"
                  ? "pp-shimmer-btn"
                  : "bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50"
              }`}
            >
              {busyAction === "pull_ff" && <Loader2 size={12} className="animate-spin" />}
              {busyAction === "pull_ff" ? "Pulling…" : "Pull Clean (ff)"}
            </button>
            <button
              disabled={busy}
              onClick={() => runBulk("push")}
              className={`flex items-center gap-1.5 rounded px-3 py-1.5 font-medium text-white transition ${
                busyAction === "push"
                  ? "pp-shimmer-btn"
                  : "bg-sky-600 hover:bg-sky-500 disabled:opacity-50"
              }`}
            >
              {busyAction === "push" && <Loader2 size={12} className="animate-spin" />}
              {busyAction === "push" ? "Pushing…" : "Push Ahead"}
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/40 p-1.5">
          {repos.map((r) => (
            <label
              key={r.path}
              className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-zinc-800/60"
            >
              <input
                type="checkbox"
                checked={Boolean(selected[r.path])}
                onChange={(e) =>
                  setSelected((prev) => ({ ...prev, [r.path]: e.target.checked }))
                }
              />
              <span className="truncate font-medium">{r.name}</span>
              <span className="text-[10px] text-zinc-500">{r.branch}</span>
              <span className="ml-auto flex items-center gap-2 text-[10px]">
                {r.dirty_count > 0 && (
                  <span className="text-amber-300">{r.dirty_count} dirty</span>
                )}
                {r.ahead > 0 && <span className="text-sky-300">↑{r.ahead}</span>}
                {r.behind > 0 && <span className="text-rose-300">↓{r.behind}</span>}
                <span className="text-zinc-500">{r.owner}</span>
              </span>
            </label>
          ))}
        </div>

        {log.length > 0 && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>Results ({log.length})</span>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(log.join("\n"));
                    notify("Copied bulk log");
                  }}
                  className="hover:text-zinc-100"
                >
                  Copy
                </button>
                <button onClick={() => setLog([])} className="hover:text-zinc-100">
                  Clear
                </button>
              </div>
            </div>
            <div className="max-h-48 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/50 p-2 font-mono text-[10.5px]">
              {log.map((line, i) => (
                <div
                  key={i}
                  className={
                    line.startsWith("✕") ? "text-rose-300" : "text-emerald-300"
                  }
                >
                  {line}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
