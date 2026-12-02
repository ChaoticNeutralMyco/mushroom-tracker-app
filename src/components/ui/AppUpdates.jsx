// src/components/ui/AppUpdates.jsx
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { APP_VERSION } from "../../lib/whatsNew.js";
import { ANDROID_RELEASE_API, androidReleaseUpdate, webReleaseUpdate, automaticUpdatesEnabled, AUTO_UPDATE_KEY, DOWNLOAD_CENTER_URL } from "../../lib/appUpdates.js";

const NativeUpdater = registerPlugin("MycoUpdater");
const UpdateContext = createContext(null);
const CHECK_INTERVAL = 6 * 60 * 60 * 1000;
const platform = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android" ? "android" : window.__TAURI__?.core?.invoke ? "desktop" : "web";
const invoke = (command, args) => window.__TAURI__.core.invoke(command, args);
async function desktopCheck() {
  let timer;
  try { return await Promise.race([invoke("myco_check_update"), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Update service timed out. Try again from Settings.")), 15000); })]); }
  finally { clearTimeout(timer); }
}
const errorText = error => typeof error === "string" ? error : error?.message || "Update could not be completed.";
function readAuto() { try { return automaticUpdatesEnabled(window.localStorage); } catch { return true; } }
async function getJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, { cache: "no-store", credentials: "omit", signal: controller.signal });
    if (!response.ok) throw new Error(`Update service returned HTTP ${response.status}.`);
    return await response.json();
  } finally { clearTimeout(timer); }
}
export function DownloadCenterLink() {
  const [error, setError] = useState("");
  const open = async () => {
    try { if (platform === "desktop") await invoke("myco_open_downloads"); else await NativeUpdater.openDownloadCenter(); }
    catch { setError(`Open ${DOWNLOAD_CENTER_URL} in your browser.`); }
  };
  return platform === "web" ? <a className="underline" href="/downloads">Official download center</a> : <span><button type="button" className="underline" onClick={open}>Official download center</button>{error && <span role="status" className="block break-all text-xs">{error}</span>}</span>;
}
export function AppUpdateProvider({ children }) {
  const [auto, setAuto] = useState(readAuto);
  const autoRef = useRef(auto);
  const [status, setStatus] = useState("idle");
  const [update, setUpdate] = useState(null);
  const [message, setMessage] = useState("");
  const [dismissed, setDismissed] = useState("");
  const [readyVersion, setReadyVersion] = useState("");
  const [startup, setStartup] = useState(!import.meta.env.DEV && platform === "desktop" && auto);
  const busy = useRef(false);
  const startupStarted = useRef(false);
  const lastCheck = useRef(0);
  const knownVersion = useRef("");
  const check = useCallback(async (atStartup = false) => {
    if (busy.current) return;
    if (import.meta.env.DEV) { setStatus("disabled"); setMessage("Update checks are disabled in development builds."); return; }
    busy.current = true; lastCheck.current = Date.now();
    setStatus("checking"); setMessage("");
    try {
      let result;
      if (platform === "desktop") result = await desktopCheck();
      else if (platform === "android") {
        const native = await NativeUpdater.getUpdateState();
        autoRef.current = native.automatic; setAuto(native.automatic); setReadyVersion(native.readyVersion || "");
        result = androidReleaseUpdate(await getJson(ANDROID_RELEASE_API), APP_VERSION);
        if (result && autoRef.current && native.readyVersion !== result.version) await NativeUpdater.queueUpdate({ manual: false });
      } else result = webReleaseUpdate(await getJson(`/app-version.json?t=${Date.now()}`), APP_VERSION);
      knownVersion.current = result?.version || "";
      setUpdate(result || null);
      if (result && platform === "desktop" && atStartup && autoRef.current) {
        setStatus("installing");
        await invoke("myco_install_update", { expectedVersion: result.version });
        setMessage("Windows installer started. Follow any system prompts.");
      }
      setStatus(result ? "available" : "current");
    } catch (error) { setStatus("error"); setMessage(errorText(error)); }
    finally { busy.current = false; setStartup(false); }
  }, []);
  useEffect(() => {
    if (import.meta.env.DEV) return;
    // StrictMode may re-run effects; only one launch-time install is allowed.
    const timer = setTimeout(() => {
      if (startupStarted.current) return;
      startupStarted.current = true;
      check(platform === "desktop" && autoRef.current);
    }, startup ? 0 : 1500);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (platform === "android") NativeUpdater.getUpdateState().then(s => {
        setReadyVersion(s.readyVersion || "");
        if (s.availableVersion && s.availableVersion !== knownVersion.current && Date.now() - lastCheck.current > 60000) check();
      }).catch(() => {});
      if (Date.now() - lastCheck.current >= CHECK_INTERVAL) check();
    };
    const interval = setInterval(onVisible, 60000);
    document.addEventListener("visibilitychange", onVisible); window.addEventListener("online", onVisible);
    return () => { clearTimeout(timer); clearInterval(interval); document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("online", onVisible); };
  }, [check, startup]);
  useEffect(() => {
    if (platform !== "android" || import.meta.env.DEV || !update) return;
    const timer = setInterval(() => NativeUpdater.getUpdateState().then(s => {
      setReadyVersion(s.readyVersion || "");
      if (s.lastError) setMessage(s.lastError);
    }).catch(() => {}), 5000);
    return () => clearInterval(timer);
  }, [update]);
  const changeAuto = async enabled => {
    try {
      if (platform === "android") await NativeUpdater.setAutomatic({ enabled });
      else localStorage.setItem(AUTO_UPDATE_KEY, enabled ? "on" : "off");
      autoRef.current = enabled; setAuto(enabled);
      if (enabled && platform === "android" && update) await NativeUpdater.queueUpdate({ manual: false });
    } catch (error) { setMessage(errorText(error)); }
  };
  const install = useCallback(async () => {
    if (!update || busy.current) return;
    if (!window.confirm(platform === "android" && readyVersion !== update.version ? "Download this update now? Mobile data may be used." : "Save any unfinished work before updating. Continue?")) return;
    busy.current = true; setStatus("installing"); setMessage("");
    try {
      if (platform === "web") { window.location.reload(); return; }
      if (platform === "android") {
        if (readyVersion === update.version) {
          const result = await NativeUpdater.installReady({ version: update.version });
          setMessage(result.permissionRequired ? "Allow installation from Myco Tracker in Android settings, then tap Install update again." : "Confirm Update in the Android installer. Do not uninstall the existing app.");
        } else { await NativeUpdater.queueUpdate({ manual: true }); setMessage("Download requested. Install update will appear when verification completes."); }
      } else { await invoke("myco_install_update", { expectedVersion: update.version }); setMessage("Follow any Windows installer prompts."); }
      setStatus("available");
    } catch (error) { setStatus("error"); setMessage(errorText(error)); }
    finally { busy.current = false; }
  }, [update, readyVersion]);
  const enableNotifications = async () => { try { const r = await NativeUpdater.enableNotifications(); setMessage(r.granted ? "Android update notifications enabled." : "Notifications are blocked in Android settings. In-app update notices remain enabled."); } catch(e) { setMessage(errorText(e)); } };
  const action = platform === "web" ? "Refresh to update" : platform === "android" ? readyVersion === update?.version && update ? "Install update" : "Download update now" : "Download and install";
  return <UpdateContext.Provider value={{ status, update, message, check, install, action, auto, changeAuto, enableNotifications, readyVersion }}>
    {startup ? <main className="min-h-screen grid place-items-center bg-zinc-950 text-white p-6"><div role="status" className="text-center space-y-3"><h1 className="text-xl font-semibold">Myco Tracker</h1><p>{status === "installing" ? "Downloading and verifying a signed update…" : "Checking for updates before opening…"}</p></div></main> : children}
    {!startup && status === "available" && update && dismissed !== update.version && <aside role="status" className="fixed bottom-4 left-4 right-4 z-40 mx-auto max-w-md rounded-xl border border-zinc-600 bg-zinc-900 p-3 text-white shadow-xl">
      <div className="flex flex-wrap items-center gap-2"><strong className="flex-1 text-sm">Myco Tracker {update.version} available</strong><button type="button" className="rounded-lg bg-white px-3 py-2 text-sm font-semibold text-zinc-900" onClick={install}>{action}</button><button type="button" className="rounded-lg border border-zinc-500 px-3 py-2 text-sm" onClick={() => setDismissed(update.version)}>Later</button></div>
      <p className="mt-1 text-xs text-zinc-300">{platform === "desktop" && auto ? "Installs automatically next launch, or update now after saving." : platform === "android" && auto ? "Downloads automatically on unmetered networks. Android confirms installation." : "Save your work before updating."}</p>
    </aside>}
  </UpdateContext.Provider>;
}
export function AppUpdatesPanel() {
  const state = useContext(UpdateContext);
  const { status, update, message, check, install, action, auto, changeAuto, enableNotifications, readyVersion } = state || { status: "idle" };
  const working = status === "checking" || status === "installing";
  return <section className="space-y-3" aria-label="Application updates">
    <h2 className="text-lg font-medium">Application &amp; Updates</h2>
    <p className="text-sm text-slate-500 dark:text-slate-400">Installed version: <strong>{APP_VERSION}</strong> · Stable release channel</p>
    {platform !== "web" && <label className="flex items-center justify-between gap-4 rounded-lg border p-3"><span><strong>Automatic updates</strong><span className="block text-sm">{platform === "desktop" ? "Install signed updates on the next launch, before editing starts." : "Automatically download on unmetered connections; Android asks you to install."}</span></span><input type="checkbox" checked={!!auto} disabled={!state || working} onChange={e=>changeAuto(e.target.checked)} className="h-5 w-5" /></label>}
    <p className="text-sm">Update alerts remain enabled. {platform === "web" ? "Fresh page loads receive the latest web deployment. Refresh after saving work." : "Checks at launch and approximately every six hours; Android background timing is managed by the OS."}</p>
    <div className="flex flex-wrap items-center gap-2"><button type="button" className="btn" onClick={()=>check()} disabled={!state || working}>{status === "checking" ? "Checking…" : "Check for Updates"}</button>{update && <button type="button" className="btn" onClick={install} disabled={working}>{status === "installing" ? "Preparing update…" : action}</button>}{platform === "android" && <button type="button" className="btn" onClick={enableNotifications}>Enable system update notifications</button>}</div>
    {status === "current" && <p role="status" className="text-sm">You’re on the latest published version.</p>}
    {update && <div className="rounded-lg border p-3 text-sm"><strong>Version {update.version} available</strong>{readyVersion === update.version && <p>Verified APK ready to install.</p>}{update.notes && <p className="mt-2 whitespace-pre-wrap break-words">{update.notes}</p>}</div>}
    {message && <p role={status === "error" ? "alert" : "status"} className="text-sm break-words">{message}</p>}
    <DownloadCenterLink />
  </section>;
}
