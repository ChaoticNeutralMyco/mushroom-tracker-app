// src/lib/scanLabel.mjs
// Interpret only label formats the application actually supports. Never open external URLs.
const safeId = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(value);
export function parseScanLabel(input, knownGrowIds = []) {
  const raw = String(input ?? "").trim();
  if (!raw || raw.length > 4096) return null;
  const target = (kind, id) => safeId(id) ? { kind, id } : null;
  const legacy = raw.match(/^(storage|library|grow|finished)\s*:\s*(.+)$/i);
  if (legacy) {
    const kind = legacy[1].toLowerCase();
    return target(kind === "storage" ? "library" : kind, legacy[2].trim());
  }
  // Current labels are absolute HTTP(S) URLs; support relative routes too.
  try {
    if (/^https?:\/\//i.test(raw) || /^\/(?!\/)/.test(raw)) {
      const url = new URL(raw, "https://label.invalid");
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
      const path = url.pathname.replace(/\/$/, "") || "/";
      const parts = path.split("/").filter(Boolean);
      if (parts.length === 2) {
        const kind = { quick: "grow", grow: "grow", library: "library", storage: "library" }[parts[0]];
        if (kind) return target(kind, decodeURIComponent(parts[1]));
      }
      if (path === "/") {
        const p = url.searchParams;
        const library = p.get("lib") || p.get("library") || p.get("storage");
        const finished = p.get("finished");
        if (library && finished) return null;
        if (library) return target("library", library);
        if (finished) return target("finished", finished);
      }
      return null;
    }
  } catch { return null; }
  // Plain barcodes are accepted automatically only if they match a loaded grow.
  return safeId(raw) && knownGrowIds.includes(raw) ? target("grow", raw) : null;
}
export function scanDestination(label, nonce = Date.now()) {
  if (!label || !safeId(label.id)) return null;
  const id = encodeURIComponent(label.id);
  if (label.kind === "grow") return `/quick/${id}`;
  if (label.kind === "library") return `/?tab=strains&lib=${id}&_=${encodeURIComponent(nonce)}`;
  if (label.kind === "finished") return `/?tab=postprocess&finished=${id}&_=${encodeURIComponent(nonce)}`;
  return null;
}
