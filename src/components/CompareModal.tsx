import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { GitCompare, X } from "lucide-react";
import { DiffViewer } from "./DiffViewer";
import type { DiffResult } from "../types";

interface CompareResult {
  ahead: number;
  behind: number;
  diff: DiffResult;
}

interface Props {
  open: boolean;
  onClose: () => void;
  repoPath: string;
  currentBranch: string;
  branches: string[];
  wrap: boolean;
}

export const CompareModal: React.FC<Props> = ({
  open,
  onClose,
  repoPath,
  currentBranch,
  branches,
  wrap,
}) => {
  const [baseRef, setBaseRef] = useState(
    branches.find((b) => b === "main" || b === "master" || b === "integration") ??
      branches[0] ??
      "main"
  );
  const [headRef, setHeadRef] = useState(currentBranch);
  const [res, setRes] = useState<CompareResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setHeadRef(currentBranch);
  }, [currentBranch]);

  useEffect(() => {
    if (!open || !baseRef || !headRef) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    invoke<CompareResult>("compare_refs", {
      path: repoPath,
      baseRef,
      headRef,
    })
      .then((r) => {
        if (!cancelled) setRes(r);
      })
      .catch((err) => {
        if (!cancelled) setError(String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, repoPath, baseRef, headRef]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="flex h-[84vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2.5">
            <GitCompare size={15} className="text-sky-400" />
            <span className="font-semibold text-zinc-100">Compare Branches</span>
            <select
              value={baseRef}
              onChange={(e) => setBaseRef(e.target.value)}
              className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-[11px]"
            >
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
            <span className="text-zinc-500">…</span>
            <select
              value={headRef}
              onChange={(e) => setHeadRef(e.target.value)}
              className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-[11px]"
            >
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
            {res && (
              <span className="flex items-center gap-2 font-mono text-[10.5px]">
                <span className="text-sky-300">↑{res.ahead} ahead</span>
                <span className="text-rose-300">↓{res.behind} behind</span>
              </span>
            )}
          </div>
          <button onClick={onClose} className="text-zinc-500 hover:text-zinc-100">
            <X size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 p-2.5">
          {loading ? (
            <div className="flex h-full items-center justify-center text-xs text-zinc-500">
              Comparing {baseRef}…{headRef}
            </div>
          ) : error ? (
            <div className="p-4 text-xs text-rose-300">{error}</div>
          ) : (
            <DiffViewer
              diff={res?.diff ?? null}
              wrap={wrap}
              title={`${baseRef}…${headRef}`}
              emptyText="No differences between selected refs."
              defaultSplit={false}
            />
          )}
        </div>
      </div>
    </div>
  );
};
