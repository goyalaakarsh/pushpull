import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Square,
  XCircle,
} from "lucide-react";
import type { LocalRepo } from "../types";

export interface WorkflowStepItem {
  name: string;
  status: string;
  conclusion: string;
  number: number;
}

export interface WorkflowJobItem {
  name: string;
  status: string;
  conclusion: string;
  started_at: string;
  completed_at: string;
  steps: WorkflowStepItem[];
}

export interface WorkflowRunItem {
  database_id: number;
  name: string;
  display_title: string;
  head_branch: string;
  status: string;
  conclusion: string;
  url: string;
  created_at: string;
}

interface Props {
  repo: LocalRepo;
  account?: string | null;
  notify: (msg: string) => void;
}

export const ActionsPane: React.FC<Props> = ({ repo, account, notify }) => {
  const [runs, setRuns] = useState<WorkflowRunItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<WorkflowRunItem | null>(null);
  const [logText, setLogText] = useState<string | null>(null);
  const [loadingLog, setLoadingLog] = useState(false);
  const [jobs, setJobs] = useState<WorkflowJobItem[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [runBusy, setRunBusy] = useState(false);

  const loadRuns = () => {
    setLoading(true);
    setError(null);
    invoke<WorkflowRunItem[]>("list_workflow_runs", {
      path: repo.path,
      account: account ?? null,
    })
      .then((list) => {
        setRuns(list);
        setSelected((prev) =>
          prev ? list.find((r) => r.database_id === prev.database_id) ?? list[0] ?? null : list[0] ?? null
        );
      })
      .catch((err) => setError(String(err)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadRuns();
  }, [repo.path, account]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setLogText(null);
    setJobs([]);
    if (!selected) return;
    setLoadingJobs(true);
    invoke<WorkflowJobItem[]>("get_run_jobs", {
      path: repo.path,
      runId: selected.database_id,
      account: account ?? null,
    })
      .then((list) => setJobs(list))
      .catch(() => setJobs([]))
      .finally(() => setLoadingJobs(false));
    if (selected.conclusion === "failure" || selected.conclusion === "FAILURE") {
      setLoadingLog(true);
      invoke<string>("get_run_failed_log", {
        path: repo.path,
        runId: selected.database_id,
        account: account ?? null,
      })
        .then((txt) => setLogText(txt || "No failed log output returned."))
        .catch((err) => setLogText(String(err)))
        .finally(() => setLoadingLog(false));
    }
  }, [selected?.database_id, repo.path, account]); // eslint-disable-line react-hooks/exhaustive-deps

  const renderIcon = (status: string, conclusion: string) => {
    const c = conclusion.toLowerCase();
    const s = status.toLowerCase();
    if (c === "success") return <CheckCircle2 size={14} className="shrink-0 text-emerald-400" />;
    if (c === "failure" || c === "timed_out")
      return <XCircle size={14} className="shrink-0 text-rose-400" />;
    if (s === "in_progress" || s === "queued")
      return <Loader2 size={14} className="shrink-0 animate-spin text-amber-400" />;
    return <Clock size={14} className="shrink-0 text-zinc-500" />;
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex shrink-0 items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
          <PlayCircle size={14} className="text-sky-400" /> GitHub Actions ({runs.length})
        </h3>
        <button
          onClick={() => {
            loadRuns();
            notify("Refreshing workflow runs…");
          }}
          disabled={loading}
          className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
        >
          <RefreshCw size={11} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {error ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          {error}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3">
          {/* Runs list */}
          <div className="w-[420px] shrink-0 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/40">
            {loading && runs.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500">Loading CI runs…</div>
            ) : runs.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500">
                No workflow runs found for this repository.
              </div>
            ) : (
              runs.map((r) => {
                const active = selected?.database_id === r.database_id;
                return (
                  <div
                    key={r.database_id}
                    onClick={() => setSelected(r)}
                    className={`flex cursor-pointer items-start gap-2.5 border-b border-zinc-800/60 px-3 py-2.5 text-xs transition ${
                      active ? "bg-sky-600/20" : "hover:bg-zinc-800/50"
                    }`}
                  >
                    <div className="mt-0.5">{renderIcon(r.status, r.conclusion)}</div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-zinc-100">
                        {r.display_title || r.name}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-zinc-500">
                        <span className="font-mono text-sky-300">{r.head_branch}</span>
                        <span>·</span>
                        <span className="truncate">{r.name}</span>
                        <span>·</span>
                        <span className="shrink-0">{r.created_at.slice(0, 10)}</span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Selected Run detail / failed logs */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
            {!selected ? (
              <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                Select a workflow run to inspect status and logs.
              </div>
            ) : (
              <>
                <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900/70 px-4 py-2.5 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    {renderIcon(selected.status, selected.conclusion)}
                    <span className="truncate font-semibold text-zinc-100">
                      {selected.display_title || selected.name}
                    </span>
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                      {selected.conclusion || selected.status}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {(selected.conclusion.toLowerCase() === "failure" ||
                      selected.conclusion.toLowerCase() === "cancelled") && (
                      <button
                        disabled={runBusy}
                        onClick={async () => {
                          setRunBusy(true);
                          try {
                            notify(
                              await invoke<string>("rerun_workflow_run", {
                                path: repo.path,
                                runId: selected.database_id,
                                failedOnly: true,
                                account: account ?? null,
                              })
                            );
                            loadRuns();
                          } catch (err) {
                            notify(`Rerun failed: ${String(err)}`);
                          } finally {
                            setRunBusy(false);
                          }
                        }}
                        className="flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[10.5px] font-medium text-amber-300 hover:bg-amber-500/25 disabled:opacity-50"
                      >
                        <RotateCcw size={11} /> Retry Failed
                      </button>
                    )}
                    {(selected.status.toLowerCase() === "in_progress" ||
                      selected.status.toLowerCase() === "queued") && (
                      <button
                        disabled={runBusy}
                        onClick={async () => {
                          setRunBusy(true);
                          try {
                            notify(
                              await invoke<string>("cancel_workflow_run", {
                                path: repo.path,
                                runId: selected.database_id,
                                account: account ?? null,
                              })
                            );
                            loadRuns();
                          } catch (err) {
                            notify(`Cancel failed: ${String(err)}`);
                          } finally {
                            setRunBusy(false);
                          }
                        }}
                        className="flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-950/60 px-2.5 py-1 text-[10.5px] font-medium text-rose-300 hover:bg-rose-900/60 disabled:opacity-50"
                      >
                        <Square size={10} /> Cancel
                      </button>
                    )}
                    {logText && (
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(logText);
                          notify("Copied CI log");
                        }}
                        className="flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1 text-[10.5px] text-zinc-200 hover:bg-zinc-800"
                      >
                        <Copy size={11} /> Copy Log
                      </button>
                    )}
                    <button
                      onClick={() =>
                        invoke("open_external", { target: selected.url, kind: "browser" })
                      }
                      className="flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[10.5px] text-zinc-200 hover:bg-zinc-800"
                    >
                      <ExternalLink size={11} /> GitHub
                    </button>
                  </div>
                </div>
                <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4">
                  {/* Stage / Job Flow Cards */}
                  {loadingJobs ? (
                    <div className="flex items-center gap-2 text-xs text-zinc-500">
                      <Loader2 size={12} className="animate-spin" /> Loading pipeline stages…
                    </div>
                  ) : jobs.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                        Pipeline Jobs ({jobs.length})
                      </div>
                      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                        {jobs.map((j) => (
                          <div
                            key={j.name}
                            className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-2.5 text-[11px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-1.5 font-medium text-zinc-100">
                                {renderIcon(j.status, j.conclusion)}
                                <span className="truncate">{j.name}</span>
                              </div>
                              <span className="shrink-0 font-mono text-[9.5px] text-zinc-500">
                                {j.conclusion || j.status}
                              </span>
                            </div>
                            {j.steps.length > 0 && (
                              <div className="mt-2 space-y-1 border-t border-zinc-800/70 pt-1.5">
                                {j.steps.map((s) => (
                                  <div
                                    key={s.number}
                                    className="flex items-center gap-1.5 text-[10px] text-zinc-400"
                                  >
                                    {renderIcon(s.status, s.conclusion)}
                                    <span className="truncate">{s.name}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {loadingLog ? (
                    <div className="flex items-center gap-2 text-xs text-zinc-500">
                      <Loader2 size={13} className="animate-spin" /> Loading failed job logs…
                    </div>
                  ) : logText ? (
                    <pre className="whitespace-pre-wrap break-words font-mono text-[10.5px] leading-5 text-zinc-300">
                      {logText}
                    </pre>
                  ) : (
                    <div className="text-xs text-zinc-400">
                      Status: <b className="text-zinc-200">{selected.status}</b>
                      {selected.conclusion && (
                        <>
                          {" "}
                          · Conclusion:{" "}
                          <b className="text-emerald-300">{selected.conclusion}</b>
                        </>
                      )}
                      <p className="mt-2 text-zinc-500">
                        Failed job logs are fetched inline automatically whenever a workflow fails.
                      </p>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
