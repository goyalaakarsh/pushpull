import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Columns2, Image as ImageIcon, SlidersHorizontal } from "lucide-react";

interface Props {
  repoPath: string;
  filePath: string;
  staged: boolean;
}

interface ImageDiffData {
  before_data_url: string | null;
  after_data_url: string | null;
  before_bytes: number;
  after_bytes: number;
}

const fmtBytes = (n: number) =>
  n === 0 ? "0 B" : n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;

export const ImageDiffView: React.FC<Props> = ({ repoPath, filePath, staged }) => {
  const [data, setData] = useState<ImageDiffData | null>(null);
  const [mode, setMode] = useState<"side" | "swipe">("side");
  const [slider, setSlider] = useState(50);

  useEffect(() => {
    let cancelled = false;
    invoke<ImageDiffData>("image_diff", { path: repoPath, filePath, staged })
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, filePath, staged]);

  const canSwipe = Boolean(data?.before_data_url && data?.after_data_url);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
      <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900/70 px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <ImageIcon size={13} className="shrink-0 text-sky-400" />
          <span className="truncate font-mono font-medium text-zinc-200">{filePath}</span>
          {data && (
            <span className="shrink-0 font-mono text-[10px] text-zinc-400">
              {fmtBytes(data.before_bytes)} → {fmtBytes(data.after_bytes)}
            </span>
          )}
        </div>
        <div className="flex shrink-0 overflow-hidden rounded border border-zinc-700 text-[10px]">
          <button
            onClick={() => setMode("side")}
            className={`flex items-center gap-1 px-2 py-0.5 ${
              mode === "side"
                ? "bg-sky-600 text-white"
                : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Columns2 size={10} /> 2-Up
          </button>
          <button
            onClick={() => setMode("swipe")}
            disabled={!canSwipe}
            className={`flex items-center gap-1 px-2 py-0.5 disabled:opacity-40 ${
              mode === "swipe"
                ? "bg-sky-600 text-white"
                : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <SlidersHorizontal size={10} /> Swipe
          </button>
        </div>
      </div>

      {!data ? (
        <div className="flex flex-1 items-center justify-center text-xs text-zinc-500">
          Loading image preview…
        </div>
      ) : mode === "swipe" && canSwipe ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-auto p-4">
          <div className="relative max-h-[60vh] max-w-full overflow-hidden rounded border border-zinc-800 bg-[repeating-conic-gradient(#1a1c1a_0%_25%,#121312_0%_50%)] bg-[length:16px_16px]">
            <img
              src={data.after_data_url!}
              alt="After"
              className="block max-h-[60vh] max-w-full object-contain"
            />
            <div
              className="absolute inset-y-0 left-0 overflow-hidden border-r-2 border-sky-400"
              style={{ width: `${slider}%` }}
            >
              <img
                src={data.before_data_url!}
                alt="Before"
                className="block max-h-[60vh] max-w-none object-contain"
              />
            </div>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={slider}
            onChange={(e) => setSlider(Number(e.target.value))}
            className="w-72 accent-sky-500"
          />
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-2 gap-3 overflow-auto p-4">
          <div className="flex flex-col items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-rose-300">
              Before ({fmtBytes(data.before_bytes)})
            </span>
            {data.before_data_url ? (
              <img
                src={data.before_data_url}
                alt="Before"
                className="max-h-[55vh] max-w-full rounded border border-zinc-800 object-contain"
              />
            ) : (
              <div className="flex flex-1 items-center text-xs text-zinc-500">New image</div>
            )}
          </div>
          <div className="flex flex-col items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
              After ({fmtBytes(data.after_bytes)})
            </span>
            {data.after_data_url ? (
              <img
                src={data.after_data_url}
                alt="After"
                className="max-h-[55vh] max-w-full rounded border border-zinc-800 object-contain"
              />
            ) : (
              <div className="flex flex-1 items-center text-xs text-zinc-500">Deleted image</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
