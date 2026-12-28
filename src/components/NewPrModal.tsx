import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, GitPullRequest, Sparkles, X } from "lucide-react";
import type { CommitItem, DiffResult, GhAccount, LocalRepo } from "../types";

interface Props {
  open: boolean;
  onClose: () => void;
  repo: LocalRepo;
  branches: string[];
  accounts: GhAccount[];
  defaultAccount?: string | null;
  onCreated: () => Promise<void>;
  notify: (msg: string) => void;
}

interface CompareResult {
  commits: CommitItem[];
  diff: DiffResult;
}

export const NewPrModal: React.FC<Props> = ({
  open,
  onClose,
  repo,
  branches,
  accounts,
  defaultAccount,
  onCreated,
  notify,
}) => {
  const defaultBase = branches.includes("main")
    ? "main"
    : branches.includes("master")
    ? "master"
    : branches[0] ?? "main";

  const [base, setBase] = useState(defaultBase);
  const [head, setHead] = useState(repo.branch);
  const [account, setAccount] = useState(defaultAccount || accounts[0]?.username || "");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [draft, setDraft] = useState(false);
  const [reviewers, setReviewers] = useState("");
  const [labels, setLabels] = useState("");
  const [assignees, setAssignees] = useState("");
  const [preview, setPreview] = useState<CompareResult | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (open) {
      setHead(repo.branch);
      setBase(
        branches.find((b) => b === "main" && b !== repo.branch) ||
          branches.find((b) => b === "master" && b !== repo.branch) ||
          branches.find((b) => b !== repo.branch) ||
          "main"
      );
      setAccount(defaultAccount || accounts[0]?.username || "");
      setPreview(null);
    }
  }, [open, repo.branch, branches, defaultAccount, accounts]);

  // Live commit & file preview between base and compare branches
  useEffect(() => {
    if (!open || !base || !head || base === head) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setPreviewBusy(true);
    invoke<{ ahead: number; behind: number; diff: DiffResult }>("compare_refs", {
      path: repo.path,
      baseRef: base,
      headRef: head,
    })
      .then((res) => {
        if (!cancelled) {
          setPreview({
            commits: [],
            diff: res.diff,
          });
        }
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      })
      .finally(() => {
        if (!cancelled) setPreviewBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, repo.path, base, head]);

  if (!open) return null;

  const autoFill = () => {
    if (!preview || preview.commits.length === 0) return;
    if (preview.commits.length === 1) {
      setTitle(preview.commits[0].subject);
      setBody(`Merges \`${head}\` into \`${base}\`.`);
    } else {
      const pretty = head.replace(/^feature\/|^fix\/|^chore\//, "").replace(/[-_]/g, " ");
      setTitle(pretty.charAt(0).toUpperCase() + pretty.slice(1));
      const bullets = preview.commits.map((c) => `- ${c.subject} (${c.short_hash})`).join("\n");
      setBody(`### Summary\nMerges \`${head}\` into \`${base}\` (${preview.commits.length} commits).\n\n### Commits\n${bullets}`);
    }
  };

  const handleSubmit = async () => {
    if (!title.trim() || base === head) return;
    setCreating(true);
    try {
      const url = await invoke<string>("create_pr", {
        path: repo.path,
        title: title.trim(),
        body,
        base: base.trim(),
        head: head.trim(),
        draft,
        reviewers: reviewers.trim() || null,
        labels: labels.trim() || null,
        assignees: assignees.trim() || null,
        account: account || null,
      });
      notify(url ? `Created PR: ${url}` : "Pull Request created!");
      setTitle("");
      setBody("");
      setReviewers("");
      setLabels("");
      setAssignees("");
      setDraft(false);
      onClose();
      await onCreated();
    } catch (err) {
      notify(`PR failed: ${String(err)}`);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Create Pull Request"
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-zinc-700 bg-zinc-900 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <GitPullRequest size={16} className="text-sky-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Create Pull Request · {repo.name}
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close modal"
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X size={15} />
          </button>
        </div>

        <div className="space-y-3 text-xs">
          {/* Clear Base <- Compare selector */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
              Merge Direction (Base ← Compare)
            </div>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <div className="mb-1 text-[10px] text-zinc-400">Into (base)</div>
                <select
                  value={base}
                  onChange={(e) => setBase(e.target.value)}
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-emerald-300 outline-none focus:border-sky-500"
                >
                  {branches.map((b) => (
                    <option key={`base-${b}`} value={b}>{b}</option>
                  ))}
                </select>
              </div>
              <ArrowLeft size={16} className="mt-4 shrink-0 text-zinc-500" />
              <div className="min-w-0 flex-1">
                <div className="mb-1 text-[10px] text-zinc-400">From (compare)</div>
                <select
                  value={head}
                  onChange={(e) => setHead(e.target.value)}
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-sky-300 outline-none focus:border-sky-500"
                >
                  {branches.map((b) => (
                    <option key={`head-${b}`} value={b}>{b}</option>
                  ))}
                </select>
              </div>
            </div>

            {base === head ? (
              <div className="mt-2 text-[11px] text-amber-300">
                Choose two different branches to open a Pull Request.
              </div>
            ) : previewBusy ? (
              <div className="mt-2 text-[11px] text-zinc-500">Comparing branches…</div>
            ) : preview ? (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-zinc-300">
                  <b className="text-sky-300">{preview.commits.length}</b> commit
                  {preview.commits.length === 1 ? "" : "s"} ·{" "}
                  <span className="font-mono text-emerald-400">+{preview.diff.additions}</span>{" "}
                  <span className="font-mono text-rose-400">-{preview.diff.deletions}</span>
                </span>
                {preview.commits.length > 0 && (
                  <button
                    type="button"
                    onClick={autoFill}
                    className="flex items-center gap-1 rounded bg-sky-600/20 px-2 py-0.5 text-[10.5px] font-medium text-sky-300 hover:bg-sky-600/30"
                  >
                    <Sparkles size={11} /> Auto-fill from commits
                  </button>
                )}
              </div>
            ) : null}
          </div>

          {/* Account + Draft */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-[10.5px] font-medium text-zinc-400">Submit via Account</span>
              <select
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 outline-none focus:border-sky-500"
              >
                {accounts.map((a) => (
                  <option key={a.username} value={a.username}>
                    {a.username}{a.active ? " (active)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="mt-5 flex cursor-pointer items-center gap-2 text-zinc-200">
              <input
                type="checkbox"
                checked={draft}
                onChange={(e) => setDraft(e.target.checked)}
                className="accent-sky-500"
              />
              Open as Draft (Work in Progress)
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[10.5px] font-medium text-zinc-400">PR Title</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Concise summary of this change…"
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 outline-none focus:border-sky-500"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10.5px] font-medium text-zinc-400">Description</span>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={4}
              placeholder="What changed and why…"
              className="resize-none rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 outline-none focus:border-sky-500"
            />
          </label>

          <div className="grid grid-cols-3 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-zinc-500">Reviewers (comma-sep)</span>
              <input
                value={reviewers}
                onChange={(e) => setReviewers(e.target.value)}
                placeholder="alice, bob"
                className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-[11px] outline-none focus:border-sky-500"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-zinc-500">Labels (comma-sep)</span>
              <input
                value={labels}
                onChange={(e) => setLabels(e.target.value)}
                placeholder="feat, ui"
                className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-[11px] outline-none focus:border-sky-500"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-zinc-500">Assignees (comma-sep)</span>
              <input
                value={assignees}
                onChange={(e) => setAssignees(e.target.value)}
                placeholder="@me"
                className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-[11px] outline-none focus:border-sky-500"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              onClick={onClose}
              className="rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-zinc-200 hover:bg-zinc-700"
            >
              Cancel
            </button>
            <button
              disabled={!title.trim() || base === head || creating}
              onClick={handleSubmit}
              className="rounded-lg bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
            >
              {creating ? "Creating PR…" : draft ? "Create Draft PR" : "Create Pull Request"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
