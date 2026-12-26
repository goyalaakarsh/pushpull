import React from "react";

interface Props {
  diff: string;
  wrap?: boolean;
}

export const DiffViewer: React.FC<Props> = ({ diff, wrap = true }) => {
  if (!diff.trim()) {
    return (
      <div className="flex h-full items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-500">
        No diff output to display.
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto rounded-lg border border-zinc-800 bg-zinc-950 font-mono text-[11.5px] leading-5">
      {diff.split("\n").map((line, i) => {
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
          <div key={i} className={`flex ${cls}`}>
            <span
              className={`w-10 shrink-0 select-none border-r border-zinc-800/60 px-2 text-right text-[10px] ${numCls}`}
            >
              {i + 1}
            </span>
            <span
              className={`min-w-0 flex-1 px-3 ${
                wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"
              }`}
            >
              {line || " "}
            </span>
          </div>
        );
      })}
    </div>
  );
};
