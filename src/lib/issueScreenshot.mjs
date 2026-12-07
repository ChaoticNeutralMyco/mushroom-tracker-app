// src/lib/issueScreenshot.mjs
// Screenshots are decoded and re-encoded locally; original image metadata is not retained.
export const MAX_SCREENSHOTS = 4;
export const MAX_SCREENSHOT_BYTES = 512 * 1024;
export const MAX_SCREENSHOT_EDGE = 2048;
const MAX_INPUT_BYTES = 30 * 1024 * 1024;
const allowed = new Set(["image/png", "image/jpeg", "image/webp", "image/bmp", "image/gif"]);

export function screenshotDimensions(width, height, maxEdge = MAX_SCREENSHOT_EDGE) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 || width * height > 100000000) {
    throw new Error("Screenshot dimensions are unsupported.");
  }
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function decodeImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not decode the screenshot.")); };
    image.src = url;
  });
}
const canvasBlob = (canvas, mime, quality) => new Promise(resolve => canvas.toBlob(resolve, mime, quality));
function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Could not encode the screenshot."));
    reader.readAsDataURL(blob);
  });
}

export async function optimizeScreenshot(file) {
  if (!file || !allowed.has(file.type) || !file.size || file.size > MAX_INPUT_BYTES) {
    throw new Error("Use a PNG, JPEG, WebP, BMP or GIF image under 30 MB.");
  }
  const image = await decodeImage(file);
  const originalWidth = image.naturalWidth;
  const originalHeight = image.naturalHeight;
  const canvas = document.createElement("canvas");
  try {
    for (const edge of [2048, 1600, 1280, 1024, 800]) {
      const { width, height } = screenshotDimensions(originalWidth, originalHeight, edge);
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Screenshot processing is unavailable in this browser.");
      // Preserve contrast for transparent screenshots and for JPEG fallback.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, width, height);
      let blob = await canvasBlob(canvas, "image/png");
      // Prefer lossless PNG when small enough to retain fine label and UI text.
      if (blob?.type !== "image/png" || blob.size > MAX_SCREENSHOT_BYTES || !blob.size) {
        blob = null;
        for (const quality of [0.92, 0.84, 0.74, 0.64]) {
          for (const mime of ["image/webp", "image/jpeg"]) {
            const candidate = await canvasBlob(canvas, mime, quality);
            if (candidate?.type === mime && candidate.size > 0 && candidate.size <= MAX_SCREENSHOT_BYTES) {
              blob = candidate;
              break;
            }
          }
          if (blob) break;
        }
      }
      if (blob && blob.size <= MAX_SCREENSHOT_BYTES) {
        return { mime: blob.type, bytes: blob.size, width, height, dataUrl: await dataUrl(blob) };
      }
    }
    throw new Error("Screenshot could not be compressed to the supported size.");
  } finally {
    canvas.width = canvas.height = 1;
  }
}

// Check a complete, stored ZIP produced by the sandbox before writing/downloading it.
export async function validateIssueZip(blob) {
  if (!blob || blob.type !== "application/zip" || blob.size < 52) throw new Error("Incomplete report response.");
  const header = new DataView(await blob.slice(0, 4).arrayBuffer());
  const end = new DataView(await blob.slice(-22).arrayBuffer());
  if (header.getUint32(0, true) !== 0x04034b50 || end.getUint32(0, true) !== 0x06054b50
      || end.getUint16(10, true) < 1 || end.getUint16(20, true) !== 0
      || end.getUint32(12, true) + end.getUint32(16, true) !== blob.size - 22) {
    throw new Error("Incomplete report ZIP. The log was kept.");
  }
}

export async function writeIssueZip(handle, blob) {
  await validateIssueZip(blob);
  const writable = await handle.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (error) {
    try { await writable.abort(); } catch {}
    throw error;
  }
}
