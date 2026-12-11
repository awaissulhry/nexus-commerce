// Legacy CODE128 barcode renderer (RMAs, datasheets). Its own encoder is
// gone (FNSKU labels plan §3.1): the bars come from the ONE Code 128
// encoder in `@nexus/shared/barcode` (sets B and C), the same one the
// design system's Code128, the label PDF and the ZPL use. We multiply
// each module by `moduleWidthPx` to get the SVG pixel widths.
//
// Usage:
//   <Barcode128 value="RMA-260508-AB12" />
//
// The text label is rendered below the bars by default; pass
// `showText={false}` to drop it.

import React from 'react'
import { CODE128_QUIET_MODULES, code128Bars, encodeCode128 } from '@nexus/shared/barcode'

interface Barcode128Props {
  value: string
  /** Pixel width per CODE128 module. Default 1.5 — fits a 90mm-wide
   *  printed label at typical 203 dpi without losing scannability. */
  moduleWidthPx?: number
  /** When set, overrides moduleWidthPx so the barcode fits exactly this
   *  pixel width. Computed as maxWidthPx / totalModuleCount. */
  maxWidthPx?: number
  /** Pixel height of the bars (text adds ~14px below). */
  height?: number
  /** Show the human-readable text label under the bars. Default true. */
  showText?: boolean
  className?: string
}

export function Barcode128({
  value,
  moduleWidthPx = 1.5,
  maxWidthPx,
  height = 56,
  showText = true,
  className,
}: Barcode128Props) {
  // Filter to ASCII 32–126 so we never index past the table. Anything
  // outside that range is a programming bug; collapse it to '?' so a
  // bad row doesn't crash the drawer.
  const safe = String(value ?? '').replace(/[^\x20-\x7E]/g, '?')
  // CODE128 quiet zone: 10× module width of white margin on each side.
  // When maxWidthPx is supplied, the bars + quiet zones together fill
  // exactly maxWidthPx, so the slot the barcode occupies is unchanged.
  const encoding = encodeCode128(safe)
  const modules = (encoding?.modules ?? 0) + 2 * CODE128_QUIET_MODULES
  const effectiveModuleW = maxWidthPx != null ? maxWidthPx / modules : moduleWidthPx
  type Bar = { x: number; width: number }
  const bars: Bar[] = encoding
    ? code128Bars(encoding).map(([x, w]) => ({ x: x * effectiveModuleW, width: w * effectiveModuleW }))
    : []
  const cursor = (modules - CODE128_QUIET_MODULES) * effectiveModuleW
  const quietPx = CODE128_QUIET_MODULES * effectiveModuleW
  const totalWidth = maxWidthPx ?? (cursor + quietPx)

  return (
    <div className={className} aria-label={`Barcode for ${safe}`}>
      <svg
        viewBox={`0 0 ${totalWidth} ${height}`}
        width={totalWidth}
        height={height}
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
        role="img"
        aria-hidden="true"
      >
        <rect x={0} y={0} width={totalWidth} height={height} fill="white" />
        {bars.map((b, i) => (
          <rect key={i} x={b.x} y={0} width={b.width} height={height} fill="black" shapeRendering="crispEdges" />
        ))}
      </svg>
      {showText && (
        <div className="text-center font-mono text-sm tracking-wider mt-1 text-slate-700">
          {safe}
        </div>
      )}
    </div>
  )
}

export default Barcode128
