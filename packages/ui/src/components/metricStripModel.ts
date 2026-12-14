/**
 * MetricStrip — what a tile is (Reviews parts, 2026-10-26). No React, so Node tests cover it.
 *
 * A tile with `href` OPENS a page (a real link: new tab, middle-click and a copied address work); a tile with `onClick`
 * FILTERS the page it sits on (a toggle button with `aria-pressed`); any other tile is a plain card, never a focus stop
 * that leads nowhere. A tile cannot be both: the type says so, and `href` wins here if a caller forces both.
 */

export type MetricKind = 'link' | 'button' | 'static'

export function metricKind(m: { href?: string | null; onClick?: unknown }): MetricKind {
  if (typeof m.href === 'string' && m.href.length > 0) return 'link'
  if (typeof m.onClick === 'function') return 'button'
  return 'static'
}

/** The strip's narrowest tile, px (`--nds-metrics-min`). Default 150; a broken value falls back to it. */
export function metricMinWidth(px: number | null | undefined): number {
  return px != null && Number.isFinite(px) && px >= 64 ? Math.round(px) : 150
}

/**
 * The strip's root class (cq-band, 2026-11-23): `nds-metrics`, `sm` for the compact strip, then the caller's class. No size and
 * no class: exactly `nds-metrics`, as before.
 */
export function metricStripClass(size: 'sm' | undefined, className?: string): string {
  return ['nds-metrics', size === 'sm' ? 'sm' : '', className ?? ''].filter(Boolean).join(' ')
}

/** A delta's colour. `neutral` is a change that is neither good nor bad ("same as the month before"). */
export type MetricDeltaTone = 'positive' | 'negative' | 'neutral'

/**
 * The class a delta wears (`.dlt.up` success, `.dlt.down` danger, `.dlt.neutral` `--nds-text-2`). `tone` wins; without
 * it `positive` decides, as before: true → up, anything else → down.
 */
export function metricDeltaClass(delta: { positive?: boolean; tone?: MetricDeltaTone }): 'up' | 'down' | 'neutral' {
  const tone = delta.tone ?? (delta.positive ? 'positive' : 'negative')
  return tone === 'positive' ? 'up' : tone === 'negative' ? 'down' : 'neutral'
}

/**
 * A tile's trend (Outbound visual pass D3): the readings behind the number, oldest first, drawn as a fluid `Sparkline`
 * under it. `label` names the line ("Shipped per day, 14 days"); `shape` defaults to `line` (a count per day moves
 * between readings, it does not hold like a bid).
 */
export interface MetricTrend {
  values: ReadonlyArray<number | null | undefined>
  label: string
  shape?: 'line' | 'step'
  /** How a reading is said in the line's name. */
  format?: (n: number) => string
}

/** Whether a tile draws its trend: only with two or more readings (one point is not a line; none is "no trend"). */
export function metricTrendShown(trend: MetricTrend | null | undefined): boolean {
  if (!trend) return false
  return trend.values.filter((v) => typeof v === 'number' && Number.isFinite(v)).length >= 2
}
