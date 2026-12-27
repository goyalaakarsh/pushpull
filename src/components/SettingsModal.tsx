import React, { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, FolderOpen, X } from "lucide-react";
import type { AppConfig, GhAccount, GlobalIdentity, LocalRepo } from "../types";

interface Props {
  open: boolean;
  onClose: () => void;
  cfg: AppConfig;
  onSaveConfig: (next: AppConfig) => void;
  globalId: GlobalIdentity;
  onGlobalIdChange: (g: GlobalIdentity) => void;
  accounts: GhAccount[];
  selectedRepo: LocalRepo | null;
  onRescan: (nextCfg: AppConfig) => void;
  onRefreshRepo: (path: string) => Promise<void>;
  notify: (msg: string) => void;
}

export const SettingsModal: React.FC<Props> = ({
  open,
  onClose,
  cfg,
  onSaveConfig,
  globalId,
  onGlobalIdChange,
  accounts,
  selectedRepo,
  onRescan,
  onRefreshRepo,
  notify,
}) => {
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col gap-3.5 overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900 p-5 text-xs shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">
            Settings, Identities & Repositories
          </h2>
          <button onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {/* Global Git Identity */}
        <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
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
                  const msg = await invoke<string>("set_global_identity", {
                    name: globalId.name,
                    email: globalId.email,
                  });
                  notify(msg);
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
          <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
            <h3 className="mb-2 font-semibold text-zinc-200">
              Identity Override for <span className="text-sky-300">{selectedRepo.name}</span>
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
                    const msg = await invoke<string>("set_identity", {
                      path: selectedRepo.path,
                      name: repoIdName,
                      email: repoIdEmail,
                    });
                    notify(msg);
                    await onRefreshRepo(selectedRepo.path);
                  } catch (err) {
                    notify(String(err));
                  }
                }}
                className="flex items-center gap-1 rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500"
              >
                <Check size={12} /> Save
              </button>
            </div>
          </div>
        )}

        {/* Per-Account Identity Mapping */}
        {accounts.length > 0 && (
          <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
            <h3 className="mb-2 font-semibold text-zinc-200">
              Default Name & Email per GitHub Account (Mismatch Guard)
            </h3>
            <div className="flex flex-col gap-1.5">
              {accounts.map((a) => (
                <div key={a.username} className="flex items-center gap-2">
                  <span className="w-28 shrink-0 font-medium text-sky-300">
                    {a.username}
                  </span>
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
                    placeholder="Display name"
                    className="w-36 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 outline-none focus:border-sky-500"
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
                    placeholder="email@domain.com"
                    className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 outline-none focus:border-sky-500"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Clone by URL */}
        <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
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
        <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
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
              Auto-discover all drives &amp; folders
            </label>
          </div>
          <p className="mb-2 text-[10.5px] text-zinc-500">
            When enabled, Git Radar automatically scans non-system drives (D:\, E:\, …) and
            common dev folders (Documents\GitHub, source\repos, Desktop, …) alongside any custom
            roots below — finding both personal and company repos automatically.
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
                  className="text-zinc-500 hover:text-rose-400"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              value={newRoot}
              onChange={(e) => setNewRoot(e.target.value)}
              placeholder="D:\Work or C:\Code"
              className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 outline-none focus:border-sky-500"
            />
            <button
              onClick={() =>
                browseFolder("Select scan root folder", (picked) => {
                  if (cfg.scan_roots.includes(picked)) return;
                  const next = { ...cfg, scan_roots: [...cfg.scan_roots, picked] };
                  onSaveConfig(next);
                  onRescan(next);
                })
              }
              className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 hover:bg-zinc-800"
              title="Browse folder"
            >
              <FolderOpen size={12} /> Browse
            </button>
            <button
              onClick={() => {
                const v = newRoot.trim();
                if (!v || cfg.scan_roots.includes(v)) return;
                const next = { ...cfg, scan_roots: [...cfg.scan_roots, v] };
                setNewRoot("");
                onSaveConfig(next);
                onRescan(next);
              }}
              className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500"
            >
              Add Root
            </button>
          </div>
        </div>

        {/* Manual Repos */}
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
                    onSaveConfig(next);
                    onRescan(next);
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
              value={newManualRepo}
              onChange={(e) => setNewManualRepo(e.target.value)}
              placeholder="C:\some\exact\repo"
              className="flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 outline-none focus:border-sky-500"
            />
            <button
              onClick={() =>
                browseFolder("Select git repository folder", (picked) => {
                  if (cfg.manual_repos.includes(picked)) return;
                  const next = { ...cfg, manual_repos: [...cfg.manual_repos, picked] };
                  onSaveConfig(next);
                  onRescan(next);
                })
              }
              className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 hover:bg-zinc-800"
            >
              <FolderOpen size={12} /> Browse
            </button>
            <button
              onClick={() => {
                const v = newManualRepo.trim();
                if (!v || cfg.manual_repos.includes(v)) return;
                const next = { ...cfg, manual_repos: [...cfg.manual_repos, v] };
                setNewManualRepo("");
                onSaveConfig(next);
                onRescan(next);
              }}
              className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500"
            >
              Add Repo
            </button>
          </div>
        </div>

        <div className="border-t border-zinc-800/80 pt-3 text-center text-[11px] text-zinc-500">
          PushPull v6.0.0 · Built by{" "}
          <a
            href="https://aakarshgoyal.in"
            target="_blank"
            rel="noreferrer"
            className="text-zinc-300 underline decoration-zinc-600 underline-offset-2 hover:text-white"
          >
            Aakarsh Goyal
          </a>
        </div>
      </div>
    </div>
  );
};
