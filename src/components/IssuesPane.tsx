import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CheckCircle2,
  CircleDot,
  ExternalLink,
  MessageSquare,
  Plus,
  RotateCcw,
  Send,
} from "lucide-react";
import { Avatar } from "./Avatar";
import { ResizeHandle, useResizablePanel } from "./ResizableSplit";
import type { LocalRepo } from "../types";

export interface IssueItem {
  number: number;
  title: string;
  body: string;
  state: string;
  author: string;
  url: string;
  updated_at: string;
  labels: string[];
  comments_count: number;
}

interface Props {
  repo: LocalRepo;
  account?: string | null;
  compact?: boolean;
  notify: (msg: string) => void;
}

export const IssuesPane: React.FC<Props> = ({
  repo,
  account,
  compact = false,
  notify,
}) => {
  const [issues, setIssues] = useState<IssueItem[]>([]);
  const [stateFilter, setStateFilter] = useState<"open" | "closed" | "all">("open");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<IssueItem | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [commentText, setCommentText] = useState("");
  const [busy, setBusy] = useState(false);

  const listSplit = useResizablePanel({
    storageKey: "pp_w_issues_list",
    defaultWidth: 320,
    minWidth: 220,
    maxWidth: 480,
  });

  const load = () => {
    setLoading(true);
    setError(null);
    invoke<IssueItem[]>("list_issues", {
      path: repo.path,
      state: stateFilter,
      account: account ?? null,
    })
      .then((list) => {
        setIssues(list);
        setSelected((prev) =>
          prev ? list.find((i) => i.number === prev.number) ?? list[0] ?? null : list[0] ?? null
        );
      })
      .catch((err) => setError(String(err)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [repo.path, stateFilter, account]); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = issues.filter((i) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      i.title.toLowerCase().includes(q) ||
      String(i.number).includes(q) ||
      i.author.toLowerCase().includes(q)
    );
  });

  return (
    <div className="flex h-full min-h-0">
      {/* Left list */}
      {!listSplit.collapsed && (
        <div className="flex shrink-0 flex-col gap-2 pr-1.5" style={{ width: listSplit.width }}>
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <CircleDot size={14} className="text-emerald-400" /> Issues ({visible.length})
            </h3>
            <button
              onClick={() => setShowCreate((v) => !v)}
              className="flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-500"
            >
              <Plus size={12} /> New Issue
            </button>
          </div>

          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter issues…"
            aria-label="Filter issues"
            className="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-[11.5px] outline-none focus:border-sky-500"
          />

          <div className="flex gap-1">
            {(["open", "closed", "all"] as const).map((st) => (
              <button
                key={st}
                onClick={() => setStateFilter(st)}
                aria-pressed={stateFilter === st}
                className={`rounded px-2 py-0.5 text-[10px] font-medium uppercase ${
                  stateFilter === st
                    ? "bg-sky-600 text-white"
                    : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/40">
            {loading ? (
              <div className="p-6 text-center text-xs text-zinc-500">Loading issues…</div>
            ) : error ? (
              <div className="p-4 text-xs text-rose-300">{error}</div>
            ) : visible.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500">No issues found.</div>
            ) : (
              visible.map((iss) => {
                const active = selected?.number === iss.number;
                return (
                  <div
                    key={iss.number}
                    onClick={() => {
                      setShowCreate(false);
                      setSelected(iss);
                    }}
                    className={`cursor-pointer border-b border-zinc-800/60 px-3 text-xs ${
                      compact ? "py-1.5" : "py-2.5"
                    } ${active ? "bg-sky-600/20" : "hover:bg-zinc-800/50"}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-zinc-100">
                        #{iss.number} {iss.title}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                          iss.state === "OPEN"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-purple-500/15 text-purple-300"
                        }`}
                      >
                        {iss.state}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-zinc-500">
                      <span className="flex items-center gap-1.5 truncate">
                        <Avatar username={iss.author} name={iss.author} size={14} />
                        <span className="truncate">
                          {iss.author} · {iss.updated_at.slice(0, 10)}
                        </span>
                      </span>
                      {iss.comments_count > 0 && (
                        <span className="flex shrink-0 items-center gap-0.5 text-zinc-400">
                          <MessageSquare size={10} /> {iss.comments_count}
                        </span>
                      )}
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
        label="issues panel"
      />

      {/* Right detail / create view */}
      <div className="min-w-0 flex-1 overflow-y-auto pl-2">
        {showCreate ? (
          <div className="mx-auto max-w-3xl space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/50 p-5">
            <h2 className="text-sm font-semibold text-zinc-100">New Issue</h2>
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Issue title"
              className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs outline-none focus:border-sky-500"
            />
            <textarea
              rows={8}
              value={newBody}
              onChange={(e) => setNewBody(e.target.value)}
              placeholder="Describe the issue (Markdown supported)…"
              className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs outline-none focus:border-sky-500"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowCreate(false)}
                className="rounded-md border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                disabled={!newTitle.trim() || busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    notify(
                      await invoke<string>("create_issue", {
                        path: repo.path,
                        title: newTitle,
                        body: newBody,
                        account: account ?? null,
                      })
                    );
                    setNewTitle("");
                    setNewBody("");
                    setShowCreate(false);
                    load();
                  } catch (err) {
                    notify(`Create issue failed: ${String(err)}`);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-md bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
              >
                {busy ? "Creating…" : "Create Issue"}
              </button>
            </div>
          </div>
        ) : !selected ? (
          <div className="flex h-full items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-500">
            Select an issue or create a new one.
          </div>
        ) : (
          <div className="mx-auto max-w-4xl space-y-3">
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-zinc-500">#{selected.number}</span>
                    <h2 className="break-words text-sm font-semibold text-zinc-100">
                      {selected.title}
                    </h2>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2 text-[11px] text-zinc-400">
                    <Avatar username={selected.author} name={selected.author} size={16} />
                    <span className="font-medium text-zinc-200">{selected.author}</span>
                    <span>· updated {selected.updated_at.slice(0, 10)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {selected.state === "OPEN" ? (
                    <button
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          notify(
                            await invoke<string>("close_issue", {
                              path: repo.path,
                              number: selected.number,
                              account: account ?? null,
                            })
                          );
                          load();
                        } catch (err) {
                          notify(String(err));
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="flex items-center gap-1 rounded-md border border-purple-500/40 bg-purple-600/20 px-2.5 py-1 text-[11px] font-medium text-purple-300 hover:bg-purple-600/30"
                    >
                      <CheckCircle2 size={11} /> Close Issue
                    </button>
                  ) : (
                    <button
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          notify(
                            await invoke<string>("reopen_issue", {
                              path: repo.path,
                              number: selected.number,
                              account: account ?? null,
                            })
                          );
                          load();
                        } catch (err) {
                          notify(String(err));
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-600/20 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-600/30"
                    >
                      <RotateCcw size={11} /> Reopen
                    </button>
                  )}
                  <button
                    onClick={() =>
                      invoke("open_external", { target: selected.url, kind: "browser" })
                    }
                    className="flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
                  >
                    <ExternalLink size={11} /> GitHub
                  </button>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
              {selected.body.trim() ? (
                <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-zinc-200">
                  {selected.body}
                </pre>
              ) : (
                <div className="text-xs italic text-zinc-500">No description provided.</div>
              )}
              {selected.labels.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {selected.labels.map((l) => (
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

            <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4 space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                Add Comment
              </h3>
              <textarea
                rows={3}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Write a comment…"
                className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs outline-none focus:border-sky-500"
              />
              <div className="flex justify-end">
                <button
                  disabled={!commentText.trim() || busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      notify(
                        await invoke<string>("comment_issue", {
                          path: repo.path,
                          number: selected.number,
                          body: commentText,
                          account: account ?? null,
                        })
                      );
                      setCommentText("");
                      load();
                    } catch (err) {
                      notify(String(err));
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-sky-500 disabled:opacity-40"
                >
                  <Send size={11} /> Post Comment
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
