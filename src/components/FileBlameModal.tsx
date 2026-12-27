import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { History, X } from "lucide-react";
import type { CommitItem } from "../types";

interface BlameLine {
  hash: string;
  author: string;
  date: string;
  line_no: number;
  content: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  repoPath: string;
  filePath: string | null;
}

export const FileBlameModal: React.FC<Props> = ({
  open,
  onClose,
  repoPath,
  filePath,
}) => {
  const [tab, setTab] = useState<"blame" | "history">("blame");
  const [blame, setBlame] = useState<BlameLine[]>([]);
  const [commits, setCommits] = useState<CommitItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !filePath) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    if (tab === "blame") {
      invoke<BlameLine[]>("file_blame", { path: repoPath, filePath })
        .then((rows) => {
          if (!cancelled) setBlame(rows);
        })
        .catch((err) => {
          if (!cancelled) setError(String(err));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else {
      invoke<CommitItem[]>("file_history", { path: repoPath, filePath })
        .then((rows) => {
          if (!cancelled) setCommits(rows);
        })
        .catch((err) => {
          if (!cancelled) setError(String(err));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [open, repoPath, filePath, tab]);

  if (!open || !filePath) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="flex h-[82vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <History size={15} className="shrink-0 text-sky-400" />
            <span className="truncate font-mono text-xs font-semibold text-zinc-100">
              {filePath}
            </span>
            <div className="flex overflow-hidden rounded border border-zinc-700 text-[10px]">
              <button
                onClick={() => setTab("blame")}
                className={`px-2.5 py-0.5 ${
                  tab === "blame" ? "bg-sky-600 text-white" : "bg-zinc-950 text-zinc-400"
                }`}
              >
                Blame
              </button>
              <button
                onClick={() => setTab("history")}
                className={`px-2.5 py-0.5 ${
                  tab === "history" ? "bg-sky-600 text-white" : "bg-zinc-950 text-zinc-400"
                }`}
              >
                File History
              </button>
            </div>
          </div>
          <button onClick={onClose} className="text-zinc-500 hover:text-zinc-100">
            <X size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto bg-zinc-950 font-mono text-[11px]">
          {loading ? (
            <div className="p-8 text-center font-sans text-xs text-zinc-500">Loading…</div>
          ) : error ? (
            <div className="p-6 font-sans text-xs text-rose-300">{error}</div>
          ) : tab === "blame" ? (
            <table className="w-full border-collapse">
              <tbody>
                {blame.map((b) => (
                  <tr key={b.line_no} className="border-b border-zinc-900/60 hover:bg-zinc-900/40">
                    <td className="w-20 shrink-0 whitespace-nowrap border-r border-zinc-800/70 px-2 py-0.5 text-[10px] text-sky-300">
                      {b.hash.slice(0, 7)}
                    </td>
                    <td className="w-32 max-w-[140px] truncate border-r border-zinc-800/70 px-2 py-0.5 text-[10px] text-zinc-400">
                      {b.author}
                    </td>
                    <td className="w-24 whitespace-nowrap border-r border-zinc-800/70 px-2 py-0.5 text-[10px] text-zinc-500">
                      {b.date}
                    </td>
                    <td className="w-10 select-none border-r border-zinc-800/70 px-2 py-0.5 text-right text-[10px] text-zinc-600">
                      {b.line_no}
                    </td>
                    <td className="whitespace-pre-wrap break-words px-3 py-0.5 text-zinc-200">
                      {b.content || " "}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="divide-y divide-zinc-800/60 font-sans">
              {commits.map((c) => (
                <div key={c.hash} className="px-4 py-2.5 text-xs hover:bg-zinc-900/50">
                  <div className="font-medium text-zinc-100">{c.subject}</div>
                  <div className="mt-0.5 text-[10.5px] text-zinc-500">
                    <span className="font-mono text-sky-300">{c.short_hash}</span> · {c.author} ·{" "}
                    {c.rel_time}
                  </div>
                </div>
              ))}
              {commits.length === 0 && (
                <div className="p-8 text-center text-xs text-zinc-500">
                  No commit history found for this file.
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
