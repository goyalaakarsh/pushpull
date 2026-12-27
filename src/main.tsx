import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import "./zoom";

// Suppress default WebView2 browser context menu (Back/Refresh/Save as/Print/More tools)
// outside of editable text inputs so the app feels 100% native desktop.
window.addEventListener("contextmenu", (e) => {
  const el = e.target as HTMLElement | null;
  if (!el) return;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable) return;
  e.preventDefault();
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

