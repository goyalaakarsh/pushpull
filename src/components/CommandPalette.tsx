import React, { useMemo } from "react";
import type { LocalRepo } from "../types";

interface Props {
  open: boolean;
  query: string;
  onQueryChange: (q: string) => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
  repos: LocalRepo[];
  onSelect: (path: string) => void;
  onClose: () => void;
}

export const CommandPalette: React.FC<Props> = ({
  open,
  query,
  onQueryChange,
  inputRef,
  repos,
  onSelect,
  onClose,
}) => {
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return repos;
    return repos.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.owner.toLowerCase().includes(q) ||
        r.branch.toLowerCase().includes(q)
    );
  }, [repos, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 pt-24"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && filtered[0]) {
              onSelect(filtered[0].path);
              onClose();
            }
          }}
          placeholder="Jump to any repo (Enter to select)…"
          className="w-full border-b border-zinc-800 bg-zinc-950 px-4 py-3 text-sm outline-none"
        />
        <div className="max-h-72 overflow-y-auto p-1.5">
          {filtered.map((r) => (
            <button
              key={r.path}
              onClick={() => {
                onSelect(r.path);
                onClose();
              }}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-sky-600/20"
            >
              <span className="font-medium">{r.name}</span>
              <span className="text-[10px] text-zinc-500">
                {r.owner} · {r.branch}
              </span>
            </button>
          ))}
          {filtered.length === 0 && (
            <div className="p-4 text-center text-xs text-zinc-500">
              No repositories match &ldquo;{query}&rdquo;
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
