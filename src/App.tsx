import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Download,
  ExternalLink,
  GitBranch,
  Layers,
  RefreshCw,
  Settings,
  UserCheck,
  X,
} from "lucide-react";
import { BranchesPane } from "./components/BranchesPane";
import { BulkModal } from "./components/BulkModal";
import { ChangesPane } from "./components/ChangesPane";
import { CommandPalette } from "./components/CommandPalette";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { HistoryPane } from "./components/HistoryPane";
import { PrsPane } from "./components/PrsPane";
import { RepoHeader } from "./components/RepoHeader";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar } from "./components/Sidebar";
import type {
  AppConfig,
  CachedSnapshot,
  CommitItem,
  ConfirmState,
  DiffResult,
  GhAccount,
  GlobalIdentity,
  LocalRepo,
  PullRequestItem,
  RemoteRepo,
  RepoDetail,
  RepoTab,
  StatusFile,
  StatusFilter,
} from "./types";

const normalizePath = (p: string) =>
  p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();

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
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [syncingLocal, setSyncingLocal] = useState(false);
  const [syncingRemote, setSyncingRemote] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Sidebar & selection
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedLocalPath, setSelectedLocalPath] = useState<string | null>(null);
  const [selectedRemote, setSelectedRemote] = useState<RemoteRepo | null>(null);
  const selectedPathRef = useRef<string | null>(null);
  selectedPathRef.current = selectedLocalPath;

  // In-memory per-repo detail cache for instant 0ms switching
  const detailCacheRef = useRef<Map<string, RepoDetail>>(new Map());
  const localReposRef = useRef<LocalRepo[]>([]);
  localReposRef.current = localRepos;
  const remoteRef = useRef<Record<string, RemoteRepo[]>>({});
  remoteRef.current = remoteByAccount;
  const accountsRef = useRef<GhAccount[]>([]);
  accountsRef.current = accounts;

  // Repo workspace
  const [repoTab, setRepoTab] = useState<RepoTab>("changes");
  const [detail, setDetail] = useState<RepoDetail | null>(null);
  const [selectedFile, setSelectedFile] = useState<StatusFile | null>(null);
  const [diffMode, setDiffMode] = useState<"staged" | "working">("working");
  const [fileDiff, setFileDiff] = useState<DiffResult | null>(null);
  const [fileDiffFull, setFileDiffFull] = useState(false);

  const [selectedCommit, setSelectedCommit] = useState<CommitItem | null>(null);
  const [commitDiff, setCommitDiff] = useState<DiffResult | null>(null);
  const [commitDiffFull, setCommitDiffFull] = useState(false);
  const [historyFilter, setHistoryFilter] = useState("");

  const [prs, setPrs] = useState<PullRequestItem[]>([]);
  const [loadingPrs, setLoadingPrs] = useState(false);
  const [prError, setPrError] = useState<string | null>(null);
  const [selectedPr, setSelectedPr] = useState<PullRequestItem | null>(null);
  const [prDiff, setPrDiff] = useState<DiffResult | null>(null);
  const [prDiffFull, setPrDiffFull] = useState(false);
  const [loadingPrDiff, setLoadingPrDiff] = useState(false);

  // Commit box
  const [commitSummary, setCommitSummary] = useState("");
  const [commitDesc, setCommitDesc] = useState("");
  const [commitAmend, setCommitAmend] = useState(false);

  // Modals
  const [showSettings, setShowSettings] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newRepoName, setNewRepoName] = useState("");
  const [newRepoDesc, setNewRepoDesc] = useState("");
  const [newRepoPrivate, setNewRepoPrivate] = useState(true);
  const [showPalette, setShowPalette] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const paletteInputRef = useRef<HTMLInputElement | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3500);
  }, []);

  // Debounced config persistence (prevents disk write on every keystroke)
  const saveTimerRef = useRef<number | null>(null);
  const persistConfig = useCallback((next: AppConfig) => {
    setCfg(next);
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      invoke("save_config", { cfg: next }).catch(() => {});
    }, 250);
  }, []);

  const syncRemoteRepos = useCallback(
    async (acctList: GhAccount[], locals: LocalRepo[]) => {
      if (acctList.length === 0) return;
      setSyncingRemote(true);
      const nextMap: Record<string, RemoteRepo[]> = { ...remoteRef.current };
      let anyError: string | null = null;
      let anySucceeded = false;

      await Promise.all(
        acctList.map(async (a) => {
          try {
            nextMap[a.username] = await invoke<RemoteRepo[]>("list_remote_repos", {
              account: a.username,
            });
            anySucceeded = true;
          } catch (err) {
            // Preserve previously cached repos for this account instead of wiping them!
            anyError = `${a.username}: ${String(err)}`;
          }
        })
      );

      setRemoteByAccount(nextMap);
      setRemoteError(anyError);
      setSyncingRemote(false);
      if (anySucceeded) {
        invoke("save_cache", {
          accounts: acctList,
          localRepos: locals,
          remoteByAccount: nextMap,
        }).catch(() => {});
      }
    },
    []
  );

  const syncLocalOnly = useCallback(
    async (activeCfg: AppConfig, currentAccts?: GhAccount[]) => {
      setSyncingLocal(true);
      try {
        const locals = await invoke<LocalRepo[]>("scan_local", {
          roots: activeCfg.scan_roots,
          manualRepos: activeCfg.manual_repos,
        });
        setLocalRepos(locals);
        setSelectedLocalPath((prev) => {
          if (prev && locals.some((r) => r.path === prev)) return prev;
          if (
            activeCfg.last_selected_path &&
            locals.some((r) => r.path === activeCfg.last_selected_path)
          ) {
            return activeCfg.last_selected_path;
          }
          return locals[0]?.path ?? null;
        });
        const accts = currentAccts ?? accountsRef.current;
        if (accts.length > 0 && Object.keys(remoteRef.current).length > 0) {
          invoke("save_cache", {
            accounts: accts,
            localRepos: locals,
            remoteByAccount: remoteRef.current,
          }).catch(() => {});
        }
        return locals;
      } catch (err) {
        notify(`Scan failed: ${String(err)}`);
        return localReposRef.current;
      } finally {
        setSyncingLocal(false);
      }
    },
    [notify]
  );

  // Instant cold boot: hydrate cache first, then refresh silently in background
  useEffect(() => {
    (async () => {
      try {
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

        const freshAccts = await invoke<GhAccount[]>("list_accounts");
        setAccounts(freshAccts);
        const freshLocals = await syncLocalOnly(loadedCfg, freshAccts);
        syncRemoteRepos(freshAccts, freshLocals);
      } catch (err) {
        notify(`Startup error: ${String(err)}`);
      }
    })();
  }, [syncLocalOnly, syncRemoteRepos, notify]);

  // Global keyboard shortcuts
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
        setShowBulk(false);
      } else if (e.key === "F5") {
        e.preventDefault();
        syncLocalOnly(cfg, accounts);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cfg, accounts, syncLocalOnly]);

  const selectedLocal = useMemo(
    () => localRepos.find((r) => r.path === selectedLocalPath) ?? null,
    [localRepos, selectedLocalPath]
  );

  // Race-condition-safe single-repo refresh
  const refreshOne = useCallback(async (path: string) => {
    try {
      const [updated, d] = await Promise.all([
        invoke<LocalRepo>("refresh_single_repo", { path }),
        invoke<RepoDetail>("repo_detail", { path }),
      ]);
      detailCacheRef.current.set(path, d);
      setLocalRepos((prev) => prev.map((r) => (r.path === path ? updated : r)));
      if (selectedPathRef.current === path) {
        setDetail(d);
        setSelectedFile((prev) => {
          if (prev && d.files.some((f) => f.path === prev.path)) {
            return d.files.find((f) => f.path === prev.path) ?? null;
          }
          return d.files[0] ?? null;
        });
      }
    } catch {
      /* ignore transient refresh failure */
    }
  }, []);

  // Load repo detail when switching repos (instant cache hit + background refresh, cancellation guard)
  useEffect(() => {
    setPrs([]);
    setPrError(null);
    setSelectedPr(null);
    setPrDiff(null);
    setSelectedCommit(null);
    setCommitDiff(null);
    setFileDiff(null);
    setFileDiffFull(false);
    setCommitDiffFull(false);
    setPrDiffFull(false);

    if (!selectedLocalPath) {
      setDetail(null);
      setSelectedFile(null);
      return;
    }

    const cached = detailCacheRef.current.get(selectedLocalPath);
    if (cached) {
      setDetail(cached);
      setSelectedFile(cached.files[0] ?? null);
    }

    let cancelled = false;
    invoke<RepoDetail>("repo_detail", { path: selectedLocalPath })
      .then((d) => {
        if (cancelled) return;
        detailCacheRef.current.set(selectedLocalPath, d);
        setDetail(d);
        const first = d.files[0] ?? null;
        setSelectedFile(first);
        if (first) {
          setDiffMode(first.staged && !first.unstaged ? "staged" : "working");
        }
      })
      .catch(() => {
        if (!cancelled && !cached) setDetail(null);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedLocalPath]);

  // Load PRs with cancellation guard
  useEffect(() => {
    if (repoTab !== "prs" || !selectedLocalPath || !selectedLocal?.remote_url) {
      return;
    }
    let cancelled = false;
    setLoadingPrs(true);
    setPrError(null);
    invoke<PullRequestItem[]>("list_prs", { path: selectedLocalPath })
      .then((list) => {
        if (!cancelled) setPrs(list);
      })
      .catch((err) => {
        if (!cancelled) {
          setPrs([]);
          setPrError(String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPrs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [repoTab, selectedLocalPath, selectedLocal?.remote_url]);

  // Load PR diff with cancellation guard
  useEffect(() => {
    if (!selectedLocalPath || !selectedPr) {
      setPrDiff(null);
      return;
    }
    let cancelled = false;
    setLoadingPrDiff(true);
    invoke<DiffResult>("pr_diff", {
      path: selectedLocalPath,
      number: selectedPr.number,
      full: prDiffFull,
    })
      .then((d) => {
        if (!cancelled) setPrDiff(d);
      })
      .catch((err) => {
        if (!cancelled) {
          setPrDiff(null);
          notify(`PR diff failed: ${String(err)}`);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPrDiff(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedLocalPath, selectedPr, prDiffFull, notify]);

  // Load file diff with cancellation guard
  useEffect(() => {
    if (!selectedLocalPath || !selectedFile) {
      setFileDiff(null);
      return;
    }
    let cancelled = false;
    invoke<DiffResult>("file_diff", {
      path: selectedLocalPath,
      filePath: selectedFile.path,
      staged: !selectedFile.untracked && diffMode === "staged",
      untracked: selectedFile.untracked,
      full: fileDiffFull,
    })
      .then((d) => {
        if (!cancelled) setFileDiff(d);
      })
      .catch(() => {
        if (!cancelled) setFileDiff(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedLocalPath, selectedFile, diffMode, fileDiffFull]);

  // Load commit diff with cancellation guard
  useEffect(() => {
    if (!selectedLocalPath || !selectedCommit) {
      setCommitDiff(null);
      return;
    }
    let cancelled = false;
    invoke<DiffResult>("commit_diff", {
      path: selectedLocalPath,
      hash: selectedCommit.hash,
      full: commitDiffFull,
    })
      .then((d) => {
        if (!cancelled) setCommitDiff(d);
      })
      .catch(() => {
        if (!cancelled) setCommitDiff(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedLocalPath, selectedCommit, commitDiffFull]);

  const activeGhAccount = accounts.find((a) => a.active)?.username ?? "";

  // Deduplicate Remote Only by owner/name (fixes bug where same repo name under two accounts was hidden!)
  const localKeysLower = useMemo(
    () =>
      new Set(
        localRepos.map((r) => `${r.owner}/${r.name}`.toLowerCase())
      ),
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
            .filter((r) => !localKeysLower.has(r.name_with_owner.toLowerCase()))
            .filter((r) => !q || r.name.toLowerCase().includes(q));

    return { locals, remotes };
  }, [localRepos, remoteByAccount, selectedAccount, statusFilter, query, localKeysLower]);

  const expectedEmail = selectedLocal ? cfg.account_emails[selectedLocal.owner] : undefined;
  const identityMismatch =
    Boolean(expectedEmail) &&
    Boolean(selectedLocal) &&
    selectedLocal!.user_email.toLowerCase() !== expectedEmail!.toLowerCase();

  const runAction = async (path: string, action: string) => {
    setActionBusy(true);
    try {
      const msg = await invoke<string>("git_action", { path, action });
      notify(msg);
      await refreshOne(path);
    } catch (err) {
      notify(`Error: ${String(err)}`);
    } finally {
      setActionBusy(false);
    }
  };

  const executeCommit = async (pushAfter: boolean) => {
    if (!selectedLocal || !commitSummary.trim()) return;
    try {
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

  const handleCommit = (pushAfter: boolean) => {
    if (!selectedLocal || !commitSummary.trim()) return;
    if (pushAfter && commitAmend) {
      setConfirmState({
        title: "Force-push amended commit?",
        description: `This will rewrite the last commit on "${selectedLocal.branch}" and run \`git push --force-with-lease\`.`,
        confirmLabel: "Amend & Force Push",
        danger: true,
        onConfirm: () => executeCommit(true),
      });
      return;
    }
    executeCommit(pushAfter);
  };

  const togglePin = (path: string) => {
    const key = normalizePath(path);
    const exists = cfg.pinned_repos.some((p) => normalizePath(p) === key);
    const nextPinned = exists
      ? cfg.pinned_repos.filter((p) => normalizePath(p) !== key)
      : [...cfg.pinned_repos, path];
    persistConfig({ ...cfg, pinned_repos: nextPinned });
  };

  const selectLocal = (path: string) => {
    setSelectedRemote(null);
    setSelectedLocalPath(path);
    persistConfig({ ...cfg, last_selected_path: path });
  };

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
          {remoteError && (
            <span
              className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300"
              title={remoteError}
            >
              GH offline/auth warning
            </span>
          )}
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
            onClick={() => setShowBulk(true)}
            className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-zinc-800"
            title="Bulk Fetch / Pull / Push across repos"
          >
            <Layers size={12} /> Bulk
          </button>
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
              syncLocalOnly(cfg, accounts);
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
            title="Settings, Identities & Repositories"
          >
            <Settings size={13} />
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          query={query}
          onQueryChange={setQuery}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          locals={sidebarItems.locals}
          remotes={sidebarItems.remotes}
          pinnedPaths={cfg.pinned_repos}
          onTogglePin={togglePin}
          selectedLocalPath={selectedLocalPath}
          selectedRemote={selectedRemote}
          onSelectLocal={selectLocal}
          onSelectRemote={(r) => {
            setSelectedLocalPath(null);
            setSelectedRemote(r);
          }}
          onNewRepo={() => setShowCreateModal(true)}
          onOpenSettings={() => setShowSettings(true)}
        />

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
                        await syncLocalOnly(cfg, accounts);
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
              <RepoHeader
                repo={selectedLocal}
                identityMismatch={identityMismatch}
                expectedEmail={expectedEmail}
                busy={actionBusy}
                onAction={(act) => runAction(selectedLocal.path, act)}
                onFixIdentity={async () => {
                  const targetEmail = expectedEmail!;
                  const targetName =
                    cfg.account_names[selectedLocal.owner] ||
                    selectedLocal.user_name ||
                    globalId.name;
                  try {
                    const msg = await invoke<string>("set_identity", {
                      path: selectedLocal.path,
                      name: String(targetName),
                      email: targetEmail,
                    });
                    notify(msg);
                    await refreshOne(selectedLocal.path);
                  } catch (err) {
                    notify(String(err));
                  }
                }}
              />

              {/* Sub-tabs */}
              <div className="flex items-center gap-1 border-b border-zinc-800 px-4 py-1.5 text-xs">
                {(
                  [
                    ["changes", `Changes (${detail?.files.length ?? 0})`],
                    ["history", `History (${detail?.commits.length ?? 0})`],
                    ["prs", "PRs"],
                    ["branches", `Branches & Stash (${detail?.local_branches.length ?? 0})`],
                  ] as [RepoTab, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => setRepoTab(id)}
                    className={`rounded-md px-3 py-1 font-medium transition ${
                      repoTab === id
                        ? "bg-zinc-800 text-zinc-100"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Active pane */}
              <div className="min-h-0 flex-1 overflow-hidden p-3">
                {repoTab === "changes" && (
                  <ChangesPane
                    repo={selectedLocal}
                    files={detail?.files ?? []}
                    selectedFile={selectedFile}
                    onSelectFile={(f) => {
                      setSelectedFile(f);
                      setFileDiffFull(false);
                    }}
                    diffMode={diffMode}
                    onDiffModeChange={(m) => {
                      setDiffMode(m);
                      setFileDiffFull(false);
                    }}
                    diff={fileDiff}
                    wrap={cfg.diff_wrap}
                    onToggleWrap={() =>
                      persistConfig({ ...cfg, diff_wrap: !cfg.diff_wrap })
                    }
                    onLoadFullDiff={() => setFileDiffFull(true)}
                    commitSummary={commitSummary}
                    onCommitSummaryChange={setCommitSummary}
                    commitDesc={commitDesc}
                    onCommitDescChange={setCommitDesc}
                    commitAmend={commitAmend}
                    onCommitAmendChange={setCommitAmend}
                    onCommit={handleCommit}
                    onRefresh={() => refreshOne(selectedLocal.path)}
                    notify={notify}
                    askConfirm={setConfirmState}
                  />
                )}

                {repoTab === "history" && (
                  <HistoryPane
                    repoPath={selectedLocal.path}
                    commits={detail?.commits ?? []}
                    filter={historyFilter}
                    onFilterChange={setHistoryFilter}
                    selectedCommit={selectedCommit}
                    onSelectCommit={(c) => {
                      setSelectedCommit(c);
                      setCommitDiffFull(false);
                    }}
                    commitDiff={commitDiff}
                    wrap={cfg.diff_wrap}
                    onToggleWrap={() =>
                      persistConfig({ ...cfg, diff_wrap: !cfg.diff_wrap })
                    }
                    onLoadFullDiff={() => setCommitDiffFull(true)}
                    onRefresh={() => refreshOne(selectedLocal.path)}
                    notify={notify}
                    askConfirm={setConfirmState}
                  />
                )}

                {repoTab === "prs" && (
                  <PrsPane
                    repo={selectedLocal}
                    prs={prs}
                    loading={loadingPrs}
                    error={prError}
                    selectedPr={selectedPr}
                    onSelectPr={(pr) => {
                      setSelectedPr(pr);
                      setPrDiffFull(false);
                    }}
                    prDiff={prDiff}
                    loadingDiff={loadingPrDiff}
                    wrap={cfg.diff_wrap}
                    onToggleWrap={() =>
                      persistConfig({ ...cfg, diff_wrap: !cfg.diff_wrap })
                    }
                    onLoadFullDiff={() => setPrDiffFull(true)}
                    onRefresh={() => refreshOne(selectedLocal.path)}
                    notify={notify}
                  />
                )}

                {repoTab === "branches" && (
                  <BranchesPane
                    repo={selectedLocal}
                    localBranches={detail?.local_branches ?? []}
                    remoteBranches={detail?.remote_branches ?? []}
                    stashes={detail?.stashes ?? []}
                    onAction={(act) => runAction(selectedLocal.path, act)}
                    onRefresh={() => refreshOne(selectedLocal.path)}
                    notify={notify}
                    askConfirm={setConfirmState}
                  />
                )}
              </div>
            </>
          )}
        </main>
      </div>

      {/* Modals */}
      <BulkModal
        open={showBulk}
        onClose={() => setShowBulk(false)}
        repos={sidebarItems.locals}
        onDone={async () => {
          await syncLocalOnly(cfg, accounts);
        }}
        notify={notify}
      />

      <SettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        cfg={cfg}
        onSaveConfig={persistConfig}
        globalId={globalId}
        onGlobalIdChange={setGlobalId}
        accounts={accounts}
        selectedRepo={selectedLocal}
        onRescan={(nextCfg) => {
          syncLocalOnly(nextCfg, accounts);
        }}
        onRefreshRepo={refreshOne}
        notify={notify}
      />

      <CommandPalette
        open={showPalette}
        query={paletteQuery}
        onQueryChange={setPaletteQuery}
        inputRef={paletteInputRef}
        repos={localRepos}
        onSelect={selectLocal}
        onClose={() => setShowPalette(false)}
      />

      {/* Create New GitHub Repo Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setShowCreateModal(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-zinc-700 bg-zinc-900 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">
                Create GitHub Repo (
                {(selectedAccount === "all" ? activeGhAccount : selectedAccount) ||
                  "no account"}
                )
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
                className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-2 outline-none focus:border-sky-500"
              />
              <input
                value={newRepoDesc}
                onChange={(e) => setNewRepoDesc(e.target.value)}
                placeholder="Short description"
                className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-2 outline-none focus:border-sky-500"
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
                disabled={
                  !newRepoName.trim() ||
                  !(selectedAccount === "all" ? activeGhAccount : selectedAccount)
                }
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

      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />

      {toast && (
        <div className="fixed bottom-4 left-1/2 z-[70] -translate-x-1/2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs text-zinc-100 shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
