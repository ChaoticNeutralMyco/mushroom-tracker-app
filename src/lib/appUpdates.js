// src/lib/appUpdates.js
export const RELEASE_REPO = "ChaoticNeutralMyco/mushroom-tracker-app";
export const ANDROID_RELEASE_API = `https://api.github.com/repos/${RELEASE_REPO}/releases/latest`;

export function compareVersions(left, right) {
  const parse = (value) => {
    const match = /^(?:v)?(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.exec(String(value ?? ""));
    if (!match) throw new Error("Invalid release version.");
    return match.slice(1).map(Number);
  };
  const a = parse(left), b = parse(right);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return Math.sign(a[i] - b[i]);
  return 0;
}

export function androidReleaseUpdate(release, installed) {
  if (!release || release.draft || release.prerelease || typeof release.tag_name !== "string") {
    throw new Error("No stable release metadata was returned.");
  }
  const version = release.tag_name.replace(/^v/, "");
  if (compareVersions(version, installed) <= 0) return null;
  const name = `MycoTracker-${version}-Android.apk`;
  const url = `https://github.com/${RELEASE_REPO}/releases/download/v${version}/${name}`;
  const asset = release.assets?.find((item) => item.name === name && item.state === "uploaded" && item.browser_download_url === url && item.size > 0);
  if (!asset) throw new Error("A newer release exists, but its Android update is not published yet.");
  return { version, url, notes: String(release.body || "").slice(0, 2500) };
}

export function webReleaseUpdate(manifest, installed) {
  const version = manifest?.version;
  if (compareVersions(version, installed) <= 0) return null;
  return { version, notes: Array.isArray(manifest.notes) ? manifest.notes.filter((n) => typeof n === "string").slice(0, 20).join("\n") : "" };
}

export const DOWNLOAD_CENTER_URL = "https://mushroom-tracker-app.vercel.app/downloads";
export const AUTO_UPDATE_KEY = "cn:application-updates:auto";
export function automaticUpdatesEnabled(storage) {
  try { return storage.getItem(AUTO_UPDATE_KEY) !== "off"; } catch { return true; }
}
export function stableDownloads(release) {
  if (release?.draft !== false || release?.prerelease !== false || !/^v\d+\.\d+\.\d+$/.test(release.tag_name || "")) throw new Error("No stable release is available.");
  const version = release.tag_name.slice(1);
  compareVersions(version, version);
  const base = `https://github.com/${RELEASE_REPO}/releases/download/v${version}/`;
  const find = (names) => {
    const asset = release.assets?.find(a => names.includes(a.name) && a.state === "uploaded" && Number.isSafeInteger(a.size) && a.size > 0 && a.browser_download_url === base + a.name);
    return asset ? { url: asset.browser_download_url, size: asset.size } : null;
  };
  return { version, notes: String(release.body || "").slice(0, 8000), android: find([`MycoTracker-${version}-Android.apk`]), windows: find([`Chaotic.Neutral.Myco.Tracker_${version}_x64-setup.exe`, `MycoTracker-${version}-Windows-x64-setup.exe`]) };
}
