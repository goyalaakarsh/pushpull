import React, { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, GitMerge, X } from "lucide-react";

interface Props {
  repoPath: string;
  filePath: string;
  onClose: () => void;
  onResolved: () => Promise<void>;
  notify: (msg: string) => void;
}

interface ConflictFileData {
  path: string;
  content: string;
  ours: string;
  theirs: string;
}

interface ConflictHunk {
  id: number;
  startLine: number;
  endLine: number;
  ours: string;
  theirs: string;
  oursLabel: string;
  theirsLabel: string;
}

function parseConflictHunks(text: string): ConflictHunk[] {
  const lines = text.split("\n");
  const hunks: ConflictHunk[] = [];
  let i = 0;
  let id = 0;
  while (i < lines.length) {
    if (lines[i].startsWith("<<<<<<<")) {
      const startLine = i;
      const oursLabel = lines[i].slice(7).trim() || "Ours";
      i++;
      const oursLines: string[] = [];
      while (i < lines.length && !lines[i].startsWith("=======")) {
        oursLines.push(lines[i]);
        i++;
      }
      if (i >= lines.length) break;
      i++; // skip =======
      const theirsLines: string[] = [];
      while (i < lines.length && !lines[i].startsWith(">>>>>>>")) {
        theirsLines.push(lines[i]);
        i++;
      }
      if (i >= lines.length) break;
      const theirsLabel = lines[i].slice(7).trim() || "Theirs";
      hunks.push({
        id: id++,
        startLine,
        endLine: i,
        ours: oursLines.join("\n"),
        theirs: theirsLines.join("\n"),
        oursLabel,
        theirsLabel,
      });
    }
    i++;
  }
  return hunks;
}

export const ConflictResolverModal: React.FC<Props> = ({
  repoPath,
  filePath,
  onClose,
  onResolved,
  notify,
}) => {
  const [data, setData] = useState<ConflictFileData | null>(null);
  const [resultText, setResultText] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    invoke<ConflictFileData>("read_conflict_file", { path: repoPath, filePath })
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setResultText(d.content);
        setLoading(false);
      })
      .catch((err) => {
        if (!cancelled) {
          notify(`Conflict read failed: ${String(err)}`);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, filePath, notify]);

  const hunks = useMemo(() => parseConflictHunks(resultText), [resultText]);

  const applyChoice = (
    hunk: ConflictHunk,
    choice: "ours" | "theirs" | "both" | "neither"
  ) => {
    const lines = resultText.split("\n");
    const replacement =
      choice === "ours"
        ? hunk.ours
        : choice === "theirs"
        ? hunk.theirs
        : choice === "neither"
        ? ""
        : `${hunk.ours}${hunk.ours && hunk.theirs ? "\n" : ""}${hunk.theirs}`;
    const next =
      choice === "neither"
        ? [...lines.slice(0, hunk.startLine), ...lines.slice(hunk.endLine + 1)].join("\n")
        : [
            ...lines.slice(0, hunk.startLine),
            replacement,
            ...lines.slice(hunk.endLine + 1),
          ].join("\n");
    setResultText(next);
    setActiveIdx(0);
  };

  const applyAll = (choice: "ours" | "theirs") => {
    let text = resultText;
    // Resolve from bottom to top so indices remain valid
    const current = parseConflictHunks(text);
    for (let i = current.length - 1; i >= 0; i--) {
      const h = current[i];
      const lines = text.split("\n");
      const rep = choice === "ours" ? h.ours : h.theirs;
      text = [
        ...lines.slice(0, h.startLine),
        rep,
        ...lines.slice(h.endLine + 1),
      ].join("\n");
    }
    setResultText(text);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const msg = await invoke<string>("save_resolved_conflict", {
        path: repoPath,
        filePath,
        content: resultText,
      });
      notify(msg);
      await onResolved();
      onClose();
    } catch (err) {
      notify(`Save failed: ${String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-zinc-700 bg-zinc-950 shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <GitMerge size={15} className="shrink-0 text-rose-400" />
            <span className="truncate font-mono text-xs font-semibold text-zinc-100">
              {filePath}
            </span>
            <span
              className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                hunks.length === 0
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "bg-rose-500/15 text-rose-300"
              }`}
            >
              {hunks.length === 0
                ? "0 conflicts remaining"
                : `Conflict ${Math.min(activeIdx + 1, hunks.length)} of ${hunks.length}`}
            </span>
            {hunks.length > 1 && (
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setActiveIdx((i) => (i <= 0 ? hunks.length - 1 : i - 1))}
                  className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:bg-zinc-700"
                >
                  Prev
                </button>
                <button
                  onClick={() => setActiveIdx((i) => (i + 1) % hunks.length)}
                  className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300 hover:bg-amber-500/25"
                >
                  Next open
                </button>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {hunks.length > 0 && (
              <>
                <button
                  onClick={() => applyAll("ours")}
                  className="rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-zinc-700"
                >
                  All Ours
                </button>
                <button
                  onClick={() => applyAll("theirs")}
                  className="rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-zinc-700"
                >
                  All Theirs
                </button>
              </>
            )}
            <button
              onClick={handleSave}
              disabled={saving || hunks.length > 0}
              className="flex items-center gap-1 rounded bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-45"
              title={
                hunks.length > 0
                  ? "Resolve all conflict markers before saving"
                  : "Save resolved file and stage it"
              }
            >
              <Check size={12} /> {saving ? "Saving…" : "Save & Mark Resolved"}
            </button>
            <button
              onClick={onClose}
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Body */}
        {loading ? (
          <div className="flex flex-1 items-center justify-center text-xs text-zinc-500">
            Loading conflict versions…
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
            {/* Top: Per-hunk quick actions */}
            {hunks.length > 0 && (
              <div className="flex max-h-44 shrink-0 flex-col gap-1.5 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/50 p-2">
                {hunks.map((h, idx) => (
                  <div
                    key={h.id}
                    onClick={() => setActiveIdx(idx)}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-[11px] transition ${
                      idx === activeIdx
                        ? "border-amber-500/50 bg-amber-500/10"
                        : "border-zinc-800 bg-zinc-950"
                    }`}
                  >
                    <span className="truncate font-mono text-zinc-400">
                      Conflict #{idx + 1} (lines {h.startLine + 1}–{h.endLine + 1}) ·{" "}
                      <span className="text-emerald-300">{h.oursLabel}</span> vs{" "}
                      <span className="text-sky-300">{h.theirsLabel}</span>
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        onClick={(e) => { e.stopPropagation(); applyChoice(h, "ours"); }}
                        className="rounded bg-emerald-600/20 px-2 py-0.5 text-[10px] font-medium text-emerald-300 hover:bg-emerald-600/35"
                      >
                        Take A
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); applyChoice(h, "theirs"); }}
                        className="rounded bg-sky-600/20 px-2 py-0.5 text-[10px] font-medium text-sky-300 hover:bg-sky-600/35"
                      >
                        Take B
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); applyChoice(h, "both"); }}
                        className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] font-medium text-zinc-200 hover:bg-zinc-700"
                      >
                        Both
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); applyChoice(h, "neither"); }}
                        className="rounded bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-300 hover:bg-rose-500/30"
                      >
                        Neither
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 3-Pane View: Ours | Theirs | Result */}
            <div className="grid min-h-0 flex-1 grid-cols-3 gap-2">
              <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/30">
                <div className="shrink-0 border-b border-zinc-800 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-semibold text-emerald-300">
                  Ours (Current Branch)
                </div>
                <pre className="min-h-0 flex-1 overflow-auto p-2.5 font-mono text-[11px] leading-5 text-zinc-300">
                  {data?.ours || "(empty or deleted on current branch)"}
                </pre>
              </div>

              <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/30">
                <div className="shrink-0 border-b border-zinc-800 bg-sky-500/10 px-3 py-1.5 text-[11px] font-semibold text-sky-300">
                  Theirs (Incoming)
                </div>
                <pre className="min-h-0 flex-1 overflow-auto p-2.5 font-mono text-[11px] leading-5 text-zinc-300">
                  {data?.theirs || "(empty or deleted on incoming branch)"}
                </pre>
              </div>

              <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950">
                <div className="shrink-0 border-b border-zinc-800 bg-zinc-900 px-3 py-1.5 text-[11px] font-semibold text-zinc-100">
                  Result (Editable)
                </div>
                <textarea
                  value={resultText}
                  onChange={(e) => setResultText(e.target.value)}
                  spellCheck={false}
                  className="min-h-0 flex-1 resize-none bg-zinc-950 p-2.5 font-mono text-[11px] leading-5 text-zinc-100 outline-none"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
