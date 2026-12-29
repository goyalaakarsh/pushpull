import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Download, ExternalLink } from "lucide-react";
import { ChangesPane } from "./components/ChangesPane";
import { CommandLogDrawer, type CmdLogEntry } from "./components/CommandLogDrawer";
import { CommandPalette, type PaletteAction } from "./components/CommandPalette";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { MenuBar, type MenuGroup } from "./components/MenuBar";
import { StatusBar } from "./components/StatusBar";
import { TooltipHost } from "./components/TooltipHost";
import { TopBar } from "./components/TopBar";
import { applyZoom, getCurrentZoom, resetZoom } from "./zoom";

// Code-split secondary panes & full-screen views for instant cold startup
const AboutModal = lazy(() => import("./components/AboutModal").then((m) => ({ default: m.AboutModal })));
const ActionsPane = lazy(() => import("./components/ActionsPane").then((m) => ({ default: m.ActionsPane })));
const BranchesPane = lazy(() => import("./components/BranchesPane").then((m) => ({ default: m.BranchesPane })));
const BulkModal = lazy(() => import("./components/BulkModal").then((m) => ({ default: m.BulkModal })));
const CheatSheetModal = lazy(() => import("./components/CheatSheetModal").then((m) => ({ default: m.CheatSheetModal })));
const CompareModal = lazy(() => import("./components/CompareModal").then((m) => ({ default: m.CompareModal })));
const HistoryPane = lazy(() => import("./components/HistoryPane").then((m) => ({ default: m.HistoryPane })));
const IssuesPane = lazy(() => import("./components/IssuesPane").then((m) => ({ default: m.IssuesPane })));
const NewRepoModal = lazy(() => import("./components/NewRepoModal").then((m) => ({ default: m.NewRepoModal })));
const PrsPane = lazy(() => import("./components/PrsPane").then((m) => ({ default: m.PrsPane })));
const SettingsModal = lazy(() => import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal })));
const WorkflowsModal = lazy(() => import("./components/WorkflowsModal").then((m) => ({ default: m.WorkflowsModal })));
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
  StatusFile,
} from "./types";

type ActiveView = "changes" | "history" | "branches" | "prs" | "issues" | "actions";

const normalizePath = (p: string) =>
  p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();

export default function App() {
  const [cfg, setCfg] = useState<AppConfig>({
    scan_roots: [],
    auto_discover_roots: true,
    manual_repos: [],
    pinned_repos: [],
    account_emails: {},
    account_names: {},
    repo_accounts: {},
    diff_wrap: (() => {
      try {
        const s = localStorage.getItem("pp_diff_wrap");
        if (s === "0") return false;
        if (s === "1") return true;
      } catch {
        /* ignore */
      }
      return true;
    })(),
    last_selected_path: null,
  });
  const [globalId, setGlobalId] = useState<GlobalIdentity>({ name: "", email: "" });
  const [accounts, setAccounts] = useState<GhAccount[]>([]);
  const [selectedAccount, setSelectedAccount] = useState<string>("all");
  const [localRepos, setLocalRepos] = useState<LocalRepo[]>([]);
  const [remoteByAccount, setRemoteByAccount] = useState<Record<string, RemoteRepo[]>>({});
  const [lastFetchedMap, setLastFetchedMap] = useState<Record<string, number>>({});
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [syncingLocal, setSyncingLocal] = useState(false);
  const [syncingRemote, setSyncingRemote] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionKind, setActionKind] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const [committingPush, setCommittingPush] = useState(false);
  const [fileDiffLoading, setFileDiffLoading] = useState(false);

  // Selection & dropdowns
  const [selectedLocalPath, setSelectedLocalPath] = useState<string | null>(null);
  const [selectedRemote, setSelectedRemote] = useState<RemoteRepo | null>(null);
  const [repoDropdownOpen, setRepoDropdownOpen] = useState(false);
  const [branchDropdownOpen, setBranchDropdownOpen] = useState(false);

  // Refs for race-condition-free async callbacks
  const selectedPathRef = useRef<string | null>(null);
  selectedPathRef.current = selectedLocalPath;
  const detailCacheRef = useRef<Map<string, RepoDetail>>(new Map());
  const fileDiffCacheRef = useRef<Map<string, DiffResult>>(new Map());
  const prsCacheRef = useRef<Map<string, PullRequestItem[]>>(new Map());
  const localReposRef = useRef<LocalRepo[]>([]);
  localReposRef.current = localRepos;
  const remoteRef = useRef<Record<string, RemoteRepo[]>>({});
  remoteRef.current = remoteByAccount;
  const accountsRef = useRef<GhAccount[]>([]);
  accountsRef.current = accounts;
  const globalIdRef = useRef<GlobalIdentity>({ name: "", email: "" });
  globalIdRef.current = globalId;
  const lastFetchedRef = useRef<Record<string, number>>({});
  lastFetchedRef.current = lastFetchedMap;

  // Workspace view state
  const [view, setView] = useState<ActiveView>(() => {
    try {
      const saved = localStorage.getItem("pp_active_view");
      if (
        saved === "changes" ||
        saved === "history" ||
        saved === "branches" ||
        saved === "prs" ||
        saved === "issues" ||
        saved === "actions"
      ) {
        return saved;
      }
    } catch {
      /* ignore */
    }
    return "changes";
  });
  useEffect(() => {
    try {
      localStorage.setItem("pp_active_view", view);
    } catch {
      /* ignore */
    }
  }, [view]);
  const [detail, setDetail] = useState<RepoDetail | null>(null);
  const [selectedFile, setSelectedFile] = useState<StatusFile | null>(null);
  const [diffMode, setDiffMode] = useState<"staged" | "working">("working");
  const [excludedPaths, setExcludedPaths] = useState<Set<string>>(new Set());
  const [fileDiff, setFileDiff] = useState<DiffResult | null>(null);
  const [fileDiffFull, setFileDiffFull] = useState(false);

  const [selectedCommit, setSelectedCommit] = useState<CommitItem | null>(null);
  const [commitDiff, setCommitDiff] = useState<DiffResult | null>(null);
  const [commitDiffFull, setCommitDiffFull] = useState(false);
  const [historyFilter, setHistoryFilter] = useState("");

  const [prs, setPrs] = useState<PullRequestItem[]>([]);
  const [loadingPrs, setLoadingPrs] = useState(false);
  const [prsRefreshTick, setPrsRefreshTick] = useState(0);
  const [prError, setPrError] = useState<string | null>(null);
  const [selectedPr, setSelectedPr] = useState<PullRequestItem | null>(null);
  const [prDiff, setPrDiff] = useState<DiffResult | null>(null);
  const [prDiffFull, setPrDiffFull] = useState(false);
  const [loadingPrDiff, setLoadingPrDiff] = useState(false);

  // Commit box
  const [commitSummary, setCommitSummary] = useState("");
  const [commitDesc, setCommitDesc] = useState("");
  const [commitAmend, setCommitAmend] = useState(false);
  const [commitNoVerify, setCommitNoVerify] = useState(false);
  const [commitSign, setCommitSign] = useState(false);
  const [openRepoPaths, setOpenRepoPaths] = useState<string[]>([]);
  // Multi-step reflog-backed session Undo / Redo stack (per active repo)
  const [undoRedoMap, setUndoRedoMap] = useState<
    Record<string, { undo: { sha: string; label: string }[]; redo: { sha: string; label: string }[] }>
  >({});
  const pushUndoEntry = useCallback((repoPath: string, sha: string, label: string) => {
    setUndoRedoMap((prev) => {
      const cur = prev[repoPath] ?? { undo: [], redo: [] };
      return {
        ...prev,
        [repoPath]: { undo: [...cur.undo.slice(-19), { sha, label }], redo: [] },
      };
    });
  }, []);

  // Modals & UI density
  const [compact, setCompact] = useState<boolean>(() => {
    try {
      return localStorage.getItem("pp_compact") === "1";
    } catch {
      return false;
    }
  });
  const toggleCompact = useCallback(() => {
    setCompact((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("pp_compact", next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);
  const [showSettings, setShowSettings] = useState(false);
  const [showCheatSheet, setShowCheatSheet] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    try {
      return localStorage.getItem("pp_theme") === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);
  const handleThemeChange = useCallback((t: "dark" | "light") => {
    setTheme(t);
    try {
      localStorage.setItem("pp_theme", t);
    } catch {
      /* ignore */
    }
  }, []);
  const toggleTheme = useCallback(() => {
    handleThemeChange(theme === "dark" ? "light" : "dark");
  }, [theme, handleThemeChange]);

  const [accent, setAccent] = useState<string>(() => {
    try {
      return localStorage.getItem("pp_accent") || "cobalt";
    } catch {
      return "cobalt";
    }
  });
  useEffect(() => {
    document.documentElement.setAttribute("data-accent", accent);
  }, [accent]);
  const [pollIntervalMs, setPollIntervalMs] = useState<number>(() => {
    try {
      const n = parseInt(localStorage.getItem("pp_poll_ms") || "6000", 10);
      return Number.isFinite(n) ? n : 6000;
    } catch {
      return 6000;
    }
  });
  const handleAccentChange = useCallback((key: string) => {
    setAccent(key);
    try {
      localStorage.setItem("pp_accent", key);
    } catch {
      /* ignore */
    }
  }, []);
  const handlePollIntervalChange = useCallback((ms: number) => {
    setPollIntervalMs(ms);
    try {
      localStorage.setItem("pp_poll_ms", String(ms));
    } catch {
      /* ignore */
    }
  }, []);
  const [showBulk, setShowBulk] = useState(false);
  const [showCompare, setShowCompare] = useState(false);
  const [showWorkflows, setShowWorkflows] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [showCmdLog, setShowCmdLog] = useState(false);
  const [cmdLog, setCmdLog] = useState<CmdLogEntry[]>([]);
  const logCmd = useCallback((cmd: string, ok: boolean, output: string) => {
    const ts = new Date().toLocaleTimeString([], { hour12: false });
    setCmdLog((prev) => [{ ts, cmd, ok, output }, ...prev].slice(0, 80));
  }, []);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3500);
  }, []);

  // Debounced config persistence
  const saveTimerRef = useRef<number | null>(null);
  const persistConfig = useCallback((next: AppConfig) => {
    setCfg(next);
    try {
      localStorage.setItem("pp_diff_wrap", next.diff_wrap ? "1" : "0");
    } catch {
      /* ignore */
    }
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      invoke("save_config", { cfg: next }).catch(() => {});
    }, 250);
  }, []);

  const persistCacheSnapshot = useCallback(
    (
      accts = accountsRef.current,
      locals = localReposRef.current,
      remotes = remoteRef.current,
      gid = globalIdRef.current,
      repoPath = selectedPathRef.current,
      fetched = lastFetchedRef.current
    ) => {
      const repoDetail = repoPath ? detailCacheRef.current.get(repoPath) ?? null : null;
      invoke("save_cache", {
        accounts: accts,
        localRepos: locals,
        remoteByAccount: remotes,
        globalIdentity: gid.email || gid.name ? gid : null,
        lastRepoPath: repoPath,
        lastRepoDetail: repoDetail,
        lastFetchedAt: fetched,
      }).catch(() => {});
    },
    []
  );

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
            anyError = `${a.username}: ${String(err)}`;
          }
        })
      );

      setRemoteByAccount(nextMap);
      setRemoteError(anyError);
      setSyncingRemote(false);
      if (anySucceeded) {
        persistCacheSnapshot(acctList, locals, nextMap);
      }
    },
    [persistCacheSnapshot]
  );

  const resolveAccountForRepo = useCallback(
    (repo: LocalRepo | null): string | null => {
      if (!repo) return null;
      const ov = cfg.repo_accounts?.[normalizePath(repo.path)];
      if (ov) return ov;
      const ownerL = repo.owner.toLowerCase();
      const byOwner = accountsRef.current.find(
        (a) => a.username.toLowerCase() === ownerL
      );
      if (byOwner) return byOwner.username;
      const emailL = repo.user_email.trim().toLowerCase();
      if (emailL) {
        for (const [acct, configured] of Object.entries(cfg.account_emails)) {
          if (configured.trim().toLowerCase() === emailL) return acct;
        }
      }
      const m = repo.remote_url.toLowerCase().match(/^git@github-([^:]+):/);
      if (m && m[1].length >= 3) {
        const byAlias = accountsRef.current.find((a) =>
          a.username.toLowerCase().includes(m[1])
        );
        if (byAlias) return byAlias.username;
      }
      return null;
    },
    [cfg.repo_accounts, cfg.account_emails]
  );

  const syncLocalOnly = useCallback(
    async (activeCfg: AppConfig, currentAccts?: GhAccount[]) => {
      setSyncingLocal(true);
      try {
        const locals = await invoke<LocalRepo[]>("scan_local", {
          roots: activeCfg.scan_roots,
          manualRepos: activeCfg.manual_repos,
          autoDiscover: activeCfg.auto_discover_roots ?? true,
        });
        const prevLocals = localReposRef.current;
        setLocalRepos(locals);

        // Auto-heal relocated pinned repos & last_selected_path by matching owner/name or folder name!
        const byPath = new Map(locals.map((r) => [normalizePath(r.path), r]));
        const findRelocated = (oldPath: string): LocalRepo | undefined => {
          const direct = byPath.get(normalizePath(oldPath));
          if (direct) return direct;
          const prevMeta = prevLocals.find((r) => normalizePath(r.path) === normalizePath(oldPath));
          if (prevMeta) {
            return locals.find(
              (r) =>
                r.remote_url &&
                prevMeta.remote_url &&
                r.remote_url.toLowerCase() === prevMeta.remote_url.toLowerCase()
            ) ?? locals.find(
              (r) =>
                r.owner.toLowerCase() === prevMeta.owner.toLowerCase() &&
                r.name.toLowerCase() === prevMeta.name.toLowerCase()
            );
          }
          const leaf = oldPath.replace(/\//g, "\\").split("\\").filter(Boolean).pop()?.toLowerCase();
          return leaf ? locals.find((r) => r.name.toLowerCase() === leaf) : undefined;
        };

        // Heal pinned_repos silently if any pinned folder moved
        let pinsChanged = false;
        const healedPins = activeCfg.pinned_repos.map((p) => {
          const match = findRelocated(p);
          if (match && normalizePath(match.path) !== normalizePath(p)) {
            pinsChanged = true;
            return match.path;
          }
          return p;
        });
        if (pinsChanged) {
          persistConfig({ ...activeCfg, pinned_repos: Array.from(new Set(healedPins)) });
        }

        setSelectedLocalPath((prev) => {
          if (prev && byPath.has(normalizePath(prev))) return prev;
          if (prev) {
            const moved = findRelocated(prev);
            if (moved) return moved.path;
          }
          if (activeCfg.last_selected_path) {
            const movedLast = findRelocated(activeCfg.last_selected_path);
            if (movedLast) return movedLast.path;
          }
          return locals[0]?.path ?? null;
        });
        const accts = currentAccts ?? accountsRef.current;
        if (accts.length > 0) {
          persistCacheSnapshot(accts, locals, remoteRef.current);
        }
        return locals;
      } catch (err) {
        notify(`Scan failed: ${String(err)}`);
        return localReposRef.current;
      } finally {
        setSyncingLocal(false);
      }
    },
    [notify, persistCacheSnapshot, persistConfig]
  );

  // INSTANT FRAME-1 COLD BOOT: ONLY read config.json + cache.json (<5ms, ZERO subprocesses!)
  useEffect(() => {
    let cancelled = false;
    let bgTimer: number | null = null;

    (async () => {
      try {
        const [loadedCfg, cached] = await Promise.all([
          invoke<AppConfig>("load_config"),
          invoke<CachedSnapshot>("load_cache"),
        ]);
        if (cancelled) return;

        setCfg(loadedCfg);
        if (cached.global_identity) setGlobalId(cached.global_identity);
        if (cached.accounts.length > 0) setAccounts(cached.accounts);
        if (cached.last_fetched_at) setLastFetchedMap(cached.last_fetched_at);
        if (Object.keys(cached.remote_by_account).length > 0) {
          setRemoteByAccount(cached.remote_by_account);
        }
        if (cached.last_repo_path && cached.last_repo_detail) {
          detailCacheRef.current.set(cached.last_repo_path, cached.last_repo_detail);
        }
        if (cached.local_repos.length > 0) {
          setLocalRepos(cached.local_repos);
          const initSel =
            loadedCfg.last_selected_path &&
            cached.local_repos.some((r) => r.path === loadedCfg.last_selected_path)
              ? loadedCfg.last_selected_path
              : cached.local_repos[0].path;
          setSelectedLocalPath(initSel);
          const initDetail = detailCacheRef.current.get(initSel);
          if (initDetail) {
            setDetail(initDetail);
            setSelectedFile(initDetail.files[0] ?? null);
          }
        }

        // Reveal the native window only after React has committed the hydrated dark frame!
        requestAnimationFrame(() => {
          invoke("show_main_window").catch(() => {});
        });

        // Defer ALL subprocess work off the initial paint path and run identity, accounts,
        // fast known-repo refresh, and full-drive discovery IN PARALLEL!
        bgTimer = window.setTimeout(async () => {
          if (cancelled) return;
          if (cached.local_repos.length > 0) {
            refreshKnownReposRef.current(true, cached.local_repos.map((r) => r.path));
          }
          invoke<GlobalIdentity>("get_global_identity")
            .then((gid) => {
              if (!cancelled) setGlobalId(gid);
            })
            .catch(() => {});

          const acctsPromise = invoke<GhAccount[]>("list_accounts").catch(() => [] as GhAccount[]);
          const localsPromise = syncLocalOnly(loadedCfg);
          const [freshAccts, freshLocals] = await Promise.all([acctsPromise, localsPromise]);
          if (cancelled) return;
          if (freshAccts.length > 0) {
            setAccounts(freshAccts);
            syncRemoteRepos(freshAccts, freshLocals);
          }
        }, 60);
      } catch (err) {
        invoke("show_main_window").catch(() => {});
        notify(`Startup error: ${String(err)}`);
      }
    })();

    return () => {
      cancelled = true;
      if (bgTimer) window.clearTimeout(bgTimer);
    };
  }, [syncLocalOnly, syncRemoteRepos, notify]);

  // Fast zero-WalkDir batch refresh for already-known repos (keeps dropdown badges real-time!)
  const sortByActivity = useCallback((list: LocalRepo[]) => {
    list.sort((a, b) => {
      const aTs = Math.max(a.last_activity_ts ?? 0, a.last_commit_ts ?? 0);
      const bTs = Math.max(b.last_activity_ts ?? 0, b.last_commit_ts ?? 0);
      if (bTs !== aTs) return bTs - aTs;
      if (a.days_since_commit !== b.days_since_commit) {
        return a.days_since_commit - b.days_since_commit;
      }
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
    return list;
  }, []);

  const lastBatchAtRef = useRef<number>(0);
  const batchInFlightRef = useRef<boolean>(false);
  const refreshKnownRepos = useCallback(async (force = false, overridePaths?: string[]) => {
    const paths = overridePaths ?? localReposRef.current.map((r) => r.path);
    if (paths.length === 0 || batchInFlightRef.current) return;
    const now = Date.now();
    if (!force && now - lastBatchAtRef.current < 800) return;
    lastBatchAtRef.current = now;
    batchInFlightRef.current = true;
    try {
      const fresh = await invoke<LocalRepo[]>("refresh_repos_batch", { paths });
      if (fresh.length === 0) return;
      const freshMap = new Map(fresh.map((r) => [normalizePath(r.path), r]));
      let changed = false;
      const prev = localReposRef.current;
      const merged = prev.map((r) => {
        const upd = freshMap.get(normalizePath(r.path));
        if (!upd) return r;
        if (
          upd.dirty_count !== r.dirty_count ||
          upd.staged_count !== r.staged_count ||
          upd.ahead !== r.ahead ||
          upd.behind !== r.behind ||
          upd.branch !== r.branch ||
          (upd.last_activity_ts ?? 0) !== (r.last_activity_ts ?? 0)
        ) {
          changed = true;
        }
        return upd;
      });
      const sorted = sortByActivity(merged);
      if (changed) {
        localReposRef.current = sorted;
        setLocalRepos(sorted);
        persistCacheSnapshot(accountsRef.current, sorted, remoteRef.current);
      }
    } catch (err) {
      console.error("refresh_repos_batch failed:", err);
    } finally {
      batchInFlightRef.current = false;
    }
  }, [sortByActivity, persistCacheSnapshot]);
  const refreshKnownReposRef = useRef(refreshKnownRepos);
  refreshKnownReposRef.current = refreshKnownRepos;

  // Keep sidebar badges & ordering genuinely real-time:
  // - 2s live poll while the repo dropdown is open
  // - 6s background poll while app window is visible (so opening dropdown is instant & fresh!)
  useEffect(() => {
    if (pollIntervalMs <= 0) return;
    const intervalMs = repoDropdownOpen ? Math.min(2000, pollIntervalMs) : pollIntervalMs;
    if (repoDropdownOpen) {
      refreshKnownRepos(true);
    }
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        refreshKnownRepos(true);
      }
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [repoDropdownOpen, pollIntervalMs, refreshKnownRepos]);

  // Refresh active repo + all known repo badges whenever the window regains focus
  useEffect(() => {
    const onFocus = () => {
      if (selectedPathRef.current) {
        refreshOneRef.current(selectedPathRef.current);
      }
      refreshKnownRepos(false);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshKnownRepos]);

  const selectedLocal = useMemo(
    () => localRepos.find((r) => r.path === selectedLocalPath) ?? null,
    [localRepos, selectedLocalPath]
  );

  // Native file watcher: zero-F5 auto-refresh whenever files or .git change on disk!
  useEffect(() => {
    if (!selectedLocalPath) return;
    invoke("watch_repo", { path: selectedLocalPath }).catch(() => {});
  }, [selectedLocalPath]);

  const refreshOneRef = useRef<(path: string) => Promise<void>>(async () => {});
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen<string>("repo-fs-changed", (ev) => {
      const changed = ev.payload;
      if (
        changed &&
        selectedPathRef.current &&
        normalizePath(changed) === normalizePath(selectedPathRef.current)
      ) {
        refreshOneRef.current(selectedPathRef.current);
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleUndoRef = useRef<() => void>(() => {});
  const handleRedoRef = useRef<() => void>(() => {});
  const undoInFlightRef = useRef<boolean>(false);
  const modalOpenRef = useRef<boolean>(false);
  modalOpenRef.current =
    showSettings ||
    showCheatSheet ||
    showBulk ||
    showCompare ||
    showWorkflows ||
    showPalette ||
    showCreateModal ||
    showAbout ||
    Boolean(confirmState);

  // Global GitHub Desktop keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === "z") {
        const el = e.target as HTMLElement | null;
        const tag = el?.tagName;
        if (
          e.repeat ||
          modalOpenRef.current ||
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          el?.isContentEditable
        ) {
          return;
        }
        e.preventDefault();
        handleRedoRef.current();
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && k === "z") {
        const el = e.target as HTMLElement | null;
        const tag = el?.tagName;
        if (
          e.repeat ||
          modalOpenRef.current ||
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          el?.isContentEditable
        ) {
          return;
        }
        e.preventDefault();
        handleUndoRef.current();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === "p") {
        e.preventDefault();
        setShowPalette((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (k === "k" || k === "p")) {
        e.preventDefault();
        setBranchDropdownOpen(false);
        setRepoDropdownOpen((p) => !p);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && k === "b") {
        e.preventDefault();
        setRepoDropdownOpen(false);
        setBranchDropdownOpen((p) => !p);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && selectedLocal) {
        if (k === "a") {
          e.preventDefault();
          invoke("open_external", { target: selectedLocal.path, kind: "vscode" });
        } else if (k === "f") {
          e.preventDefault();
          invoke("open_external", { target: selectedLocal.path, kind: "explorer" });
        } else if (k === "t") {
          e.preventDefault();
          invoke("open_external", { target: selectedLocal.path, kind: "terminal" });
        } else if (k === "g" && selectedLocal.github_web_url) {
          e.preventDefault();
          invoke("open_external", { target: selectedLocal.github_web_url, kind: "browser" });
        }
      } else if (e.key === "Escape") {
        setShowPalette(false);
        setRepoDropdownOpen(false);
        setBranchDropdownOpen(false);
        setShowSettings(false);
        setShowCheatSheet(false);
        setShowCreateModal(false);
        setShowBulk(false);
        setShowCompare(false);
        setShowWorkflows(false);
        setShowAbout(false);
      } else if (e.key === "F5") {
        e.preventDefault();
        syncLocalOnly(cfg, accounts);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cfg, accounts, selectedLocal, syncLocalOnly]);

  // Race-condition-safe single-repo refresh
  const refreshOne = useCallback(
    async (path: string) => {
      try {
        const [updated, d] = await Promise.all([
          invoke<LocalRepo>("refresh_single_repo", { path }),
          invoke<RepoDetail>("repo_detail", { path }),
        ]);
        // Keep sidebar/dropdown badges 100% synchronized with ChangesPane file count on the same frame
        const syncedRepo: LocalRepo = {
          ...updated,
          dirty_count: d.files.length,
          staged_count: d.files.filter((f) => f.staged).length,
          conflict_count: d.files.filter((f) => f.conflicted).length,
        };
        detailCacheRef.current.set(path, d);
        // Clear cached working diffs for this repo so real-time edits never show stale lines
        const prefix = `${path}::`;
        for (const key of fileDiffCacheRef.current.keys()) {
          if (key.startsWith(prefix)) fileDiffCacheRef.current.delete(key);
        }
        setLocalRepos((prev) =>
          sortByActivity(prev.map((r) => (r.path === path ? syncedRepo : r)))
        );
        if (selectedPathRef.current === path) {
          setDetail(d);
          setSelectedFile((prev) => {
            if (prev && d.files.some((f) => f.path === prev.path)) {
              return d.files.find((f) => f.path === prev.path) ?? null;
            }
            return d.files[0] ?? null;
          });
          persistCacheSnapshot();
        }
      } catch {
        /* ignore transient refresh failure */
      }
    },
    [persistCacheSnapshot]
  );
  refreshOneRef.current = refreshOne;

  // Instant cache-hit repo switching + background refresh
  useEffect(() => {
    setPrs([]);
    setPrError(null);
    setSelectedPr(null);
    setPrDiff(null);
    setSelectedCommit(null);
    setCommitDiff(null);
    setFileDiff(null);
    setExcludedPaths(new Set());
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
      const first = cached.files[0] ?? null;
      setSelectedFile(first);
      if (first) setDiffMode(first.staged && !first.unstaged ? "staged" : "working");
    }

    let cancelled = false;
    invoke<RepoDetail>("repo_detail", { path: selectedLocalPath })
      .then((d) => {
        if (cancelled) return;
        detailCacheRef.current.set(selectedLocalPath, d);
        setDetail(d);
        setSelectedFile((prev) => {
          if (prev && d.files.some((f) => f.path === prev.path)) {
            return d.files.find((f) => f.path === prev.path) ?? null;
          }
          const first = d.files[0] ?? null;
          if (first) setDiffMode(first.staged && !first.unstaged ? "staged" : "working");
          return first;
        });
        // Prefetch up to 24 dirty file diffs in parallel for 0ms instant switching!
        for (const f of d.files.slice(0, 24)) {
          const st = !f.untracked && f.staged && !f.unstaged;
          const ck = `${selectedLocalPath}::${f.path}::${st ? 1 : 0}::0`;
          if (!fileDiffCacheRef.current.has(ck)) {
            invoke<DiffResult>("file_diff", {
              path: selectedLocalPath,
              filePath: f.path,
              staged: st,
              untracked: f.untracked,
              full: false,
            })
              .then((fd) => fileDiffCacheRef.current.set(ck, fd))
              .catch(() => {});
          }
        }
      })
      .catch(() => {
        if (!cancelled && !cached) setDetail(null);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedLocalPath]);

  // Load PRs with instant SWR cache, live refresh on tick/focus, and auto-poll while open
  useEffect(() => {
    if (view !== "prs" || !selectedLocalPath || !selectedLocal?.remote_url) return;
    let cancelled = false;
    const cachedPrs = prsCacheRef.current.get(selectedLocalPath);
    if (cachedPrs) {
      setPrs(cachedPrs);
      setLoadingPrs(false);
    } else {
      setLoadingPrs(true);
    }
    setPrError(null);
    invoke<PullRequestItem[]>("list_prs", {
      path: selectedLocalPath,
      account: resolveAccountForRepo(selectedLocal),
    })
      .then((list) => {
        if (cancelled) return;
        prsCacheRef.current.set(selectedLocalPath, list);
        setPrs(list);
        setSelectedPr((prev) => {
          if (!prev) return prev;
          const fresh = list.find((p) => p.number === prev.number);
          return fresh ?? prev;
        });
      })
      .catch((err) => {
        if (!cancelled && !cachedPrs) {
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
  }, [view, selectedLocalPath, selectedLocal?.remote_url, prsRefreshTick]);

  // Refresh PR statuses automatically when returning to PushPull or every 30s on PRs tab
  useEffect(() => {
    if (view !== "prs" || !selectedLocalPath || !selectedLocal?.remote_url) return;
    const bump = () => setPrsRefreshTick((t) => t + 1);
    const onFocus = () => bump();
    const onVis = () => {
      if (document.visibilityState === "visible") bump();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    const timer = window.setInterval(bump, 30_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
      window.clearInterval(timer);
    };
  }, [view, selectedLocalPath, selectedLocal?.remote_url]);

  // Load PR diff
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
      account: resolveAccountForRepo(selectedLocal),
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
  }, [selectedLocalPath, selectedPr?.number, prDiffFull, notify]);

  // Load file diff with instant SWR cache (0ms file switching!)
  useEffect(() => {
    if (!selectedLocalPath || !selectedFile) {
      setFileDiff(null);
      return;
    }
    const staged = !selectedFile.untracked && diffMode === "staged";
    const cacheKey = `${selectedLocalPath}::${selectedFile.path}::${staged ? 1 : 0}::${fileDiffFull ? 1 : 0}`;
    const cached = fileDiffCacheRef.current.get(cacheKey);
    if (cached) {
      setFileDiff(cached);
      setFileDiffLoading(false);
    } else {
      setFileDiffLoading(true);
    }
    let cancelled = false;
    invoke<DiffResult>("file_diff", {
      path: selectedLocalPath,
      filePath: selectedFile.path,
      staged,
      untracked: selectedFile.untracked,
      full: fileDiffFull,
    })
      .then((d) => {
        if (cancelled) return;
        fileDiffCacheRef.current.set(cacheKey, d);
        setFileDiff(d);
      })
      .catch(() => {
        if (!cancelled && !cached) setFileDiff(null);
      })
      .finally(() => {
        if (!cancelled) setFileDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedLocalPath, selectedFile, diffMode, fileDiffFull]);

  // Load commit diff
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

  // Deduplicate Remote Only by owner/name
  const localKeysLower = useMemo(
    () => new Set(localRepos.map((r) => `${r.owner}/${r.name}`.toLowerCase())),
    [localRepos]
  );

  const availableRemotes = useMemo(() => {
    const list =
      selectedAccount === "all"
        ? Object.values(remoteByAccount).flat()
        : remoteByAccount[selectedAccount] ?? [];
    return list.filter((r) => !localKeysLower.has(r.name_with_owner.toLowerCase()));
  }, [remoteByAccount, selectedAccount, localKeysLower]);

  const expectedEmail = selectedLocal ? cfg.account_emails[selectedLocal.owner] : undefined;
  const identityMismatch =
    Boolean(expectedEmail) &&
    Boolean(selectedLocal) &&
    selectedLocal!.user_email.toLowerCase() !== expectedEmail!.toLowerCase();

  // By default ALL non-conflicted changed files are CHECKED (matches GitHub Desktop's mental model!).
  // Only files explicitly unchecked by the user are excluded from the commit.
  const includedPaths = useMemo(() => {
    const s = new Set<string>();
    for (const f of detail?.files ?? []) {
      if (!f.conflicted && !excludedPaths.has(f.path)) {
        s.add(f.path);
      }
    }
    return s;
  }, [detail?.files, excludedPaths]);

  const runAction = async (path: string, action: string) => {
    setActionBusy(true);
    setActionKind(action);
    try {
      const repoObj = localReposRef.current.find((r) => r.path === path) ?? null;
      const msg = await invoke<string>("git_action", {
        path,
        action,
        account: resolveAccountForRepo(repoObj),
      });
      logCmd(`git ${action}`, true, msg);
      notify(msg);
      if (action === "fetch") {
        setLastFetchedMap((prev) => {
          const next = { ...prev, [path]: Date.now() };
          lastFetchedRef.current = next;
          return next;
        });
      }
      await refreshOne(path);
    } catch (err) {
      const errStr = String(err);
      // Graceful recovery when pull --ff-only hits diverged branches!
      if (
        action === "pull_ff" &&
        (errStr.toLowerCase().includes("not possible to fast-forward") ||
          errStr.toLowerCase().includes("diverg"))
      ) {
        setConfirmState({
          title: "Branches have diverged",
          description:
            "Your local branch and origin both have new commits. Click Pull & Merge to reconcile with a merge commit, or use Repository → Pull & Rebase to replay your commits on top.",
          confirmLabel: "Pull & Merge",
          onConfirm: () => runAction(path, "pull_merge"),
        });
      } else {
        notify(`Error: ${errStr}`);
      }
    } finally {
      setActionBusy(false);
      setActionKind(null);
    }
  };

  const executeCommit = async (pushAfter: boolean) => {
    if (!selectedLocal || !commitSummary.trim()) return;
    setCommitting(true);
    setCommittingPush(pushAfter);
    try {
      const selectedFilesList = Array.from(includedPaths);
      if (selectedFilesList.length === 0 && !commitAmend) {
        notify("Select at least one file to commit.");
        return;
      }
      // Strictly stage ONLY the checked files so unchecked files are NEVER committed!
      if (selectedFilesList.length > 0 || !commitAmend) {
        await invoke("stage_files", {
          path: selectedLocal.path,
          filePaths: selectedFilesList,
        });
      }
      const prevHead = detail?.commits[0]?.hash;
      const msg = await invoke<string>("commit_changes", {
        path: selectedLocal.path,
        summary: commitSummary,
        description: commitDesc || null,
        amend: commitAmend,
        noVerify: commitNoVerify,
        sign: commitSign,
        pushAfter,
        account: resolveAccountForRepo(selectedLocal),
      });
      if (prevHead) {
        pushUndoEntry(`${selectedLocal.path}::${selectedLocal.branch}`, prevHead, commitSummary.trim());
      }
      notify(msg);
      setCommitSummary("");
      setCommitDesc("");
      setCommitAmend(false);
      setCommitNoVerify(false);
      setCommitSign(false);
      setExcludedPaths(new Set());
      await refreshOne(selectedLocal.path);
    } catch (err) {
      notify(String(err));
    } finally {
      setCommitting(false);
      setCommittingPush(false);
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

  const selectLocal = useCallback(
    (path: string) => {
      setSelectedRemote(null);
      setSelectedLocalPath(path);
      setOpenRepoPaths((prev) =>
        prev.includes(path) ? prev : [...prev.slice(-4), path]
      );
      if (view === "prs") setView("changes");
      persistConfig({ ...cfg, last_selected_path: path });
    },
    [view, cfg, persistConfig]
  );

  const paletteActions = useMemo<PaletteAction[]>(() => {
    const list: PaletteAction[] = [
      { id: "tab-changes", category: "View", label: "Go to Changes", run: () => setView("changes") },
      { id: "tab-history", category: "View", label: "Go to History", run: () => setView("history") },
      { id: "tab-branches", category: "View", label: "Go to Branches", run: () => setView("branches") },
      { id: "tab-prs", category: "View", label: "Go to Pull Requests", run: () => setView("prs") },
      { id: "tab-issues", category: "View", label: "Go to Issues", run: () => setView("issues") },
      { id: "tab-actions", category: "View", label: "Go to GitHub Actions", run: () => setView("actions") },
      { id: "open-guide", category: "Help", label: "Open Git & GitHub Guide", run: () => { setShowSettings(false); setShowCheatSheet(true); } },
      { id: "open-settings", category: "App", label: "Open Settings", run: () => { setShowCheatSheet(false); setShowSettings(true); } },
      { id: "open-bulk", category: "Repo", label: "Open Bulk Operations", run: () => setShowBulk(true) },
      { id: "new-repo", category: "Repo", label: "Create New Repository", run: () => setShowCreateModal(true) },
      { id: "toggle-theme", category: "View", label: theme === "dark" ? "Switch to Light Theme" : "Switch to Dark Theme", run: toggleTheme },
      { id: "toggle-density", category: "View", label: compact ? "Switch to Comfy Row Density" : "Switch to Compact Row Density", run: toggleCompact },
      { id: "reset-zoom", category: "View", label: "Reset UI Zoom to 100%", shortcut: "Ctrl+0", run: () => resetZoom() },
      { id: "rescan", category: "Sync", label: "Rescan All Local Repositories", shortcut: "F5", run: () => syncLocalOnly(cfg, accounts) },
    ];
    if (selectedLocal) {
      list.push(
        { id: "act-fetch", category: "Git", label: `Fetch ${selectedLocal.name}`, run: () => runAction(selectedLocal.path, "fetch") },
        { id: "act-pull", category: "Git", label: `Pull (fast-forward) ${selectedLocal.name}`, run: () => runAction(selectedLocal.path, "pull_ff") },
        { id: "act-push", category: "Git", label: `Push ${selectedLocal.name}`, run: () => runAction(selectedLocal.path, "push") },
        { id: "open-compare", category: "Git", label: "Compare Branches", run: () => setShowCompare(true) },
      { id: "open-workflows", category: "Git", label: "Workflows & Release Train", run: () => setShowWorkflows(true) },
        { id: "open-vscode", category: "External", label: "Open in VS Code", shortcut: "Ctrl+Shift+A", run: () => { invoke("open_external", { target: selectedLocal.path, kind: "vscode" }); } },
        { id: "open-explorer", category: "External", label: "Show in Explorer", shortcut: "Ctrl+Shift+F", run: () => { invoke("open_external", { target: selectedLocal.path, kind: "explorer" }); } },
        { id: "open-terminal", category: "External", label: "Open PowerShell Terminal", shortcut: "Ctrl+Shift+T", run: () => { invoke("open_external", { target: selectedLocal.path, kind: "terminal" }); } },
      );
      if (selectedLocal.github_web_url) {
        list.push({
          id: "open-github",
          category: "External",
          label: "Open Repository on GitHub",
          shortcut: "Ctrl+Shift+G",
          run: () => { invoke("open_external", { target: selectedLocal.github_web_url, kind: "browser" }); },
        });
      }
    }
    for (const r of localRepos) {
      list.push({
        id: `repo-${r.path}`,
        category: "Repo",
        label: `${r.name} (${r.branch})`,
        run: () => selectLocal(r.path),
      });
    }
    return list;
  }, [compact, toggleCompact, theme, toggleTheme, cfg, accounts, selectedLocal, localRepos, syncLocalOnly, selectLocal]);

  const handleUndo = useCallback(async () => {
    if (!selectedLocal || undoInFlightRef.current) return;
    undoInFlightRef.current = true;
    const repoPath = selectedLocal.path;
    const stackKey = `${repoPath}::${selectedLocal.branch}`;
    const stack = undoRedoMap[stackKey];
    const runReset = async (targetSha: string, label: string, curHead?: string) => {
      try {
        await invoke<string>("reset_to_ref", {
          path: repoPath,
          target: targetSha,
          mode: "soft",
        });
        if (stack && curHead) {
          setUndoRedoMap((prev) => {
            const c = prev[stackKey] ?? { undo: [], redo: [] };
            return {
              ...prev,
              [stackKey]: {
                undo: c.undo.slice(0, -1),
                redo: [...c.redo, { sha: curHead, label }],
              },
            };
          });
        }
        notify(`Undid: ${label}`);
        await refreshOne(repoPath);
      } catch (err) {
        notify(`Undo failed: ${String(err)}`);
      } finally {
        undoInFlightRef.current = false;
      }
    };

    const top = stack?.undo[stack.undo.length - 1];
    const curHead = detail?.commits[0]?.hash;
    // Fail closed: treat error as pushed so we never silently rewrite shared history
    const pushed = await invoke<boolean>("is_head_pushed", { path: repoPath }).catch(() => true);

    if (top) {
      if (pushed) {
        undoInFlightRef.current = false;
        setConfirmState({
          title: "Undo already-pushed commit?",
          description: `HEAD is already on the remote branch. Soft-resetting back past "${top.label}" will require a force-push to update origin.`,
          confirmLabel: "Undo (Soft Reset)",
          danger: true,
          onConfirm: () => runReset(top.sha, top.label, curHead),
        });
      } else {
        await runReset(top.sha, top.label, curHead);
      }
      return;
    }

    const fallbackUndo = async () => {
      try {
        notify(await invoke<string>("undo_last_commit", { path: repoPath }));
        await refreshOne(repoPath);
      } catch (e) {
        notify(String(e));
      } finally {
        undoInFlightRef.current = false;
      }
    };
    if (pushed) {
      undoInFlightRef.current = false;
      setConfirmState({
        title: "Undo already-pushed commit?",
        description: "HEAD is already on the remote branch. Undoing it will require a force-push to update origin.",
        confirmLabel: "Undo Last Commit",
        danger: true,
        onConfirm: fallbackUndo,
      });
    } else {
      await fallbackUndo();
    }
  }, [selectedLocal, undoRedoMap, detail?.commits, notify, refreshOne]);

  const handleRedo = useCallback(async () => {
    if (!selectedLocal || undoInFlightRef.current) return;
    const repoPath = selectedLocal.path;
    const stackKey = `${repoPath}::${selectedLocal.branch}`;
    const stack = undoRedoMap[stackKey];
    const top = stack?.redo[stack.redo.length - 1];
    if (!top) {
      notify("Nothing to redo");
      return;
    }
    undoInFlightRef.current = true;
    const curHead = detail?.commits[0]?.hash;
    try {
      await invoke<string>("reset_to_ref", {
        path: repoPath,
        target: top.sha,
        mode: "soft",
      });
      setUndoRedoMap((prev) => {
        const c = prev[stackKey] ?? { undo: [], redo: [] };
        return {
          ...prev,
          [stackKey]: {
            undo: curHead ? [...c.undo, { sha: curHead, label: top.label }] : c.undo,
            redo: c.redo.slice(0, -1),
          },
        };
      });
      notify(`Redid: ${top.label}`);
      await refreshOne(repoPath);
    } catch (err) {
      notify(`Redo failed: ${String(err)}`);
    } finally {
      undoInFlightRef.current = false;
    }
  }, [selectedLocal, undoRedoMap, detail?.commits, notify, refreshOne]);
  handleUndoRef.current = handleUndo;
  handleRedoRef.current = handleRedo;

  const menuGroups = useMemo<MenuGroup[]>(
    () => [
      {
        label: "File",
        items: [
          { label: "New repository…", onClick: () => setShowCreateModal(true) },
          { label: "Add or clone repository…", onClick: () => { setShowBulk(false); setShowCheatSheet(false); setShowSettings(true); } },
          { divider: true },
          { label: "Settings…", onClick: () => { setShowBulk(false); setShowCheatSheet(false); setShowSettings((v) => !v); } },
          { divider: true },
          { label: "Reload Window", onClick: () => window.location.reload() },
        ],
      },
      {
        label: "Edit",
        items: [
          {
            label: "Undo Last Commit",
            shortcut: "Ctrl+Z",
            disabled: !selectedLocal,
            onClick: handleUndo,
          },
          {
            label: "Redo",
            shortcut: "Ctrl+Shift+Z",
            disabled:
              !selectedLocal ||
              !(undoRedoMap[`${selectedLocal.path}::${selectedLocal.branch}`]?.redo.length),
            onClick: handleRedo,
          },
          { divider: true },
          {
            label: "Copy Repository Name",
            disabled: !selectedLocal,
            onClick: () => { if (selectedLocal) { navigator.clipboard.writeText(selectedLocal.name); notify(`Copied ${selectedLocal.name}`); } },
          },
          {
            label: "Copy Current Branch",
            disabled: !selectedLocal,
            onClick: () => { if (selectedLocal) { navigator.clipboard.writeText(selectedLocal.branch); notify(`Copied ${selectedLocal.branch}`); } },
          },
          {
            label: "Copy Repository Path",
            disabled: !selectedLocal,
            onClick: () => { if (selectedLocal) { navigator.clipboard.writeText(selectedLocal.path); notify(`Copied ${selectedLocal.path}`); } },
          },
          {
            label: "Copy GitHub URL",
            disabled: !selectedLocal?.github_web_url,
            onClick: () => { if (selectedLocal?.github_web_url) { navigator.clipboard.writeText(selectedLocal.github_web_url); notify("Copied GitHub URL"); } },
          },
        ],
      },
      {
        label: "View",
        items: [
          { label: "Changes", onClick: () => setView("changes") },
          { label: "History", onClick: () => setView("history") },
          { label: "Branches & Stashes", onClick: () => setView("branches") },
          { label: "Pull Requests", disabled: !selectedLocal?.remote_url, onClick: () => setView("prs") },
          { label: "Issues", disabled: !selectedLocal?.remote_url, onClick: () => setView("issues") },
          { label: "Actions / CI Runs", disabled: !selectedLocal?.remote_url, onClick: () => setView("actions") },
          { divider: true },
          { label: "Command Palette…", shortcut: "Ctrl+Shift+P", onClick: () => setShowPalette(true) },
          { label: theme === "dark" ? "Switch to Light Theme" : "Switch to Dark Theme", onClick: toggleTheme },
          { label: compact ? "Use Comfy Row Density" : "Use Compact Row Density", onClick: toggleCompact },
          { label: cfg.diff_wrap ? "Disable Diff Word Wrap" : "Enable Diff Word Wrap", onClick: () => persistConfig({ ...cfg, diff_wrap: !cfg.diff_wrap }) },
          { divider: true },
          { label: "Zoom In", shortcut: "Ctrl++", onClick: () => applyZoom(getCurrentZoom() + 0.1) },
          { label: "Zoom Out", shortcut: "Ctrl+-", onClick: () => applyZoom(getCurrentZoom() - 0.1) },
          { label: "Reset Zoom", shortcut: "Ctrl+0", onClick: () => resetZoom() },
        ],
      },
      {
        label: "Repository",
        items: [
          { label: "Fetch origin", disabled: !selectedLocal?.remote_url, onClick: () => selectedLocal && runAction(selectedLocal.path, "fetch") },
          { label: "Pull (fast-forward)", disabled: !selectedLocal?.remote_url, onClick: () => selectedLocal && runAction(selectedLocal.path, "pull_ff") },
          { label: "Pull & Merge", disabled: !selectedLocal?.remote_url, onClick: () => selectedLocal && runAction(selectedLocal.path, "pull_merge") },
          { label: "Pull & Rebase", disabled: !selectedLocal?.remote_url, onClick: () => selectedLocal && runAction(selectedLocal.path, "pull_rebase") },
          { label: "Push", disabled: !selectedLocal?.remote_url, onClick: () => selectedLocal && runAction(selectedLocal.path, "push") },
          { divider: true },
          { label: "Stash Changes", disabled: !selectedLocal, onClick: () => selectedLocal && runAction(selectedLocal.path, "stash") },
          { label: "Pop Latest Stash", disabled: !selectedLocal, onClick: () => selectedLocal && runAction(selectedLocal.path, "stash_pop") },
          { divider: true },
          { label: "Bulk Operations…", onClick: () => { setShowSettings(false); setShowCheatSheet(false); setShowBulk((v) => !v); } },
          { label: "Workflows & Release Train…", disabled: !selectedLocal, onClick: () => setShowWorkflows(true) },
          { label: "Refresh All Repositories", shortcut: "F5", onClick: () => syncLocalOnly(cfg, accounts) },
          { divider: true },
          { label: "Open in VS Code", shortcut: "Ctrl+Shift+A", disabled: !selectedLocal, onClick: () => selectedLocal && invoke("open_external", { target: selectedLocal.path, kind: "vscode" }) },
          { label: "Show in Explorer", shortcut: "Ctrl+Shift+F", disabled: !selectedLocal, onClick: () => selectedLocal && invoke("open_external", { target: selectedLocal.path, kind: "explorer" }) },
          { label: "Open PowerShell Terminal", shortcut: "Ctrl+Shift+T", disabled: !selectedLocal, onClick: () => selectedLocal && invoke("open_external", { target: selectedLocal.path, kind: "terminal" }) },
          { label: "View on GitHub", shortcut: "Ctrl+Shift+G", disabled: !selectedLocal?.github_web_url, onClick: () => selectedLocal?.github_web_url && invoke("open_external", { target: selectedLocal.github_web_url, kind: "browser" }) },
        ],
      },
      {
        label: "Branch",
        items: [
          { label: "Switch or Create Branch…", shortcut: "Ctrl+B", disabled: !selectedLocal, onClick: () => { setRepoDropdownOpen(false); setBranchDropdownOpen(true); } },
          { label: "Compare Branches…", disabled: !selectedLocal, onClick: () => setShowCompare(true) },
          { label: "Manage Branches, Tags & Stashes", disabled: !selectedLocal, onClick: () => setView("branches") },
          { divider: true },
          { label: "Publish Current Branch", disabled: !selectedLocal?.remote_url || selectedLocal?.has_upstream, onClick: () => selectedLocal && runAction(selectedLocal.path, "publish") },
          { label: "View Pull Requests", disabled: !selectedLocal?.remote_url, onClick: () => setView("prs") },
        ],
      },
      {
        label: "Help",
        items: [
          { label: "Git & GitHub Guide", onClick: () => { setShowBulk(false); setShowSettings(false); setShowCheatSheet((v) => !v); } },
          { label: "Toggle Command Log", onClick: () => setShowCmdLog((v) => !v) },
          { label: "Keyboard Shortcuts", onClick: () => { setShowBulk(false); setShowCheatSheet(false); setShowSettings(true); } },
          { divider: true },
          { label: "About PushPull", onClick: () => setShowAbout(true) },
        ],
      },
    ],
    [selectedLocal, compact, toggleCompact, theme, toggleTheme, cfg, accounts, syncLocalOnly, persistConfig, notify, refreshOne, handleUndo, handleRedo, undoRedoMap]
  );

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      <MenuBar groups={menuGroups} />
      <TopBar
        accounts={accounts}
        selectedAccount={selectedAccount}
        onSelectAccount={setSelectedAccount}
        onSwitchGhAccount={async (username) => {
          try {
            const msg = await invoke<string>("switch_account", { username });
            notify(msg);
            const fresh = await invoke<GhAccount[]>("list_accounts");
            setAccounts(fresh);
          } catch (err) {
            notify(String(err));
          }
        }}
        localRepos={localRepos}
        remoteRepos={availableRemotes}
        remoteByAccount={remoteByAccount}
        resolveAccount={resolveAccountForRepo}
        pinnedPaths={cfg.pinned_repos}
        onTogglePin={togglePin}
        selectedLocal={selectedLocal}
        selectedRemote={selectedRemote}
        onSelectLocal={selectLocal}
        onSelectRemote={(r) => {
          setSelectedLocalPath(null);
          setSelectedRemote(r);
        }}
        localBranches={detail?.local_branches ?? []}
        remoteBranches={detail?.remote_branches ?? []}
        stashes={detail?.stashes ?? []}
        lastFetchedTs={selectedLocal ? lastFetchedMap[selectedLocal.path] : undefined}
        remoteError={remoteError}
        syncing={syncingLocal || syncingRemote}
        actionBusy={actionBusy}
        actionKind={actionKind}
        identityMismatch={identityMismatch}
        expectedEmail={expectedEmail}
        onFixIdentity={async () => {
          if (!selectedLocal || !expectedEmail) return;
          const targetName =
            cfg.account_names[selectedLocal.owner] ||
            selectedLocal.user_name ||
            globalId.name;
          try {
            const msg = await invoke<string>("set_identity", {
              path: selectedLocal.path,
              name: String(targetName),
              email: expectedEmail,
            });
            notify(msg);
            await refreshOne(selectedLocal.path);
          } catch (err) {
            notify(String(err));
          }
        }}
        onAction={(act) => {
          if (selectedLocal) runAction(selectedLocal.path, act);
        }}
        onRefreshRepo={() =>
          selectedLocal ? refreshOne(selectedLocal.path) : Promise.resolve()
        }
        onRefreshAll={() => {
          syncLocalOnly(cfg, accounts);
          syncRemoteRepos(accounts, localRepos);
          prsCacheRef.current.clear();
          setPrsRefreshTick((t) => t + 1);
        }}
        onNewRepo={() => setShowCreateModal(true)}
        onOpenBulk={() => {
          setShowSettings(false);
          setShowCheatSheet(false);
          setShowBulk((v) => !v);
        }}
        onOpenBranches={() => setView("branches")}
        onOpenPrs={() => setView((v) => (v === "prs" ? "changes" : "prs"))}
        onOpenCheatSheet={() => {
          setShowBulk(false);
          setShowSettings(false);
          setShowCheatSheet((v) => !v);
        }}
        onOpenSettings={() => {
          setShowBulk(false);
          setShowCheatSheet(false);
          setShowSettings((v) => !v);
        }}
        bulkOpen={showBulk}
        guideOpen={showCheatSheet}
        settingsOpen={showSettings}
        repoDropdownOpen={repoDropdownOpen}
        setRepoDropdownOpen={setRepoDropdownOpen}
        branchDropdownOpen={branchDropdownOpen}
        setBranchDropdownOpen={setBranchDropdownOpen}
        notify={notify}
        askConfirm={setConfirmState}
      />

      {/* MAIN CONTENT */}
      {selectedRemote ? (
        <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
          <div className="max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900/60 p-7">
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
        <div className="flex flex-1 items-center justify-center text-sm text-zinc-500">
          Select a repository from the top bar (or press Ctrl+K).
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Multi-repo quick tabs (only shown when 2+ repos are open) */}
          {openRepoPaths.length > 1 && (
            <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px]">
              {openRepoPaths.map((p) => {
                const r = localRepos.find((x) => x.path === p);
                if (!r) return null;
                const active = p === selectedLocal.path;
                return (
                  <div
                    key={p}
                    className={`group flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-0.5 transition ${
                      active
                        ? "border-sky-500/40 bg-sky-600/15 font-medium text-zinc-100"
                        : "border-zinc-800/80 bg-zinc-900/50 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <button
                      onClick={() => selectLocal(p)}
                      className="flex items-center gap-1.5"
                    >
                      {r.dirty_count > 0 && (
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                      )}
                      <span>{r.name}</span>
                    </button>
                    <button
                      onClick={() =>
                        setOpenRepoPaths((prev) => prev.filter((x) => x !== p))
                      }
                      aria-label={`Close ${r.name} tab`}
                      className="ml-0.5 text-zinc-500 opacity-60 hover:text-zinc-100 hover:opacity-100"
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {/* GitHub Desktop-style Changes | History tab strip */}
          <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900/50 text-xs">
            <div className="flex">
              <button
                onClick={() => setView("changes")}
                className={`flex items-center gap-1.5 border-b-2 px-5 py-2 font-medium transition ${
                  view === "changes"
                    ? "border-sky-500 text-zinc-100"
                    : "border-transparent text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Changes
                {(detail?.files.length ?? 0) > 0 && (
                  <span className="rounded bg-zinc-800 px-1.5 py-[1px] text-[10px] text-zinc-200">
                    {detail!.files.length}
                  </span>
                )}
              </button>
              <button
                onClick={() => setView("history")}
                className={`border-b-2 px-5 py-2 font-medium transition ${
                  view === "history"
                    ? "border-sky-500 text-zinc-100"
                    : "border-transparent text-zinc-400 hover:text-zinc-200"
                }`}
              >
                History
              </button>
              <button
                onClick={() => setView("branches")}
                className={`border-b-2 px-5 py-2 font-medium transition ${
                  view === "branches"
                    ? "border-sky-500 text-zinc-100"
                    : "border-transparent text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Branches
              </button>
              {selectedLocal.remote_url && (
                <>
                  <button
                    onClick={() => setView("prs")}
                    className={`border-b-2 px-4 py-2 font-medium transition ${
                      view === "prs"
                        ? "border-sky-500 text-zinc-100"
                        : "border-transparent text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    Pull Requests
                  </button>
                  <button
                    onClick={() => setView("issues")}
                    className={`border-b-2 px-4 py-2 font-medium transition ${
                      view === "issues"
                        ? "border-sky-500 text-zinc-100"
                        : "border-transparent text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    Issues
                  </button>
                  <button
                    onClick={() => setView("actions")}
                    className={`border-b-2 px-4 py-2 font-medium transition ${
                      view === "actions"
                        ? "border-sky-500 text-zinc-100"
                        : "border-transparent text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    Actions
                  </button>
                </>
              )}
            </div>
            <div className="flex items-center gap-2 px-3">
              {selectedLocal.github_web_url && (
                <button
                  onClick={() =>
                    invoke("open_external", {
                      target: selectedLocal.github_web_url,
                      kind: "browser",
                    })
                  }
                  className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[10px] text-sky-300 hover:border-sky-500/40 hover:bg-sky-600/20 hover:text-sky-200"
                  title={`Open ${selectedLocal.github_web_url} in browser (Ctrl+Shift+G)`}
                >
                  GitHub ↗
                </button>
              )}
              <button
                onClick={() => setShowCompare(true)}
                className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[10px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                title="Compare any two branches (A…B)"
              >
                Compare
              </button>
              <button
                onClick={() => setShowCmdLog((v) => !v)}
                className={`rounded border px-2 py-0.5 text-[10px] ${
                  showCmdLog
                    ? "border-sky-500/40 bg-sky-600/20 text-sky-300"
                    : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                }`}
                title="Toggle Git Command Log drawer"
              >
                Log{cmdLog.length > 0 ? ` (${cmdLog.length})` : ""}
              </button>
              <span className="font-mono text-[10px] text-zinc-500">
                {selectedLocal.path}
              </span>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-hidden">
            <Suspense fallback={null}>
            {view === "changes" && (
              <ChangesPane
                repo={selectedLocal}
                activeAccount={resolveAccountForRepo(selectedLocal) || activeGhAccount}
                files={detail?.files ?? []}
                selectedFile={selectedFile}
                onSelectFile={(f) => {
                  setSelectedFile(f);
                  setFileDiffFull(false);
                }}
                includedPaths={includedPaths}
                onToggleInclude={(p) =>
                  setExcludedPaths((prev) => {
                    const next = new Set(prev);
                    if (next.has(p)) next.delete(p);
                    else next.add(p);
                    return next;
                  })
                }
                onIncludeAll={() => setExcludedPaths(new Set())}
                onExcludeAll={() =>
                  setExcludedPaths(
                    new Set((detail?.files ?? []).map((f) => f.path))
                  )
                }
                diffMode={diffMode}
                onDiffModeChange={(m) => {
                  setDiffMode(m);
                  setFileDiffFull(false);
                }}
                diff={fileDiff}
                diffLoading={fileDiffLoading}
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
                commitNoVerify={commitNoVerify}
                onCommitNoVerifyChange={setCommitNoVerify}
                commitSign={commitSign}
                onCommitSignChange={setCommitSign}
                onUndoLast={handleUndo}
                committing={committing}
                committingPush={committingPush}
                onCommit={handleCommit}
                onRefresh={() => refreshOne(selectedLocal.path)}
                compact={compact}
                notify={notify}
                askConfirm={setConfirmState}
              />
            )}

            {view === "history" && (
              <div className="h-full p-2.5">
                <HistoryPane
                  repoPath={selectedLocal.path}
                  activeAccount={resolveAccountForRepo(selectedLocal) || activeGhAccount}
                  repoUserEmail={selectedLocal.user_email}
                  accountEmails={cfg.account_emails}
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
                  onRefresh={async () => {
                    prsCacheRef.current.delete(selectedLocal.path);
                    setPrsRefreshTick((t) => t + 1);
                    await refreshOne(selectedLocal.path);
                  }}
                  onOpenCompare={() => setShowCompare(true)}
                  dirtyCount={detail?.files.length ?? 0}
                  stagedCount={(detail?.files ?? []).filter((f) => f.staged).length}
                  aheadCount={selectedLocal.ahead}
                  onJumpToChanges={() => setView("changes")}
                  compact={compact}
                  notify={notify}
                  askConfirm={setConfirmState}
                />
              </div>
            )}

            {view === "branches" && (
              <div className="h-full p-2.5">
                <BranchesPane
                  repo={selectedLocal}
                  account={resolveAccountForRepo(selectedLocal)}
                  localBranches={detail?.local_branches ?? []}
                  remoteBranches={detail?.remote_branches ?? []}
                  stashes={detail?.stashes ?? []}
                  onAction={(act) => runAction(selectedLocal.path, act)}
                  onRefresh={async () => {
                    prsCacheRef.current.delete(selectedLocal.path);
                    setPrsRefreshTick((t) => t + 1);
                    await refreshOne(selectedLocal.path);
                  }}
                  notify={notify}
                  askConfirm={setConfirmState}
                />
              </div>
            )}

            {view === "prs" && (
              <div className="h-full p-2.5">
                <PrsPane
                  repo={selectedLocal}
                  account={resolveAccountForRepo(selectedLocal)}
                  accounts={accounts}
                  branches={detail?.local_branches ?? []}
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
                  compact={compact}
                  onToggleWrap={() =>
                    persistConfig({ ...cfg, diff_wrap: !cfg.diff_wrap })
                  }
                  onLoadFullDiff={() => setPrDiffFull(true)}
                  onRefresh={async () => {
                    prsCacheRef.current.delete(selectedLocal.path);
                    setPrsRefreshTick((t) => t + 1);
                    await refreshOne(selectedLocal.path);
                  }}
                  notify={notify}
                />
              </div>
            )}

            {view === "issues" && (
              <div className="h-full p-2.5">
                <IssuesPane
                  repo={selectedLocal}
                  account={resolveAccountForRepo(selectedLocal)}
                  compact={compact}
                  notify={notify}
                />
              </div>
            )}

            {view === "actions" && (
              <div className="h-full p-2.5">
                <ActionsPane
                  repo={selectedLocal}
                  account={resolveAccountForRepo(selectedLocal)}
                  notify={notify}
                />
              </div>
            )}
            </Suspense>
          </div>
        </div>
      )}

      {/* Modals (lazy-loaded chunks) */}
      <Suspense fallback={null}>
      <BulkModal
        open={showBulk}
        onClose={() => setShowBulk(false)}
        repos={localRepos}
        resolveAccount={resolveAccountForRepo}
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
        localRepos={localRepos}
        resolveAccount={resolveAccountForRepo}
        onSwitchGhAccount={async (username) => {
          try {
            const msg = await invoke<string>("switch_account", { username });
            notify(msg);
            const fresh = await invoke<GhAccount[]>("list_accounts");
            setAccounts(fresh);
          } catch (err) {
            notify(String(err));
          }
        }}
        selectedRepo={selectedLocal}
        compact={compact}
        onToggleCompact={toggleCompact}
        theme={theme}
        onThemeChange={handleThemeChange}
        accent={accent}
        onAccentChange={handleAccentChange}
        pollIntervalMs={pollIntervalMs}
        onPollIntervalChange={handlePollIntervalChange}
        onRescan={(nextCfg) => {
          syncLocalOnly(nextCfg, accounts);
        }}
        onRefreshRepo={refreshOne}
        notify={notify}
      />

      <CheatSheetModal
        open={showCheatSheet}
        onClose={() => setShowCheatSheet(false)}
        notify={notify}
      />

      <NewRepoModal
        open={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        accounts={accounts}
        defaultAccount={selectedAccount === "all" ? activeGhAccount : selectedAccount}
        defaultFolder={cfg.scan_roots[0] || "E:\\Projects"}
        onCreated={async (localPath, openInCode) => {
          await syncLocalOnly(cfg, accounts);
          syncRemoteRepos(accounts, localReposRef.current);
          if (localPath && openInCode) {
            invoke("open_external", { target: localPath, kind: "vscode" }).catch(() => {});
          }
        }}
        notify={notify}
      />

      <CommandLogDrawer
        open={showCmdLog}
        entries={cmdLog}
        onClear={() => setCmdLog([])}
        onClose={() => setShowCmdLog(false)}
      />

      {selectedLocal && (
        <CompareModal
          open={showCompare}
          onClose={() => setShowCompare(false)}
          repoPath={selectedLocal.path}
          currentBranch={selectedLocal.branch}
          branches={[
            ...(detail?.local_branches ?? []),
            ...(detail?.remote_branches ?? []).filter((b) => b.includes("/")),
          ]}
          wrap={cfg.diff_wrap}
        />
      )}

      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />

      <AboutModal open={showAbout} onClose={() => setShowAbout(false)} />

      {selectedLocal && (
        <WorkflowsModal
          open={showWorkflows}
          onClose={() => setShowWorkflows(false)}
          repo={selectedLocal}
          account={resolveAccountForRepo(selectedLocal)}
          onDone={() => refreshOne(selectedLocal.path)}
          notify={notify}
        />
      )}
      </Suspense>

      <CommandPalette
        open={showPalette}
        onClose={() => setShowPalette(false)}
        actions={paletteActions}
      />

      <StatusBar
        repo={selectedLocal}
        account={resolveAccountForRepo(selectedLocal)}
        compact={compact}
        onToggleCompact={toggleCompact}
        theme={theme}
        onToggleTheme={toggleTheme}
        activityLabel={
          committing
            ? committingPush
              ? "Committing & pushing…"
              : "Committing changes…"
            : actionBusy
            ? actionKind === "push"
              ? "Pushing to origin…"
              : actionKind === "publish"
              ? "Publishing branch…"
              : actionKind?.startsWith("pull")
              ? "Pulling from origin…"
              : "Fetching origin…"
            : syncingLocal || syncingRemote
            ? "Syncing repos…"
            : null
        }
        onOpenPalette={() => setShowPalette(true)}
        notify={notify}
      />

      {toast && (
        <div className="fixed bottom-8 left-1/2 z-[70] -translate-x-1/2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs text-zinc-100 shadow-lg">
          {toast}
        </div>
      )}

      <TooltipHost />
    </div>
  );
}
