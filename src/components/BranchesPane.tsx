import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { DiffViewer } from "./DiffViewer";
import type { ConfirmState, DiffResult, LocalRepo } from "../types";

interface WorktreeItem {
  path: string;
  branch: string;
  head: string;
}

interface SubmoduleItem {
  status: string;
  hash: string;
  path: string;
}

interface Props {
  repo: LocalRepo;
  account?: string | null;
  localBranches: string[];
  remoteBranches: string[];
  stashes: string[];
  onAction: (action: string) => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
  askConfirm: (c: ConfirmState) => void;
}

interface BranchesCacheEntry {
  tags: string[];
  worktrees: WorktreeItem[];
  submodules: SubmoduleItem[];
}
const branchesCache = new Map<string, BranchesCacheEntry>();

export const BranchesPane: React.FC<Props> = ({
  repo,
  account,
  localBranches,
  remoteBranches,
  stashes,
  onAction,
  onRefresh,
  notify,
  askConfirm,
}) => {
  const [newBranch, setNewBranch] = useState("");
  const [stashMsg, setStashMsg] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [newTag, setNewTag] = useState("");
  const [newTagMsg, setNewTagMsg] = useState("");
  const [reflog, setReflog] = useState<string[]>([]);
  const [showReflog, setShowReflog] = useState(false);
  const [preflight, setPreflight] = useState<Record<string, boolean | null>>({});
  const [stashPreviewIdx, setStashPreviewIdx] = useState<number | null>(null);
  const [stashPreviewDiff, setStashPreviewDiff] = useState<DiffResult | null>(null);
  const [worktrees, setWorktrees] = useState<WorktreeItem[]>([]);
  const [newWtDir, setNewWtDir] = useState("");
  const [newWtBranch, setNewWtBranch] = useState("");
  const [submodules, setSubmodules] = useState<SubmoduleItem[]>([]);

  void onAction;

  const loadTags = () => {
    invoke<string[]>("list_tags", { path: repo.path })
      .then((list) => {
        setTags(list);
        const cur = branchesCache.get(repo.path) ?? { tags: [], worktrees: [], submodules: [] };
        branchesCache.set(repo.path, { ...cur, tags: list });
      })
      .catch(() => setTags([]));
  };

  const loadExtras = () => {
    invoke<WorktreeItem[]>("list_worktrees", { path: repo.path })
      .then((list) => {
        setWorktrees(list);
        const cur = branchesCache.get(repo.path) ?? { tags: [], worktrees: [], submodules: [] };
        branchesCache.set(repo.path, { ...cur, worktrees: list });
      })
      .catch(() => setWorktrees([]));
    invoke<SubmoduleItem[]>("list_submodules", { path: repo.path })
      .then((list) => {
        setSubmodules(list);
        const cur = branchesCache.get(repo.path) ?? { tags: [], worktrees: [], submodules: [] };
        branchesCache.set(repo.path, { ...cur, submodules: list });
      })
      .catch(() => setSubmodules([]));
  };

  useEffect(() => {
    const cached = branchesCache.get(repo.path);
    if (cached) {
      setTags(cached.tags);
      setWorktrees(cached.worktrees);
      setSubmodules(cached.submodules);
    }
    loadTags();
    loadExtras();
    setShowReflog(false);
    setReflog([]);
    setPreflight({});
    setStashPreviewIdx(null);
    setStashPreviewDiff(null);
  }, [repo.path]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDelete = (branch: string) => {
    askConfirm({
      title: `Delete branch '${branch}'?`,
      description: `Attempts a safe delete (\`git branch -d\`). If unmerged, you'll be offered force delete.`,
      confirmLabel: "Delete",
      danger: true,
      onConfirm: async () => {
        try {
          const msg = await invoke<string>("delete_branch", {
            path: repo.path,
            branch,
            force: false,
          });
          notify(msg);
          await onRefresh();
        } catch (err) {
          const errStr = String(err);
          if (errStr.toLowerCase().includes("not fully merged")) {
            askConfirm({
              title: `Branch '${branch}' is not fully merged`,
              description: `${errStr}\n\nForce delete it with \`git branch -D\`?`,
              confirmLabel: "Force Delete",
              danger: true,
              onConfirm: async () => {
                try {
                  const msg = await invoke<string>("delete_branch", {
                    path: repo.path,
                    branch,
                    force: true,
                  });
                  notify(msg);
                  await onRefresh();
                } catch (e2) {
                  notify(String(e2));
                }
              },
            });
          } else {
            notify(errStr);
          }
        }
      },
    });
  };

  return (
    <div className="grid h-full grid-cols-1 gap-4 overflow-y-auto md:grid-cols-2">
      {/* Local & Remote Branches */}
      <div className="flex flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
        <h3 className="text-sm font-semibold">Local Branches ({localBranches.length})</h3>
        <div className="flex gap-1.5 text-xs">
          <input
            value={newBranch}
            onChange={(e) => setNewBranch(e.target.value)}
            placeholder="new-branch-name"
            className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 outline-none focus:border-sky-500"
          />
          <button
            disabled={!newBranch.trim()}
            onClick={async () => {
              try {
                const msg = await invoke<string>("checkout_branch", {
                  path: repo.path,
                  branch: newBranch.trim(),
                  createNew: true,
                });
                notify(msg);
                setNewBranch("");
                await onRefresh();
              } catch (err) {
                notify(String(err));
              }
            }}
            className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500 disabled:opacity-40"
          >
            Create & Switch
          </button>
        </div>

        <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
          {localBranches.map((b) => (
            <div
              key={b}
              className="flex items-center justify-between rounded bg-zinc-950 px-3 py-1.5 text-xs"
            >
              <span
                className={
                  b === repo.branch
                    ? "font-semibold text-sky-300"
                    : "text-zinc-200"
                }
              >
                {b === repo.branch ? `● ${b}` : b}
              </span>
              {b !== repo.branch && (
                <div className="flex gap-1">
                  <button
                    onClick={async () => {
                      try {
                        const msg = await invoke<string>("checkout_branch", {
                          path: repo.path,
                          branch: b,
                          createNew: false,
                        });
                        notify(msg);
                        await onRefresh();
                      } catch (err) {
                        notify(String(err));
                      }
                    }}
                    className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] hover:bg-zinc-700"
                  >
                    Checkout
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        const ok = await invoke<boolean>("conflict_preflight", {
                          path: repo.path,
                          targetBranch: b,
                        });
                        setPreflight((prev) => ({ ...prev, [b]: ok }));
                        notify(
                          ok
                            ? `Clean merge with '${b}' (no conflicts)`
                            : `Conflicts detected merging '${b}' into '${repo.branch}'`
                        );
                      } catch (err) {
                        notify(String(err));
                      }
                    }}
                    className={`rounded px-2 py-0.5 text-[10px] ${
                      preflight[b] === true
                        ? "bg-emerald-600/25 text-emerald-300"
                        : preflight[b] === false
                        ? "bg-rose-600/25 text-rose-300"
                        : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                    }`}
                    title="Dry-run conflict check (git merge-tree --write-tree)"
                  >
                    {preflight[b] === true
                      ? "✓ Clean"
                      : preflight[b] === false
                      ? "✕ Conflict"
                      : "Check"}
                  </button>
                  <button
                    onClick={() =>
                      askConfirm({
                        title: `Merge '${b}' into '${repo.branch}'?`,
                        description: `Runs \`git merge --no-edit ${b}\`.`,
                        confirmLabel: "Merge",
                        onConfirm: async () => {
                          try {
                            const msg = await invoke<string>("merge_branch", {
                              path: repo.path,
                              branch: b,
                            });
                            notify(msg || `Merged ${b}`);
                            await onRefresh();
                          } catch (err) {
                            notify(String(err));
                          }
                        },
                      })
                    }
                    className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] text-sky-300 hover:bg-zinc-700"
                  >
                    Merge
                  </button>
                  <button
                    onClick={() => handleDelete(b)}
                    className="rounded border border-rose-900 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-950"
                  >
                    Del
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {remoteBranches.length > 0 && (
          <div className="mt-2 border-t border-zinc-800 pt-3">
            <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Remote Branches ({remoteBranches.length})
            </h4>
            <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
              {remoteBranches.map((rb) => (
                <div
                  key={rb}
                  className="flex items-center justify-between rounded bg-zinc-950/70 px-3 py-1 font-mono text-[11px] text-zinc-400"
                >
                  <span className="truncate">{rb}</span>
                  <button
                    onClick={async () => {
                      try {
                        const msg = await invoke<string>("checkout_remote_branch", {
                          path: repo.path,
                          remoteBranch: rb,
                        });
                        notify(msg || `Checked out ${rb}`);
                        await onRefresh();
                      } catch (err) {
                        notify(String(err));
                      }
                    }}
                    className="ml-2 shrink-0 rounded bg-zinc-800 px-2 py-0.5 font-sans text-[10px] text-zinc-200 hover:bg-zinc-700"
                  >
                    Track
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Named Stashes + Tags + Reflog */}
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
          <h3 className="mb-2 text-sm font-semibold">Stashes ({stashes.length})</h3>
          <div className="mb-2.5 flex gap-1.5 text-xs">
            <input
              value={stashMsg}
              onChange={(e) => setStashMsg(e.target.value)}
              placeholder="Optional stash message..."
              className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 outline-none focus:border-sky-500"
            />
            <button
              onClick={async () => {
                try {
                  const msg = await invoke<string>("stash_save_named", {
                    path: repo.path,
                    message: stashMsg,
                  });
                  notify(msg || "Stashed changes");
                  setStashMsg("");
                  await onRefresh();
                } catch (err) {
                  notify(String(err));
                }
              }}
              className="rounded bg-zinc-800 px-3 py-1.5 text-[11px] font-medium hover:bg-zinc-700"
            >
              Stash All
            </button>
          </div>
          {stashes.length === 0 ? (
            <p className="text-xs text-zinc-500">No stashes.</p>
          ) : (
            <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto">
              {stashes.map((s, idx) => (
                <div
                  key={`${s}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded bg-zinc-950 px-3 py-2 text-[11px]"
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-zinc-300" title={s}>
                    {s}
                  </span>
                  <div className="flex shrink-0 gap-1">
                    <button
                      onClick={async () => {
                        try {
                          const msg = await invoke<string>("stash_apply_idx", {
                            path: repo.path,
                            index: idx,
                          });
                          notify(msg || `Applied stash@{${idx}}`);
                          await onRefresh();
                        } catch (err) {
                          notify(String(err));
                        }
                      }}
                      className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] hover:bg-zinc-700"
                    >
                      Apply
                    </button>
                    <button
                      onClick={async () => {
                        if (stashPreviewIdx === idx) {
                          setStashPreviewIdx(null);
                          setStashPreviewDiff(null);
                          return;
                        }
                        try {
                          const d = await invoke<DiffResult>("stash_diff", {
                            path: repo.path,
                            idx,
                          });
                          setStashPreviewIdx(idx);
                          setStashPreviewDiff(d);
                        } catch (err) {
                          notify(String(err));
                        }
                      }}
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        stashPreviewIdx === idx
                          ? "bg-sky-600/30 text-sky-200"
                          : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                      }`}
                    >
                      Diff
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          const msg = await invoke<string>("stash_pop_idx", {
                            path: repo.path,
                            index: idx,
                          });
                          notify(msg || `Popped stash@{${idx}}`);
                          await onRefresh();
                        } catch (err) {
                          notify(String(err));
                        }
                      }}
                      className="rounded bg-sky-600 px-1.5 py-0.5 text-[10px] text-white hover:bg-sky-500"
                    >
                      Pop
                    </button>
                    <button
                      onClick={() =>
                        askConfirm({
                          title: `Drop stash@{${idx}}?`,
                          description: s,
                          confirmLabel: "Drop",
                          danger: true,
                          onConfirm: async () => {
                            try {
                              const msg = await invoke<string>("stash_drop_idx", {
                                path: repo.path,
                                index: idx,
                              });
                              notify(msg || `Dropped stash@{${idx}}`);
                              await onRefresh();
                            } catch (err) {
                              notify(String(err));
                            }
                          },
                        })
                      }
                      className="rounded border border-rose-900 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-950"
                    >
                      Drop
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Tags */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
          <h3 className="mb-2 text-sm font-semibold">Tags ({tags.length})</h3>
          <div className="mb-2 flex gap-1.5 text-xs">
            <input
              value={newTag}
              onChange={(e) => setNewTag(e.target.value)}
              placeholder="v1.0.0"
              className="w-28 rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 outline-none focus:border-sky-500"
            />
            <input
              value={newTagMsg}
              onChange={(e) => setNewTagMsg(e.target.value)}
              placeholder="Optional message"
              className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 outline-none focus:border-sky-500"
            />
            <button
              disabled={!newTag.trim()}
              onClick={async () => {
                try {
                  const msg = await invoke<string>("create_tag", {
                    path: repo.path,
                    name: newTag.trim(),
                    message: newTagMsg,
                  });
                  notify(msg || `Created tag ${newTag.trim()}`);
                  setNewTag("");
                  setNewTagMsg("");
                  loadTags();
                } catch (err) {
                  notify(String(err));
                }
              }}
              className="rounded bg-sky-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-sky-500 disabled:opacity-40"
            >
              Create
            </button>
          </div>
          {tags.length === 0 ? (
            <p className="text-xs text-zinc-500">No tags yet.</p>
          ) : (
            <div className="flex max-h-36 flex-col gap-1 overflow-y-auto">
              {tags.map((t) => (
                <div
                  key={t}
                  className="flex items-center justify-between rounded bg-zinc-950 px-3 py-1 font-mono text-[11px] text-zinc-300"
                >
                  <span>{t}</span>
                  <div className="flex gap-1 font-sans">
                    <button
                      onClick={async () => {
                        try {
                          const msg = await invoke<string>("push_tag", {
                            path: repo.path,
                            name: t,
                            account: account ?? null,
                          });
                          notify(msg || `Pushed ${t}`);
                        } catch (err) {
                          notify(String(err));
                        }
                      }}
                      className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-zinc-700"
                    >
                      Push
                    </button>
                    <button
                      onClick={() =>
                        askConfirm({
                          title: `Delete local tag '${t}'?`,
                          description: "Removes tag locally (`git tag -d`).",
                          confirmLabel: "Delete",
                          danger: true,
                          onConfirm: async () => {
                            try {
                              await invoke("delete_tag", { path: repo.path, name: t });
                              notify(`Deleted tag ${t}`);
                              loadTags();
                            } catch (err) {
                              notify(String(err));
                            }
                          },
                        })
                      }
                      className="rounded border border-rose-900 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-950"
                    >
                      Del
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Reflog / Undo Time-Machine */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Reflog (Recovery)</h3>
            <button
              onClick={async () => {
                if (!showReflog) {
                  try {
                    const rows = await invoke<string[]>("list_reflog", { path: repo.path });
                    setReflog(rows);
                  } catch (err) {
                    notify(String(err));
                  }
                }
                setShowReflog((s) => !s);
              }}
              className="rounded bg-zinc-800 px-2.5 py-1 text-[11px] hover:bg-zinc-700"
            >
              {showReflog ? "Hide" : "Load Reflog"}
            </button>
          </div>
          {showReflog && (
            <div className="mt-2 flex max-h-52 flex-col gap-1 overflow-y-auto">
              {reflog.map((line, i) => {
                const sha = line.trim().split(/\s+/)[0] || "";
                return (
                  <div
                    key={`${line}-${i}`}
                    className="flex items-center justify-between gap-2 rounded bg-zinc-950 px-2.5 py-1.5 font-mono text-[10.5px] text-zinc-400"
                  >
                    <span className="min-w-0 flex-1 truncate" title={line}>
                      {line}
                    </span>
                    {sha && (
                      <div className="flex shrink-0 items-center gap-1 font-sans text-[10px]">
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText(sha);
                            notify(`Copied ${sha}`);
                          }}
                          className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300 hover:bg-zinc-700"
                          title="Copy SHA"
                        >
                          Copy
                        </button>
                        <button
                          onClick={() =>
                            askConfirm({
                              title: `Soft reset HEAD to ${sha}?`,
                              description:
                                "Moves HEAD to this reflog entry while keeping your working tree and staged changes.",
                              confirmLabel: "Soft Reset",
                              onConfirm: async () => {
                                try {
                                  const msg = await invoke<string>("reset_to_ref", {
                                    path: repo.path,
                                    target: sha,
                                    mode: "soft",
                                  });
                                  notify(msg);
                                  await onRefresh();
                                } catch (err) {
                                  notify(String(err));
                                }
                              },
                            })
                          }
                          className="rounded bg-zinc-800 px-1.5 py-0.5 text-sky-300 hover:bg-zinc-700"
                          title="git reset --soft"
                        >
                          Soft
                        </button>
                        <button
                          onClick={() =>
                            askConfirm({
                              title: `Hard reset HEAD to ${sha}?`,
                              description:
                                "Moves HEAD to this entry and DISCARDS all uncommitted changes.",
                              confirmLabel: "Hard Reset",
                              danger: true,
                              onConfirm: async () => {
                                try {
                                  const msg = await invoke<string>("reset_to_ref", {
                                    path: repo.path,
                                    target: sha,
                                    mode: "hard",
                                  });
                                  notify(msg);
                                  await onRefresh();
                                } catch (err) {
                                  notify(String(err));
                                }
                              },
                            })
                          }
                          className="rounded border border-rose-900 px-1.5 py-0.5 text-rose-300 hover:bg-rose-950"
                          title="git reset --hard"
                        >
                          Hard
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Stash Diff Preview */}
        {stashPreviewIdx !== null && (
          <div className="h-60 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
            <DiffViewer
              diff={stashPreviewDiff}
              wrap={true}
              title={`stash@{${stashPreviewIdx}}`}
              emptyText="No diff in this stash."
            />
          </div>
        )}

        {/* Worktrees Manager */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
          <h3 className="mb-2 text-sm font-semibold">Worktrees ({worktrees.length})</h3>
          <div className="mb-2 flex gap-1.5 text-xs">
            <input
              value={newWtDir}
              onChange={(e) => setNewWtDir(e.target.value)}
              placeholder="Folder path (e.g. E:\wt-feat)"
              className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 outline-none focus:border-sky-500"
            />
            <input
              value={newWtBranch}
              onChange={(e) => setNewWtBranch(e.target.value)}
              placeholder="branch"
              className="w-28 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 outline-none focus:border-sky-500"
            />
            <button
              disabled={!newWtDir.trim() || !newWtBranch.trim()}
              onClick={async () => {
                try {
                  const msg = await invoke<string>("add_worktree", {
                    path: repo.path,
                    dir: newWtDir.trim(),
                    branch: newWtBranch.trim(),
                  });
                  notify(msg);
                  setNewWtDir("");
                  setNewWtBranch("");
                  loadExtras();
                } catch (err) {
                  notify(String(err));
                }
              }}
              className="rounded bg-sky-600 px-2.5 py-1 font-medium text-white hover:bg-sky-500 disabled:opacity-40"
            >
              Add
            </button>
          </div>
          <div className="flex flex-col gap-1">
            {worktrees.map((wt) => (
              <div
                key={wt.path}
                className="flex items-center justify-between gap-2 rounded bg-zinc-950 px-2.5 py-1 text-[11px]"
              >
                <span className="min-w-0 flex-1 truncate font-mono text-zinc-300" title={wt.path}>
                  {wt.path}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-sky-300">
                  {wt.branch || wt.head}
                </span>
                {wt.path.toLowerCase() !== repo.path.toLowerCase() && (
                  <button
                    onClick={async () => {
                      try {
                        notify(
                          await invoke<string>("remove_worktree", {
                            path: repo.path,
                            dir: wt.path,
                          })
                        );
                        loadExtras();
                      } catch (err) {
                        notify(String(err));
                      }
                    }}
                    className="rounded border border-rose-900 px-1.5 py-0.5 text-[9.5px] text-rose-300 hover:bg-rose-950"
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Submodules Manager */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">Submodules ({submodules.length})</h3>
            <button
              onClick={async () => {
                try {
                  notify(await invoke<string>("update_submodules", { path: repo.path }));
                  loadExtras();
                } catch (err) {
                  notify(String(err));
                }
              }}
              className="rounded bg-zinc-800 px-2.5 py-1 text-[11px] hover:bg-zinc-700"
            >
              Init / Update All
            </button>
          </div>
          {submodules.length === 0 ? (
            <p className="text-xs text-zinc-500">No submodules in this repository.</p>
          ) : (
            <div className="flex flex-col gap-1">
              {submodules.map((sm) => (
                <div
                  key={sm.path}
                  className="flex items-center justify-between rounded bg-zinc-950 px-2.5 py-1 font-mono text-[11px]"
                >
                  <span className="truncate text-zinc-200">{sm.path}</span>
                  <span className="text-[10px] text-sky-300">
                    {sm.status.trim() || "ok"} · {sm.hash}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
