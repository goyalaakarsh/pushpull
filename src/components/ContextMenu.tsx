import React, { useEffect } from "react";

export interface MenuItem {
  label: string;
  danger?: boolean;
  divider?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: MenuItem[];
}

interface Props {
  state: ContextMenuState | null;
  onClose: () => void;
}

export const ContextMenu: React.FC<Props> = ({ state, onClose }) => {
  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onClick = () => onClose();
    window.addEventListener("keydown", onKey);
    window.addEventListener("click", onClick);
    window.addEventListener("blur", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("click", onClick);
      window.removeEventListener("blur", onClick);
    };
  }, [state, onClose]);

  if (!state) return null;

  // Keep menu inside viewport
  const left = Math.min(state.x, window.innerWidth - 220);
  const top = Math.min(state.y, window.innerHeight - state.items.length * 30 - 16);

  return (
    <div
      className="fixed z-[90] min-w-[196px] overflow-hidden rounded-lg border border-zinc-700 bg-zinc-900 py-1 text-xs shadow-2xl"
      style={{ left: Math.max(4, left), top: Math.max(4, top) }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {state.items.map((item, idx) =>
        item.divider ? (
          <div key={idx} className="my-1 border-t border-zinc-800" />
        ) : (
          <button
            key={idx}
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onClick?.();
            }}
            className={`flex w-full items-center px-3 py-1.5 text-left transition disabled:opacity-40 ${
              item.danger
                ? "text-rose-300 hover:bg-rose-500/15"
                : "text-zinc-200 hover:bg-sky-600/20 hover:text-white"
            }`}
          >
            {item.label}
          </button>
        )
      )}
    </div>
  );
};
