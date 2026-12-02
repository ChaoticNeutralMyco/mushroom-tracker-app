// src/pages/Downloads.jsx
import React, { useEffect, useState } from "react";
import { ANDROID_RELEASE_API, RELEASE_REPO, stableDownloads } from "../lib/appUpdates.js";

export default function Downloads() {
  const [release, setRelease] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    setError(""); setRelease(null);
    fetch(ANDROID_RELEASE_API, { signal: controller.signal, credentials: "omit", cache: "no-store" })
      .then(r => { if (!r.ok) throw new Error("Release service unavailable."); return r.json(); })
      .then(stableDownloads).then(r => { if (!controller.signal.aborted) setRelease(r); })
      .catch(() => { if (!cancelled) setError("Could not load the latest release. Use the official release history or retry."); }).finally(() => clearTimeout(timer));
    return () => { cancelled = true; clearTimeout(timer); controller.abort(); };
  }, [attempt]);
  return <main className="min-h-screen bg-zinc-950 text-zinc-100 px-4 py-10">
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="text-center space-y-3">
        <img src="/pwa-192.png" alt="Chaotic Neutral" className="mx-auto h-20 w-20 rounded-full object-contain" />
        <h1 className="text-3xl font-bold">Chaotic Neutral Myco Tracker</h1>
        <p className="text-zinc-300">Official download center</p>
        {release && <p role="status" className="text-violet-300 font-semibold">Latest stable release · {release.version}</p>}
        {!release && !error && <p role="status">Checking published releases…</p>}
      </header>
      {error && <div role="alert" className="rounded-xl border border-zinc-700 p-4"><p>{error}</p><button className="mt-2 underline" onClick={() => setAttempt(n=>n+1)}>Retry</button></div>}
      <div className="grid gap-4 sm:grid-cols-2">
        {[["Android", release?.android, "Install the signed APK over your existing app. Android may ask you to allow installation from your browser."], ["Windows", release?.windows, "Run the 64-bit setup installer over your existing app. Save your work first."]].map(([name,asset,description]) => <section key={name} className="rounded-xl border border-zinc-700 bg-zinc-900 p-5 space-y-3">
          <h2 className="text-xl font-semibold">{name}</h2><p className="text-sm text-zinc-300">{description}</p>
          {asset ? <a className="block rounded-lg bg-violet-700 p-3 text-center font-semibold text-white" href={asset.url}>Download {name} · {(asset.size / 1048576).toFixed(1)} MiB</a> : <p className="text-sm text-zinc-400">{release ? "Not available in this release." : "Release information pending."}</p>}
        </section>)}
      </div>
      <section className="rounded-xl border border-zinc-700 bg-zinc-900 p-5 space-y-3"><h2 className="text-xl font-semibold">Web application</h2><p className="text-zinc-300">Use the tracker directly in your browser.</p><a href="/" className="block rounded-lg bg-violet-700 p-3 text-center font-semibold text-white">Launch Myco Tracker</a></section>
      {release?.notes && <section className="rounded-xl border border-zinc-700 p-5"><h2 className="font-semibold mb-2">Release notes</h2><p className="whitespace-pre-wrap break-words text-sm text-zinc-300">{release.notes}</p></section>}
      <footer className="text-center space-y-2 text-sm text-zinc-400"><p>Do not uninstall your existing application before upgrading.</p><a className="underline text-violet-300" href={`https://github.com/${RELEASE_REPO}/releases`}>Official release history</a></footer>
    </div>
  </main>;
}
