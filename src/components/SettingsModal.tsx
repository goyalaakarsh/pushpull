import React, { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Check,
  Copy,
  FolderOpen,
  Keyboard,
  Moon,
  Palette,
  RefreshCw,
  Sun,
  Users,
} from "lucide-react";
import { Avatar } from "./Avatar";
import type { AppConfig, GhAccount, GlobalIdentity, LocalRepo } from "../types";

export const ACCENT_THEMES = [
  { key: "cobalt", label: "Cobalt Blue", hex: "#3b82f6" },
  { key: "emerald", label: "Emerald", hex: "#05a864" },
  { key: "violet", label: "Violet", hex: "#8b5cf6" },
  { key: "amber", label: "Amber", hex: "#f59e0b" },
  { key: "rose", label: "Rose", hex: "#f43f5e" },
  { key: "cyan", label: "Cyan", hex: "#06b6d4" },
] as const;

type SettingsTab = "accounts" | "appearance" | "sync" | "shortcuts";

interface Props {
  open: boolean;
  onClose: () => void;
  cfg: AppConfig;
  onSaveConfig: (next: AppConfig) => void;
  globalId: GlobalIdentity;
  onGlobalIdChange: (g: GlobalIdentity) => void;
  accounts: GhAccount[];
  localRepos?: LocalRepo[];
  resolveAccount?: (repo: LocalRepo) => string | null;
  onSwitchGhAccount?: (username: string) => void;
  selectedRepo: LocalRepo | null;
  compact: boolean;
  onToggleCompact: () => void;
  theme: "dark" | "light";
  onThemeChange: (t: "dark" | "light") => void;
  accent: string;
  onAccentChange: (key: string) => void;
  pollIntervalMs: number;
  onPollIntervalChange: (ms: number) => void;
  onRescan: (nextCfg: AppConfig) => void;
  onRefreshRepo: (path: string) => Promise<void>;
  notify: (msg: string) => void;
}

const normalize = (p: string) => p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();

const SHORTCUTS: { section: string; items: [string, string][] }[] = [
  {
    section: "Navigation & Switchers",
    items: [
      ["Ctrl + K / P", "Open Current Repository switcher"],
      ["Ctrl + B", "Open Current Branch switcher"],
      ["F5", "Full rescan of all repositories"],
      ["/", "Focus filter input in active pane"],
      ["↑ / ↓  or  j / k", "Move through files, commits, or PRs"],
      ["[  /  ]", "Jump to previous / next changed file"],
      ["Esc", "Close active dropdown or modal"],
    ],
  },
  {
    section: "Quick Actions",
    items: [
      ["Ctrl + Shift + A", "Open active repo in VS Code"],
      ["Ctrl + Shift + F", "Show active repo in Explorer"],
      ["Ctrl + Shift + T", "Open PowerShell in active repo"],
      ["Ctrl + Shift + G", "Open active repo on GitHub"],
    ],
  },
  {
    section: "View & Zoom",
    items: [
      ["Ctrl + Plus / Minus", "Zoom UI in / out (60% – 200%)"],
      ["Ctrl + Mouse Wheel", "Smooth zoom in / out"],
      ["Ctrl + 0", "Reset zoom to 100%"],
      ["Double-click splitter", "Reset panel width to default"],
    ],
  },
];

export const SettingsModal: React.FC<Props> = ({
  open,
  onClose,
  cfg,
  onSaveConfig,
  globalId,
  onGlobalIdChange,
  accounts,
  localRepos = [],
  resolveAccount,
  onSwitchGhAccount,
  selectedRepo,
  compact,
  onToggleCompact,
  theme,
  onThemeChange,
  accent,
  onAccentChange,
  pollIntervalMs,
  onPollIntervalChange,
  onRescan,
  onRefreshRepo,
  notify,
}) => {
  const [tab, setTab] = useState<SettingsTab>("accounts");
  const [newRoot, setNewRoot] = useState("");
  const [newManualRepo, setNewManualRepo] = useState("");
  const [cloneUrl, setCloneUrl] = useState("");
  const [repoIdName, setRepoIdName] = useState(selectedRepo?.user_name ?? "");
  const [repoIdEmail, setRepoIdEmail] = useState(selectedRepo?.user_email ?? "");

  React.useEffect(() => {
    setRepoIdName(selectedRepo?.user_name ?? "");
    setRepoIdEmail(selectedRepo?.user_email ?? "");
  }, [selectedRepo?.path, selectedRepo?.user_name, selectedRepo?.user_email]);

  if (!open) return null;

  const browseFolder = async (title: string, onPicked: (path: string) => void) => {
    try {
      const picked = await invoke<string | null>("pick_folder", { title });
      if (picked) onPicked(picked);
    } catch (err) {
      notify(`Folder picker failed: ${String(err)}`);
    }
  };

  const resetPanelWidths = () => {
    try {
      [
        "pp_w_changes",
        "pp_w_changes_collapsed",
        "pp_w_history_commits",
        "pp_w_history_commits_collapsed",
        "pp_w_history_files",
        "pp_w_history_files_collapsed",
        "pp_w_prs_list",
        "pp_w_prs_list_collapsed",
        "pp_w_prs_files",
        "pp_w_prs_files_collapsed",
      ].forEach((k) => localStorage.removeItem(k));
      notify("Panel widths reset — reload or reopen tab to apply");
    } catch {
      /* ignore */
    }
  };

  const assignRepoAccount = (repoPath: string, acctUsername: string) => {
    const key = normalize(repoPath);
    const nextMap = { ...(cfg.repo_accounts ?? {}) };
    if (!acctUsername) {
      delete nextMap[key];
    } else {
      nextMap[key] = acctUsername;
    }
    onSaveConfig({ ...cfg, repo_accounts: nextMap });
    notify(
      acctUsername
        ? `Linked repo to ${acctUsername}`
        : "Reset repo to automatic account detection"
    );
  };

  const tabs: { key: SettingsTab; label: string; icon: React.ReactNode }[] = [
    { key: "accounts", label: `Accounts (${accounts.length})`, icon: <Users size={13} /> },
    { key: "appearance", label: "Appearance & Layout", icon: <Palette size={13} /> },
    { key: "sync", label: "Sync & Folders", icon: <RefreshCw size={13} /> },
    { key: "shortcuts", label: "Shortcuts", icon: <Keyboard size={13} /> },
  ];

  return (
    <div
      className="fixed inset-x-0 top-[74px] bottom-[24px] z-40 flex flex-col bg-zinc-950 text-xs"
      role="region"
      aria-label="PushPull Settings"
    >
      {/* Full-screen Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900/70 px-6 py-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">PushPull Settings</h2>
          <p className="text-[10.5px] text-zinc-500">
            Multi-account identity, theme accents, polling, folders, and shortcuts
          </p>
        </div>
        <span className="hidden rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-500 sm:inline">
          Click Settings or press Esc to close
        </span>
      </div>

      {/* Left Section Rail + Wide Content Canvas */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <nav
          aria-label="Settings sections"
          className="flex w-56 shrink-0 flex-col gap-1 border-r border-zinc-800 bg-zinc-900/40 p-3"
        >
          {tabs.map((t) => {
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`flex items-center gap-2 rounded-lg px-3 py-2 text-left text-[12px] font-medium transition ${
                  active
                    ? "bg-sky-600/20 text-sky-300"
                    : "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200"
                }`}
              >
                {t.icon} <span>{t.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Content */}
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-4xl space-y-4">
          {tab === "accounts" && (
            <>
              {/* Multi-Account Manager */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-zinc-100">Connected GitHub Accounts</h3>
                    <p className="mt-0.5 text-[10.5px] text-zinc-500">
                      PushPull supports unlimited parallel GitHub accounts via per-subprocess GH_TOKEN injection.
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText("gh auth login");
                      notify("Copied `gh auth login` — run in terminal to add another account");
                    }}
                    className="flex shrink-0 items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[10.5px] text-zinc-200 hover:bg-zinc-800"
                    title="Copy command to sign into another GitHub account"
                  >
                    <Copy size={11} /> + Add Account
                  </button>
                </div>

                {accounts.length === 0 ? (
                  <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 text-center text-zinc-500">
                    No GitHub accounts found. Run <code className="text-sky-300">gh auth login</code> in terminal.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {accounts.map((a) => {
                      const linked = localRepos.filter(
                        (r) => (resolveAccount?.(r) ?? "").toLowerCase() === a.username.toLowerCase()
                      );
                      return (
                        <div
                          key={a.username}
                          className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Avatar username={a.username} name={a.username} size={22} />
                              <span
                                className={`h-2 w-2 rounded-full ${
                                  a.active ? "bg-emerald-400" : "bg-zinc-500"
                                }`}
                              />
                              <span className="font-mono text-xs font-semibold text-zinc-100">
                                {a.username}
                              </span>
                              {a.active && (
                                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-300">
                                  active gh CLI
                                </span>
                              )}
                              <span className="text-[10px] text-zinc-500">
                                · {linked.length} local repo{linked.length === 1 ? "" : "s"}
                              </span>
                            </div>
                            {!a.active && onSwitchGhAccount && (
                              <button
                                onClick={() => onSwitchGhAccount(a.username)}
                                className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[10px] text-zinc-300 hover:bg-zinc-800"
                              >
                                Set Active gh CLI
                              </button>
                            )}
                          </div>

                          <div className="flex gap-2">
                            <input
                              value={cfg.account_names[a.username] ?? ""}
                              onChange={(e) =>
                                onSaveConfig({
                                  ...cfg,
                                  account_names: {
                                    ...cfg.account_names,
                                    [a.username]: e.target.value,
                                  },
                                })
                              }
                              placeholder="Commit author name"
                              className="w-40 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] outline-none focus:border-sky-500"
                            />
                            <input
                              value={cfg.account_emails[a.username] ?? ""}
                              onChange={(e) =>
                                onSaveConfig({
                                  ...cfg,
                                  account_emails: {
                                    ...cfg.account_emails,
                                    [a.username]: e.target.value,
                                  },
                                })
                              }
                              placeholder="Commit author email"
                              className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] outline-none focus:border-sky-500"
                            />
                          </div>

                          {linked.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {linked.map((r) => (
                                <span
                                  key={r.path}
                                  className="rounded bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300"
                                  title={r.path}
                                >
                                  {r.name}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Repo -> Account Manual Linking */}
              {localRepos.length > 0 && (
                <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
                  <h3 className="mb-2 font-semibold text-zinc-200">
                    Repository → Account Links
                  </h3>
                  <div className="max-h-48 space-y-1 overflow-y-auto pr-1">
                    {localRepos.map((r) => {
                      const override = cfg.repo_accounts?.[normalize(r.path)] ?? "";
                      const detected = resolveAccount?.(r) ?? "";
                      return (
                        <div
                          key={r.path}
                          className="flex items-center justify-between gap-2 rounded bg-zinc-900/70 px-2.5 py-1.5"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="truncate font-mono text-[11px] text-zinc-100">
                              {r.name}
                            </span>
                            <span className="ml-2 text-[10px] text-zinc-500">
                              {r.owner}
                            </span>
                          </div>
                          <select
                            value={override}
                            onChange={(e) => assignRepoAccount(r.path, e.target.value)}
                            className="rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[10.5px] text-zinc-200 outline-none"
                          >
                            <option value="">Auto ({detected || "none"})</option>
                            {accounts.map((a) => (
                              <option key={a.username} value={a.username}>
                                {a.username}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Global Identity */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
                <h3 className="mb-2 font-semibold text-zinc-200">Global Git Identity</h3>
                <div className="flex gap-2">
                  <input
                    value={globalId.name}
                    onChange={(e) => onGlobalIdChange({ ...globalId, name: e.target.value })}
                    placeholder="Global user.name"
                    className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 outline-none focus:border-sky-500"
                  />
                  <input
                    value={globalId.email}
                    onChange={(e) => onGlobalIdChange({ ...globalId, email: e.target.value })}
                    placeholder="Global user.email"
                    className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 outline-none focus:border-sky-500"
                  />
                  <button
                    onClick={async () => {
                      try {
                        notify(
                          await invoke<string>("set_global_identity", {
                            name: globalId.name,
                            email: globalId.email,
                          })
                        );
                      } catch (err) {
                        notify(String(err));
                      }
                    }}
                    className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500"
                  >
                    Save
                  </button>
                </div>
              </div>

              {/* Active Repo Identity Override */}
              {selectedRepo && (
                <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
                  <h3 className="mb-2 font-semibold text-zinc-200">
                    Identity Override for{" "}
                    <span className="text-sky-300">{selectedRepo.name}</span>
                  </h3>
                  <div className="flex gap-2">
                    <input
                      value={repoIdName}
                      onChange={(e) => setRepoIdName(e.target.value)}
                      placeholder="user.name"
                      className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 outline-none focus:border-sky-500"
                    />
                    <input
                      value={repoIdEmail}
                      onChange={(e) => setRepoIdEmail(e.target.value)}
                      placeholder="user.email"
                      className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 outline-none focus:border-sky-500"
                    />
                    <button
                      onClick={async () => {
                        try {
                          notify(
                            await invoke<string>("set_repo_identity", {
                              path: selectedRepo.path,
                              name: repoIdName,
                              email: repoIdEmail,
                            })
                          );
                          await onRefreshRepo(selectedRepo.path);
                        } catch (err) {
                          notify(String(err));
                        }
                      }}
                      className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500"
                    >
                      Save
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {tab === "appearance" && (
            <div className="space-y-3.5">
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
                <h3 className="mb-2.5 font-semibold text-zinc-200">Theme</h3>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["dark", "Dark", Moon],
                      ["light", "Light", Sun],
                    ] as const
                  ).map(([key, label, Icon]) => {
                    const sel = theme === key;
                    return (
                      <button
                        key={key}
                        onClick={() => onThemeChange(key)}
                        aria-pressed={sel}
                        className={`flex items-center gap-2 rounded-lg border px-3.5 py-2 text-[11.5px] font-medium transition ${
                          sel
                            ? "border-sky-500/60 bg-sky-600/20 text-sky-300"
                            : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <Icon size={13} />
                        {label}
                        {sel && <Check size={11} className="text-emerald-400" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
                <h3 className="mb-2.5 font-semibold text-zinc-200">Accent Color</h3>
                <div className="flex flex-wrap gap-2">
                  {ACCENT_THEMES.map((t) => {
                    const sel = accent === t.key;
                    return (
                      <button
                        key={t.key}
                        onClick={() => onAccentChange(t.key)}
                        className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[11px] font-medium transition ${
                          sel
                            ? "border-white/40 bg-zinc-800 text-white"
                            : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: t.hex }}
                        />
                        {t.label}
                        {sel && <Check size={11} className="text-emerald-400" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 space-y-2.5">
                <h3 className="font-semibold text-zinc-200">Layout & Diff Preferences</h3>
                <label className="flex cursor-pointer items-center justify-between text-zinc-300">
                  <span>Compact row density (files, commits, PRs)</span>
                  <input
                    type="checkbox"
                    checked={compact}
                    onChange={onToggleCompact}
                    className="accent-sky-500"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between text-zinc-300">
                  <span>Word-wrap long lines in diff viewer</span>
                  <input
                    type="checkbox"
                    checked={cfg.diff_wrap}
                    onChange={(e) => onSaveConfig({ ...cfg, diff_wrap: e.target.checked })}
                    className="accent-sky-500"
                  />
                </label>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-zinc-400">
                    Reset all dragged panel widths & collapse states
                  </span>
                  <button
                    onClick={resetPanelWidths}
                    className="rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[10.5px] text-zinc-200 hover:bg-zinc-800"
                  >
                    Reset Panels
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === "sync" && (
            <div className="space-y-3.5">
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
                <h3 className="mb-2 font-semibold text-zinc-200">Sidebar Live Polling</h3>
                <div className="flex items-center gap-2">
                  {[
                    [2000, "2s (Fast)"],
                    [6000, "6s (Balanced)"],
                    [15000, "15s (Battery)"],
                    [0, "Off (Manual F5)"],
                  ].map(([ms, lbl]) => (
                    <button
                      key={lbl}
                      onClick={() => onPollIntervalChange(ms as number)}
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                        pollIntervalMs === ms
                          ? "border-sky-500/50 bg-sky-600/20 text-sky-200"
                          : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              {/* Clone by URL */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
                <h3 className="mb-2 font-semibold text-zinc-200">
                  Clone Repository by URL (into {cfg.scan_roots[0] || "E:\\Projects"})
                </h3>
                <div className="flex gap-2">
                  <input
                    value={cloneUrl}
                    onChange={(e) => setCloneUrl(e.target.value)}
                    placeholder="https://github.com/org/repo.git or git@..."
                    className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 outline-none focus:border-sky-500"
                  />
                  <button
                    disabled={!cloneUrl.trim()}
                    onClick={async () => {
                      const targetRoot = cfg.scan_roots[0] || "E:\\Projects";
                      try {
                        const dest = await invoke<string>("clone_by_url", {
                          url: cloneUrl.trim(),
                          targetRoot,
                        });
                        notify(`Cloned to ${dest}`);
                        setCloneUrl("");
                        onRescan(cfg);
                      } catch (err) {
                        notify(`Clone failed: ${String(err)}`);
                      }
                    }}
                    className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500 disabled:opacity-40"
                  >
                    Clone
                  </button>
                </div>
              </div>

              {/* Scan Roots */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="font-semibold text-zinc-200">
                    Scan Root Folders (anywhere on disk)
                  </h3>
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-emerald-300">
                    <input
                      type="checkbox"
                      checked={cfg.auto_discover_roots ?? true}
                      onChange={(e) => {
                        const next = { ...cfg, auto_discover_roots: e.target.checked };
                        onSaveConfig(next);
                        onRescan(next);
                      }}
                    />
                    Auto-discover all drives
                  </label>
                </div>
                <p className="mb-2 text-[10.5px] text-zinc-500">
                  When enabled, PushPull automatically scans non-system drives and common dev folders alongside any custom roots below.
                </p>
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
                          onSaveConfig(next);
                          onRescan(next);
                        }}
                        className="text-rose-400 hover:text-rose-300"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    value={newRoot}
                    onChange={(e) => setNewRoot(e.target.value)}
                    placeholder="Add root folder, e.g. D:\Work"
                    className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 font-mono outline-none focus:border-sky-500"
                  />
                  <button
                    onClick={() =>
                      browseFolder("Select Scan Root Folder", (picked) => {
                        if (!cfg.scan_roots.includes(picked)) {
                          const next = { ...cfg, scan_roots: [...cfg.scan_roots, picked] };
                          onSaveConfig(next);
                          onRescan(next);
                        }
                      })
                    }
                    className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-zinc-200 hover:bg-zinc-700"
                  >
                    <FolderOpen size={12} /> Browse
                  </button>
                  <button
                    onClick={() => {
                      const val = newRoot.trim();
                      if (!val || cfg.scan_roots.includes(val)) return;
                      const next = { ...cfg, scan_roots: [...cfg.scan_roots, val] };
                      onSaveConfig(next);
                      setNewRoot("");
                      onRescan(next);
                    }}
                    className="rounded bg-zinc-700 px-3 py-1.5 text-white hover:bg-zinc-600"
                  >
                    Add
                  </button>
                </div>
              </div>

              {/* Manual Repos */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
                <h3 className="mb-2 font-semibold text-zinc-200">Manual Single Repositories</h3>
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
                          onSaveConfig(next);
                          onRescan(next);
                        }}
                        className="text-rose-400 hover:text-rose-300"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    value={newManualRepo}
                    onChange={(e) => setNewManualRepo(e.target.value)}
                    placeholder="Path to a single git repo"
                    className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 font-mono outline-none focus:border-sky-500"
                  />
                  <button
                    onClick={() =>
                      browseFolder("Select Git Repository Folder", (picked) => {
                        if (!cfg.manual_repos.includes(picked)) {
                          const next = { ...cfg, manual_repos: [...cfg.manual_repos, picked] };
                          onSaveConfig(next);
                          onRescan(next);
                        }
                      })
                    }
                    className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-zinc-200 hover:bg-zinc-700"
                  >
                    <FolderOpen size={12} /> Browse
                  </button>
                  <button
                    onClick={() => {
                      const val = newManualRepo.trim();
                      if (!val || cfg.manual_repos.includes(val)) return;
                      const next = { ...cfg, manual_repos: [...cfg.manual_repos, val] };
                      onSaveConfig(next);
                      setNewManualRepo("");
                      onRescan(next);
                    }}
                    className="rounded bg-zinc-700 px-3 py-1.5 text-white hover:bg-zinc-600"
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === "shortcuts" && (
            <div className="space-y-3">
              {SHORTCUTS.map((group) => (
                <div key={group.section} className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
                  <h3 className="mb-2 text-[10.5px] font-semibold uppercase tracking-wide text-zinc-500">
                    {group.section}
                  </h3>
                  <div className="divide-y divide-zinc-800/70">
                    {group.items.map(([keys, desc]) => (
                      <div key={keys} className="flex items-center justify-between py-1.5 text-[11.5px]">
                        <span className="text-zinc-300">{desc}</span>
                        <kbd className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                          {keys}
                        </kbd>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  );
};
