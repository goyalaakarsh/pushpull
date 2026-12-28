import React, { useEffect, useState } from "react";
import { Copy, GitBranch, Loader2, Moon, Rows3, Sun, User } from "lucide-react";
import { getCurrentZoom, resetZoom } from "../zoom";
import type { LocalRepo } from "../types";

interface Props {
  repo: LocalRepo | null;
  account: string | null;
  compact: boolean;
  onToggleCompact: () => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  activityLabel?: string | null;
  onOpenPalette: () => void;
  notify: (msg: string) => void;
}

export const StatusBar: React.FC<Props> = ({
  repo,
  account,
  compact,
  onToggleCompact,
  theme,
  onToggleTheme,
  activityLabel = null,
  onOpenPalette,
  notify,
}) => {
  const [zoom, setZoom] = useState<number>(() => getCurrentZoom());

  useEffect(() => {
    const onZoom = (e: Event) => {
      const val = (e as CustomEvent<number>).detail;
      setZoom(Number.isFinite(val) ? val : getCurrentZoom());
    };
    window.addEventListener("pushpull-zoom-change", onZoom);
    return () => window.removeEventListener("pushpull-zoom-change", onZoom);
  }, []);

  return (
    <footer className="flex h-[24px] shrink-0 items-center justify-between border-t border-zinc-800 bg-zinc-900 px-3 text-[10.5px] text-zinc-400 select-none">
      <div className="flex min-w-0 items-center gap-3">
        {account && (
          <span className="flex shrink-0 items-center gap-1 text-zinc-300" title={`Linked account: ${account}`}>
            <User size={10} className="text-sky-400" />
            <span className="font-mono">{account}</span>
          </span>
        )}
        {repo && (
          <>
            <span className="flex shrink-0 items-center gap-1">
              <GitBranch size={10} className="text-sky-400" />
              <span className="font-mono text-zinc-200">{repo.branch}</span>
              {repo.ahead > 0 && <span className="text-sky-300">↑{repo.ahead}</span>}
              {repo.behind > 0 && <span className="text-rose-300">↓{repo.behind}</span>}
            </span>
            <button
              onClick={() => {
                navigator.clipboard.writeText(repo.path);
                notify(`Copied path: ${repo.path}`);
              }}
              className="flex min-w-0 items-center gap-1 truncate font-mono text-zinc-500 transition hover:text-zinc-200"
              title="Click to copy local repository path"
            >
              <span className="truncate">{repo.path}</span>
              <Copy size={9} className="shrink-0 opacity-60" />
            </button>
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {activityLabel && (
          <span
            className="flex items-center gap-1 rounded bg-sky-600/15 px-1.5 py-0.5 text-sky-300"
            role="status"
            aria-live="polite"
          >
            <Loader2 size={10} className="animate-spin" />
            <span>{activityLabel}</span>
          </span>
        )}
        <button
          onClick={onOpenPalette}
          className="hidden rounded px-1.5 py-0.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100 sm:inline-flex"
          title="Open Quick Command Palette (Ctrl+Shift+P)"
        >
          Ctrl+Shift+P
        </button>
        <button
          onClick={onToggleTheme}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          title={theme === "dark" ? "Switch to Light theme" : "Switch to Dark theme"}
          aria-label="Toggle light or dark theme"
        >
          {theme === "dark" ? <Moon size={10} /> : <Sun size={10} />}
          <span>{theme === "dark" ? "Dark" : "Light"}</span>
        </button>
        <button
          onClick={onToggleCompact}
          className={`flex items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-zinc-800 hover:text-zinc-100 ${
            compact ? "text-sky-300" : "text-zinc-400"
          }`}
          title="Toggle compact row density"
        >
          <Rows3 size={10} /> {compact ? "Compact" : "Comfy"}
        </button>
        <button
          onClick={() => resetZoom()}
          className={`rounded px-1.5 py-0.5 font-mono transition hover:bg-zinc-800 hover:text-zinc-100 ${
            Math.abs(zoom - 1) >= 0.01 ? "text-sky-300" : "text-zinc-500"
          }`}
          title="Click to reset zoom to 100% (Ctrl+0)"
        >
          {Math.round(zoom * 100)}%
        </button>
      </div>
    </footer>
  );
};
