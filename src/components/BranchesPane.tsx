import React, { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ConfirmState, LocalRepo } from "../types";

interface Props {
  repo: LocalRepo;
  localBranches: string[];
  remoteBranches: string[];
  stashes: string[];
  onAction: (action: string) => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
  askConfirm: (c: ConfirmState) => void;
}

export const BranchesPane: React.FC<Props> = ({
  repo,
  localBranches,
  remoteBranches,
  stashes,
  onAction,
  onRefresh,
  notify,
  askConfirm,
}) => {
  const [newBranch, setNewBranch] = useState("");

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

        <div className="flex flex-col gap-1">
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
                  className="rounded bg-zinc-950/70 px-3 py-1 font-mono text-[11px] text-zinc-400"
                >
                  {rb}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Stashes ({stashes.length})</h3>
          <button
            onClick={() => onAction("stash")}
            className="rounded bg-zinc-800 px-2.5 py-1 text-[11px] hover:bg-zinc-700"
          >
            Stash All
          </button>
        </div>
        {stashes.length === 0 ? (
          <p className="text-xs text-zinc-500">No stashes.</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {stashes.map((s) => (
              <div
                key={s}
                className="rounded bg-zinc-950 px-3 py-2 font-mono text-[11px] text-zinc-300"
              >
                {s}
              </div>
            ))}
            <div className="mt-2 flex gap-2">
              <button
                onClick={() => onAction("stash_pop")}
                className="rounded bg-sky-600 px-3 py-1 text-xs font-medium text-white hover:bg-sky-500"
              >
                Pop Latest
              </button>
              <button
                onClick={() =>
                  askConfirm({
                    title: "Drop latest stash?",
                    description: "This permanently removes the top stash entry.",
                    confirmLabel: "Drop Stash",
                    danger: true,
                    onConfirm: () => onAction("stash_drop"),
                  })
                }
                className="rounded border border-rose-800 px-3 py-1 text-xs text-rose-300 hover:bg-rose-950"
              >
                Drop Latest
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
