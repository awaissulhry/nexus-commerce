/**
 * Code128 — a Code 128 barcode as SVG (gap G11), from `encodeCode128` (`@nexus/shared/barcode`, the one encoder the label
 * PDF and the ZPL use too): bars B/C with a 10-module quiet zone each side, the value printed under it.
 *
 *   <Code128 value="B-000123-04" label="Codice a barre del fascio B-000123-04" />
 *   <Code128 value="X001ABCDEF" modulePx={snapModulePx({ … })} />   // to scale: every bar whole device pixels
 *
 * - Dark bars on a light ground in BOTH themes: a barcode is ink on paper, and a scanner reads a code off a screen only
 *   that way round (`labelPreview.css`, the theme-invariant pair the light tooltip uses).
 * - Default: it fills its container's width; the bar height is `--nds-code128-h` (default 3 rem). One `<path>`.
 * - `modulePx` (FNSKU labels plan §3.5): the symbol is (modules + 20) × modulePx CSS px wide, no stretching, no
 *   container-relative width; each bar a rect of whole modules, in pure black. Give a `modulePx` from `snapModulePx` and
 *   every bar is a whole number of device pixels, so equal bars draw equal and nothing shimmers on a resize.
 * - A value it cannot encode (an accented letter, a control character) draws no bars: a hatched box with
 *   `invalidLabel` (default the value) instead — never a barcode that scans as something else.
 * - One accessible image: `label` (default the value); the bars and the printed value are hidden from a screen reader.
 */
import type { CSSProperties } from 'react'

import { CODE128_QUIET_MODULES, code128Bars, encodeCode128 } from './code128Model'
import './labelPreview.css'

export interface Code128Props {
  value: string
  /** The barcode's name for a screen reader. Default: the value. */
  label?: string
  /** Print the value under the bars. Default true. */
  showText?: boolean
  /** Shown and read instead of bars when the value cannot be encoded. Default: the value. */
  invalidLabel?: string
  /** To scale: one module in CSS px (see `snapModulePx`). Absent: the bars fill the container's width. */
  modulePx?: number
  className?: string
  style?: CSSProperties
}

/** Pure black: the ink of a printed barcode (the preview shows the bars the printer draws, not a theme colour). */
const INK = 'black'

export function Code128({ value, label, showText = true, invalidLabel, modulePx, className, style }: Code128Props) {
  const encoding = encodeCode128(value)
  const toScale = !!encoding && typeof modulePx === 'number' && modulePx > 0
  const cls = ['nds-code128', encoding ? '' : 'is-invalid', toScale ? 'is-to-scale' : '', className ?? ''].filter(Boolean).join(' ')
  if (!encoding) {
    return (
      <span className={cls} style={style} role="img" aria-label={invalidLabel ?? value}>
        <span className="nds-code128-invalid" aria-hidden>
          {invalidLabel ?? value}
        </span>
      </span>
    )
  }
  const total = encoding.modules + 2 * CODE128_QUIET_MODULES
  const bars = code128Bars(encoding)
  const text = showText ? (
    <span className="nds-code128-text" aria-hidden>
      {value}
    </span>
  ) : null
  if (toScale) {
    const k = modulePx!
    return (
      <span className={cls} style={style} role="img" aria-label={label ?? value}>
        <svg className="nds-code128-bars" width={total * k} aria-hidden focusable="false" shapeRendering="crispEdges">
          {bars.map(([x, w]) => (
            <rect key={x} x={x * k} y={0} width={w * k} height="100%" fill={INK} />
          ))}
        </svg>
        {text}
      </span>
    )
  }
  const d = bars.map(([x, w]) => `M${x} 0h${w}v1h-${w}z`).join('')
  return (
    <span className={cls} style={style} role="img" aria-label={label ?? value}>
      <svg className="nds-code128-bars" viewBox={`0 0 ${total} 1`} preserveAspectRatio="none" shapeRendering="crispEdges" aria-hidden focusable="false">
        <path d={d} fill="currentColor" />
      </svg>
      {text}
    </span>
  )
}
