import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

interface UseResizablePanelOptions {
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
}

export function useResizablePanel({
  storageKey,
  defaultWidth,
  minWidth,
  maxWidth,
}: UseResizablePanelOptions) {
  const [width, setWidth] = useState<number>(() => {
    try {
      const raw = parseFloat(localStorage.getItem(storageKey) || "");
      if (Number.isFinite(raw)) return Math.min(maxWidth, Math.max(minWidth, raw));
    } catch {
      /* ignore */
    }
    return defaultWidth;
  });

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(`${storageKey}_collapsed`) === "1";
    } catch {
      return false;
    }
  });

  const dragRef = useRef<{ startX: number; startW: number } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, String(Math.round(width)));
    } catch {
      /* ignore */
    }
  }, [storageKey, width]);

  useEffect(() => {
    try {
      localStorage.setItem(`${storageKey}_collapsed`, collapsed ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [storageKey, collapsed]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (collapsed) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = { startX: e.clientX, startW: width };
    },
    [collapsed, width]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const d = dragRef.current;
      if (!d) return;
      const zoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--app-zoom")) || 1;
      const delta = (e.clientX - d.startX) / zoom;
      const next = Math.min(maxWidth, Math.max(minWidth, d.startW + delta));
      setWidth(next);
    },
    [maxWidth, minWidth]
  );

  const onPointerUp = useCallback(() => {
    dragRef.current = null;
  }, []);

  const resetWidth = useCallback(() => {
    setCollapsed(false);
    setWidth(defaultWidth);
  }, [defaultWidth]);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((c) => !c);
  }, []);

  return {
    width,
    collapsed,
    toggleCollapsed,
    resetWidth,
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onDoubleClick: resetWidth,
    },
  };
}

interface ResizeHandleProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  handleProps: {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
    onPointerUp: () => void;
    onDoubleClick: () => void;
  };
  label: string;
}

export function ResizeHandle({
  collapsed,
  onToggleCollapse,
  handleProps,
  label,
}: ResizeHandleProps) {
  return (
    <div
      className={`group relative flex h-full shrink-0 items-center justify-center border-r border-zinc-800 bg-zinc-950/60 select-none ${
        collapsed ? "w-[18px] cursor-pointer hover:bg-zinc-800/80" : "w-[5px] cursor-col-resize hover:bg-sky-500/40"
      } transition-colors`}
      title={collapsed ? `Expand ${label}` : `Drag to resize ${label} · Double-click to reset`}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label}`}
      onClick={collapsed ? onToggleCollapse : undefined}
      {...(collapsed ? {} : handleProps)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleCollapse();
        }}
        aria-label={collapsed ? `Expand ${label}` : `Collapse ${label}`}
        title={collapsed ? `Expand ${label}` : `Collapse ${label}`}
        className={`z-10 flex h-8 w-4 items-center justify-center rounded-sm border border-zinc-700/80 bg-zinc-900 text-zinc-400 transition hover:border-sky-500/60 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500 ${
          collapsed ? "opacity-100" : "opacity-0 group-hover:opacity-100"
        }`}
      >
        {collapsed ? <ChevronRight size={10} /> : <ChevronLeft size={10} />}
      </button>
    </div>
  );
}
