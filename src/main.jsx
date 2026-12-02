// src/main.jsx
import React from "react";
import ReactDOM from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import Downloads from "./pages/Downloads.jsx";
import "./index.css";

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Missing <div id='root'> in index.html");
const root = ReactDOM.createRoot(rootEl);
const publicDownloads = !Capacitor.isNativePlatform() && !window.__TAURI__?.core?.invoke && /^\/downloads\/?$/.test(window.location.pathname);
if (publicDownloads) root.render(<React.StrictMode><Downloads /></React.StrictMode>);
else import("./AppRoot.jsx").then(({ default: AppRoot }) => root.render(<AppRoot />)).catch(error => {
  console.error("Myco Tracker failed to start", error);
  root.render(<main className="p-6"><p role="alert">Myco Tracker could not start. Check your connection and reopen the application.</p><button type="button" className="btn" onClick={()=>window.location.reload()}>Retry</button></main>);
});
