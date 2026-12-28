import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FolderOpen, Lock, Plus, Unlock, X } from "lucide-react";
import type { GhAccount } from "../types";

interface Props {
  open: boolean;
  onClose: () => void;
  accounts: GhAccount[];
  defaultAccount?: string;
  defaultFolder?: string;
  onCreated: (localPath?: string, openInCode?: boolean) => Promise<void>;
  notify: (msg: string) => void;
}

const GITIGNORE_TPLS = ["None", "Node", "Rust", "Python", "Go", "VisualStudio"];
const LICENSE_TPLS = ["None", "MIT", "Apache-2.0", "GPL-3.0", "BSD-3-Clause"];

export const NewRepoModal: React.FC<Props> = ({
  open,
  onClose,
  accounts,
  defaultAccount,
  defaultFolder,
  onCreated,
  notify,
}) => {
  const [account, setAccount] = useState(defaultAccount || accounts[0]?.username || "");
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [isPrivate, setIsPrivate] = useState(true);
  const [initLocal, setInitLocal] = useState(true);
  const [localParent, setLocalParent] = useState(defaultFolder || "E:\\Projects");
  const [initReadme, setInitReadme] = useState(true);
  const [gitignoreTpl, setGitignoreTpl] = useState("None");
  const [licenseTpl, setLicenseTpl] = useState("None");
  const [pushAfter, setPushAfter] = useState(true);
  const [openInCode, setOpenInCode] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setAccount(defaultAccount || accounts[0]?.username || "");
      if (defaultFolder) setLocalParent(defaultFolder);
    }
  }, [open, defaultAccount, defaultFolder, accounts]);

  if (!open) return null;

  const browseParent = async () => {
    try {
      const picked = await invoke<string | null>("pick_folder", {
        title: "Choose parent folder for new repository",
      });
      if (picked) setLocalParent(picked);
    } catch {
      /* cancelled */
    }
  };

  const handleSubmit = async () => {
    if (!account || !name.trim()) return;
    setBusy(true);
    try {
      const cleanName = name.trim().replace(/\s+/g, "-");
      const msg = await invoke<string>("create_repo", {
        account,
        name: cleanName,
        description: desc.trim(),
        isPrivate,
        localParent: initLocal ? localParent.trim() : null,
        initReadme,
        gitignoreTpl: gitignoreTpl === "None" ? null : gitignoreTpl,
        licenseTpl: licenseTpl === "None" ? null : licenseTpl,
        pushAfter,
      });
      notify(msg);
      const localPath = initLocal
        ? `${localParent.replace(/\\+$/, "")}\\${cleanName}`
        : undefined;
      setName("");
      setDesc("");
      onClose();
      await onCreated(localPath, openInCode);
    } catch (err) {
      notify(`Create failed: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Create New Repository"
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-zinc-700 bg-zinc-900 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Plus size={16} className="text-sky-400" />
            <h2 className="text-sm font-semibold text-zinc-100">Create New Repository</h2>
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
          {/* Account + Visibility */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-[10.5px] font-medium text-zinc-400">GitHub Account</span>
              <select
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-zinc-100 outline-none focus:border-sky-500"
              >
                {accounts.length === 0 && <option value="">No accounts logged in</option>}
                {accounts.map((a) => (
                  <option key={a.username} value={a.username}>
                    {a.username}{a.active ? " (active)" : ""}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex flex-col gap-1">
              <span className="text-[10.5px] font-medium text-zinc-400">Visibility</span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsPrivate(true)}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 font-medium transition ${
                    isPrivate
                      ? "border-sky-500/50 bg-sky-600/20 text-sky-200"
                      : "border-zinc-700 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Lock size={12} /> Private
                </button>
                <button
                  type="button"
                  onClick={() => setIsPrivate(false)}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 font-medium transition ${
                    !isPrivate
                      ? "border-emerald-500/50 bg-emerald-600/20 text-emerald-200"
                      : "border-zinc-700 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Unlock size={12} /> Public
                </button>
              </div>
            </div>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[10.5px] font-medium text-zinc-400">Repository Name</span>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="my-awesome-app"
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-zinc-100 outline-none focus:border-sky-500"
            />
            {name.trim() && (
              <span className="text-[10px] text-zinc-500">
                Will create{" "}
                <b className="text-sky-300">
                  {account || "user"}/{name.trim().replace(/\s+/g, "-")}
                </b>
              </span>
            )}
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10.5px] font-medium text-zinc-400">Description (optional)</span>
            <input
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="Short description of what this repo does…"
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100 outline-none focus:border-sky-500"
            />
          </label>

          {/* Local Setup */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 space-y-2.5">
            <label className="flex cursor-pointer items-center gap-2 font-medium text-zinc-200">
              <input
                type="checkbox"
                checked={initLocal}
                onChange={(e) => setInitLocal(e.target.checked)}
                className="accent-sky-500"
              />
              Create / clone local folder on this PC
            </label>
            {initLocal && (
              <div className="flex gap-2">
                <input
                  value={localParent}
                  onChange={(e) => setLocalParent(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={browseParent}
                  className="flex shrink-0 items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-zinc-700"
                >
                  <FolderOpen size={12} /> Browse
                </button>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-zinc-500">.gitignore template</span>
                <select
                  value={gitignoreTpl}
                  onChange={(e) => setGitignoreTpl(e.target.value)}
                  className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] outline-none"
                >
                  {GITIGNORE_TPLS.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-zinc-500">License</span>
                <select
                  value={licenseTpl}
                  onChange={(e) => setLicenseTpl(e.target.value)}
                  className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] outline-none"
                >
                  {LICENSE_TPLS.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex flex-wrap gap-4 pt-1 text-[11px] text-zinc-300">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={initReadme} onChange={(e) => setInitReadme(e.target.checked)} className="accent-sky-500" />
                Add README.md
              </label>
              {initLocal && (
                <>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input type="checkbox" checked={pushAfter} onChange={(e) => setPushAfter(e.target.checked)} className="accent-sky-500" />
                    Push initial commit
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input type="checkbox" checked={openInCode} onChange={(e) => setOpenInCode(e.target.checked)} className="accent-sky-500" />
                    Open in VS Code
                  </label>
                </>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              onClick={onClose}
              className="rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-zinc-200 hover:bg-zinc-700"
            >
              Cancel
            </button>
            <button
              disabled={!account || !name.trim() || busy}
              onClick={handleSubmit}
              className="rounded-lg bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
            >
              {busy ? "Creating…" : "Create Repository"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
