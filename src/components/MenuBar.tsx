import React, { useEffect, useRef, useState } from "react";
import { GitBranch } from "lucide-react";

export interface MenuEntry {
  label?: string;
  shortcut?: string;
  divider?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}

export interface MenuGroup {
  label: string;
  items: MenuEntry[];
}

interface Props {
  groups: MenuGroup[];
}

export const MenuBar: React.FC<Props> = ({ groups }) => {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (openIdx === null) return;
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenIdx(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenIdx(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openIdx]);

  return (
    <div
      ref={barRef}
      role="menubar"
      aria-label="Application menu bar"
      className="relative z-40 flex h-[24px] shrink-0 items-center gap-0.5 border-b border-zinc-800/80 bg-zinc-950 px-2 text-[11px] text-zinc-300 select-none"
    >
      <GitBranch size={12} className="mr-1.5 shrink-0 text-sky-400" aria-hidden="true" />
      {groups.map((g, idx) => {
        const isOpen = openIdx === idx;
        return (
          <div key={g.label} className="relative">
            <button
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={isOpen}
              onClick={() => setOpenIdx(isOpen ? null : idx)}
              onMouseEnter={() => {
                if (openIdx !== null) setOpenIdx(idx);
              }}
              className={`rounded px-2 py-0.5 transition ${
                isOpen
                  ? "bg-zinc-800 text-white"
                  : "text-zinc-300 hover:bg-zinc-800/70 hover:text-white"
              }`}
            >
              {g.label}
            </button>
            {isOpen && (
              <div
                role="menu"
                className="absolute left-0 top-full z-[90] mt-0.5 min-w-[220px] overflow-hidden rounded-lg border border-zinc-700 bg-zinc-900 py-1 shadow-2xl"
              >
                {g.items.map((item, i) =>
                  item.divider ? (
                    <div key={`div-${i}`} className="my-1 border-t border-zinc-800" />
                  ) : (
                    <button
                      key={`${item.label}-${i}`}
                      role="menuitem"
                      disabled={item.disabled}
                      onClick={() => {
                        setOpenIdx(null);
                        item.onClick?.();
                      }}
                      className="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left text-[11.5px] text-zinc-200 transition hover:bg-sky-600/20 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent"
                    >
                      <span>{item.label}</span>
                      {item.shortcut && (
                        <kbd className="font-mono text-[9.5px] text-zinc-500">
                          {item.shortcut}
                        </kbd>
                      )}
                    </button>
                  )
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
