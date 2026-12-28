import React from "react";
import { invoke } from "@tauri-apps/api/core";
import { ExternalLink, GitBranch, X } from "lucide-react";

interface Props {
  open: boolean;
  onClose: () => void;
}

export const AboutModal: React.FC<Props> = ({ open, onClose }) => {
  if (!open) return null;

  const openPortfolio = (e: React.MouseEvent) => {
    e.preventDefault();
    invoke("open_external", { target: "https://goyalaakarsh.github.io", kind: "browser" });
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="About PushPull"
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-zinc-700 bg-zinc-900 p-6 text-center shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-end">
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X size={15} />
          </button>
        </div>
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-600/20 text-sky-400">
          <GitBranch size={24} />
        </div>
        <h2 className="text-lg font-semibold text-zinc-100">PushPull</h2>
        <p className="mt-1 font-mono text-[11px] text-zinc-400">v6.0.0 · Tauri v2 + Rust</p>
        <p className="mt-3 text-xs leading-relaxed text-zinc-400">
          Fast, native multi-account Git & GitHub desktop client with parallel diffs, swimlane history, PR management, Issues, and CI logs.
        </p>
        <div className="mt-5 border-t border-zinc-800 pt-3 text-xs text-zinc-400">
          Built by{" "}
          <button
            onClick={openPortfolio}
            className="inline-flex items-center gap-1 font-medium text-sky-400 hover:text-sky-300 hover:underline"
          >
            Aakarsh Goyal <ExternalLink size={10} />
          </button>
        </div>
      </div>
    </div>
  );
};
