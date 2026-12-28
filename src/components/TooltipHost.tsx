import React, { useEffect, useRef, useState } from "react";
import { getCurrentZoom } from "../zoom";

interface TooltipState {
  text: string;
  x: number;
  y: number;
  placement: "top" | "bottom";
}

/**
 * Strips native `title` attributes from an element (and its subtree) immediately
 * into `data-pp-title` so the OS/WebView2 native tooltip can NEVER appear.
 */
function neutralizeTitles(root: ParentNode) {
  if (root instanceof HTMLElement && root.hasAttribute("title")) {
    const val = root.getAttribute("title");
    if (val) root.setAttribute("data-pp-title", val);
    root.removeAttribute("title");
  }
  root.querySelectorAll?.("[title]").forEach((node) => {
    if (node instanceof HTMLElement) {
      const val = node.getAttribute("title");
      if (val) node.setAttribute("data-pp-title", val);
      node.removeAttribute("title");
    }
  });
}

/**
 * Global zoom-aware custom tooltip interceptor.
 * Uses a MutationObserver to neutralize 100% of native `title` attributes immediately
 * on render, so ONLY this single PushPull-themed tooltip can ever appear.
 */
export const TooltipHost: React.FC = () => {
  const [tip, setTip] = useState<TooltipState | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);
  const tooltipElRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    // 1. Immediately sweep existing DOM
    neutralizeTitles(document.body);

    // 2. Immediately neutralize any newly added/updated `title` attributes
    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "attributes" && m.target instanceof HTMLElement) {
          neutralizeTitles(m.target);
        } else if (m.type === "childList") {
          m.addedNodes.forEach((n) => {
            if (n instanceof HTMLElement) neutralizeTitles(n);
          });
        }
      }
    });
    mo.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["title"],
    });

    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const hide = () => {
      clearTimer();
      activeElRef.current = null;
      setTip(null);
    };

    const findTarget = (start: EventTarget | null): HTMLElement | null => {
      let node = start instanceof HTMLElement ? start : null;
      while (node && node !== document.body) {
        if (node.hasAttribute("data-tooltip") || node.hasAttribute("data-pp-title")) {
          return node;
        }
        node = node.parentElement;
      }
      return null;
    };

    const showFor = (el: HTMLElement) => {
      const text = (
        el.getAttribute("data-tooltip") ||
        el.getAttribute("data-pp-title") ||
        ""
      ).trim();
      if (!text) return;

      const z = getCurrentZoom() || 1;
      const rect = el.getBoundingClientRect();
      const vw = window.innerWidth / z;
      const vh = window.innerHeight / z;
      const rTop = rect.top / z;
      const rBottom = rect.bottom / z;
      const rCenterX = (rect.left + rect.width / 2) / z;
      const preferBottom = rTop < 56;
      const placement: "top" | "bottom" = preferBottom ? "bottom" : "top";
      const x = Math.min(Math.max(rCenterX, 16), vw - 16);
      const y =
        placement === "bottom"
          ? Math.min(rBottom + 8, vh - 12)
          : Math.max(rTop - 8, 12);

      setTip({ text, x, y, placement });
    };

    const onOver = (e: MouseEvent) => {
      const target = findTarget(e.target);
      if (!target) {
        if (activeElRef.current) hide();
        return;
      }
      if (target === activeElRef.current) return;
      clearTimer();
      activeElRef.current = target;
      timerRef.current = window.setTimeout(() => {
        if (activeElRef.current === target && target.isConnected) {
          showFor(target);
        }
      }, 220);
    };

    const onOut = (e: MouseEvent) => {
      if (!activeElRef.current) return;
      const next = findTarget(e.relatedTarget);
      if (next !== activeElRef.current) {
        hide();
      }
    };

    document.addEventListener("mouseover", onOver, true);
    document.addEventListener("mouseout", onOut, true);
    document.addEventListener("mousedown", hide, true);
    document.addEventListener("scroll", hide, true);
    document.addEventListener("keydown", hide, true);

    return () => {
      mo.disconnect();
      hide();
      document.removeEventListener("mouseover", onOver, true);
      document.removeEventListener("mouseout", onOut, true);
      document.removeEventListener("mousedown", hide, true);
      document.removeEventListener("scroll", hide, true);
      document.removeEventListener("keydown", hide, true);
    };
  }, []);

  // Clamp tooltip horizontally inside viewport after measuring (zoom-aware!)
  useEffect(() => {
    const el = tooltipElRef.current;
    if (!el || !tip) return;
    const z = getCurrentZoom() || 1;
    const rect = el.getBoundingClientRect();
    const rLeft = rect.left / z;
    const rRight = rect.right / z;
    const vw = window.innerWidth / z;
    const pad = 8;
    if (rLeft < pad) {
      el.style.left = `${tip.x + (pad - rLeft)}px`;
    } else if (rRight > vw - pad) {
      el.style.left = `${tip.x - (rRight - (vw - pad))}px`;
    }
  }, [tip]);

  if (!tip) return null;

  return (
    <div
      ref={tooltipElRef}
      role="tooltip"
      style={{
        left: tip.x,
        top: tip.y,
        transform:
          tip.placement === "bottom"
            ? "translate(-50%, 0)"
            : "translate(-50%, -100%)",
      }}
      className="pointer-events-none fixed z-[100] max-w-[320px] whitespace-pre-wrap break-words rounded-md border border-zinc-700 bg-zinc-900/95 px-2.5 py-1.5 text-[11px] font-medium leading-snug text-zinc-100 shadow-xl backdrop-blur-xs"
    >
      {tip.text}
    </div>
  );
};
