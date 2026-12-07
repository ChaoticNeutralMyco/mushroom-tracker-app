// src/components/ui/SandboxIssueReporter.jsx
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { APP_VERSION } from "../../lib/whatsNew.js";
import { MAX_SCREENSHOTS, optimizeScreenshot, validateIssueZip, writeIssueZip } from "../../lib/issueScreenshot.mjs";

const endpoint = "http://127.0.0.1:5181/issues";
const token = import.meta.env.VITE_MYCO_ISSUE_TOKEN;
const initial = { title: "", description: "", expected: "", steps: "", severity: "Normal" };
export const issueReporterEnabled = import.meta.env.DEV
  && import.meta.env.VITE_MYCO_SANDBOX === "true"
  && import.meta.env.VITE_USE_FIREBASE_EMULATORS === "true"
  && import.meta.env.VITE_USE_AUTH_EMULATOR === "true"
  && typeof token === "string" && token.length > 20
  && typeof window !== "undefined" && window.location.origin === "http://127.0.0.1:5180";

async function request(method, body, suffix = "") {
  const response = await fetch(endpoint + suffix, {
    method, headers: { "X-Myco-Issue-Token": token, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Issue log unavailable.");
  return data;
}

export default function SandboxIssueReporter({ screen, pathname, scannerOpen }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(initial);
  const [issues, setIssues] = useState([]);
  const [screenshots, setScreenshots] = useState([]);
  const [pendingExport, setPendingExport] = useState(null);
  const [processing, setProcessing] = useState(false);
  const [context, setContext] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const dialogRef = useRef(null);
  const launchRef = useRef(null);
  const inFlight = useRef(false);
  const refreshSequence = useRef(0);
  const fileRef = useRef(null);
  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    try { const report = await request("GET"); if (sequence === refreshSequence.current) setIssues(report.issues); return report; }
    catch { setError("Could not read the local issue log. Your draft remains available. Retry or restart the sandbox launcher."); return null; }
  }, []);

  function show() {
    const dialogs = [...document.querySelectorAll('[role="dialog"][aria-label]')];
    const currentDialog = dialogs.at(-1)?.getAttribute("aria-label");
    setContext({
      screen: scannerOpen ? "scanner" : [pathname === "/" ? screen : pathname.split("/")[1], currentDialog].filter(Boolean).join(" / "),
      route: pathname === "/" ? "/" : `/${pathname.split("/")[1]}/:id`,
      appVersion: APP_VERSION, browser: navigator.userAgent,
      viewport: `${window.innerWidth} × ${window.innerHeight}`,
      appearance: Array.from(document.documentElement.classList).filter(x => /^(dark|theme-|bg-|font-scale-)/.test(x)).join(" "),
    });
    setNotice(""); setError(""); setOpen(true);
  }
  useEffect(() => {
    if (!open) return;
    refresh();
    dialogRef.current?.querySelector("input")?.focus();
    return () => launchRef.current?.focus();
  }, [open, refresh]);
  useEffect(() => {
    if (!open) return;
    // Capture before underlying dialogs (including scanner) receive Escape.
    const keydown = e => {
      if (e.key === "Escape") {
        e.preventDefault(); e.stopImmediatePropagation();
        if (!inFlight.current) setOpen(false);
      }
      if (e.key === "Tab") {
        const items = [...(dialogRef.current?.querySelectorAll("button, input, textarea, select, [tabindex='0']") || [])].filter(el => !el.disabled && el.getClientRects().length);
        const first = items[0], last = items.at(-1);
        if (!first) return;
        if (!dialogRef.current.contains(document.activeElement) || (e.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          e.preventDefault(); e.stopImmediatePropagation(); (e.shiftKey ? last : first).focus();
        }
      }
    };
    document.addEventListener("keydown", keydown, true);
    return () => document.removeEventListener("keydown", keydown, true);
  }, [open]);

  async function attach(files) {
    if (inFlight.current || !files.length) return;
    const count = MAX_SCREENSHOTS - screenshots.length;
    if (count <= 0) { setError("Maximum four screenshots per issue. Remove one to add another."); return; }
    inFlight.current = true; setProcessing(true); setError(""); setNotice("");
    const added = [];
    const failures = [];
    try {
      for (const file of files.slice(0, count)) {
        try { added.push(await optimizeScreenshot(file)); }
        catch (err) { failures.push(err.message || "Could not process screenshot."); }
      }
      setScreenshots(old => [...old, ...added].slice(0, MAX_SCREENSHOTS));
      if (files.length > count) failures.push("Only four screenshots can be attached per issue.");
      if (failures.length) setError(failures.join(" "));
    } finally { setProcessing(false); inFlight.current = false; }
  }
  function pasteScreenshot(e) {
    let files = Array.from(e.clipboardData?.items || [])
      .filter(item => item.kind === "file" && item.type.startsWith("image/"))
      .map(item => item.getAsFile()).filter(Boolean);
    if (!files.length) files = Array.from(e.clipboardData?.files || []).filter(file => file.type.startsWith("image/"));
    if (!files.length) return; // Ordinary text paste still works in all fields.
    e.preventDefault();
    attach(files);
  }
  async function save(e) {
    e.preventDefault();
    if (inFlight.current || !form.title.trim() || !form.description.trim()) return;
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const { issue } = await request("POST", { ...form, context, screenshots });
      ++refreshSequence.current;
      setIssues(old => [...old.filter(x => x.id !== issue.id), issue]);
      setForm(initial); setScreenshots([]); setNotice("Issue and screenshots saved to the local sandbox log."); await refresh();
    } catch { setError("Issue could not be confirmed saved. Your draft and screenshots are intact. Check the log before retrying."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function clearExport(snapshot) {
    const result = await request("POST", { exportId: snapshot.id, saved: true }, "/export/clear");
    setPendingExport(null);
    if (!result.remaining) { ++refreshSequence.current; setIssues([]); }
    await refresh();
    setNotice(`Export saved. ${result.cleared} issues and their screenshots cleared. ${result.remaining ? `${result.remaining} newer issues remain.` : "The log is ready for new issues."} Upload the ZIP to ChatGPT.`);
  }
  async function exportReport() {
    if (inFlight.current || !issues.length || pendingExport) return;
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    const filename = `MycoTracker-IssueReport-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`;
    let handle = null;
    let snapshot = null;
    try {
      // Must invoke the picker directly from the user's click, before any network await.
      if (typeof window.showSaveFilePicker === "function") {
        try {
          handle = await window.showSaveFilePicker({
            suggestedName: filename,
            types: [{ description: "Myco Tracker issue report", accept: { "application/zip": [".zip"] } }],
          });
        } catch (err) {
          if (err.name === "AbortError") { setNotice("Export cancelled. All saved issues and screenshots were kept."); return; }
          if (err.name !== "SecurityError" && err.name !== "NotSupportedError") throw err;
        }
      }
      const response = await fetch(endpoint + "/export", {
        headers: { "X-Myco-Issue-Token": token }, cache: "no-store",
        signal: AbortSignal.timeout(120000),
      });
      if (!response.ok) throw new Error((await response.json()).error || "Could not prepare report.");
      const id = response.headers.get("X-Myco-Export-Id");
      const count = Number(response.headers.get("X-Myco-Issue-Count"));
      const blob = await response.blob();
      if (!id || !Number.isInteger(count) || count < 1) throw new Error("Incomplete report response.");
      await validateIssueZip(blob);
      snapshot = { id, count, filename: handle?.name || filename, verifiedSaved: false };
      if (handle) {
        await writeIssueZip(handle, blob);
        // File was successfully committed before asking the server to remove the snapshot.
        snapshot.verifiedSaved = true;
        setPendingExport(snapshot);
        await clearExport(snapshot);
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = filename;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        setPendingExport(snapshot);
        setNotice("Download started. Confirm the ZIP finished downloading to clear the exported issues and screenshots.");
      }
    } catch (err) {
      setError(snapshot?.verifiedSaved
        ? "The ZIP was saved, but clearing could not be confirmed. Retry clearing below."
        : `Export was not confirmed saved. Your issues and screenshots were kept. ${err.message || ""}`);
    } finally { inFlight.current = false; setBusy(false); }
  }
  async function confirmClear() {
    if (inFlight.current || !pendingExport) return;
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    try { await clearExport(pendingExport); }
    catch (err) { setError(`Could not confirm clearing. ${err.message || "Export the report again if required."}`); }
    finally { inFlight.current = false; setBusy(false); }
  }
  if (!issueReporterEnabled) return null;
  const locked = busy || processing;
  const field = (key, label, maxLength, multiline = false, required = false) => (
    <label className="block space-y-1 text-sm">
      <span className="font-medium">{label}</span>
      {React.createElement(multiline ? "textarea" : "input", {
        value: form[key], maxLength, required, disabled: locked, ...(multiline ? { rows: 3 } : {}),
        onChange: e => setForm(prev => ({ ...prev, [key]: e.target.value })),
        className: "w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2",
      })}
    </label>
  );
  return createPortal(<>
    <button ref={launchRef} className="btn btn-accent fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 z-[110] shadow-lg" onClick={show} style={open ? { display: "none" } : undefined} type="button">Log issue</button>
    {open && <div className="fixed inset-0 z-[250] overflow-auto bg-black/70 p-3 sm:p-6">
      <section role="dialog" aria-modal="true" aria-label="Sandbox issue log" ref={dialogRef} onPaste={pasteScreenshot} className="cnm-dialog mx-auto max-w-xl rounded-2xl border border-zinc-300 dark:border-zinc-700 p-4 sm:p-6 space-y-4 text-zinc-900 dark:text-zinc-100">
        <div className="flex items-center justify-between gap-2">
          <div><h2 className="text-lg font-semibold">Sandbox issue log</h2><p className="text-xs text-zinc-500 dark:text-zinc-400">Local only · {issues.length} saved</p></div>
          <button type="button" className="btn" disabled={locked} onClick={() => setOpen(false)}>Close</button>
        </div>
        <p className="text-sm">Report what happened. The current screen, app version and browser are included automatically. Paste screenshots directly into the form or choose image files. Images are resized and compressed locally; nothing is uploaded automatically.</p>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">Screen: {context?.screen || "Unknown"} · Avoid entering passwords or private information.</p>
        <form onSubmit={save} className="space-y-3">
          {field("title", "Issue title", 160, false, true)}
          <label className="block text-sm space-y-1"><span className="font-medium">Severity</span>
            <select disabled={locked} value={form.severity} onChange={e => setForm(prev => ({ ...prev, severity: e.target.value }))} className="w-full rounded-lg border p-2 bg-white dark:bg-zinc-900">
              {["Blocker", "High", "Normal", "Minor"].map(v => <option key={v}>{v}</option>)}
            </select>
          </label>
          {field("description", "What happened?", 6000, true, true)}
          {field("expected", "What should have happened? (optional)", 3000, true)}
          {field("steps", "Steps to reproduce (optional)", 4000, true)}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium">Screenshots (optional) · {screenshots.length}/{MAX_SCREENSHOTS}</h3>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">{Math.ceil(screenshots.reduce((sum, image) => sum + image.bytes, 0) / 1024)} KB</span>
            </div>
            <div tabIndex={0} aria-label="Paste screenshots here" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); attach(Array.from(e.dataTransfer.files)); }}
              className="rounded-lg border border-dashed border-zinc-400 dark:border-zinc-600 p-3 text-sm space-y-2 focus-visible:outline focus-visible:outline-2">
              <p>Copy a screenshot and press <kbd className="font-semibold">Ctrl+V</kbd> anywhere in this dialog, or drop an image here.</p>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/bmp,image/gif" multiple className="hidden" onChange={e => { const files = Array.from(e.target.files || []); e.target.value = ""; attach(files); }} />
              <button type="button" className="btn" disabled={locked || screenshots.length >= MAX_SCREENSHOTS} onClick={() => fileRef.current?.click()}>Choose images</button>
              {processing && <p role="status">Optimizing screenshot…</p>}
            </div>
            {screenshots.length > 0 && <div className="grid grid-cols-2 gap-2">
              {screenshots.map((image, i) => <div key={i} className="rounded-lg border border-zinc-300 dark:border-zinc-700 p-2 space-y-1">
                <img src={image.dataUrl} alt={`Screenshot ${i + 1}`} className="w-full h-24 object-contain rounded-md bg-zinc-100 dark:bg-zinc-800" />
                <p className="text-xs">{image.width} × {image.height} · {Math.ceil(image.bytes / 1024)} KB</p>
                <button type="button" className="btn" disabled={locked} onClick={() => setScreenshots(old => old.filter((_, index) => index !== i))}>Remove</button>
              </div>)}
            </div>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn btn-accent" disabled={locked || !form.title.trim() || !form.description.trim()}>Save issue</button>
            <button type="button" className="btn" disabled={locked || !issues.length || Boolean(pendingExport)} onClick={exportReport}>Export &amp; clear (ZIP)</button>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Export includes saved issues and screenshots. Save the current draft first if you want it included. Exported entries are cleared only after the ZIP is saved.</p>
        </form>
        {pendingExport && <div className="rounded-lg border border-amber-500/50 p-3 space-y-2 text-sm">
          <p className="font-medium">{pendingExport.filename}</p>
          <p>{pendingExport.verifiedSaved ? "The ZIP was saved. Retry clearing the exported entries." : "Once the ZIP is downloaded, confirm that you have the file. This clears only the exported entries and screenshots."}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-accent" disabled={locked} onClick={confirmClear}>{pendingExport.verifiedSaved ? "Retry clear" : "ZIP saved — clear exported issues"}</button>
            <button type="button" className="btn" disabled={locked} onClick={() => { setPendingExport(null); setNotice("No further clearing requested. Refreshing the current log."); refresh(); }}>Keep log</button>
          </div>
        </div>}
        {notice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
        <div className="border-t border-zinc-300 dark:border-zinc-700 pt-3 space-y-2">
          <h3 className="font-semibold">Saved issues</h3>
          {!issues.length && <p className="text-sm text-zinc-500">No saved issues.</p>}
          {[...issues].reverse().slice(0, 30).map(issue => <details key={issue.id} className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium break-words">{issue.severity} · {issue.title}</summary>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">{new Date(issue.createdAt).toLocaleString()} · {issue.context?.screen}</p>
            <p className="whitespace-pre-wrap break-words mt-2">{issue.description}</p>
            {issue.screenshots?.length > 0 && <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-2">{issue.screenshots.length} screenshot{issue.screenshots.length === 1 ? "" : "s"} attached · {Math.ceil(issue.screenshots.reduce((sum, image) => sum + image.bytes, 0) / 1024)} KB</p>}
            {issue.expected && <p className="whitespace-pre-wrap break-words mt-2">Expected: {issue.expected}</p>}
            {issue.steps && <p className="whitespace-pre-wrap break-words mt-2">Steps: {issue.steps}</p>}
          </details>)}
          {issues.length > 30 && <p className="text-xs">Showing latest 30; export includes all {issues.length} issues.</p>}
        </div>
      </section>
    </div>}
  </>, document.body);
}
