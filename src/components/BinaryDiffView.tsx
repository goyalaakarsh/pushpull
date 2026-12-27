import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ExternalLink, FileText, FolderOpen } from "lucide-react";
import type { BinaryDiffData } from "../types";
import { DiffViewer } from "./DiffViewer";

interface Props {
  repoPath: string;
  filePath: string;
  staged: boolean;
}

const fmtBytes = (b: number) => {
  if (b <= 0) return "—";
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${b} B`;
};

const fmtDelta = (before: number, after: number) => {
  if (before === 0 && after > 0) return "Added";
  if (before > 0 && after === 0) return "Deleted";
  const diff = after - before;
  if (diff === 0) return "Same size";
  const sign = diff > 0 ? "+" : "-";
  return `${sign}${fmtBytes(Math.abs(diff))}`;
};

export function BinaryDiffView({ repoPath, filePath, staged }: Props) {
  const [data, setData] = useState<BinaryDiffData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [pdfView, setPdfView] = useState<"split" | "before" | "after">("split");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr(null);
    invoke<BinaryDiffData>("binary_diff", { path: repoPath, filePath, staged })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((e) => {
        if (!cancelled) setErr(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, filePath, staged]);

  const absPath = `${repoPath.replace(/\\+$/, "")}\\${filePath.replace(/\//g, "\\")}`;

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-400">
        Loading preview diff for {filePath}…
      </div>
    );
  }
  if (err || !data) {
    return (
      <div className="flex h-full items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-rose-400">
        {err ?? "Could not load binary diff."}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {/* Header bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <FileText size={13} className="shrink-0 text-sky-400" />
          <span className="truncate font-mono text-zinc-100">{filePath}</span>
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
            {fmtBytes(data.before_bytes)} → {fmtBytes(data.after_bytes)} ({fmtDelta(data.before_bytes, data.after_bytes)})
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {data.kind === "pdf" && (
            <div className="flex rounded border border-zinc-700 bg-zinc-950 p-0.5 text-[10px]">
              {(["split", "before", "after"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setPdfView(m)}
                  className={`rounded px-2 py-0.5 capitalize ${
                    pdfView === m ? "bg-sky-600/30 text-sky-200" : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => invoke("open_external", { target: absPath, kind: "explorer" }).catch(() => {})}
            className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[10px] text-zinc-300 hover:bg-zinc-800"
            title="Show in Explorer"
          >
            <FolderOpen size={11} /> Explorer
          </button>
          <button
            onClick={() => invoke("open_external", { target: absPath, kind: "vscode" }).catch(() => {})}
            className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[10px] text-sky-300 hover:bg-zinc-800"
            title="Open file"
          >
            <ExternalLink size={11} /> Open
          </button>
        </div>
      </div>

      {/* Body */}
      {data.kind === "pdf" ? (
        <div className={`grid min-h-0 flex-1 gap-2 ${pdfView === "split" ? "grid-cols-2" : "grid-cols-1"}`}>
          {(pdfView === "split" || pdfView === "before") && (
            <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-rose-500/30 bg-zinc-950">
              <div className="border-b border-zinc-800 bg-zinc-900/80 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-rose-300">
                Before ({fmtBytes(data.before_bytes)})
              </div>
              {data.before_data_url ? (
                <iframe src={data.before_data_url} className="min-h-0 w-full flex-1 bg-zinc-950" title="PDF Before" />
              ) : (
                <div className="flex flex-1 items-center justify-center text-xs text-zinc-500">
                  {data.before_bytes === 0 ? "New file (no previous version)" : data.note || "Preview unavailable"}
                </div>
              )}
            </div>
          )}
          {(pdfView === "split" || pdfView === "after") && (
            <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-emerald-500/30 bg-zinc-950">
              <div className="border-b border-zinc-800 bg-zinc-900/80 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
                After ({fmtBytes(data.after_bytes)})
              </div>
              {data.after_data_url ? (
                <iframe src={data.after_data_url} className="min-h-0 w-full flex-1 bg-zinc-950" title="PDF After" />
              ) : (
                <div className="flex flex-1 items-center justify-center text-xs text-zinc-500">
                  {data.after_bytes === 0 ? "Deleted file" : data.note || "Preview unavailable"}
                </div>
              )}
            </div>
          )}
        </div>
      ) : data.kind === "office_text" && data.extracted_diff ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <DiffViewer
            diff={data.extracted_diff}
            wrap={true}
            persistKey="pp_office_diff_split"
          />
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-lg border border-zinc-800 bg-zinc-950 p-6 text-center">
          <div className="grid grid-cols-2 gap-4 rounded-xl border border-zinc-800 bg-zinc-900 px-6 py-4 text-xs">
            <div>
              <div className="text-[10px] uppercase text-rose-300">Before</div>
              <div className="mt-1 font-mono text-sm text-zinc-100">{fmtBytes(data.before_bytes)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-emerald-300">After</div>
              <div className="mt-1 font-mono text-sm text-zinc-100">{fmtBytes(data.after_bytes)}</div>
            </div>
          </div>
          <div className="text-xs text-zinc-400">{data.note}</div>
        </div>
      )}
    </div>
  );
}
