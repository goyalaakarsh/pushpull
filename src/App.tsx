import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Cloud,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Terminal,
  Trash2,
  Undo2,
  UserCheck,
  WrapText,
  X,
} from "lucide-react";
import { DiffViewer } from "./components/DiffViewer";
import type {
  AppConfig,
  BulkResult,
  CachedSnapshot,
  CommitItem,
  GhAccount,
  GlobalIdentity,
  LocalRepo,
  PullRequestItem,
  RemoteRepo,
  RepoDetail,
  StatusFile,
} from "./types";

type RepoTab = "changes" | "history" | "prs" | "branches" | "bulk";
type StatusFilter = "all" | "dirty" | "ahead" | "behind" | "remote";

export default function App() {
  const [cfg, setCfg] = useState<AppConfig>({
    scan_roots: ["E:\\Projects"],
    manual_repos: [],
    pinned_repos: [],
    account_emails: {},
    account_names: {},
    diff_wrap: true,
    last_selected_path: null,
  });
  const [globalId, setGlobalId] = useState<GlobalIdentity>({ name: "", email: "" });
  const [accounts, setAccounts] = useState<GhAccount[]>([]);
  const [selectedAccount, setSelectedAccount] = useState<string>("all");
  const [localRepos, setLocalRepos] = useState<LocalRepo[]>([]);
  const [remoteByAccount, setRemoteByAccount] = useState<Record<string, RemoteRepo[]>>({});
  const [syncingLocal, setSyncingLocal] = useState(false);
  const [syncingRemote, setSyncingRemote] = useState(false);

  // Sidebar & selection
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedLocalPath, setSelectedLocalPath] = useState<string | null>(null);
  const [selectedRemote, setSelectedRemote] = useState<RemoteRepo | null>(null);

  // Repo workspace
  const [repoTab, setRepoTab] = useState<RepoTab>("changes");
  const [detail, setDetail] = useState<RepoDetail | null>(null);
  const [prs, setPrs] = useState<PullRequestItem[]>([]);
  const [loadingPrs, setLoadingPrs] = useState(false);
  const [selectedFile, setSelectedFile] = useState<StatusFile | null>(null);
  const [diffText, setDiffText] = useState("");
  const [selectedCommit, setSelectedCommit] = useState<CommitItem | null>(null);
  const [commitDiffText, setCommitDiffText] = useState("");
  const [historyFilter, setHistoryFilter] = useState("");
  const [commitSummary, setCommitSummary] = useState("");
  const [commitDesc, setCommitDesc] = useState("");
  const [commitAmend, setCommitAmend] = useState(false);
  const [newBranch, setNewBranch] = useState("");

  // Per-repo identity
  const [idName, setIdName] = useState("");
  const [idEmail, setIdEmail] = useState("");

  // Bulk
  const [bulkSel, setBulkSel] = useState<Record<string, boolean>>({});
  const [bulkLog, setBulkLog] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Modals
  const [showSettings, setShowSettings] = useState(false);
  const [newRootInput, setNewRootInput] = useState("");
  const [newManualRepoInput, setNewManualRepoInput] = useState("");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newRepoName, setNewRepoName] = useState("");
  const [newRepoDesc, setNewRepoDesc] = useState("");
  const [newRepoPrivate, setNewRepoPrivate] = useState(true);
  const [showPalette, setShowPalette] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const paletteInputRef = useRef<HTMLInputElement | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((c) => (c === msg ? null : c)), 3500);
  };

  const persistConfig = useCallback(async (next: AppConfig) => {
    setCfg(next);
    try {
      await invoke("save_config", { cfg: next });
    } catch {
      /* ignore */
    }
  }, []);

  const syncRemoteRepos = useCallback(
    async (acctList: GhAccount[], locals: LocalRepo[]) => {
      if (acctList.length === 0) return;
      setSyncingRemote(true);
      const map: Record<string, RemoteRepo[]> = {};
      await Promise.all(
        acctList.map(async (a) => {
          try {
            map[a.username] = await invoke<RemoteRepo[]>("list_remote_repos", {
              account: a.username,
            });
          } catch {
            map[a.username] = [];
          }
        })
      );
      setRemoteByAccount(map);
      setSyncingRemote(false);
      invoke("save_cache", {
        accounts: acctList,
        localRepos: locals,
        remoteByAccount: map,
      }).catch(() => {});
    },
    []
  );

  const syncLocalOnly = useCallback(
    async (activeCfg: AppConfig, currentAccts?: GhAccount[], currentRemote?: Record<string, RemoteRepo[]>) => {
      setSyncingLocal(true);
      try {
        const locals = await invoke<LocalRepo[]>("scan_local", {
          roots: activeCfg.scan_roots,
          manualRepos: activeCfg.manual_repos,
        });
        setLocalRepos(locals);
        setSelectedLocalPath((prev) => {
          if (prev && locals.some((r) => r.path === prev)) return prev;
          if (activeCfg.last_selected_path && locals.some((r) => r.path === activeCfg.last_selected_path)) {
            return activeCfg.last_selected_path;
          }
          return locals[0]?.path ?? null;
        });
        if (currentAccts && currentRemote) {
          invoke("save_cache", {
            accounts: currentAccts,
            localRepos: locals,
            remoteByAccount: currentRemote,
          }).catch(() => {});
        }
        return locals;
      } finally {
        setSyncingLocal(false);
      }
    },
    []
  );

  // INSTANT COLD BOOT: hydrate cache first (<20ms), then refresh silently in background!
  useEffect(() => {
    (async () => {
      const [loadedCfg, cached, gid] = await Promise.all([
        invoke<AppConfig>("load_config"),
        invoke<CachedSnapshot>("load_cache"),
        invoke<GlobalIdentity>("get_global_identity"),
      ]);
      setCfg(loadedCfg);
      setGlobalId(gid);
      if (cached.accounts.length > 0) setAccounts(cached.accounts);
      if (cached.local_repos.length > 0) {
        setLocalRepos(cached.local_repos);
        const initSel =
          loadedCfg.last_selected_path &&
          cached.local_repos.some((r) => r.path === loadedCfg.last_selected_path)
            ? loadedCfg.last_selected_path
            : cached.local_repos[0].path;
        setSelectedLocalPath(initSel);
      }
      if (Object.keys(cached.remote_by_account).length > 0) {
        setRemoteByAccount(cached.remote_by_account);
      }

      // Non-blocking background refresh
      const freshAccts = await invoke<GhAccount[]>("list_accounts");
      setAccounts(freshAccts);
      const freshLocals = await syncLocalOnly(loadedCfg, freshAccts, cached.remote_by_account);
      syncRemoteRepos(freshAccts, freshLocals);
    })();
  }, [syncLocalOnly, syncRemoteRepos]);

  // Global keyboard shortcuts: Ctrl+K Quick Switch, F5 Refresh
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowPalette((p) => !p);
        setPaletteQuery("");
        setTimeout(() => paletteInputRef.current?.focus(), 20);
      } else if (e.key === "Escape") {
        setShowPalette(false);
        setShowSettings(false);
        setShowCreateModal(false);
      } else if (e.key === "F5") {
        e.preventDefault();
        syncLocalOnly(cfg, accounts, remoteByAccount);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cfg, accounts, remoteByAccount, syncLocalOnly]);

  const selectedLocal = useMemo(
    () => localRepos.find((r) => r.path === selectedLocalPath) ?? null,
    [localRepos, selectedLocalPath]
  );

  const refreshOne = useCallback(async (path: string) => {
    try {
      const [updated, d] = await Promise.all([
        invoke<LocalRepo>("refresh_single_repo", { path }),
        invoke<RepoDetail>("repo_detail", { path }),
      ]);
      setLocalRepos((prev) => prev.map((r) => (r.path === path ? updated : r)));
      setDetail(d);
      setSelectedFile((prev) => {
        if (prev && d.files.some((f) => f.path === prev.path)) {
          return d.files.find((f) => f.path === prev.path) ?? null;
        }
        return d.files[0] ?? null;
      });
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (selectedLocal) {
      setIdName(selectedLocal.user_name);
      setIdEmail(selectedLocal.user_email);
      invoke<RepoDetail>("repo_detail", { path: selectedLocal.path })
        .then((d) => {
          setDetail(d);
          setSelectedFile(d.files[0] ?? null);
        })
        .catch(() => setDetail(null));
    } else {
      setDetail(null);
    }
  }, [selectedLocalPath]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (repoTab === "prs" && selectedLocal?.remote_url) {
      setLoadingPrs(true);
      invoke<PullRequestItem[]>("list_prs", { path: selectedLocal.path })
        .then(setPrs)
        .catch(() => setPrs([]))
        .finally(() => setLoadingPrs(false));
    }
  }, [repoTab, selectedLocal]);

  useEffect(() => {
    if (!selectedLocal || !selectedFile) {
      setDiffText("");
      return;
    }
    invoke<string>("file_diff", {
      path: selectedLocal.path,
      filePath: selectedFile.path,
      staged: selectedFile.staged && !selectedFile.unstaged,
      untracked: selectedFile.untracked,
    })
      .then(setDiffText)
      .catch(() => setDiffText(""));
  }, [selectedLocal, selectedFile]);

  useEffect(() => {
    if (!selectedLocal || !selectedCommit) {
      setCommitDiffText("");
      return;
    }
    invoke<string>("commit_diff", {
      path: selectedLocal.path,
      hash: selectedCommit.hash,
    })
      .then(setCommitDiffText)
      .catch(() => setCommitDiffText(""));
  }, [selectedLocal, selectedCommit]);

  const activeGhAccount = accounts.find((a) => a.active)?.username ?? "";
  const localNamesLower = useMemo(
    () => new Set(localRepos.map((r) => r.name.toLowerCase())),
    [localRepos]
  );

  const sidebarItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const locals = localRepos
      .filter((r) => selectedAccount === "all" || r.owner === selectedAccount)
      .filter((r) => {
        if (statusFilter === "dirty") return r.dirty_count > 0;
        if (statusFilter === "ahead") return r.ahead > 0;
        if (statusFilter === "behind") return r.behind > 0;
        if (statusFilter === "remote") return false;
        return true;
      })
      .filter(
        (r) =>
          !q ||
          r.name.toLowerCase().includes(q) ||
          r.branch.toLowerCase().includes(q) ||
          r.path.toLowerCase().includes(q)
      );

    const remotes: RemoteRepo[] =
      statusFilter === "dirty" || statusFilter === "ahead" || statusFilter === "behind"
        ? []
        : (selectedAccount === "all"
            ? Object.values(remoteByAccount).flat()
            : remoteByAccount[selectedAccount] ?? []
          )
            .filter((r) => !localNamesLower.has(r.name.toLowerCase()))
            .filter((r) => !q || r.name.toLowerCase().includes(q));

    return { locals, remotes };
  }, [localRepos, remoteByAccount, selectedAccount, statusFilter, query, localNamesLower]);

  const expectedEmail = selectedLocal ? cfg.account_emails[selectedLocal.owner] : undefined;
  const identityMismatch =
    Boolean(expectedEmail) &&
    Boolean(selectedLocal) &&
    selectedLocal!.user_email.toLowerCase() !== expectedEmail!.toLowerCase();

  const runAction = async (path: string, action: string) => {
    try {
      const msg = await invoke<string>("git_action", { path, action });
      notify(msg);
      await refreshOne(path);
    } catch (err) {
      notify(`Error: ${String(err)}`);
    }
  };

  const handleCommit = async (pushAfter: boolean) => {
    if (!selectedLocal || !commitSummary.trim()) return;
    try {
      // Auto-stage all if nothing is staged (GitHub Desktop convenience!)
      if (selectedLocal.staged_count === 0 && selectedLocal.dirty_count > 0 && !commitAmend) {
        await invoke("stage_all", { path: selectedLocal.path });
      }
      const msg = await invoke<string>("commit_changes", {
        path: selectedLocal.path,
        summary: commitSummary,
        description: commitDesc || null,
        amend: commitAmend,
        pushAfter,
      });
      notify(msg);
      setCommitSummary("");
      setCommitDesc("");
      setCommitAmend(false);
      await refreshOne(selectedLocal.path);
    } catch (err) {
      notify(String(err));
    }
  };

  const handleBulk = async (action: "fetch" | "pull_ff" | "push") => {
    const checked = Object.entries(bulkSel)
      .filter(([, v]) => v)
      .map(([p]) => p);
    const targets =
      checked.length > 0
        ? checked
        : sidebarItems.locals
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
    setBulkBusy(true);
    try {
      const res = await invoke<BulkResult>("bulk_action", { paths: targets, action });
      setBulkLog(res.messages);
      notify(`Bulk ${action}: ${res.succeeded} ok, ${res.failed} failed`);
      await syncLocalOnly(cfg, accounts, remoteByAccount);
    } finally {
      setBulkBusy(false);
    }
  };

  const filteredCommits = useMemo(() => {
    const list = detail?.commits ?? [];
    const q = historyFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (c) =>
        c.subject.toLowerCase().includes(q) ||
        c.author.toLowerCase().includes(q) ||
        c.short_hash.toLowerCase().includes(q)
    );
  }, [detail, historyFilter]);

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950 px-3.5 py-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/20 text-sky-400">
            <GitBranch size={16} />
          </div>
          <span className="text-sm font-semibold tracking-tight">Git Radar</span>
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
            {localRepos.length} local
            {syncingRemote
              ? " · syncing GH…"
              : ` · ${Object.values(remoteByAccount).flat().length} remote`}
          </span>
        </div>

        {/* Account Switcher */}
        <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-xs">
          <button
            onClick={() => setSelectedAccount("all")}
            className={`rounded-md px-2.5 py-1 transition ${
              selectedAccount === "all"
                ? "bg-sky-600 font-medium text-white"
                : "text-zinc-400 hover:text-zinc-100"
            }`}
          >
            All Accounts
          </button>
          {accounts.map((a) => (
            <button
              key={a.username}
              onClick={() => setSelectedAccount(a.username)}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 transition ${
                selectedAccount === a.username
                  ? "bg-sky-600 font-medium text-white"
                  : "text-zinc-300 hover:bg-zinc-800"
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

        <div className="flex items-center gap-1.5 text-xs">
          {selectedAccount !== "all" && selectedAccount !== activeGhAccount && (
            <button
              onClick={async () => {
                try {
                  const msg = await invoke<string>("switch_account", {
                    username: selectedAccount,
                  });
                  notify(msg);
                  const fresh = await invoke<GhAccount[]>("list_accounts");
                  setAccounts(fresh);
                } catch (err) {
                  notify(String(err));
                }
              }}
              className="flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-600/20 px-2.5 py-1.5 font-medium text-emerald-300 hover:bg-emerald-600/30"
            >
              <UserCheck size={13} /> Activate {selectedAccount}
            </button>
          )}
          <button
            onClick={() => {
              setShowPalette(true);
              setPaletteQuery("");
              setTimeout(() => paletteInputRef.current?.focus(), 20);
            }}
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-[11px] text-zinc-400 hover:text-zinc-100"
            title="Quick Switch Repo (Ctrl+K)"
          >
            Ctrl+K
          </button>
          <button
            onClick={() => {
              syncLocalOnly(cfg, accounts, remoteByAccount);
              syncRemoteRepos(accounts, localRepos);
            }}
            disabled={syncingLocal || syncingRemote}
            className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 hover:bg-zinc-800"
            title="Refresh all local & remote repos (F5)"
          >
            <RefreshCw
              size={13}
              className={syncingLocal || syncingRemote ? "animate-spin" : ""}
            />
          </button>
          <button
            onClick={() => setShowSettings(true)}
            className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 hover:bg-zinc-800"
            title="Accounts, Scan Roots & Global Identity"
          >
            <Settings size={13} />
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* LEFT SIDEBAR */}
        <aside className="flex w-72 shrink-0 flex-col border-r border-zinc-800 bg-zinc-900/40">
          <div className="flex flex-col gap-2 border-b border-zinc-800 p-2.5">
            <div className="relative">
              <Search
                size={13}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
              />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter repos…"
                className="w-full rounded-md border border-zinc-700 bg-zinc-950 py-1.5 pl-8 pr-2 text-xs outline-none focus:border-sky-500"
              />
            </div>
            <div className="flex flex-wrap gap-1 text-[10px]">
              {(
                [
                  ["all", "All"],
                  ["dirty", "Dirty"],
                  ["ahead", "Ahead"],
                  ["behind", "Behind"],
                  ["remote", "Remote"],
                ] as [StatusFilter, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setStatusFilter(id)}
                  className={`rounded px-2 py-0.5 ${
                    statusFilter === id
                      ? "bg-sky-600 text-white"
                      : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {sidebarItems.locals.length > 0 && (
              <div className="mb-1 px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Local ({sidebarItems.locals.length})
              </div>
            )}
            {sidebarItems.locals.map((r) => {
              const active = selectedLocalPath === r.path && !selectedRemote;
              const dot =
                r.dirty_count > 0
                  ? "bg-amber-400"
                  : r.behind > 0
                  ? "bg-rose-400"
                  : r.ahead > 0
                  ? "bg-sky-400"
                  : "bg-emerald-400";
              return (
                <button
                  key={r.path}
                  onClick={() => {
                    setSelectedRemote(null);
                    setSelectedLocalPath(r.path);
                    setSelectedCommit(null);
                    persistConfig({ ...cfg, last_selected_path: r.path });
                  }}
                  className={`mb-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                    active ? "bg-sky-600/20 text-white" : "hover:bg-zinc-800/60"
                  }`}
                >
                  <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{r.name}</div>
                    <div className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                      <span className="truncate">{r.branch}</span>
                      <span>·</span>
                      <span className="truncate">{r.owner}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 text-[10px]">
                    {r.dirty_count > 0 && (
                      <span className="rounded bg-amber-500/20 px-1 text-amber-300">
                        {r.dirty_count}
                      </span>
                    )}
                    {r.ahead > 0 && <span className="text-sky-300">↑{r.ahead}</span>}
                    {r.behind > 0 && <span className="text-rose-300">↓{r.behind}</span>}
                  </div>
                </button>
              );
            })}

            {sidebarItems.remotes.length > 0 && (
              <div className="mb-1 mt-3 px-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Remote Only ({sidebarItems.remotes.length})
              </div>
            )}
            {sidebarItems.remotes.map((r) => {
              const active = selectedRemote?.name_with_owner === r.name_with_owner;
              return (
                <button
                  key={r.name_with_owner}
                  onClick={() => {
                    setSelectedLocalPath(null);
                    setSelectedRemote(r);
                  }}
                  className={`mb-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                    active ? "bg-sky-600/20 text-white" : "hover:bg-zinc-800/60"
                  }`}
                >
                  <Cloud size={12} className="shrink-0 text-zinc-500" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-zinc-200">{r.name}</div>
                    <div className="truncate text-[10px] text-zinc-500">
                      {r.owner} {r.language ? `· ${r.language}` : ""}
                    </div>
                  </div>
                  {r.is_private && <Lock size={10} className="text-zinc-500" />}
                </button>
              );
            })}
          </div>

          <div className="flex gap-1.5 border-t border-zinc-800 p-2">
            <button
              onClick={() => setShowCreateModal(true)}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-sky-600 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              <Plus size={13} /> New Repo
            </button>
            <button
              onClick={() => setShowSettings(true)}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs hover:bg-zinc-800"
              title="Add folders / scan roots"
            >
              <FolderPlus size={13} />
            </button>
          </div>
        </aside>

        {/* MAIN WORKSPACE */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {selectedRemote ? (
            <div className="flex h-full flex-col items-center justify-center p-10 text-center">
              <div className="max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
                <div className="mb-2 flex items-center justify-center gap-2">
                  <span className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] uppercase text-zinc-300">
                    {selectedRemote.owner}
                  </span>
                  <span className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-300">
                    {selectedRemote.is_private ? "Private" : "Public"}
                  </span>
                  {selectedRemote.language && (
                    <span className="rounded bg-sky-500/20 px-2 py-0.5 text-[10px] text-sky-300">
                      {selectedRemote.language}
                    </span>
                  )}
                </div>
                <h2 className="text-xl font-semibold">{selectedRemote.name}</h2>
                <p className="mt-2 text-xs text-zinc-400">
                  {selectedRemote.description || "No description."}
                </p>
                <p className="mt-3 text-[11px] text-zinc-500">
                  Branch: {selectedRemote.default_branch} · Last push:{" "}
                  {selectedRemote.pushed_at.slice(0, 10)}
                </p>
                <div className="mt-5 flex justify-center gap-2">
                  <button
                    onClick={async () => {
                      const targetRoot = cfg.scan_roots[0] || "E:\\Projects";
                      try {
                        const msg = await invoke<string>("clone_repo", {
                          nameWithOwner: selectedRemote.name_with_owner,
                          targetRoot,
                        });
                        notify(msg);
                        await syncLocalOnly(cfg, accounts, remoteByAccount);
                      } catch (err) {
                        notify(`Clone failed: ${String(err)}`);
                      }
                    }}
                    className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
                  >
                    <Download size={14} /> Clone to {cfg.scan_roots[0] || "E:\\Projects"}
                  </button>
                  <button
                    onClick={() =>
                      invoke("open_external", {
                        target: selectedRemote.url,
                        kind: "browser",
                      })
                    }
                    className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs hover:bg-zinc-700"
                  >
                    <ExternalLink size={13} /> Open on GitHub
                  </button>
                </div>
              </div>
            </div>
          ) : !selectedLocal ? (
            <div className="flex h-full items-center justify-center text-sm text-zinc-500">
              Select a repository from the left sidebar (or press Ctrl+K).
            </div>
          ) : (
            <>
              {/* Repo Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate text-base font-semibold">
                      {selectedLocal.name}
                    </h2>
                    <span className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-300">
                      {selectedLocal.owner}
                    </span>
                    <span className="flex items-center gap-1 rounded bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-300">
                      <GitBranch size={11} /> {selectedLocal.branch}
                    </span>
                    {selectedLocal.ahead > 0 && (
                      <span className="flex items-center gap-0.5 text-[11px] text-sky-300">
                        <ArrowUp size={11} /> {selectedLocal.ahead}
                      </span>
                    )}
                    {selectedLocal.behind > 0 && (
                      <span className="flex items-center gap-0.5 text-[11px] text-rose-300">
                        <ArrowDown size={11} /> {selectedLocal.behind}
                      </span>
                    )}
                    {identityMismatch && (
                      <button
                        onClick={async () => {
                          const targetEmail = expectedEmail!;
                          const targetName =
                            cfg.account_names[selectedLocal.owner] ||
                            selectedLocal.user_name ||
                            globalId.name;
                          const msg = await invoke<string>("set_identity", {
                            path: selectedLocal.path,
                            name: String(targetName),
                            email: targetEmail,
                          });
                          notify(msg);
                          await refreshOne(selectedLocal.path);
                        }}
                        className="flex items-center gap-1 rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300 hover:bg-amber-500/30"
                        title={`Expected ${expectedEmail} for ${selectedLocal.owner}`}
                      >
                        <AlertTriangle size={10} /> Wrong email · Fix
                      </button>
                    )}
                  </div>
                  <p className="truncate text-[11px] text-zinc-500">
                    {selectedLocal.path} · {selectedLocal.user_name} &lt;
                    {selectedLocal.user_email}&gt;
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {selectedLocal.remote_url && (
                    <>
                      <button
                        onClick={() => runAction(selectedLocal.path, "fetch")}
                        className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 hover:bg-zinc-800"
                      >
                        Fetch
                      </button>
                      <button
                        onClick={() => runAction(selectedLocal.path, "pull_ff")}
                        className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 hover:bg-zinc-800"
                      >
                        Pull
                      </button>
                      <button
                        onClick={() => runAction(selectedLocal.path, "push")}
                        className="rounded-md bg-sky-600 px-2.5 py-1 font-medium text-white hover:bg-sky-500"
                      >
                        Push
                      </button>
                    </>
                  )}
                  <button
                    onClick={() =>
                      invoke("open_external", {
                        target: selectedLocal.path,
                        kind: "vscode",
                      })
                    }
                    className="rounded-md border border-zinc-700 bg-zinc-900 p-1.5 hover:bg-zinc-800"
                    title="Open in VS Code"
                  >
                    <Code2 size={13} />
                  </button>
                  <button
                    onClick={() =>
                      invoke("open_external", {
                        target: selectedLocal.path,
                        kind: "terminal",
                      })
                    }
                    className="rounded-md border border-zinc-700 bg-zinc-900 p-1.5 hover:bg-zinc-800"
                    title="Open Terminal"
                  >
                    <Terminal size={13} />
                  </button>
                  <button
                    onClick={() =>
                      invoke("open_external", {
                        target: selectedLocal.path,
                        kind: "explorer",
                      })
                    }
                    className="rounded-md border border-zinc-700 bg-zinc-900 p-1.5 hover:bg-zinc-800"
                    title="Open Folder"
                  >
                    <FolderOpen size={13} />
                  </button>
                  {selectedLocal.github_web_url && (
                    <button
                      onClick={() =>
                        invoke("open_external", {
                          target: selectedLocal.github_web_url,
                          kind: "browser",
                        })
                      }
                      className="rounded-md border border-zinc-700 bg-zinc-900 p-1.5 hover:bg-zinc-800"
                      title="Open on GitHub"
                    >
                      <ExternalLink size={13} />
                    </button>
                  )}
                </div>
              </div>

              {/* Repo Sub-Tabs */}
              <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-1.5 text-xs">
                <div className="flex items-center gap-1">
                  {(
                    [
                      ["changes", `Changes (${detail?.files.length ?? 0})`],
                      ["history", `History (${detail?.commits.length ?? 0})`],
                      ["prs", "PRs"],
                      [
                        "branches",
                        `Branches & Stash (${detail?.local_branches.length ?? 0})`,
                      ],
                      ["bulk", "Identity & Bulk Ops"],
                    ] as [RepoTab, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setRepoTab(id)}
                      className={`rounded-md px-3 py-1 font-medium ${
                        repoTab === id
                          ? "bg-zinc-800 text-zinc-100"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {(repoTab === "changes" || repoTab === "history") && (
                  <button
                    onClick={() =>
                      persistConfig({ ...cfg, diff_wrap: !cfg.diff_wrap })
                    }
                    className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] ${
                      cfg.diff_wrap
                        ? "bg-sky-600/20 text-sky-300"
                        : "bg-zinc-900 text-zinc-400"
                    }`}
                    title="Toggle word wrap in diff viewer"
                  >
                    <WrapText size={12} /> Wrap
                  </button>
                )}
              </div>

              {/* Body */}
              <div className="min-h-0 flex-1 overflow-hidden p-3">
                {repoTab === "changes" && (
                  <div className="flex h-full gap-3">
                    <div className="flex w-80 shrink-0 flex-col gap-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-zinc-300">
                          {detail?.files.length ?? 0} changed file(s)
                        </span>
                        <div className="flex gap-1">
                          <button
                            onClick={async () => {
                              await invoke("stage_all", { path: selectedLocal.path });
                              await refreshOne(selectedLocal.path);
                            }}
                            className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] hover:bg-zinc-700"
                          >
                            Stage All
                          </button>
                          <button
                            onClick={async () => {
                              await invoke("unstage_all", { path: selectedLocal.path });
                              await refreshOne(selectedLocal.path);
                            }}
                            className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] hover:bg-zinc-700"
                          >
                            Unstage
                          </button>
                          {(detail?.files.length ?? 0) > 0 && (
                            <button
                              onClick={async () => {
                                if (confirm(`Discard ALL uncommitted changes in ${selectedLocal.name}?`)) {
                                  await invoke("discard_all", { path: selectedLocal.path });
                                  notify("Discarded all changes");
                                  await refreshOne(selectedLocal.path);
                                }
                              }}
                              className="rounded bg-rose-950/70 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-900"
                              title="Discard all changes"
                            >
                              <Trash2 size={10} />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/40">
                        {(detail?.files ?? []).length === 0 ? (
                          <div className="p-6 text-center text-xs text-emerald-400">
                            No local changes
                          </div>
                        ) : (
                          detail!.files.map((f) => {
                            const active = selectedFile?.path === f.path;
                            return (
                              <div
                                key={f.path}
                                onClick={() => setSelectedFile(f)}
                                className={`flex cursor-pointer items-center gap-2 border-b border-zinc-800/60 px-2.5 py-1.5 text-[11px] ${
                                  active ? "bg-sky-600/20" : "hover:bg-zinc-800/50"
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={f.staged}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={async () => {
                                    await invoke(
                                      f.staged ? "unstage_file" : "stage_file",
                                      { path: selectedLocal.path, filePath: f.path }
                                    );
                                    await refreshOne(selectedLocal.path);
                                  }}
                                />
                                <span
                                  className={`w-5 shrink-0 font-mono text-[10px] font-bold ${
                                    f.untracked
                                      ? "text-emerald-400"
                                      : f.staged
                                      ? "text-sky-300"
                                      : "text-amber-300"
                                  }`}
                                >
                                  {f.code}
                                </span>
                                <span className="min-w-0 flex-1 truncate font-mono text-zinc-200">
                                  {f.path}
                                </span>
                                <button
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    await invoke("discard_file", {
                                      path: selectedLocal.path,
                                      filePath: f.path,
                                      untracked: f.untracked,
                                    });
                                    notify(`Discarded ${f.path}`);
                                    await refreshOne(selectedLocal.path);
                                  }}
                                  className="text-zinc-500 hover:text-rose-400"
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>

                      {/* GitHub Desktop-style Commit Box */}
                      <div className="flex flex-col gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5">
                        <input
                          value={commitSummary}
                          onChange={(e) => setCommitSummary(e.target.value)}
                          onKeyDown={(e) => {
                            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                              handleCommit(false);
                            }
                          }}
                          placeholder="Summary (required)"
                          className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs outline-none focus:border-sky-500"
                        />
                        <textarea
                          rows={2}
                          value={commitDesc}
                          onChange={(e) => setCommitDesc(e.target.value)}
                          placeholder="Description (optional)"
                          className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs outline-none focus:border-sky-500"
                        />
                        <div className="flex items-center justify-between text-[10px] text-zinc-400">
                          <label className="flex cursor-pointer items-center gap-1">
                            <input
                              type="checkbox"
                              checked={commitAmend}
                              onChange={(e) => setCommitAmend(e.target.checked)}
                            />
                            Amend last
                          </label>
                          <button
                            onClick={async () => {
                              try {
                                const msg = await invoke<string>("undo_last_commit", {
                                  path: selectedLocal.path,
                                });
                                notify(`Undid last commit: ${msg}`);
                                await refreshOne(selectedLocal.path);
                              } catch (err) {
                                notify(String(err));
                              }
                            }}
                            className="flex items-center gap-1 hover:text-zinc-100"
                            title="git reset --soft HEAD~1"
                          >
                            <Undo2 size={10} /> Undo last commit
                          </button>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            disabled={!commitSummary.trim()}
                            onClick={() => handleCommit(false)}
                            className="flex-1 rounded bg-zinc-800 py-1.5 text-xs font-medium hover:bg-zinc-700 disabled:opacity-40"
                          >
                            Commit to {selectedLocal.branch}
                          </button>
                          <button
                            disabled={!commitSummary.trim()}
                            onClick={() => handleCommit(true)}
                            className="flex-1 rounded bg-sky-600 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
                          >
                            Commit & Push
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Right Diff or GitHub Desktop-style Quick Actions */}
                    <div className="min-w-0 flex-1">
                      {(detail?.files.length ?? 0) === 0 ? (
                        <div className="flex h-full flex-col items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900/30 p-8">
                          <h3 className="text-lg font-semibold">No local changes</h3>
                          <p className="mt-1 mb-5 text-xs text-zinc-400">
                            Working tree is clean on <b>{selectedLocal.branch}</b>.
                          </p>
                          <div className="flex w-full max-w-md flex-col gap-2">
                            <button
                              onClick={() =>
                                invoke("open_external", {
                                  target: selectedLocal.path,
                                  kind: "vscode",
                                })
                              }
                              className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900 px-4 py-3 text-left text-xs hover:border-sky-500/40"
                            >
                              <span>Open repository in Visual Studio Code</span>
                              <Code2 size={14} className="text-sky-400" />
                            </button>
                            <button
                              onClick={() =>
                                invoke("open_external", {
                                  target: selectedLocal.path,
                                  kind: "explorer",
                                })
                              }
                              className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900 px-4 py-3 text-left text-xs hover:border-sky-500/40"
                            >
                              <span>Show repository files in Explorer</span>
                              <FolderOpen size={14} className="text-sky-400" />
                            </button>
                            {selectedLocal.github_web_url && (
                              <button
                                onClick={() =>
                                  invoke("open_external", {
                                    target: selectedLocal.github_web_url,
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
                        <DiffViewer diff={diffText} wrap={cfg.diff_wrap} />
                      )}
                    </div>
                  </div>
                )}

                {repoTab === "history" && (
                  <div className="flex h-full gap-3">
                    <div className="flex w-96 shrink-0 flex-col gap-2">
                      <input
                        value={historyFilter}
                        onChange={(e) => setHistoryFilter(e.target.value)}
                        placeholder="Search commits, authors, hashes…"
                        className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs outline-none focus:border-sky-500"
                      />
                      <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/40">
                        {filteredCommits.map((c) => {
                          const active = selectedCommit?.hash === c.hash;
                          return (
                            <div
                              key={c.hash}
                              onClick={() => setSelectedCommit(c)}
                              className={`cursor-pointer border-b border-zinc-800/60 px-3 py-2 text-xs ${
                                active ? "bg-sky-600/20" : "hover:bg-zinc-800/50"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <GitCommitHorizontal
                                    size={12}
                                    className="shrink-0 text-sky-400"
                                  />
                                  <span className="truncate font-medium text-zinc-100">
                                    {c.subject}
                                  </span>
                                </span>
                                <div className="flex shrink-0 gap-1">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      navigator.clipboard.writeText(c.hash);
                                      notify(`Copied ${c.short_hash}`);
                                    }}
                                    className="text-zinc-500 hover:text-zinc-200"
                                    title="Copy hash"
                                  >
                                    <Copy size={11} />
                                  </button>
                                  <button
                                    onClick={async (e) => {
                                      e.stopPropagation();
                                      if (confirm(`Revert commit ${c.short_hash}?`)) {
                                        try {
                                          const msg = await invoke<string>("revert_commit", {
                                            path: selectedLocal.path,
                                            hash: c.hash,
                                          });
                                          notify(msg);
                                          await refreshOne(selectedLocal.path);
                                        } catch (err) {
                                          notify(String(err));
                                        }
                                      }
                                    }}
                                    className="text-zinc-500 hover:text-amber-300"
                                    title="Revert commit"
                                  >
                                    <RotateCcw size={11} />
                                  </button>
                                </div>
                              </div>
                              <div className="mt-0.5 text-[10px] text-zinc-500">
                                <span className="font-mono text-sky-300">
                                  {c.short_hash}
                                </span>{" "}
                                · {c.author} · {c.rel_time}
                                {c.refs ? ` · [${c.refs}]` : ""}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <DiffViewer diff={commitDiffText} wrap={cfg.diff_wrap} />
                    </div>
                  </div>
                )}

                {repoTab === "prs" && (
                  <div className="mx-auto flex h-full max-w-4xl flex-col gap-3 overflow-y-auto p-2">
                    <div className="flex items-center justify-between">
                      <h3 className="flex items-center gap-2 text-sm font-semibold">
                        <GitPullRequest size={15} className="text-sky-400" /> Pull Requests
                      </h3>
                      {selectedLocal.github_web_url && (
                        <button
                          onClick={() =>
                            invoke("open_external", {
                              target: `${selectedLocal.github_web_url}/compare/${selectedLocal.branch}?expand=1`,
                              kind: "browser",
                            })
                          }
                          className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
                        >
                          Create PR on GitHub
                        </button>
                      )}
                    </div>
                    {loadingPrs ? (
                      <p className="text-xs text-zinc-500">Loading PRs…</p>
                    ) : prs.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-zinc-800 p-8 text-center text-xs text-zinc-500">
                        No pull requests found for this repo.
                      </div>
                    ) : (
                      prs.map((pr) => (
                        <button
                          key={pr.number}
                          onClick={() =>
                            invoke("open_external", {
                              target: pr.url,
                              kind: "browser",
                            })
                          }
                          className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-left text-xs hover:border-sky-500/40"
                        >
                          <div>
                            <div className="font-medium text-zinc-100">
                              #{pr.number} {pr.title}
                            </div>
                            <div className="mt-0.5 text-[11px] text-zinc-500">
                              {pr.author} · {pr.head_ref} · {pr.updated_at.slice(0, 10)}
                            </div>
                          </div>
                          <span className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] uppercase text-sky-300">
                            {pr.state}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}

                {repoTab === "branches" && (
                  <div className="grid h-full grid-cols-1 gap-4 overflow-y-auto md:grid-cols-2">
                    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
                      <h3 className="mb-2 text-sm font-semibold">Local Branches</h3>
                      <div className="mb-3 flex gap-1.5 text-xs">
                        <input
                          value={newBranch}
                          onChange={(e) => setNewBranch(e.target.value)}
                          placeholder="new-branch-name"
                          className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5"
                        />
                        <button
                          disabled={!newBranch.trim()}
                          onClick={async () => {
                            try {
                              const msg = await invoke<string>("checkout_branch", {
                                path: selectedLocal.path,
                                branch: newBranch.trim(),
                                createNew: true,
                              });
                              notify(msg);
                              setNewBranch("");
                              await refreshOne(selectedLocal.path);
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
                        {(detail?.local_branches ?? []).map((b) => (
                          <div
                            key={b}
                            className="flex items-center justify-between rounded bg-zinc-950 px-3 py-1.5 text-xs"
                          >
                            <span
                              className={
                                b === selectedLocal.branch
                                  ? "font-semibold text-sky-300"
                                  : "text-zinc-200"
                              }
                            >
                              {b === selectedLocal.branch ? `● ${b}` : b}
                            </span>
                            {b !== selectedLocal.branch && (
                              <div className="flex gap-1">
                                <button
                                  onClick={async () => {
                                    try {
                                      const msg = await invoke<string>("checkout_branch", {
                                        path: selectedLocal.path,
                                        branch: b,
                                        createNew: false,
                                      });
                                      notify(msg);
                                      await refreshOne(selectedLocal.path);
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
                                    if (confirm(`Delete branch '${b}'?`)) {
                                      try {
                                        const msg = await invoke<string>("delete_branch", {
                                          path: selectedLocal.path,
                                          branch: b,
                                          force: false,
                                        });
                                        notify(msg);
                                        await refreshOne(selectedLocal.path);
                                      } catch (err) {
                                        notify(String(err));
                                      }
                                    }
                                  }}
                                  className="rounded border border-rose-900 px-1.5 py-0.5 text-[10px] text-rose-300"
                                >
                                  Del
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
                      <div className="mb-2 flex items-center justify-between">
                        <h3 className="text-sm font-semibold">Stashes</h3>
                        <button
                          onClick={() => runAction(selectedLocal.path, "stash")}
                          className="rounded bg-zinc-800 px-2.5 py-1 text-[11px] hover:bg-zinc-700"
                        >
                          Stash All
                        </button>
                      </div>
                      {(detail?.stashes ?? []).length === 0 ? (
                        <p className="text-xs text-zinc-500">No stashes.</p>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          {detail!.stashes.map((s) => (
                            <div
                              key={s}
                              className="rounded bg-zinc-950 px-3 py-2 text-xs text-zinc-300"
                            >
                              {s}
                            </div>
                          ))}
                          <div className="mt-2 flex gap-2">
                            <button
                              onClick={() => runAction(selectedLocal.path, "stash_pop")}
                              className="rounded bg-sky-600 px-3 py-1 text-xs font-medium text-white hover:bg-sky-500"
                            >
                              Pop Latest
                            </button>
                            <button
                              onClick={() => runAction(selectedLocal.path, "stash_drop")}
                              className="rounded border border-rose-800 px-3 py-1 text-xs text-rose-300 hover:bg-rose-950"
                            >
                              Drop Latest
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {repoTab === "bulk" && (
                  <div className="grid h-full grid-cols-1 gap-4 overflow-y-auto md:grid-cols-2">
                    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
                      <h3 className="mb-1 text-sm font-semibold">Per-Repo Git Identity</h3>
                      <p className="mb-3 text-xs text-zinc-400">
                        Override global git identity specifically for{" "}
                        <b>{selectedLocal.name}</b>.
                      </p>
                      <div className="flex flex-col gap-2 text-xs">
                        <input
                          value={idName}
                          onChange={(e) => setIdName(e.target.value)}
                          placeholder="user.name"
                          className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-2"
                        />
                        <input
                          value={idEmail}
                          onChange={(e) => setIdEmail(e.target.value)}
                          placeholder="user.email"
                          className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-2"
                        />
                        <button
                          onClick={async () => {
                            try {
                              const msg = await invoke<string>("set_identity", {
                                path: selectedLocal.path,
                                name: idName,
                                email: idEmail,
                              });
                              notify(msg);
                              await refreshOne(selectedLocal.path);
                            } catch (err) {
                              notify(String(err));
                            }
                          }}
                          className="flex items-center justify-center gap-1 rounded-lg bg-sky-600 py-2 font-medium text-white hover:bg-sky-500"
                        >
                          <Check size={13} /> Save Repo Identity
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
                      <div className="flex items-center justify-between">
                        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                          <Layers size={14} className="text-sky-400" /> Bulk Actions
                        </h3>
                        <div className="flex gap-1.5 text-[11px]">
                          <button
                            disabled={bulkBusy}
                            onClick={() => handleBulk("fetch")}
                            className="rounded bg-zinc-800 px-2.5 py-1 hover:bg-zinc-700"
                          >
                            Fetch
                          </button>
                          <button
                            disabled={bulkBusy}
                            onClick={() => handleBulk("pull_ff")}
                            className="rounded bg-emerald-700 px-2.5 py-1 text-white hover:bg-emerald-600"
                          >
                            Pull Clean
                          </button>
                          <button
                            disabled={bulkBusy}
                            onClick={() => handleBulk("push")}
                            className="rounded bg-sky-600 px-2.5 py-1 text-white hover:bg-sky-500"
                          >
                            Push Ahead
                          </button>
                        </div>
                      </div>
                      <div className="max-h-48 overflow-y-auto rounded border border-zinc-800 bg-zinc-950 p-1.5 text-xs">
                        {sidebarItems.locals.map((r) => (
                          <label
                            key={r.path}
                            className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-zinc-800/60"
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(bulkSel[r.path])}
                              onChange={(e) =>
                                setBulkSel((prev) => ({
                                  ...prev,
                                  [r.path]: e.target.checked,
                                }))
                              }
                            />
                            <span className="truncate font-medium">{r.name}</span>
                            <span className="ml-auto text-[10px] text-zinc-500">
                              {r.owner}
                            </span>
                          </label>
                        ))}
                      </div>
                      {bulkLog.length > 0 && (
                        <pre className="max-h-40 overflow-auto rounded bg-zinc-950 p-2 font-mono text-[10px] text-zinc-300">
                          {bulkLog.join("\n")}
                        </pre>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </main>
      </div>

      {/* Settings Modal: Multi-Root, Manual Repos, Global Identity & Account Email Mapping */}
      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900 p-5 shadow-2xl text-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">
                Accounts, Scan Roots & Global Identity
              </h2>
              <button onClick={() => setShowSettings(false)}>
                <X size={16} />
              </button>
            </div>

            <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
              <h3 className="mb-2 font-semibold text-zinc-200">
                Global Git Identity
              </h3>
              <div className="flex gap-2">
                <input
                  value={String(globalId.name)}
                  onChange={(e) => setGlobalId({ ...globalId, name: e.target.value })}
                  placeholder="Global user.name"
                  className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5"
                />
                <input
                  value={String(globalId.email)}
                  onChange={(e) => setGlobalId({ ...globalId, email: e.target.value })}
                  placeholder="Global user.email"
                  className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5"
                />
                <button
                  onClick={async () => {
                    const msg = await invoke<string>("set_global_identity", {
                      name: String(globalId.name),
                      email: String(globalId.email),
                    });
                    notify(msg);
                  }}
                  className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white"
                >
                  Save
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
              <h3 className="mb-2 font-semibold text-zinc-200">
                Default Email per GitHub Account (Mismatch Guard)
              </h3>
              <div className="flex flex-col gap-1.5">
                {accounts.map((a) => (
                  <div key={a.username} className="flex items-center gap-2">
                    <span className="w-32 font-medium text-sky-300">{a.username}</span>
                    <input
                      value={cfg.account_emails[a.username] ?? ""}
                      onChange={(e) =>
                        persistConfig({
                          ...cfg,
                          account_emails: {
                            ...cfg.account_emails,
                            [a.username]: e.target.value,
                          },
                        })
                      }
                      placeholder="email@domain.com"
                      className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
              <h3 className="mb-2 font-semibold text-zinc-200">
                Scan Root Folders (anywhere on disk)
              </h3>
              <div className="mb-2 flex flex-col gap-1">
                {cfg.scan_roots.map((r) => (
                  <div
                    key={r}
                    className="flex items-center justify-between rounded bg-zinc-900 px-2.5 py-1"
                  >
                    <span className="font-mono">{r}</span>
                    <button
                      onClick={() => {
                        const next = {
                          ...cfg,
                          scan_roots: cfg.scan_roots.filter((x) => x !== r),
                        };
                        persistConfig(next);
                        syncLocalOnly(next, accounts, remoteByAccount);
                      }}
                      className="text-zinc-500 hover:text-rose-400"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  value={newRootInput}
                  onChange={(e) => setNewRootInput(e.target.value)}
                  placeholder="D:\Work or C:\Code"
                  className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5"
                />
                <button
                  onClick={() => {
                    const v = newRootInput.trim();
                    if (!v || cfg.scan_roots.includes(v)) return;
                    const next = { ...cfg, scan_roots: [...cfg.scan_roots, v] };
                    setNewRootInput("");
                    persistConfig(next);
                    syncLocalOnly(next, accounts, remoteByAccount);
                  }}
                  className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white"
                >
                  Add Root
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
              <h3 className="mb-2 font-semibold text-zinc-200">
                Manually Added Single Repos
              </h3>
              <div className="mb-2 flex flex-col gap-1">
                {cfg.manual_repos.map((r) => (
                  <div
                    key={r}
                    className="flex items-center justify-between rounded bg-zinc-900 px-2.5 py-1"
                  >
                    <span className="font-mono">{r}</span>
                    <button
                      onClick={() => {
                        const next = {
                          ...cfg,
                          manual_repos: cfg.manual_repos.filter((x) => x !== r),
                        };
                        persistConfig(next);
                        syncLocalOnly(next, accounts, remoteByAccount);
                      }}
                      className="text-zinc-500 hover:text-rose-400"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  value={newManualRepoInput}
                  onChange={(e) => setNewManualRepoInput(e.target.value)}
                  placeholder="C:\some\exact\repo"
                  className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5"
                />
                <button
                  onClick={() => {
                    const v = newManualRepoInput.trim();
                    if (!v || cfg.manual_repos.includes(v)) return;
                    const next = { ...cfg, manual_repos: [...cfg.manual_repos, v] };
                    setNewManualRepoInput("");
                    persistConfig(next);
                    syncLocalOnly(next, accounts, remoteByAccount);
                  }}
                  className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white"
                >
                  Add Repo
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Ctrl+K Quick Switch Palette */}
      {showPalette && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 pt-24"
          onClick={() => setShowPalette(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              ref={paletteInputRef}
              value={paletteQuery}
              onChange={(e) => setPaletteQuery(e.target.value)}
              placeholder="Jump to any repo…"
              className="w-full border-b border-zinc-800 bg-zinc-950 px-4 py-3 text-sm outline-none"
            />
            <div className="max-h-72 overflow-y-auto p-1.5">
              {localRepos
                .filter((r) =>
                  r.name.toLowerCase().includes(paletteQuery.trim().toLowerCase())
                )
                .map((r) => (
                  <button
                    key={r.path}
                    onClick={() => {
                      setSelectedRemote(null);
                      setSelectedLocalPath(r.path);
                      setShowPalette(false);
                      persistConfig({ ...cfg, last_selected_path: r.path });
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-sky-600/20"
                  >
                    <span className="font-medium">{r.name}</span>
                    <span className="text-[10px] text-zinc-500">
                      {r.owner} · {r.branch}
                    </span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Create New GitHub Repo Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-xl border border-zinc-700 bg-zinc-900 p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">
                Create GitHub Repo (
                {selectedAccount === "all" ? activeGhAccount : selectedAccount})
              </h2>
              <button onClick={() => setShowCreateModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="flex flex-col gap-2.5 text-xs">
              <input
                value={newRepoName}
                onChange={(e) => setNewRepoName(e.target.value)}
                placeholder="repo-name"
                className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-2"
              />
              <input
                value={newRepoDesc}
                onChange={(e) => setNewRepoDesc(e.target.value)}
                placeholder="Short description"
                className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-2"
              />
              <label className="flex items-center gap-2 text-zinc-300">
                <input
                  type="checkbox"
                  checked={newRepoPrivate}
                  onChange={(e) => setNewRepoPrivate(e.target.checked)}
                />
                Private repository
              </label>
              <button
                disabled={!newRepoName.trim()}
                onClick={async () => {
                  const acct =
                    selectedAccount === "all" ? activeGhAccount : selectedAccount;
                  try {
                    const msg = await invoke<string>("create_repo", {
                      account: acct,
                      name: newRepoName.trim(),
                      description: newRepoDesc.trim(),
                      isPrivate: newRepoPrivate,
                    });
                    notify(msg);
                    setShowCreateModal(false);
                    setNewRepoName("");
                    setNewRepoDesc("");
                    syncRemoteRepos(accounts, localRepos);
                  } catch (err) {
                    notify(String(err));
                  }
                }}
                className="rounded-lg bg-sky-600 py-2 font-medium text-white hover:bg-sky-500 disabled:opacity-40"
              >
                Create Repo
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs text-zinc-100 shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
