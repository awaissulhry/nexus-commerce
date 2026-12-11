/**
 * Code 128 for the label preview (gap G11). The encoder itself moved to `@nexus/shared/barcode` (FNSKU labels plan §3.1),
 * so the preview, the label PDF and the ZPL carry the exact same modules; it is re-exported here so every import of this
 * file keeps working. What stays here is the screen's own part: the module size in CSS pixels.
 */
export {
  CODE128_CODE_B,
  CODE128_CODE_C,
  CODE128_PATTERNS,
  CODE128_QUIET_MODULES,
  CODE128_START_B,
  CODE128_START_C,
  CODE128_STOP,
  code128Bars,
  code128Check,
  code128ModuleString,
  encodeCode128,
  isCode128Text,
  type Code128Encoding,
} from '@nexus/shared/barcode'

/**
 * One module in CSS px, so that every bar is a WHOLE number of device pixels (plan §3.5): k = max(1, round(module mm ×
 * px per mm × devicePixelRatio)) / devicePixelRatio. A fractional module on screen draws equal bars 1 or 2 px wide, or
 * drops one, and re-snaps on every resize (the "glitchy" shimmer). When the rounded size would run past `maxPx` (the slot
 * the label gives the symbol, quiet zones included), it rounds down instead; never below one device pixel.
 */
export function snapModulePx({ moduleMm, pxPerMm, pixelRatio = 1, totalModules, maxPx }: {
  moduleMm: number
  pxPerMm: number
  pixelRatio?: number
  /** Modules with both quiet zones (modules + 20). */
  totalModules?: number
  /** Widest the symbol may be, in CSS px. */
  maxPx?: number
}): number {
  const dpr = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1
  const exact = moduleMm * pxPerMm * dpr
  let devicePx = Math.max(1, Math.round(exact))
  if (totalModules && maxPx && (totalModules * devicePx) / dpr > maxPx + 1e-6) devicePx = Math.max(1, Math.floor(exact))
  return devicePx / dpr
}
