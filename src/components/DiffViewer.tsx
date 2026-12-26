import React, { useMemo, useRef, useState } from "react";
import { FileCode2, WrapText } from "lucide-react";
import type { DiffResult } from "../types";

interface Props {
  diff: DiffResult | null;
  wrap: boolean;
  onToggleWrap?: () => void;
  title?: string;
  onLoadFull?: () => void;
  headerExtra?: React.ReactNode;
  emptyText?: string;
}

const ROW_HEIGHT = 20;
const OVERSCAN = 30;

export const DiffViewer: React.FC<Props> = ({
  diff,
  wrap,
  onToggleWrap,
  title,
  onLoadFull,
  headerExtra,
  emptyText = "No diff output to display.",
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);

  const lines = useMemo(() => {
    if (!diff || !diff.text) return [];
    return diff.text.split("\n");
  }, [diff]);

  const useVirtual = !wrap && lines.length > 400;
  const viewportHeight = scrollRef.current?.clientHeight ?? 600;
  const startIdx = useVirtual
    ? Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN)
    : 0;
  const endIdx = useVirtual
    ? Math.min(lines.length, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN)
    : lines.length;
  const visibleLines = useMemo(
    () => (useVirtual ? lines.slice(startIdx, endIdx) : lines),
    [lines, useVirtual, startIdx, endIdx]
  );

  if (!diff || (!diff.text.trim() && !diff.is_binary)) {
    return (
      <div className="flex h-full items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-500">
        {emptyText}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
      {/* Header bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900/70 px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <FileCode2 size={13} className="shrink-0 text-zinc-500" />
          <span className="truncate font-mono font-medium text-zinc-200">
            {title || "Diff"}
          </span>
          {(diff.additions > 0 || diff.deletions > 0) && (
            <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
              <span className="text-emerald-400">+{diff.additions}</span>
              <span className="text-rose-400">-{diff.deletions}</span>
            </span>
          )}
          {diff.is_binary && (
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
              binary
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {headerExtra}
          {onToggleWrap && (
            <button
              onClick={onToggleWrap}
              className={`flex items-center gap-1 rounded px-2 py-0.5 text-[10px] transition ${
                wrap
                  ? "bg-sky-600/20 text-sky-300"
                  : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
              }`}
              title="Toggle word wrap"
            >
              <WrapText size={11} /> Wrap
            </button>
          )}
        </div>
      </div>

      {/* Truncation Banner */}
      {diff.truncated && (
        <div className="flex shrink-0 items-center justify-between border-b border-amber-500/25 bg-amber-500/10 px-3 py-1 text-[11px] text-amber-300">
          <span>
            Showing first {lines.length.toLocaleString()} of{" "}
            {diff.total_lines.toLocaleString()} lines for speed.
          </span>
          {onLoadFull && (
            <button
              onClick={onLoadFull}
              className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold hover:bg-amber-500/30"
            >
              Show full diff
            </button>
          )}
        </div>
      )}

      {/* Body */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          if (useVirtual) setScrollTop(e.currentTarget.scrollTop);
        }}
        className="min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-auto font-mono text-[11.5px] leading-5"
      >
        {useVirtual && startIdx > 0 && (
          <div style={{ height: startIdx * ROW_HEIGHT }} />
        )}
        {visibleLines.map((line, offset) => {
          const i = startIdx + offset;
          let cls = "text-zinc-300";
          let numCls = "text-zinc-600";
          if (line.startsWith("+") && !line.startsWith("+++")) {
            cls = "bg-emerald-500/12 text-emerald-300";
            numCls = "text-emerald-500/50 bg-emerald-500/8";
          } else if (line.startsWith("-") && !line.startsWith("---")) {
            cls = "bg-rose-500/12 text-rose-300";
            numCls = "text-rose-500/50 bg-rose-500/8";
          } else if (line.startsWith("@@")) {
            cls = "bg-zinc-900 text-sky-300 font-medium";
            numCls = "text-sky-400/50 bg-zinc-900";
          } else if (
            line.startsWith("diff ") ||
            line.startsWith("index ") ||
            line.startsWith("---") ||
            line.startsWith("+++")
          ) {
            cls = "text-zinc-500 font-semibold";
          }
          return (
            <div
              key={i}
              className={`flex min-w-0 ${cls}`}
              style={useVirtual ? { height: ROW_HEIGHT } : undefined}
            >
              <span
                className={`w-11 shrink-0 select-none border-r border-zinc-800/60 px-2 text-right text-[10px] ${numCls}`}
              >
                {i + 1}
              </span>
              <span
                className={`min-w-0 flex-1 pl-3 pr-4 ${
                  wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"
                }`}
              >
                {line || " "}
              </span>
            </div>
          );
        })}
        {useVirtual && endIdx < lines.length && (
          <div style={{ height: (lines.length - endIdx) * ROW_HEIGHT }} />
        )}
      </div>
    </div>
  );
};
