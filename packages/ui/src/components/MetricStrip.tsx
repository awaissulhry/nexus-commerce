import type { ComponentType, CSSProperties, ReactNode } from 'react'
import NextLink from 'next/link'
import { ChevronRight } from 'lucide-react'
import { metricDeltaClass, metricKind, metricMinWidth, metricStripClass, metricTrendShown, type MetricDeltaTone, type MetricTrend } from './metricStripModel'
import { Sparkline } from './Sparkline'

interface MetricBase {
  label: ReactNode
  value: ReactNode
  /**
   * Optional change indicator. `positive` colours it success (true) or danger; `tone` wins over it and adds `neutral`
   * (`--nds-text-2`) for a change that is neither good nor bad — "same as the month before" is not good news in green.
   */
  delta?: { value: ReactNode; positive?: boolean; tone?: MetricDeltaTone }
  /**
   * Descriptive sub-line under the value — what the number counts ("live & selling", "no
   * available units"). NOT a delta: `delta` is a movement and is coloured up/down, this is a
   * definition and is muted. A tile whose number needs explaining had nowhere to put it, so
   * every strip that needed one was hand-rolled instead of using this component.
   */
  hint?: ReactNode
  /**
   * Colour for a small leading dot on the label — the tile's status key.
   *
   * A raw colour rather than a tone name on purpose: callers key these off their own status
   * tokens (`--nds-success`, `--nds-danger`), and a fixed tone list cannot express "this tile is
   * the primary one".
   */
  accent?: string
  /**
   * The tile's tip, in words (its `title`): what a press does, what the number waits on. Additive (cq-band, 2026-11-23): a
   * tile without it renders as before.
   */
  title?: string
  /**
   * A small line of the readings behind the number (Outbound visual pass D3, board V00 "MetricStrip trend"): a fluid
   * `Sparkline` under the number, in the secondary text tone; the delta keeps its own tone. Additive: a tile without it
   * renders exactly as before. Fewer than two readings draw nothing (a line needs two points).
   */
  trend?: MetricTrend
}

interface MetricFilter {
  /**
   * Makes the tile a real `<button>`. Metric tiles are very often filters — click "Out of stock"
   * to see the out-of-stock rows — and there was no way to say so, so pages wrapped a `<div>` in
   * `role="button"` + `tabIndex` + a hand-written `onKeyDown` and still shipped no pressed state.
   */
  onClick?: () => void
  /** Engaged — renders the tile selected and emits `aria-pressed`. Requires `onClick`. */
  active?: boolean
  href?: never
}

interface MetricLinkTile {
  /**
   * Makes the tile a real link to another page (Reviews parts, 2026-10-26): "New reviews" opens the Inbox. A link
   * opens, a button filters — a tile is one or the other, so `href` with `onClick` (or `active`) is a type error.
   */
  href: string
  onClick?: never
  active?: never
}

export type Metric = MetricBase & (MetricFilter | MetricLinkTile)

/** The host's link for link tiles. The web app passes its workspace `Link` (it keeps `/w/<id>`); default Next's `Link`. */
export type MetricLinkComponent = ComponentType<{ href: string; className?: string; title?: string; children?: ReactNode }>

export interface MetricStripProps {
  metrics: Metric[]
  className?: string
  /** The link a tile with `href` renders. Default Next's `Link`. */
  linkAs?: MetricLinkComponent
  /** The narrowest a tile gets before the strip wraps, px (default 150; 112 at `size="sm"`). Phones always show two per row. */
  minTileWidth?: number
  /**
   * `sm`: the compact strip — the SAME card (surface, border, radius, hover, focus, pressed ring), tighter: padding 8/12, gap 8,
   * label xs, number lg, tiles from 112 px. For a band of doors above a list (the factory's customer page). Default: as before.
   */
  size?: 'sm'
}

/** Row of KPI tiles (H10 metric strip). Auto-fits to the container width; two per row on a phone. */
export function MetricStrip({ metrics, className, linkAs, minTileWidth, size }: MetricStripProps) {
  const Link = linkAs ?? NextLink
  const style = minTileWidth != null ? ({ '--nds-metrics-min': `${metricMinWidth(minTileWidth)}px` } as CSSProperties) : undefined
  return (
    <div className={metricStripClass(size, className)} style={style}>
      {metrics.map((m, i) => {
        const body = (
          <>
            <div className="lbl">
              {m.accent != null && <span className="dot" style={{ background: m.accent }} />}
              {m.label}
              {m.href != null && <ChevronRight className="nds-metric-go" size={14} aria-hidden focusable={false} />}
            </div>
            {/* The number and what follows it share the strip's second row (`.nds-metric-body`, components.css), so a
                row of tiles keeps its numbers on one line whatever label wraps. */}
            <div className="nds-metric-body">
              <div className="val">{m.value}</div>
              {m.delta != null && <div className={`dlt ${metricDeltaClass(m.delta)}`}>{m.delta.value}</div>}
              {m.hint != null && <div className="hint">{m.hint}</div>}
              {metricTrendShown(m.trend) && m.trend && (
                <span className="nds-metric-trend">
                  <Sparkline values={m.trend.values} label={m.trend.label} shape={m.trend.shape ?? 'line'} format={m.trend.format} fluid />
                </span>
              )}
            </div>
          </>
        )
        // A tile that does something is a button, with the keyboard and the pressed state that
        // come with one for free. A tile that does not stays a div — a focus stop that leads
        // nowhere is worse than no focus stop. A tile that opens a page is a link.
        const kind = metricKind(m)
        if (kind === 'link' && m.href != null) {
          return (
            <Link key={i} href={m.href} className="nds-metric link" title={m.title}>
              {body}
            </Link>
          )
        }
        return kind === 'button' && m.onClick ? (
          <button
            key={i}
            type="button"
            className={`nds-metric btn${m.active ? ' active' : ''}`}
            aria-pressed={m.active ?? false}
            onClick={m.onClick}
            title={m.title}
          >
            {body}
          </button>
        ) : (
          <div key={i} className="nds-metric" title={m.title}>
            {body}
          </div>
        )
      })}
    </div>
  )
}
