import React from "react";
import { Cloud, FolderPlus, Lock, Plus, Search, Star } from "lucide-react";
import type { LocalRepo, RemoteRepo, StatusFilter } from "../types";

interface Props {
  query: string;
  onQueryChange: (q: string) => void;
  statusFilter: StatusFilter;
  onStatusFilterChange: (f: StatusFilter) => void;
  locals: LocalRepo[];
  remotes: RemoteRepo[];
  pinnedPaths: string[];
  onTogglePin: (path: string) => void;
  selectedLocalPath: string | null;
  selectedRemote: RemoteRepo | null;
  onSelectLocal: (path: string) => void;
  onSelectRemote: (repo: RemoteRepo) => void;
  onNewRepo: () => void;
  onOpenSettings: () => void;
}

const normalize = (p: string) => p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();

export const Sidebar: React.FC<Props> = ({
  query,
  onQueryChange,
  statusFilter,
  onStatusFilterChange,
  locals,
  remotes,
  pinnedPaths,
  onTogglePin,
  selectedLocalPath,
  selectedRemote,
  onSelectLocal,
  onSelectRemote,
  onNewRepo,
  onOpenSettings,
}) => {
  const pinnedSet = new Set(pinnedPaths.map(normalize));
  const pinned = locals.filter((r) => pinnedSet.has(normalize(r.path)));
  const unpinned = locals.filter((r) => !pinnedSet.has(normalize(r.path)));
  const needsAction = unpinned.filter(
    (r) =>
      r.dirty_count > 0 ||
      r.ahead > 0 ||
      r.behind > 0 ||
      (r.conflict_count ?? 0) > 0
  );
  const clean = unpinned.filter(
    (r) =>
      r.dirty_count === 0 &&
      r.ahead === 0 &&
      r.behind === 0 &&
      (r.conflict_count ?? 0) === 0
  );

  const renderLocalRow = (r: LocalRepo) => {
    const active = selectedLocalPath === r.path && !selectedRemote;
    const isPinned = pinnedSet.has(normalize(r.path));
    const hasConflict = (r.conflict_count ?? 0) > 0;
    const dot = hasConflict
      ? "bg-rose-500"
      : r.dirty_count > 0
      ? "bg-amber-400"
      : r.behind > 0
      ? "bg-rose-400"
      : r.ahead > 0
      ? "bg-sky-400"
      : "bg-emerald-400";

    return (
      <div
        key={r.path}
        onClick={() => onSelectLocal(r.path)}
        className={`group mb-0.5 flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
          active ? "bg-sky-600/20 text-white" : "hover:bg-zinc-800/60"
        }`}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate font-medium">{r.name}</span>
          </div>
          <div className="flex items-center gap-1.5 text-[10px] text-zinc-500">
            <span className="truncate">{r.branch}</span>
            <span>·</span>
            <span className="truncate">{r.owner}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1 text-[10px]">
          {hasConflict && (
            <span className="rounded bg-rose-500/20 px-1 font-semibold text-rose-300">
              !{r.conflict_count}
            </span>
          )}
          {r.dirty_count > 0 && !hasConflict && (
            <span className="rounded bg-amber-500/20 px-1 text-amber-300">
              {r.dirty_count}
            </span>
          )}
          {r.ahead > 0 && <span className="text-sky-300">↑{r.ahead}</span>}
          {r.behind > 0 && <span className="text-rose-300">↓{r.behind}</span>}
          <button
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(r.path);
            }}
            className={`ml-0.5 transition ${
              isPinned
                ? "text-amber-400 opacity-100"
                : "text-zinc-600 opacity-0 hover:text-amber-300 group-hover:opacity-100"
            }`}
            title={isPinned ? "Unpin repo" : "Pin repo"}
          >
            <Star size={11} fill={isPinned ? "currentColor" : "none"} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-zinc-800 bg-zinc-900/40">
      <div className="flex flex-col gap-2 border-b border-zinc-800 p-2.5">
        <div className="relative">
          <Search
            size={13}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
          />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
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
              onClick={() => onStatusFilterChange(id)}
              className={`rounded px-2 py-0.5 transition ${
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
        {pinned.length > 0 && (
          <>
            <div className="mb-1 px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider text-amber-400/80">
              Pinned ({pinned.length})
            </div>
            {pinned.map(renderLocalRow)}
          </>
        )}

        {needsAction.length > 0 && (
          <>
            <div className="mb-1 mt-2 px-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Needs Action ({needsAction.length})
            </div>
            {needsAction.map(renderLocalRow)}
          </>
        )}

        {clean.length > 0 && (
          <>
            <div className="mb-1 mt-2 px-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Clean ({clean.length})
            </div>
            {clean.map(renderLocalRow)}
          </>
        )}

        {remotes.length > 0 && (
          <>
            <div className="mb-1 mt-3 px-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Remote Only ({remotes.length})
            </div>
            {remotes.map((r) => {
              const active = selectedRemote?.name_with_owner === r.name_with_owner;
              return (
                <button
                  key={r.name_with_owner}
                  onClick={() => onSelectRemote(r)}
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
          </>
        )}

        {locals.length === 0 && remotes.length === 0 && (
          <div className="p-6 text-center text-[11px] text-zinc-500">
            No matching repositories.
          </div>
        )}
      </div>

      <div className="flex gap-1.5 border-t border-zinc-800 p-2">
        <button
          onClick={onNewRepo}
          className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-sky-600 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
        >
          <Plus size={13} /> New Repo
        </button>
        <button
          onClick={onOpenSettings}
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs hover:bg-zinc-800"
          title="Add folders, clone by URL, scan roots"
        >
          <FolderPlus size={13} />
        </button>
      </div>
    </aside>
  );
};
