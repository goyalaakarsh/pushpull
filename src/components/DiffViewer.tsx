import React from "react";

export const DiffViewer: React.FC<{ diff: string }> = ({ diff }) => {
  if (!diff.trim()) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-zinc-500">
        No diff output to display.
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto rounded-lg border border-zinc-800 bg-zinc-950 font-mono text-[11.5px] leading-5">
      {diff.split("\n").map((line, i) => {
        let cls = "text-zinc-300";
        if (line.startsWith("+") && !line.startsWith("+++")) {
          cls = "bg-emerald-500/12 text-emerald-300";
        } else if (line.startsWith("-") && !line.startsWith("---")) {
          cls = "bg-rose-500/12 text-rose-300";
        } else if (line.startsWith("@@")) {
          cls = "bg-sky-500/10 text-sky-300";
        } else if (
          line.startsWith("diff ") ||
          line.startsWith("index ") ||
          line.startsWith("---") ||
          line.startsWith("+++")
        ) {
          cls = "text-zinc-500 font-semibold";
        }
        return (
          <div key={i} className={`whitespace-pre px-3 ${cls}`}>
            {line || " "}
          </div>
        );
      })}
    </div>
  );
};

