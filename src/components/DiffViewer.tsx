import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Columns2, FileCode2, Rows3, WrapText } from "lucide-react";
import type { DiffResult } from "../types";

interface Props {
  diff: DiffResult | null;
  wrap: boolean;
  onToggleWrap?: () => void;
  title?: string;
  onLoadFull?: () => void;
  headerExtra?: React.ReactNode;
  emptyText?: string;
  defaultSplit?: boolean;
  persistKey?: string;
  loading?: boolean;
  hunkMode?: "working" | "staged";
  onApplyHunk?: (patch: string, reverse: boolean) => void;
}

interface SplitRow {
  kind: "hunk" | "pair";
  text?: string;
  leftNum?: number;
  leftText?: string;
  leftKind?: "del" | "ctx" | "empty";
  rightNum?: number;
  rightText?: string;
  rightKind?: "add" | "ctx" | "empty";
}

function parseSplitRows(lines: string[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let leftLine = 0;
  let rightLine = 0;
  let pendingDels: { num: number; text: string }[] = [];
  let pendingAdds: { num: number; text: string }[] = [];

  const flush = () => {
    const n = Math.max(pendingDels.length, pendingAdds.length);
    for (let i = 0; i < n; i++) {
      const d = pendingDels[i];
      const a = pendingAdds[i];
      rows.push({
        kind: "pair",
        leftNum: d?.num,
        leftText: d?.text,
        leftKind: d ? "del" : "empty",
        rightNum: a?.num,
        rightText: a?.text,
        rightKind: a ? "add" : "empty",
      });
    }
    pendingDels = [];
    pendingAdds = [];
  };

  for (const line of lines) {
    if (
      line.startsWith("diff ") ||
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ")
    ) {
      continue;
    }
    if (line.startsWith("@@")) {
      flush();
      const m = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (m) {
        leftLine = parseInt(m[1], 10);
        rightLine = parseInt(m[2], 10);
        if (rightLine === 0 && line.includes("+0,0")) rightLine = 1;
        else if (rightLine === 0) rightLine = 1;
      }
      rows.push({ kind: "hunk", text: line });
      continue;
    }
    if (line.startsWith("-")) {
      pendingDels.push({ num: leftLine++, text: line.slice(1) });
    } else if (line.startsWith("+")) {
      pendingAdds.push({ num: rightLine++, text: line.slice(1) });
    } else {
      flush();
      const txt = line.startsWith(" ") ? line.slice(1) : line;
      rows.push({
        kind: "pair",
        leftNum: leftLine++,
        leftText: txt,
        leftKind: "ctx",
        rightNum: rightLine++,
        rightText: txt,
        rightKind: "ctx",
      });
    }
  }
  flush();
  return rows;
}

const ROW_HEIGHT = 20;
const OVERSCAN = 30;

// Ultra-fast zero-dependency syntax tokenizer (keywords, strings, comments, numbers)
const SYNTAX_RE =
  /(\/\/.*$|#.*$|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:import|export|from|const|let|var|function|return|if|else|for|while|match|fn|pub|struct|enum|impl|async|await|try|catch|class|interface|type|def|True|False|true|false|null|None|undefined|self|mut|use|mod|where)\b|\b\d+(?:\.\d+)?\b)/g;

function highlightLine(text: string): React.ReactNode {
  if (!text || text.length > 400) return text;
  const parts: React.ReactNode[] = [];
  let last = 0;
  SYNTAX_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = SYNTAX_RE.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const tok = m[0];
    let cls = "text-sky-300"; // keyword
    if (tok.startsWith("//") || tok.startsWith("/*") || tok.startsWith("#")) {
      cls = "text-zinc-500 italic";
    } else if (tok[0] === '"' || tok[0] === "'" || tok[0] === "`") {
      cls = "text-amber-300/90";
    } else if (/^\d/.test(tok)) {
      cls = "text-purple-300";
    }
    parts.push(
      <span key={k++} className={cls}>
        {tok}
      </span>
    );
    last = m.index + tok.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts.length > 0 ? parts : text;
}

// Fast prefix/suffix word-level diff for paired del/add lines in Split mode
function renderWordPair(
  a: string,
  b: string,
  side: "del" | "add"
): React.ReactNode {
  const minLen = Math.min(a.length, b.length);
  let pre = 0;
  while (pre < minLen && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (
    suf < minLen - pre &&
    a[a.length - 1 - suf] === b[b.length - 1 - suf]
  ) {
    suf++;
  }
  const src = side === "del" ? a : b;
  const midEnd = src.length - suf;
  if (pre === 0 && suf === 0) return src || " ";
  const hiCls =
    side === "del"
      ? "rounded-[2px] bg-rose-500/35 text-rose-100"
      : "rounded-[2px] bg-emerald-500/35 text-emerald-100";
  return (
    <>
      {src.slice(0, pre)}
      {midEnd > pre && <mark className={hiCls}>{src.slice(pre, midEnd)}</mark>}
      {src.slice(midEnd)}
    </>
  );
}

export const DiffViewer: React.FC<Props> = ({
  diff,
  wrap,
  onToggleWrap,
  title,
  onLoadFull,
  headerExtra,
  emptyText = "No diff output to display.",
  defaultSplit = false,
  persistKey = "pp_diff_split",
  hunkMode,
  onApplyHunk,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  const [split, setSplit] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(persistKey);
      if (saved === "1") return true;
      if (saved === "0") return false;
    } catch {
      /* ignore */
    }
    return defaultSplit;
  });

  const setSplitPersist = (next: boolean) => {
    setSplit(next);
    try {
      localStorage.setItem(persistKey, next ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    setViewportHeight(el.clientHeight || 600);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.height > 0) setViewportHeight(entry.contentRect.height);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [diff, split, wrap]);

  const lines = useMemo(() => {
    if (!diff || !diff.text) return [];
    return diff.text.split("\n");
  }, [diff]);

  // Extract file header lines (`diff --git ...`, `--- ...`, `+++ ...`) so any hunk can be applied standalone
  const fileHeader = useMemo(() => {
    const header: string[] = [];
    for (const l of lines) {
      if (l.startsWith("@@")) break;
      if (
        l.startsWith("diff ") ||
        l.startsWith("index ") ||
        l.startsWith("--- ") ||
        l.startsWith("+++ ") ||
        l.startsWith("new file ") ||
        l.startsWith("deleted file ")
      ) {
        header.push(l);
      }
    }
    return header;
  }, [lines]);

  const [selectedLines, setSelectedLines] = useState<Set<number>>(new Set());

  useEffect(() => {
    setSelectedLines(new Set());
  }, [diff?.text, title]);

  const toggleLineSelect = useCallback((idx: number) => {
    setSelectedLines((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  }, []);

  const buildSelectedLinesPatch = useCallback(
    (reverse: boolean): string | null => {
      if (selectedLines.size === 0) return null;
      const outHunks: string[] = [];
      let i = 0;
      while (i < lines.length) {
        if (!lines[i].startsWith("@@")) {
          i++;
          continue;
        }
        const m = lines[i].match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
        const oldStart = m ? parseInt(m[1], 10) : 1;
        const newStart = m ? parseInt(m[2], 10) : 1;
        const tail = m ? m[3] : "";
        let j = i + 1;
        let hasSelected = false;
        const rawBody: { idx: number; line: string }[] = [];
        while (j < lines.length && !lines[j].startsWith("@@") && !lines[j].startsWith("diff ")) {
          if (selectedLines.has(j)) hasSelected = true;
          rawBody.push({ idx: j, line: lines[j] });
          j++;
        }
        if (hasSelected) {
          let oldCount = 0;
          let newCount = 0;
          const hunkBody: string[] = [];
          for (const item of rawBody) {
            const l = item.line;
            const isAdd = l.startsWith("+") && !l.startsWith("+++");
            const isDel = l.startsWith("-") && !l.startsWith("---");
            const sel = selectedLines.has(item.idx);
            if (isAdd) {
              if (sel) {
                hunkBody.push(l);
                newCount++;
              } else if (reverse) {
                hunkBody.push(" " + l.slice(1));
                oldCount++;
                newCount++;
              }
            } else if (isDel) {
              if (sel) {
                hunkBody.push(l);
                oldCount++;
              } else if (!reverse) {
                hunkBody.push(" " + l.slice(1));
                oldCount++;
                newCount++;
              }
            } else {
              hunkBody.push(l);
              oldCount++;
              newCount++;
            }
          }
          if (hunkBody.length > 0) {
            outHunks.push(
              `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@${tail}\n${hunkBody.join("\n")}`
            );
          }
        }
        i = j;
      }
      if (outHunks.length === 0) return null;
      return [...fileHeader, ...outHunks].join("\n") + "\n";
    },
    [lines, selectedLines, fileHeader]
  );

  const buildHunkPatch = useCallback(
    (hunkStartIdx: number): string => {
      const body: string[] = [lines[hunkStartIdx]];
      for (let j = hunkStartIdx + 1; j < lines.length; j++) {
        if (lines[j].startsWith("@@") || lines[j].startsWith("diff ")) break;
        body.push(lines[j]);
      }
      return [...fileHeader, ...body].join("\n") + "\n";
    },
    [lines, fileHeader]
  );

  const splitRows = useMemo(() => {
    if (!split) return [];
    return parseSplitRows(lines);
  }, [split, lines]);

  const useVirtual = !split && !wrap && lines.length > 300;
  const useSplitVirtual = split && !wrap && splitRows.length > 250;
  const activeVirtual = useVirtual || useSplitVirtual;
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
  const splitStart = useSplitVirtual
    ? Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN)
    : 0;
  const splitEnd = useSplitVirtual
    ? Math.min(splitRows.length, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN)
    : splitRows.length;
  const visibleSplitRows = useMemo(
    () => (useSplitVirtual ? splitRows.slice(splitStart, splitEnd) : splitRows),
    [splitRows, useSplitVirtual, splitStart, splitEnd]
  );

  if (!diff || (!diff.text.trim() && !diff.is_binary)) {
    return (
      <div className="flex h-full items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-500">
        {emptyText}
      </div>
    );
  }
  if (diff.is_binary) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 p-6 text-center">
        <span className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-300">
          Binary file
        </span>
        <span className="text-xs text-zinc-400">
          {diff.text.trim() || "Binary content cannot be displayed as a text diff."}
        </span>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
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
          <div className="flex overflow-hidden rounded border border-zinc-700 text-[10px]">
            <button
              onClick={() => setSplitPersist(false)}
              className={`flex items-center gap-1 px-2 py-0.5 ${
                !split ? "bg-sky-600 text-white" : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"
              }`}
              title="Unified diff"
            >
              <Rows3 size={10} /> Unified
            </button>
            <button
              onClick={() => setSplitPersist(true)}
              className={`flex items-center gap-1 px-2 py-0.5 ${
                split ? "bg-sky-600 text-white" : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"
              }`}
              title="Side-by-side split diff"
            >
              <Columns2 size={10} /> Split
            </button>
          </div>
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

      {/* Line-level selection action bar */}
      {onApplyHunk && hunkMode && selectedLines.size > 0 && (
        <div className="flex shrink-0 items-center justify-between border-b border-sky-500/30 bg-sky-600/10 px-3 py-1 text-[11px]">
          <span className="font-medium text-sky-300">
            {selectedLines.size} line{selectedLines.size === 1 ? "" : "s"} selected
          </span>
          <div className="flex items-center gap-1.5">
            {hunkMode === "working" ? (
              <>
                <button
                  onClick={() => {
                    const p = buildSelectedLinesPatch(false);
                    if (p) onApplyHunk(p, false);
                    setSelectedLines(new Set());
                  }}
                  className="rounded bg-emerald-600 px-2.5 py-0.5 text-[10.5px] font-medium text-white hover:bg-emerald-500"
                >
                  Stage {selectedLines.size} line{selectedLines.size === 1 ? "" : "s"}
                </button>
                <button
                  onClick={() => {
                    const p = buildSelectedLinesPatch(true);
                    if (p) onApplyHunk(p, true);
                    setSelectedLines(new Set());
                  }}
                  className="rounded bg-rose-600/80 px-2.5 py-0.5 text-[10.5px] font-medium text-white hover:bg-rose-500"
                >
                  Discard {selectedLines.size} line{selectedLines.size === 1 ? "" : "s"}
                </button>
              </>
            ) : (
              <button
                onClick={() => {
                  const p = buildSelectedLinesPatch(true);
                  if (p) onApplyHunk(p, true);
                  setSelectedLines(new Set());
                }}
                className="rounded bg-zinc-700 px-2.5 py-0.5 text-[10.5px] font-medium text-white hover:bg-zinc-600"
              >
                Unstage {selectedLines.size} line{selectedLines.size === 1 ? "" : "s"}
              </button>
            )}
            <button
              onClick={() => setSelectedLines(new Set())}
              className="rounded px-1.5 py-0.5 text-[10.5px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            >
              Clear
            </button>
          </div>
        </div>
      )}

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
          if (activeVirtual) setScrollTop(e.currentTarget.scrollTop);
        }}
        style={{ contain: "layout style" }}
        className="min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-auto font-mono text-[11.5px] leading-5"
      >
        {split ? (
          <div className="min-w-full">
            {useSplitVirtual && splitStart > 0 && (
              <div style={{ height: splitStart * ROW_HEIGHT }} />
            )}
            {visibleSplitRows.map((row, offset) => {
              const idx = splitStart + offset;
              if (row.kind === "hunk") {
                return (
                  <div
                    key={idx}
                    style={useSplitVirtual ? { height: ROW_HEIGHT } : undefined}
                    className="border-y border-zinc-800/70 bg-zinc-900 px-3 py-0.5 text-[10.5px] font-medium text-sky-300"
                  >
                    {row.text}
                  </div>
                );
              }
              const leftCls =
                row.leftKind === "del"
                  ? "bg-rose-500/12 text-rose-300"
                  : row.leftKind === "empty"
                  ? "pp-diff-hatch text-zinc-700"
                  : "text-zinc-300";
              const rightCls =
                row.rightKind === "add"
                  ? "bg-emerald-500/12 text-emerald-300"
                  : row.rightKind === "empty"
                  ? "pp-diff-hatch text-zinc-700"
                  : "text-zinc-300";
              return (
                <div
                  key={idx}
                  style={useSplitVirtual ? { height: ROW_HEIGHT } : undefined}
                  className="grid grid-cols-2 border-b border-zinc-900/40"
                >
                  <div className={`flex min-w-0 border-r border-zinc-800/80 ${leftCls}`}>
                    <span className="w-10 shrink-0 select-none border-r border-zinc-800/50 px-1.5 text-right text-[10px] text-zinc-600">
                      {row.leftNum ?? ""}
                    </span>
                    <span
                      className={`min-w-0 flex-1 pl-2 pr-3 ${
                        wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"
                      }`}
                    >
                      {row.leftKind === "del" &&
                      row.rightKind === "add" &&
                      row.leftText !== undefined &&
                      row.rightText !== undefined
                        ? renderWordPair(row.leftText, row.rightText, "del")
                        : row.leftKind === "ctx" && row.leftText
                        ? highlightLine(row.leftText)
                        : row.leftText ?? " "}
                    </span>
                  </div>
                  <div className={`flex min-w-0 ${rightCls}`}>
                    <span className="w-10 shrink-0 select-none border-r border-zinc-800/50 px-1.5 text-right text-[10px] text-zinc-600">
                      {row.rightNum ?? ""}
                    </span>
                    <span
                      className={`min-w-0 flex-1 pl-2 pr-3 ${
                        wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"
                      }`}
                    >
                      {row.leftKind === "del" &&
                      row.rightKind === "add" &&
                      row.leftText !== undefined &&
                      row.rightText !== undefined
                        ? renderWordPair(row.leftText, row.rightText, "add")
                        : row.rightKind === "ctx" && row.rightText
                        ? highlightLine(row.rightText)
                        : row.rightText ?? " "}
                    </span>
                  </div>
                </div>
              );
            })}
            {useSplitVirtual && splitEnd < splitRows.length && (
              <div style={{ height: (splitRows.length - splitEnd) * ROW_HEIGHT }} />
            )}
          </div>
        ) : (
          <>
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
              const isChangedLine =
                (line.startsWith("+") && !line.startsWith("+++")) ||
                (line.startsWith("-") && !line.startsWith("---"));
              const isSelected = selectedLines.has(i);
              return (
                <div
                  key={i}
                  onClick={
                    onApplyHunk && hunkMode && isChangedLine
                      ? () => toggleLineSelect(i)
                      : undefined
                  }
                  className={`flex min-w-0 items-center ${cls} ${
                    onApplyHunk && hunkMode && isChangedLine ? "cursor-pointer" : ""
                  } ${isSelected ? "ring-1 ring-inset ring-sky-500/70" : ""}`}
                  style={useVirtual ? { height: ROW_HEIGHT } : undefined}
                >
                  <span
                    className={`w-11 shrink-0 select-none border-r border-zinc-800/60 px-2 text-right text-[10px] ${
                      isSelected ? "bg-sky-600/40 font-bold text-white" : numCls
                    }`}
                  >
                    {isSelected ? "✓" : i + 1}
                  </span>
                  <span
                    className={`min-w-0 flex-1 pl-3 pr-4 ${
                      wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"
                    }`}
                  >
                    {line.startsWith("+") ||
                    line.startsWith("-") ||
                    line.startsWith("@@") ||
                    line.startsWith("diff ") ||
                    line.startsWith("index ")
                      ? line || " "
                      : highlightLine(line) || " "}
                  </span>
                  {onApplyHunk && line.startsWith("@@") && hunkMode && (
                    <div className="flex shrink-0 items-center gap-1 pr-2 font-sans text-[9.5px]">
                      {hunkMode === "working" ? (
                        <>
                          <button
                            onClick={() => onApplyHunk(buildHunkPatch(i), false)}
                            className="rounded bg-emerald-600/25 px-1.5 py-0.5 text-emerald-300 hover:bg-emerald-600/40"
                          >
                            Stage Hunk
                          </button>
                          <button
                            onClick={() => onApplyHunk(buildHunkPatch(i), true)}
                            className="rounded bg-rose-600/20 px-1.5 py-0.5 text-rose-300 hover:bg-rose-600/35"
                          >
                            Discard
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => onApplyHunk(buildHunkPatch(i), true)}
                          className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-200 hover:bg-zinc-700"
                        >
                          Unstage Hunk
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {useVirtual && endIdx < lines.length && (
              <div style={{ height: (lines.length - endIdx) * ROW_HEIGHT }} />
            )}
          </>
        )}
      </div>
    </div>
  );
};
