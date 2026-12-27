import React from "react";
import { Terminal, X } from "lucide-react";

export interface CmdLogEntry {
  ts: string;
  cmd: string;
  ok: boolean;
  output: string;
}

interface Props {
  open: boolean;
  entries: CmdLogEntry[];
  onClear: () => void;
  onClose: () => void;
}

export const CommandLogDrawer: React.FC<Props> = ({
  open,
  entries,
  onClear,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className="flex h-44 shrink-0 flex-col border-t border-zinc-800 bg-zinc-950">
      <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900/70 px-3 py-1 text-[11px]">
        <span className="flex items-center gap-1.5 font-medium text-zinc-300">
          <Terminal size={12} className="text-sky-400" /> Git Command Log ({entries.length})
        </span>
        <div className="flex items-center gap-2">
          <button onClick={onClear} className="text-[10px] text-zinc-400 hover:text-zinc-100">
            Clear
          </button>
          <button onClick={onClose} className="text-zinc-500 hover:text-zinc-100">
            <X size={13} />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-1.5 font-mono text-[10.5px]">
        {entries.length === 0 ? (
          <div className="py-4 text-center font-sans text-xs text-zinc-500">
            No commands run yet this session.
          </div>
        ) : (
          entries.map((e, i) => (
            <div key={i} className="flex gap-2 border-b border-zinc-900/70 py-1">
              <span className="shrink-0 text-zinc-600">{e.ts}</span>
              <span className={e.ok ? "text-emerald-400" : "text-rose-400"}>
                {e.ok ? "✓" : "✕"}
              </span>
              <span className="shrink-0 text-sky-300">{e.cmd}</span>
              <span className="min-w-0 flex-1 truncate text-zinc-400" title={e.output}>
                {e.output}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
