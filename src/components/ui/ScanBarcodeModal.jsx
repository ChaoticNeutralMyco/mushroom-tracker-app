// src/components/ui/ScanBarcodeModal.jsx
import React, { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { useNavigate } from "react-router";
import Modal from "./Modal";
import { parseScanLabel, scanDestination } from "../../lib/scanLabel.mjs";

export default function ScanBarcodeModal({ open = true, onClose, grows = [] }) {
  const navigate = useNavigate();
  const videoRef = useRef(null);
  const stopRef = useRef(() => {});
  const closeRef = useRef(onClose);
  const growIds = useRef([]);
  closeRef.current = onClose;
  growIds.current = grows.map(g => g.id);
  const handled = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const [cameraId, setCameraId] = useState("");
  const [cameras, setCameras] = useState([]);
  const [status, setStatus] = useState("starting");
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState("");
  const [torch, setTorch] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const trackRef = useRef(null);

  function accept(raw) {
    if (handled.current) return true;
    const label = parseScanLabel(raw, growIds.current);
    const destination = scanDestination(label);
    if (!destination) return false;
    handled.current = true;
    stopRef.current();
    closeRef.current?.();
    navigate(destination);
    return true;
  }
  const acceptRef = useRef(accept);
  acceptRef.current = accept;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let stream = null;
    let controls = null;
    let lastUnsupported = "";
    const video = videoRef.current;
    handled.current = false;
    setStatus("starting");
    setMessage("");
    setTorch(false);
    setHasTorch(false);
    const stop = () => {
      cancelled = true;
      try { controls?.stop(); } catch {}
      stream?.getTracks().forEach(track => track.stop());
      if (video && video.srcObject === stream) {
        video.pause();
        video.srcObject = null;
      }
      if (trackRef.current === stream?.getVideoTracks()[0]) trackRef.current = null;
    };
    stopRef.current = stop;
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera unavailable in this browser or connection.");
        const constraints = cameraId
          ? { deviceId: { exact: cameraId } }
          : { facingMode: { ideal: "environment" } };
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { ...constraints, width: { ideal: 1280 }, height: { ideal: 720 } }
        });
        if (cancelled) { stop(); return; }
        const track = stream.getVideoTracks()[0];
        trackRef.current = track;
        const capabilities = track?.getCapabilities?.() || {};
        setHasTorch(capabilities.torch === true);
        if (capabilities.focusMode?.includes("continuous")) {
          try { await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch {}
        }
        if (cancelled) { stop(); return; }
        navigator.mediaDevices.enumerateDevices?.().then(devices => {
          if (!cancelled) setCameras(devices.filter(d => d.kind === "videoinput"));
        }).catch(() => {});
        const reader = new BrowserMultiFormatReader();
        controls = await reader.decodeFromStream(stream, video, (result, error, activeControls) => {
          if (cancelled || handled.current || !result) return;
          controls = activeControls || controls;
          const raw = result.getText();
          if (!acceptRef.current(raw) && raw !== lastUnsupported) {
            lastUnsupported = raw;
            setMessage("Code detected, but it is not a recognized Myco label. Try another label or enter its code below.");
          }
        });
        if (cancelled || handled.current) { stop(); return; }
        setStatus("ready");
      } catch (error) {
        if (cancelled || handled.current) { stop(); return; }
        stop();
        setStatus("error");
        setMessage(error?.name === "NotAllowedError"
          ? "Camera permission denied. Allow camera access and retry, or enter the code manually."
          : error?.name === "NotReadableError"
          ? "Camera is busy or unavailable. Close other camera apps and retry."
          : "Unable to start the camera. Retry, choose another camera, or enter a code manually.");
      }
    }
    // Avoid starting a discarded StrictMode effect.
    queueMicrotask(() => { if (!cancelled) start(); });
    return stop;
  }, [open, attempt, cameraId]);

  const close = () => { stopRef.current(); closeRef.current?.(); };
  async function toggleTorch() {
    const track = trackRef.current;
    if (!track || track.readyState !== "live") return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch }] });
      if (trackRef.current === track) setTorch(!torch);
    } catch { setMessage("Flashlight is unavailable on this camera."); }
  }

  return (
    <Modal open={open} onClose={close} title="Scan Label" size="md" closeOnBackdrop={false}>
      <div className="space-y-4">
        <div className="relative aspect-[4/3] max-h-[45dvh] overflow-hidden rounded-lg bg-black">
          <video key={`${cameraId}:${attempt}`} ref={videoRef} className="absolute inset-0 h-full w-full object-contain" autoPlay muted playsInline />
          {status === "ready" && <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-[65%] w-[72%] rounded-lg border-2 border-white shadow-lg" />
          </div>}
          {status === "starting" && <div role="status" className="absolute inset-0 grid place-items-center bg-black/60 text-white">Starting camera…</div>}
          {status === "error" && <div className="absolute inset-0 grid place-items-center text-white">Camera unavailable</div>}
        </div>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">Hold the entire label in view, keep it steady and avoid glare. Grow, culture storage and finished inventory labels are supported.</p>
        {message && <p role="status" className="rounded-lg border border-amber-500/50 p-3 text-sm text-amber-800 dark:text-amber-200">{message}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" disabled={status === "starting"} onClick={() => setAttempt(n => n + 1)}>Retry camera</button>
          {hasTorch && <button type="button" className="btn" aria-pressed={torch} onClick={toggleTorch}>Flashlight {torch ? "on" : "off"}</button>}
        </div>
        {cameras.length > 1 && <label className="block space-y-1 text-sm">
          <span>Camera</span>
          <select className="w-full rounded-lg border p-2 bg-white dark:bg-zinc-900" disabled={status === "starting"} value={cameraId} onChange={e => setCameraId(e.target.value)}>
            <option value="">Automatic (rear preferred)</option>
            {cameras.map((camera, i) => <option key={camera.deviceId} value={camera.deviceId}>{camera.label || `Camera ${i + 1}`}</option>)}
          </select>
        </label>}
        <form className="space-y-2" onSubmit={e => { e.preventDefault(); if (!acceptRef.current(manual)) setMessage("Unknown label. Enter a known grow ID, Myco label URL, or storage:ID / finished:ID."); }}>
          <label className="block text-sm font-medium" htmlFor="manual-label-code">Enter label code manually</label>
          <div className="flex flex-wrap gap-2">
            <input id="manual-label-code" maxLength={4096} value={manual} onChange={e => setManual(e.target.value)} placeholder="Label URL or grow ID" className="min-w-0 flex-1 rounded-lg border px-3 py-2 bg-white dark:bg-zinc-900" />
            <button disabled={!manual.trim()} className="btn btn-accent" type="submit">Open record</button>
          </div>
        </form>
        <button type="button" className="btn w-full" onClick={close}>Close Scanner</button>
      </div>
    </Modal>
  );
}
