'use client'

/**
 * RunwayChart — days of FBA stock from today (Outbound visual pass D5; kit `viz.css` Part B §4, board V00VizParts §D4).
 * Hand-drawn SVG for the marks + HTML for every word (no text in the stretched SVG), no chart library:
 *
 *   <RunwayChart label="Runway GALE-JKT-BLK-L" speed={1.6} onHand={38} inbound={[{ day: 6, units: 10 }]}
 *     send={{ units: 48, arriveDay: 9 }} targetDays={51} startDate={new Date('2026-12-09')}
 *     bands={[{ until: 14, tone: 'bad', label: 'Restock alert' }, …]} />
 *
 * - **Two lines**: now (blue) and after the send (teal, dashed AND labelled at its end — never a dash alone); the area
 *   between them is the send ("Send 48"); a capped send stops at the cap and the rest is hatched with its reason; a red
 *   stretch on the baseline is out of stock; the target is a vertical rule with its words.
 * - **Bands are the host's** (`bands`): no thresholds are assumed (the 14 / 28-day numbers are not defaults).
 * - **Keyboard**: the plot is one Tab stop; ← → one day, Shift + ← → seven, Home / End; the line under the plot says the
 *   day (aria-live). A visually hidden table says the same numbers. `size="row"` (40 px, a list row): no axis, no band
 *   words, only the send number, and no Tab stop (the row's table says it).
 * - No sales (`speed` 0): no line, `emptyText` says why.
 * Its own entry point (`charts/runway`). Words: `labels`; dates: `formatDay` or `startDate`.
 */
import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'

import { mergeLabels } from '../../lib/labels'
import { RUNWAY_LABELS, type RunwayLabels } from './RunwayLabels'
import { bandAt, moveCursor, runwayView, xPct, yPct, type RunwayBand } from './runwayModel'
import './runway.css'

export interface RunwayChartProps {
  /** The chart's name ("Runway GALE-JKT-BLK-L"). */
  label: string
  /** Units sold per day. */
  speed: number
  onHand: number
  inbound?: readonly { day: number; units: number }[]
  send?: { units: number; arriveDay: number } | null
  targetDays: number
  cap?: { units: number; reason: string } | null
  /** Zones by days of cover, in order. The host owns the numbers. */
  bands?: readonly RunwayBand[]
  /** Days shown. Default max(target + 14, cover + 7). */
  horizon?: number
  /** Day 0's date: the live line says "29 Dec". */
  startDate?: Date
  /** A day's date in words (wins over `startDate`). */
  formatDay?: (day: number) => string
  size?: 'md' | 'row'
  /** No sales: why nothing is drawn. Default `labels.empty`. */
  emptyText?: ReactNode
  labels?: Partial<RunwayLabels>
  className?: string
}

const pct = (n: number) => `${n}%`
const vars = (o: Record<string, string>) => o as CSSProperties

export function RunwayChart({
  label, speed, onHand, inbound, send, targetDays, cap, bands = [], horizon, startDate, formatDay, size = 'md', emptyText, labels, className,
}: RunwayChartProps) {
  const t = mergeLabels(RUNWAY_LABELS, labels)
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [cursor, setCursor] = useState<number | null>(null)
  const plot = useRef<HTMLDivElement | null>(null)
  const cls = ['nds-runway', className ?? ''].filter(Boolean).join(' ')
  const view = runwayView({ speed, onHand, inbound, send, targetDays, cap, bands, horizon })

  if (view.empty) {
    return (
      <div className={cls} data-size={size} role="group" aria-label={label}>
        <p className="nds-runway-empty" style={{ margin: 0 }}>{emptyText ?? t.empty}</p>
      </div>
    )
  }

  const H = view.horizon
  const Y = view.yMax
  const target = Math.min(Math.max(0, Math.round(targetDays)), H)
  const arrive = send ? Math.min(Math.max(0, Math.round(send.arriveDay)), H) : 0
  const after = view.after
  const pt = (d: number, u: number) => `${d},${(Y - u).toFixed(2)}`
  const line = (arr: readonly number[]) => arr.map((u, d) => pt(d, u)).join(' ')
  const x = (d: number) => pct(xPct(d, H))
  const y = (u: number) => pct(yPct(u, Y))
  const dateOf = (d: number): string | null => {
    if (formatDay) return formatDay(d)
    if (!startDate) return null
    const at = new Date(startDate.getTime())
    at.setDate(at.getDate() + d)
    return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  }

  const endNow = Math.round(view.now[H])
  const endAfter = after ? Math.round(after[H]) : 0
  const near = view.coverAfter != null && view.coverNow != null && Math.abs(view.coverAfter - view.coverNow) < H * 0.55
  const capW = Math.min(10, H - arrive)
  const capTop = after ? after[arrive] : 0

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = moveCursor(cursor, e.key, e.shiftKey, H)
    if (next == null) return
    e.preventDefault()
    setCursor(next)
  }
  const onMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    const box = plot.current?.getBoundingClientRect()
    if (!box || box.width === 0) return
    setCursor(Math.min(H, Math.max(0, Math.round(((e.clientX - box.left) / box.width) * H))))
  }
  const live = cursor == null ? '' : t.cursor({
    day: cursor,
    date: dateOf(cursor),
    now: Math.round(view.now[cursor]),
    after: after ? Math.round(after[cursor]) : null,
    zone: bandAt(bands, cursor)?.label || null,
  })
  const row = size === 'row'

  return (
    <div className={cls} data-size={size} role="group" aria-label={label}>
      <div
        ref={plot}
        className="nds-runway-plot"
        tabIndex={row ? undefined : 0}
        aria-describedby={row ? undefined : `${id}-live`}
        aria-keyshortcuts={row ? undefined : 'ArrowLeft ArrowRight Home End'}
        onKeyDown={row ? undefined : onKeyDown}
        onFocus={row ? undefined : () => setCursor((c) => c ?? 0)}
        onMouseMove={row ? undefined : onMouseMove}
      >
        <svg className="nds-runway-svg" viewBox={`0 0 ${H} ${Y.toFixed(2)}`} preserveAspectRatio="none" aria-hidden focusable="false">
          {view.bands.map((b, i) => (
            <rect key={i} className="nds-runway-band" data-tone={b.band.tone} x={b.from} y={0} width={b.to - b.from} height={Y} />
          ))}
          {view.capped > 0 && after && (
            <>
              <defs>
                <pattern id={`${id}-hatch`} width={3} height={(Y / 40).toFixed(2)} patternUnits="userSpaceOnUse" patternTransform="skewX(-30)">
                  <rect className="nds-runway-hatch-line" width={1} height={(Y / 40).toFixed(2)} />
                </pattern>
              </defs>
              <rect className="nds-runway-cap" fill={`url(#${id}-hatch)`} x={arrive} y={(Y - capTop - view.capped).toFixed(2)} width={capW} height={view.capped} />
            </>
          )}
          {after && (
            <polygon
              className="nds-runway-gap"
              points={[...after.map((u, d) => [d, u] as const).filter(([d]) => d >= arrive).map(([d, u]) => pt(d, u)),
                ...view.now.map((u, d) => [d, u] as const).filter(([d]) => d >= arrive).reverse().map(([d, u]) => pt(d, u))].join(' ')}
            />
          )}
          <line className="nds-runway-base" x1={0} y1={Y.toFixed(2)} x2={H} y2={Y.toFixed(2)} />
          <line className="nds-runway-target" x1={target} y1={0} x2={target} y2={Y.toFixed(2)} />
          <polyline className="nds-runway-now" points={line(view.now)} />
          {after && <polyline className="nds-runway-after" points={line(after)} />}
          {view.oos && <line className="nds-runway-oos" x1={view.oos.from} y1={Y.toFixed(2)} x2={view.oos.to} y2={Y.toFixed(2)} />}
        </svg>
        {view.bands.map((b, i) => b.band.label && b.from < H
          ? <span key={i} className="nds-runway-bandlbl" style={vars({ '--x': x(b.from) })}>{b.band.label}</span>
          : null)}
        <span className="nds-runway-targetlbl" style={vars({ '--x': x(target) })}>{t.target(target)}</span>
        {send && after && (
          <span className="nds-runway-tag" data-line="gap" style={vars({ '--x': x(arrive), '--y': y((after[arrive] + view.now[arrive]) / 2) })}>{t.send(view.sent)}</span>
        )}
        {view.capped > 0 && cap && (
          <span className="nds-runway-tag" data-line="cap" style={vars({ '--x': x(arrive + capW), '--y': y(capTop + view.capped / 2) })}>{t.capped(view.sent, cap.reason)}</span>
        )}
        {view.gapDays > 0 && view.coverNow != null && (
          <span className="nds-runway-tag" data-line="oos" style={vars({ '--x': x(view.coverNow), '--y': 'calc(100% - 30px)', '--tx': '2px' })}>{t.outBefore(view.gapDays)}</span>
        )}
        <span
          className="nds-runway-tag"
          data-line="now"
          style={vars({
            '--x': x(view.coverNow ?? H),
            '--y': view.coverNow != null ? 'calc(100% - 12px)' : `calc(${y(view.now[H])} - 10px)`,
            '--tx': view.coverNow != null && view.coverNow < H * 0.75 ? '4px' : '-100%',
            // Right of its line, the words get the room up to the plot's end and wrap there, never cut (a phone).
            ...(view.coverNow != null && view.coverNow < H * 0.75 ? { '--room': `calc(100% - ${x(view.coverNow)} - 8px)` } : {}),
          })}
        >
          {t.now(view.coverNow, endNow)}
        </span>
        {after && (
          <span
            className="nds-runway-tag"
            data-line="after"
            style={vars({
              '--x': x(Math.min(H, view.coverAfter ?? H)),
              '--y': view.coverAfter != null ? (near ? 'calc(100% - 50px)' : 'calc(100% - 12px)') : `calc(${y(after[H])} - 10px)`,
              '--tx': '-100%',
            })}
          >
            {t.after(view.coverAfter, endAfter)}
          </span>
        )}
        {cursor != null && !row && (
          <span className="nds-runway-cursor" style={vars({ '--x': x(cursor), '--y': y(view.now[cursor]) })} />
        )}
      </div>
      {!row && (
        <div className="nds-runway-axis" aria-hidden>
          {view.ticks.map((k) => (
            <span
              key={k.day}
              className={`nds-runway-tick${k.kind === 'start' ? ' is-start' : k.kind === 'end' ? ' is-end' : k.kind === 'minor' ? ' is-minor' : ''}${k.crowded ? ' is-crowded' : ''}`}
              style={vars({ '--x': x(k.day) })}
            >
              {k.day === 0 ? t.today : t.day(k.day)}
            </span>
          ))}
        </div>
      )}
      {!row && bands.some((b) => b.tone !== 'neutral' && b.label) && (
        <ul className="nds-runway-legend" aria-hidden>
          {bands.filter((b) => b.tone !== 'neutral' && b.label).map((b, i) => (
            <li key={i}><span className="sw" data-tone={b.tone} />{b.label}</li>
          ))}
        </ul>
      )}
      {!row && <div className="nds-runway-live" id={`${id}-live`} aria-live="polite">{live}</div>}
      <table className="nds-vh">
        <caption>{label}</caption>
        <thead>
          <tr><th scope="col">{t.colDay}</th><th scope="col">{t.colNow}</th>{after && <th scope="col">{t.colAfter}</th>}</tr>
        </thead>
        <tbody>
          {view.ticks.map((k) => (
            <tr key={k.day}>
              <td>{k.day === 0 ? t.today : t.day(k.day)}</td>
              <td>{Math.round(view.now[k.day])}</td>
              {after && <td>{Math.round(after[k.day])}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
