import React, { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ExternalLink, GitBranch, GitPullRequest, X } from "lucide-react";
import { DiffViewer } from "./DiffViewer";
import type { DiffResult, LocalRepo, PullRequestItem } from "../types";

interface Props {
  repo: LocalRepo;
  account?: string | null;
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
  notify: (msg: string) => void;
}

export const PrsPane: React.FC<Props> = ({
  repo,
  account,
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
  notify,
}) => {
  const [stateFilter, setStateFilter] = useState<"ALL" | "OPEN" | "MERGED" | "CLOSED">("ALL");
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [prTitle, setPrTitle] = useState("");
  const [prBody, setPrBody] = useState("");
  const [prBase, setPrBase] = useState("main");
  const [prDraft, setPrDraft] = useState(false);
  const [creating, setCreating] = useState(false);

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

  const handleCreatePr = async () => {
    if (!prTitle.trim()) return;
    setCreating(true);
    try {
      const url = await invoke<string>("create_pr", {
        path: repo.path,
        title: prTitle.trim(),
        body: prBody,
        base: prBase.trim(),
        draft: prDraft,
        account: account ?? null,
      });
      notify(url ? `Created PR: ${url}` : "PR created!");
      setShowCreate(false);
      setPrTitle("");
      setPrBody("");
      setPrDraft(false);
      await onRefresh();
    } catch (err) {
      notify(String(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex h-full gap-3">
      <div className="flex w-96 shrink-0 flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <GitPullRequest size={14} className="text-sky-400" /> Pull Requests ({visiblePrs.length})
          </h3>
          {!repo.is_detached && (
            <button
              onClick={() => setShowCreate(true)}
              className="rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-500"
            >
              Create PR
            </button>
          )}
        </div>

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search PRs by title, #number, author..."
          className="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-[11.5px] outline-none focus:border-sky-500"
        />
        <div className="flex gap-1">
          {(["ALL", "OPEN", "MERGED", "CLOSED"] as const).map((st) => (
            <button
              key={st}
              onClick={() => setStateFilter(st)}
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

        {showCreate && (
          <div className="flex flex-col gap-2 rounded-lg border border-sky-500/40 bg-zinc-900 p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-sky-300">New PR from {repo.branch}</span>
              <button onClick={() => setShowCreate(false)} className="text-zinc-500 hover:text-zinc-200">
                <X size={13} />
              </button>
            </div>
            <input
              value={prTitle}
              onChange={(e) => setPrTitle(e.target.value)}
              placeholder="PR title (required)"
              className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 outline-none focus:border-sky-500"
            />
            <textarea
              value={prBody}
              onChange={(e) => setPrBody(e.target.value)}
              placeholder="Description..."
              rows={3}
              className="resize-none rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 outline-none focus:border-sky-500"
            />
            <div className="flex items-center gap-2">
              <input
                value={prBase}
                onChange={(e) => setPrBase(e.target.value)}
                placeholder="base (main)"
                className="w-28 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 outline-none focus:border-sky-500"
              />
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-300">
                <input
                  type="checkbox"
                  checked={prDraft}
                  onChange={(e) => setPrDraft(e.target.checked)}
                />
                Draft
              </label>
              <button
                disabled={!prTitle.trim() || creating}
                onClick={handleCreatePr}
                className="ml-auto rounded bg-sky-600 px-3 py-1 font-medium text-white hover:bg-sky-500 disabled:opacity-40"
              >
                {creating ? "Creating..." : "Submit PR"}
              </button>
            </div>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/40">
          {loading ? (
            <div className="p-6 text-center text-xs text-zinc-500">Loading PRs…</div>
          ) : error ? (
            <div className="p-4 text-xs text-rose-300">{error}</div>
          ) : visiblePrs.length === 0 ? (
            <div className="p-6 text-center text-xs text-zinc-500">
              No matching pull requests found.
            </div>
          ) : (
            visiblePrs.map((pr) => {
              const active = selectedPr?.number === pr.number;
              const stateCls =
                pr.state === "OPEN"
                  ? "bg-emerald-500/15 text-emerald-300"
                  : pr.state === "MERGED"
                  ? "bg-purple-500/15 text-purple-300"
                  : "bg-zinc-800 text-zinc-400";
              return (
                <div
                  key={pr.number}
                  onClick={() => onSelectPr(pr)}
                  className={`cursor-pointer border-b border-zinc-800/60 px-3 py-2.5 text-xs ${
                    active ? "bg-sky-600/20" : "hover:bg-zinc-800/50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium text-zinc-100">
                      #{pr.number} {pr.title}
                    </span>
                    <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${stateCls}`}>
                      {pr.state}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-zinc-500">
                    <span className="truncate">
                      {pr.author} · {pr.head_ref} · {pr.updated_at.slice(0, 10)}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="min-w-0 flex-1">
        {loadingDiff ? (
          <div className="flex h-full items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-500">
            Loading PR diff…
          </div>
        ) : (
          <DiffViewer
            diff={prDiff}
            wrap={wrap}
            onToggleWrap={onToggleWrap}
            onLoadFull={onLoadFullDiff}
            title={selectedPr ? `PR #${selectedPr.number} — ${selectedPr.title}` : "PR Diff"}
            emptyText="Select a pull request to preview its diff or check it out."
            headerExtra={
              selectedPr && (
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={async () => {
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
                      }
                    }}
                    className="flex items-center gap-1 rounded bg-sky-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-sky-500"
                  >
                    <GitBranch size={10} /> Checkout PR
                  </button>
                  {selectedPr.state === "OPEN" && (
                    <button
                      onClick={async () => {
                        try {
                          const msg = await invoke<string>("merge_pr", {
                            path: repo.path,
                            number: selectedPr.number,
                            method: "squash",
                            account: account ?? null,
                          });
                          notify(msg);
                          await onRefresh();
                        } catch (err) {
                          notify(`Merge PR failed: ${String(err)}`);
                        }
                      }}
                      className="rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-emerald-500"
                      title="Squash & merge this PR on GitHub"
                    >
                      Squash Merge
                    </button>
                  )}
                  <button
                    onClick={async () => {
                      try {
                        const checks = await invoke<
                          { name: string; state: string; conclusion: string }[]
                        >("pr_checks", {
                          path: repo.path,
                          number: selectedPr.number,
                          account: account ?? null,
                        });
                        if (checks.length === 0) {
                          notify(`PR #${selectedPr.number}: no CI checks reported`);
                        } else {
                          const ok = checks.filter(
                            (c) => c.conclusion === "SUCCESS" || c.state === "SUCCESS"
                          ).length;
                          const fail = checks.filter(
                            (c) =>
                              c.conclusion === "FAILURE" ||
                              c.conclusion === "ERROR" ||
                              c.state === "FAILURE"
                          ).length;
                          notify(
                            `PR #${selectedPr.number} checks: ${ok} passed, ${fail} failed (${checks.length} total)`
                          );
                        }
                      } catch (err) {
                        notify(`Checks: ${String(err)}`);
                      }
                    }}
                    className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-zinc-700"
                    title="Check GitHub Actions CI status"
                  >
                    CI Checks
                  </button>
                  <button
                    onClick={() =>
                      invoke("open_external", {
                        target: selectedPr.url,
                        kind: "browser",
                      })
                    }
                    className="flex items-center gap-1 rounded bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-zinc-700"
                  >
                    <ExternalLink size={10} /> GitHub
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
