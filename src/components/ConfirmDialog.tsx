import React, { useEffect } from "react";
import { AlertTriangle, X } from "lucide-react";
import type { ConfirmState } from "../types";

interface Props {
  state: ConfirmState | null;
  onClose: () => void;
}

export const ConfirmDialog: React.FC<Props> = ({ state, onClose }) => {
  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state, onClose]);

  if (!state) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-zinc-700 bg-zinc-900 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            {state.danger && (
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-400">
                <AlertTriangle size={15} />
              </div>
            )}
            <h3 className="text-sm font-semibold text-zinc-100">{state.title}</h3>
          </div>
          <button
            onClick={onClose}
            className="text-zinc-500 hover:text-zinc-200"
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>
        <p className="mb-5 whitespace-pre-wrap text-xs leading-5 text-zinc-400">
          {state.description}
        </p>
        <div className="flex justify-end gap-2 text-xs">
          <button
            onClick={onClose}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-1.5 font-medium text-zinc-300 hover:bg-zinc-800"
          >
            Cancel
          </button>
          <button
            onClick={async () => {
              const fn = state.onConfirm;
              onClose();
              await fn();
            }}
            className={`rounded-lg px-3.5 py-1.5 font-medium text-white ${
              state.danger
                ? "bg-rose-600 hover:bg-rose-500"
                : "bg-sky-600 hover:bg-sky-500"
            }`}
          >
            {state.confirmLabel ?? "Confirm"}
          </button>
        </div>
      </div>
    </div>
  );
};
