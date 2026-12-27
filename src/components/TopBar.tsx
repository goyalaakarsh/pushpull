import React, { useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Cloud,
  FolderPlus,
  GitBranch,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Star,
  Trash2,
  Upload,
  UserCheck,
} from "lucide-react";
import { ContextMenu, type ContextMenuState } from "./ContextMenu";
import type {
  ConfirmState,
  GhAccount,
  LocalRepo,
  RemoteRepo,
} from "../types";

interface Props {
  accounts: GhAccount[];
  selectedAccount: string;
  onSelectAccount: (acct: string) => void;
  onSwitchGhAccount: (username: string) => void;
  localRepos: LocalRepo[];
  remoteRepos: RemoteRepo[];
  remoteByAccount: Record<string, RemoteRepo[]>;
  resolveAccount: (repo: LocalRepo) => string | null;
  pinnedPaths: string[];
  onTogglePin: (path: string) => void;
  selectedLocal: LocalRepo | null;
  selectedRemote: RemoteRepo | null;
  onSelectLocal: (path: string) => void;
  onSelectRemote: (repo: RemoteRepo) => void;
  localBranches: string[];
  remoteBranches: string[];
  stashes: string[];
  lastFetchedTs?: number;
  remoteError: string | null;
  syncing: boolean;
  actionBusy: boolean;
  identityMismatch: boolean;
  expectedEmail?: string;
  onFixIdentity: () => void;
  onAction: (action: string) => void;
  onRefreshRepo: () => Promise<void>;
  onRefreshAll: () => void;
  onNewRepo: () => void;
  onOpenBulk: () => void;
  onOpenBranches?: () => void;
  onOpenPrs?: () => void;
  onOpenSettings: () => void;
  repoDropdownOpen: boolean;
  setRepoDropdownOpen: (v: boolean) => void;
  branchDropdownOpen: boolean;
  setBranchDropdownOpen: (v: boolean) => void;
  notify: (msg: string) => void;
  askConfirm: (c: ConfirmState) => void;
}

const normalize = (p: string) => p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();

function formatRelativeFetch(ts?: number): string {
  if (!ts) return "Not fetched this session";
  const secs = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (secs < 10) return "Last fetched just now";
  if (secs < 60) return `Last fetched ${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `Last fetched ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `Last fetched ${hrs}h ago`;
}

export const TopBar: React.FC<Props> = ({
  accounts,
  selectedAccount,
  onSelectAccount,
  onSwitchGhAccount,
  localRepos,
  remoteRepos,
  remoteByAccount,
  resolveAccount,
  pinnedPaths,
  onTogglePin,
  selectedLocal,
  selectedRemote,
  onSelectLocal,
  onSelectRemote,
  localBranches,
  remoteBranches,
  stashes,
  lastFetchedTs,
  remoteError,
  syncing,
  actionBusy,
  identityMismatch,
  expectedEmail,
  onFixIdentity,
  onAction,
  onRefreshRepo,
  onRefreshAll,
  onNewRepo,
  onOpenBulk,
  onOpenBranches,
  onOpenSettings,
  repoDropdownOpen,
  setRepoDropdownOpen,
  branchDropdownOpen,
  setBranchDropdownOpen,
  notify,
  askConfirm,
}) => {
  const [repoFilter, setRepoFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "dirty" | "ahead" | "behind" | "remote">("all");
  const [branchFilter, setBranchFilter] = useState("");
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);

  const openRepoMenu = (e: React.MouseEvent, r: LocalRepo, pinned: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          label: pinned ? "Unpin repository" : "Pin repository",
          onClick: () => onTogglePin(r.path),
        },
        {
          label: "Show worktrees & branches",
          onClick: () => {
            onSelectLocal(r.path);
            setRepoDropdownOpen(false);
            onOpenBranches?.();
          },
        },
        {
          label: "Repository settings…",
          onClick: () => {
            onSelectLocal(r.path);
            setRepoDropdownOpen(false);
            onOpenSettings();
          },
        },
        {
          label: "Copy repo name",
          onClick: () => {
            navigator.clipboard.writeText(r.name);
            notify(`Copied ${r.name}`);
          },
        },
        {
          label: "Copy repo path",
          onClick: () => {
            navigator.clipboard.writeText(r.path);
            notify(`Copied ${r.path}`);
          },
        },
        { divider: true, label: "" },
        {
          label: "View on GitHub",
          disabled: !r.github_web_url,
          onClick: () => {
            if (r.github_web_url) {
              invoke("open_external", { target: r.github_web_url, kind: "browser" });
            }
          },
        },
        {
          label: "Open in Terminal",
          onClick: () => invoke("open_external", { target: r.path, kind: "terminal" }),
        },
        {
          label: "Show in Explorer",
          onClick: () => invoke("open_external", { target: r.path, kind: "explorer" }),
        },
        {
          label: "Open in VS Code",
          onClick: () => invoke("open_external", { target: r.path, kind: "vscode" }),
        },
        ...(pinned
          ? [
              { divider: true, label: "" },
              {
                label: "Remove from Pinned",
                danger: true,
                onClick: () => onTogglePin(r.path),
              },
            ]
          : []),
      ],
    });
  };
  const [newBranchName, setNewBranchName] = useState("");
  const repoInputRef = useRef<HTMLInputElement | null>(null);
  const branchInputRef = useRef<HTMLInputElement | null>(null);

  const pinnedSet = useMemo(() => new Set(pinnedPaths.map(normalize)), [pinnedPaths]);
  const activeGhAccount = accounts.find((a) => a.active)?.username ?? "";

  const accountRemoteSets = useMemo(() => {
    const map: Record<string, Set<string>> = {};
    for (const [acct, list] of Object.entries(remoteByAccount)) {
      map[acct] = new Set(list.map((r) => r.name_with_owner.toLowerCase()));
    }
    return map;
  }, [remoteByAccount]);

  const filteredLocals = useMemo(() => {
    if (statusFilter === "remote") return [];
    const q = repoFilter.trim().toLowerCase();
    return localRepos
      .filter((r) => {
        if (selectedAccount === "all") return true;
        const resolved = resolveAccount(r);
        if (resolved && resolved.toLowerCase() === selectedAccount.toLowerCase()) {
          return true;
        }
        const key = `${r.owner}/${r.name}`.toLowerCase();
        return Boolean(accountRemoteSets[selectedAccount]?.has(key));
      })
      .filter((r) => {
        if (statusFilter === "dirty") return r.dirty_count > 0;
        if (statusFilter === "ahead") return r.ahead > 0;
        if (statusFilter === "behind") return r.behind > 0;
        return true;
      })
      .filter((r) => {
        if (!q) return true;
        // Match repo name by default (like GitHub Desktop). If user types `/`, match `owner/name`.
        if (q.includes("/")) {
          return `${r.owner}/${r.name}`.toLowerCase().includes(q);
        }
        return r.name.toLowerCase().includes(q);
      });
  }, [localRepos, selectedAccount, repoFilter, statusFilter, resolveAccount, accountRemoteSets]);

  const pinnedLocals = useMemo(
    () => filteredLocals.filter((r) => pinnedSet.has(normalize(r.path))),
    [filteredLocals, pinnedSet]
  );
  const unpinnedLocals = useMemo(
    () => filteredLocals.filter((r) => !pinnedSet.has(normalize(r.path))),
    [filteredLocals, pinnedSet]
  );

  const filteredRemotes = useMemo(() => {
    if (statusFilter === "dirty" || statusFilter === "ahead" || statusFilter === "behind") {
      return [];
    }
    const q = repoFilter.trim().toLowerCase();
    return remoteRepos.filter((r) => {
      if (!q) return true;
      if (q.includes("/")) {
        return r.name_with_owner.toLowerCase().includes(q);
      }
      return r.name.toLowerCase().includes(q);
    });
  }, [remoteRepos, repoFilter, statusFilter]);

  const filteredLocalBranches = useMemo(() => {
    const q = branchFilter.trim().toLowerCase();
    return localBranches.filter((b) => !q || b.toLowerCase().includes(q));
  }, [localBranches, branchFilter]);

  const filteredRemoteBranches = useMemo(() => {
    const q = branchFilter.trim().toLowerCase();
    return remoteBranches
      .filter((b) => b.includes("/"))
      .filter((b) => !q || b.toLowerCase().includes(q));
  }, [remoteBranches, branchFilter]);

  // Smart primary sync button state (exact GitHub Desktop model)
  const hasRemote = Boolean(selectedLocal?.remote_url);
  const canPublish =
    hasRemote &&
    selectedLocal &&
    !selectedLocal.has_upstream &&
    !selectedLocal.is_detached &&
    !selectedLocal.is_unborn;
  const shouldPull = hasRemote && (selectedLocal?.behind ?? 0) > 0;
  const shouldPush = hasRemote && (selectedLocal?.ahead ?? 0) > 0 && !shouldPull;

  const syncTitle = canPublish
    ? "Publish branch"
    : shouldPull
    ? `Pull origin (${selectedLocal!.behind}↓)`
    : shouldPush
    ? `Push origin (${selectedLocal!.ahead}↑)`
    : "Fetch origin";

  const syncSubtitle = canPublish
    ? "No upstream branch yet"
    : shouldPull
    ? "Fast-forward pull"
    : shouldPush
    ? `${selectedLocal!.ahead} commit${selectedLocal!.ahead === 1 ? "" : "s"} to push`
    : formatRelativeFetch(lastFetchedTs);

  const syncAction = canPublish
    ? "publish"
    : shouldPull
    ? "pull_ff"
    : shouldPush
    ? "push"
    : "fetch";

  const handleDeleteBranch = (branch: string) => {
    if (!selectedLocal) return;
    askConfirm({
      title: `Delete branch '${branch}'?`,
      description: `Attempts a safe delete (\`git branch -d\`). If unmerged, you'll be offered force delete.`,
      confirmLabel: "Delete",
      danger: true,
      onConfirm: async () => {
        try {
          const msg = await invoke<string>("delete_branch", {
            path: selectedLocal.path,
            branch,
            force: false,
          });
          notify(msg);
          await onRefreshRepo();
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
                    path: selectedLocal.path,
                    branch,
                    force: true,
                  });
                  notify(msg);
                  await onRefreshRepo();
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
    <header className="relative z-30 flex h-[50px] shrink-0 items-center border-b border-zinc-800 bg-zinc-900 select-none">
      {/* 1. CURRENT REPOSITORY DROPDOWN */}
      <div className="relative h-full w-[286px] shrink-0 border-r border-zinc-800">
        <button
          onClick={() => {
            const next = !repoDropdownOpen;
            setBranchDropdownOpen(false);
            setRepoDropdownOpen(next);
            if (next) {
              setRepoFilter("");
              setTimeout(() => repoInputRef.current?.focus(), 15);
            }
          }}
          className={`flex h-full w-full items-center justify-between gap-2 px-3 text-left transition hover:bg-zinc-800/70 ${
            repoDropdownOpen ? "bg-zinc-800/80" : ""
          }`}
          title="Switch repository (Ctrl+K)"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            {selectedRemote ? (
              <Cloud size={15} className="shrink-0 text-zinc-400" />
            ) : (
              <GitBranch size={15} className="shrink-0 text-sky-400" />
            )}
            <div className="min-w-0">
              <div className="text-[10px] leading-3 text-zinc-500">
                Current repository
              </div>
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[13px] font-semibold text-zinc-100">
                  {selectedRemote
                    ? selectedRemote.name
                    : selectedLocal?.name ?? "Select repository…"}
                </span>
                {selectedLocal && !selectedRemote && (
                  <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-[1px] text-[9px] text-zinc-400">
                    {selectedLocal.owner}
                  </span>
                )}
              </div>
            </div>
          </div>
          <ChevronDown size={14} className="shrink-0 text-zinc-500" />
        </button>

        {repoDropdownOpen && (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setRepoDropdownOpen(false)}
            />
            <div className="absolute left-0 top-full z-50 flex h-[calc(100vh-50px)] w-full flex-col overflow-hidden border-r border-zinc-700 bg-zinc-900 shadow-2xl">
              <div className="flex flex-col gap-2 border-b border-zinc-800 p-2.5">
                <div className="relative">
                  <Search
                    size={13}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
                  />
                  <input
                    ref={repoInputRef}
                    value={repoFilter}
                    onChange={(e) => setRepoFilter(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && filteredLocals[0]) {
                        onSelectLocal(filteredLocals[0].path);
                        setRepoDropdownOpen(false);
                      }
                    }}
                    placeholder="Filter repositories…"
                    className="w-full rounded-md border border-zinc-700 bg-zinc-950 py-1.5 pl-8 pr-2 text-xs outline-none focus:border-sky-500"
                  />
                </div>
                <div className="flex flex-wrap gap-1 text-[10px]">
                  <button
                    onClick={() => onSelectAccount("all")}
                    className={`rounded px-2 py-0.5 ${
                      selectedAccount === "all"
                        ? "bg-sky-600 font-medium text-white"
                        : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    All
                  </button>
                  {accounts.map((a) => (
                    <button
                      key={a.username}
                      onClick={() => onSelectAccount(a.username)}
                      className={`flex items-center gap-1 rounded px-2 py-0.5 ${
                        selectedAccount === a.username
                          ? "bg-sky-600 font-medium text-white"
                          : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          a.active ? "bg-emerald-400" : "bg-zinc-500"
                        }`}
                      />
                      {a.username}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1 text-[10px]">
                  {(
                    [
                      ["all", "All"],
                      ["dirty", "Dirty"],
                      ["ahead", "Ahead"],
                      ["behind", "Behind"],
                      ["remote", "Remote"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setStatusFilter(id)}
                      className={`rounded px-1.5 py-0.5 ${
                        statusFilter === id
                          ? "bg-zinc-700 font-medium text-zinc-100"
                          : "bg-zinc-950 text-zinc-500 hover:text-zinc-200"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                {pinnedLocals.length > 0 && (
                  <>
                    <div className="px-2 py-1 text-[9px] font-semibold uppercase tracking-wider text-amber-400/80">
                      Pinned
                    </div>
                    {pinnedLocals.map((r) => (
                      <RepoRow
                        key={r.path}
                        repo={r}
                        active={selectedLocal?.path === r.path && !selectedRemote}
                        pinned
                        onTogglePin={() => onTogglePin(r.path)}
                        onContextMenu={(e) => openRepoMenu(e, r, true)}
                        onClick={() => {
                          onSelectLocal(r.path);
                          setRepoDropdownOpen(false);
                        }}
                      />
                    ))}
                  </>
                )}

                {unpinnedLocals.length > 0 && (
                  <>
                    <div className="px-2 py-1 text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                      Local ({unpinnedLocals.length})
                    </div>
                    {unpinnedLocals.map((r) => (
                      <RepoRow
                        key={r.path}
                        repo={r}
                        active={selectedLocal?.path === r.path && !selectedRemote}
                        pinned={false}
                        onTogglePin={() => onTogglePin(r.path)}
                        onContextMenu={(e) => openRepoMenu(e, r, false)}
                        onClick={() => {
                          onSelectLocal(r.path);
                          setRepoDropdownOpen(false);
                        }}
                      />
                    ))}
                  </>
                )}

                {filteredRemotes.length > 0 && (
                  <>
                    <div className="mt-1 px-2 py-1 text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                      Remote Only ({filteredRemotes.length})
                    </div>
                    {filteredRemotes.map((r) => (
                      <button
                        key={r.name_with_owner}
                        onClick={() => {
                          onSelectRemote(r);
                          setRepoDropdownOpen(false);
                        }}
                        className="mb-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-zinc-800/70"
                      >
                        <Cloud size={12} className="shrink-0 text-zinc-500" />
                        <span className="min-w-0 flex-1 truncate text-zinc-200">
                          {r.name}
                        </span>
                        <span className="text-[10px] text-zinc-500">{r.owner}</span>
                        {r.is_private && <Lock size={10} className="text-zinc-500" />}
                      </button>
                    ))}
                  </>
                )}
              </div>

              <div className="flex gap-1.5 border-t border-zinc-800 p-2 text-xs">
                <button
                  onClick={() => {
                    setRepoDropdownOpen(false);
                    onNewRepo();
                  }}
                  className="flex flex-1 items-center justify-center gap-1 rounded-md bg-sky-600 py-1.5 font-medium text-white hover:bg-sky-500"
                >
                  <Plus size={12} /> New Repo
                </button>
                <button
                  onClick={() => {
                    setRepoDropdownOpen(false);
                    onOpenSettings();
                  }}
                  className="flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-zinc-200 hover:bg-zinc-800"
                  title="Add folder or clone by URL"
                >
                  <FolderPlus size={12} /> Add / Clone
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* 2. CURRENT BRANCH DROPDOWN */}
      <div className="relative h-full w-64 shrink-0 border-r border-zinc-800">
        <button
          disabled={!selectedLocal}
          onClick={() => {
            const next = !branchDropdownOpen;
            setRepoDropdownOpen(false);
            setBranchDropdownOpen(next);
            if (next) {
              setBranchFilter("");
              setNewBranchName("");
              setTimeout(() => branchInputRef.current?.focus(), 15);
            }
          }}
          className={`flex h-full w-full items-center justify-between gap-2 px-3 text-left transition hover:bg-zinc-800/70 disabled:opacity-50 ${
            branchDropdownOpen ? "bg-zinc-800/80" : ""
          }`}
          title="Switch or create branch (Ctrl+B)"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <GitBranch
              size={14}
              className={
                selectedLocal?.is_detached
                  ? "shrink-0 text-amber-400"
                  : "shrink-0 text-zinc-400"
              }
            />
            <div className="min-w-0">
              <div className="text-[10px] leading-3 text-zinc-500">Current branch</div>
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[13px] font-semibold text-zinc-100">
                  {selectedLocal?.branch ?? "—"}
                </span>
                {(selectedLocal?.ahead ?? 0) > 0 && (
                  <span className="text-[10px] text-sky-300">↑{selectedLocal!.ahead}</span>
                )}
                {(selectedLocal?.behind ?? 0) > 0 && (
                  <span className="text-[10px] text-rose-300">↓{selectedLocal!.behind}</span>
                )}
              </div>
            </div>
          </div>
          <ChevronDown size={14} className="shrink-0 text-zinc-500" />
        </button>

        {branchDropdownOpen && selectedLocal && (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setBranchDropdownOpen(false)}
            />
            <div className="absolute left-0 top-full z-50 flex h-[calc(100vh-50px)] w-full flex-col overflow-hidden border-r border-zinc-700 bg-zinc-900 shadow-2xl">
              <div className="flex flex-col gap-2 border-b border-zinc-800 p-2.5 text-xs">
                <div className="relative">
                  <Search
                    size={13}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
                  />
                  <input
                    ref={branchInputRef}
                    value={branchFilter}
                    onChange={(e) => setBranchFilter(e.target.value)}
                    placeholder="Filter branches…"
                    className="w-full rounded-md border border-zinc-700 bg-zinc-950 py-1.5 pl-8 pr-2 outline-none focus:border-sky-500"
                  />
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                    placeholder="New branch name…"
                    className="flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] outline-none focus:border-sky-500"
                  />
                  <button
                    disabled={!newBranchName.trim()}
                    onClick={async () => {
                      try {
                        const msg = await invoke<string>("checkout_branch", {
                          path: selectedLocal.path,
                          branch: newBranchName.trim(),
                          createNew: true,
                        });
                        notify(msg);
                        setNewBranchName("");
                        setBranchDropdownOpen(false);
                        await onRefreshRepo();
                      } catch (err) {
                        notify(String(err));
                      }
                    }}
                    className="rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-500 disabled:opacity-40"
                  >
                    Create
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-1.5 text-xs">
                <div className="px-2 py-1 text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                  Local Branches ({filteredLocalBranches.length})
                </div>
                {filteredLocalBranches.map((b) => {
                  const isCurrent = b === selectedLocal.branch;
                  return (
                    <div
                      key={b}
                      className={`group flex items-center justify-between rounded-md px-2.5 py-1.5 ${
                        isCurrent
                          ? "bg-sky-600/20 font-semibold text-sky-300"
                          : "cursor-pointer text-zinc-200 hover:bg-zinc-800/70"
                      }`}
                      onClick={async () => {
                        if (isCurrent) return;
                        try {
                          const msg = await invoke<string>("checkout_branch", {
                            path: selectedLocal.path,
                            branch: b,
                            createNew: false,
                          });
                          notify(msg);
                          setBranchDropdownOpen(false);
                          await onRefreshRepo();
                        } catch (err) {
                          notify(String(err));
                        }
                      }}
                    >
                      <span className="truncate">
                        {isCurrent ? `● ${b}` : b}
                      </span>
                      {!isCurrent && (
                        <div className="flex shrink-0 items-center gap-1 opacity-0 transition group-hover:opacity-100">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              askConfirm({
                                title: `Merge '${b}' into '${selectedLocal.branch}'?`,
                                description: `Runs \`git merge --no-edit ${b}\`. If conflicts happen, you can resolve them right in Changes.`,
                                confirmLabel: "Merge",
                                onConfirm: async () => {
                                  setBranchDropdownOpen(false);
                                  try {
                                    const msg = await invoke<string>("merge_branch", {
                                      path: selectedLocal.path,
                                      branch: b,
                                    });
                                    notify(msg);
                                  } catch (err) {
                                    notify(`Merge needs attention: ${String(err)}`);
                                  } finally {
                                    await onRefreshRepo();
                                  }
                                },
                              });
                            }}
                            className="rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] text-sky-300 hover:bg-zinc-700"
                            title={`Merge ${b} into ${selectedLocal.branch}`}
                          >
                            Merge
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteBranch(b);
                            }}
                            className="text-zinc-500 hover:text-rose-400"
                            title="Delete branch"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}

                {filteredRemoteBranches.length > 0 && (
                  <>
                    <div className="mt-2 px-2 py-1 text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                      Remote ({filteredRemoteBranches.length})
                    </div>
                    {filteredRemoteBranches.map((rb) => (
                      <button
                        key={rb}
                        onClick={async () => {
                          try {
                            const msg = await invoke<string>("checkout_remote_branch", {
                              path: selectedLocal.path,
                              remoteBranch: rb,
                            });
                            notify(msg);
                            setBranchDropdownOpen(false);
                            await onRefreshRepo();
                          } catch (err) {
                            notify(String(err));
                          }
                        }}
                        className="flex w-full items-center justify-between truncate rounded px-2.5 py-1 text-left font-mono text-[11px] text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-100"
                        title={`Checkout and track ${rb}`}
                      >
                        <span className="truncate">{rb}</span>
                        <span className="shrink-0 text-[9px] text-sky-400/70">track</span>
                      </button>
                    ))}
                  </>
                )}

                {stashes.length > 0 && (
                  <div className="mt-2 border-t border-zinc-800 pt-2">
                    <div className="flex items-center justify-between px-2 py-1">
                      <span className="flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                        <Archive size={10} /> Stashes ({stashes.length})
                      </span>
                      <div className="flex gap-1.5 text-[10px]">
                        <button
                          onClick={() => {
                            setBranchDropdownOpen(false);
                            onAction("stash_pop");
                          }}
                          className="text-sky-300 hover:underline"
                        >
                          Pop
                        </button>
                        <button
                          onClick={() =>
                            askConfirm({
                              title: "Drop latest stash?",
                              description: "Removes the top stash entry permanently.",
                              confirmLabel: "Drop",
                              danger: true,
                              onConfirm: () => onAction("stash_drop"),
                            })
                          }
                          className="text-rose-300 hover:underline"
                        >
                          Drop
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end border-t border-zinc-800 p-2">
                <button
                  onClick={() => {
                    setBranchDropdownOpen(false);
                    onAction("stash");
                  }}
                  className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
                >
                  Stash Changes
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* 3. SMART SYNC BUTTON (Fetch / Pull / Push / Publish) */}
      <div className="h-full border-r border-zinc-800">
        {selectedLocal && hasRemote ? (
          <button
            disabled={actionBusy}
            onClick={() => onAction(syncAction)}
            className={`flex h-full min-w-[185px] items-center gap-2.5 px-3.5 text-left transition disabled:opacity-50 ${
              canPublish || shouldPull || shouldPush
                ? "bg-sky-600/15 hover:bg-sky-600/25"
                : "hover:bg-zinc-800/70"
            }`}
          >
            {canPublish ? (
              <Upload size={14} className="shrink-0 text-sky-400" />
            ) : shouldPull ? (
              <ArrowDown size={14} className="shrink-0 text-sky-400" />
            ) : shouldPush ? (
              <ArrowUp size={14} className="shrink-0 text-sky-400" />
            ) : (
              <RefreshCw
                size={14}
                className={`shrink-0 text-zinc-400 ${actionBusy ? "animate-spin" : ""}`}
              />
            )}
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold leading-4 text-zinc-100">
                {syncTitle}
              </div>
              <div className="text-[10px] leading-3 text-zinc-500">
                {syncSubtitle}
              </div>
            </div>
          </button>
        ) : (
          <div className="flex h-full items-center px-3.5 text-[11px] text-zinc-500">
            Local repository
          </div>
        )}
      </div>

      {/* RIGHT UTILITY CLUSTER */}
      <div className="ml-auto flex items-center gap-1.5 px-3 text-xs">
        {identityMismatch && (
          <button
            onClick={onFixIdentity}
            className="flex items-center gap-1 rounded-md bg-amber-500/20 px-2 py-1 text-[10px] font-semibold text-amber-300 hover:bg-amber-500/30"
            title={`Expected ${expectedEmail}`}
          >
            <AlertTriangle size={11} /> Fix email
          </button>
        )}

        {remoteError && (
          <span
            className="rounded bg-amber-500/15 px-2 py-1 text-[10px] text-amber-300"
            title={remoteError}
          >
            GH offline
          </span>
        )}

        {selectedAccount !== "all" && selectedAccount !== activeGhAccount && (
          <button
            onClick={() => onSwitchGhAccount(selectedAccount)}
            className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-600/20 px-2 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-600/30"
          >
            <UserCheck size={12} /> Use {selectedAccount}
          </button>
        )}

        <button
          onClick={onOpenBulk}
          className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-zinc-800"
          title="Bulk Fetch / Pull / Push"
        >
          <Layers size={12} /> Bulk
        </button>

        <button
          onClick={onRefreshAll}
          disabled={syncing}
          className="rounded-md border border-zinc-800 bg-zinc-950 p-1.5 text-zinc-300 hover:bg-zinc-800"
          title="Refresh all repos (F5)"
        >
          <RefreshCw size={13} className={syncing ? "animate-spin" : ""} />
        </button>

        <button
          onClick={onOpenSettings}
          className="rounded-md border border-zinc-800 bg-zinc-950 p-1.5 text-zinc-300 hover:bg-zinc-800"
          title="Settings, Identities & Repos"
        >
          <Settings size={13} />
        </button>
      </div>
      <ContextMenu state={ctxMenu} onClose={() => setCtxMenu(null)} />
    </header>
  );
};

const RepoRow: React.FC<{
  repo: LocalRepo;
  active: boolean;
  pinned: boolean;
  onTogglePin: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onClick: () => void;
}> = ({ repo, active, pinned, onTogglePin, onContextMenu, onClick }) => {
  const hasConflict = (repo.conflict_count ?? 0) > 0;
  const dot = hasConflict
    ? "bg-rose-500"
    : repo.dirty_count > 0
    ? "bg-amber-400"
    : repo.behind > 0
    ? "bg-rose-400"
    : repo.ahead > 0
    ? "bg-sky-400"
    : "bg-emerald-400";

  return (
    <div
      onClick={onClick}
      onContextMenu={onContextMenu}
      className={`group mb-0.5 flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs ${
        active ? "bg-sky-600/20 text-white" : "hover:bg-zinc-800/70"
      }`}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{repo.name}</div>
        <div className="truncate text-[10px] text-zinc-500">
          {repo.branch} · {repo.owner}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1 text-[10px]">
        {repo.dirty_count > 0 && (
          <span className="rounded bg-amber-500/20 px-1 text-amber-300">
            {repo.dirty_count}
          </span>
        )}
        {repo.ahead > 0 && <span className="text-sky-300">↑{repo.ahead}</span>}
        {repo.behind > 0 && <span className="text-rose-300">↓{repo.behind}</span>}
        <button
          onClick={(e) => {
            e.stopPropagation();
            onTogglePin();
          }}
          className={`ml-0.5 ${
            pinned
              ? "text-amber-400 opacity-100"
              : "text-zinc-600 opacity-0 hover:text-amber-300 group-hover:opacity-100"
          }`}
          title={pinned ? "Unpin" : "Pin"}
        >
          <Star size={11} fill={pinned ? "currentColor" : "none"} />
        </button>
      </div>
    </div>
  );
};
