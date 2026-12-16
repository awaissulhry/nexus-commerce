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
 * - 2026-12-14 (ISR v2, boards R04 / R16WindowPhone): at a phone width (plot ≤ 480 px, measured) the words on the plot
 *   keep 6 px apart: a tag that would touch another moves up or down by whole lines, one with no free line left is for a
 *   screen reader only (`runwayTagLayout`). Wider, and on the server, every tag keeps its place.
 * - 2026-12-15: at every measured width no words leave the plot (they move in from the edge) and none cover others: wider
 *   than a phone a tag, or a band's words, moves only when it would sit on another one.
 * Its own entry point (`charts/runway`). Words: `labels`; dates: `formatDay` or `startDate`.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'

import { mergeLabels } from '../../lib/labels'
import { RUNWAY_LABELS, type RunwayLabels } from './RunwayLabels'
import { RUNWAY_PHONE_MAX, RUNWAY_TAG_METRICS, RUNWAY_WIDE_METRICS, runwayTagInside, runwayTicksOut, bandAt, moveCursor, runwayTagLayout, runwayView, xPct, yPct, type RunwayBand, type RunwayTagBox } from './runwayModel'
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
/** The tags' order in the page (what a screen reader reads), whatever order they win their places in. */
const DOM_ORDER = ['gap', 'cap', 'oos', 'now', 'after'] as const
const vars = (o: Record<string, string>) => o as CSSProperties

export function RunwayChart({
  label, speed, onHand, inbound, send, targetDays, cap, bands = [], horizon, startDate, formatDay, size = 'md', emptyText, labels, className,
}: RunwayChartProps) {
  const t = mergeLabels(RUNWAY_LABELS, labels)
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [cursor, setCursor] = useState<number | null>(null)
  const plot = useRef<HTMLDivElement | null>(null)
  // 2026-12-14 (ISR v2, boards R04 / R16WindowPhone): the plot's size, measured, so the tags can keep apart at a phone
  // width (`runwayTagLayout`). Not measured (the server, the first paint) or wider than `RUNWAY_PHONE_MAX`: as drawn.
  const [box, setBox] = useState<{ width: number; height: number } | null>(null)
  const cls = ['nds-runway', className ?? ''].filter(Boolean).join(' ')
  const view = runwayView({ speed, onHand, inbound, send, targetDays, cap, bands, horizon })
  useEffect(() => {
    const el = plot.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (!rect) return
      setBox((was) => (was && was.width === rect.width && was.height === rect.height ? was : { width: rect.width, height: rect.height }))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [view.empty, size])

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

  // The tags on the plot, in the order they win a place at a phone width: the two lines' words, the send, the cap, the
  // days out before the send lands. Their styles are the 1440 ones; only a phone width moves (`--y`) or drops a tag.
  type Tag = { line: 'gap' | 'cap' | 'oos' | 'now' | 'after'; text: string; x: number; y: string; tx?: string; room?: string; spot: { x: number; top?: number; bottom?: number; lift?: number; align: RunwayTagBox['align']; dx?: number } }
  const at = (d: number) => xPct(d, H)
  const nowStart = view.coverNow != null && view.coverNow < H * 0.75
  const tags: Tag[] = []
  tags.push({
    line: 'now',
    text: t.now(view.coverNow, endNow),
    x: view.coverNow ?? H,
    y: view.coverNow != null ? 'calc(100% - 12px)' : `calc(${y(view.now[H])} - 10px)`,
    tx: view.coverNow != null ? (nowStart ? '4px' : '-100%') : '-100%',
    // Right of its line, not measured yet: the words wrap in the room up to the plot's end. Measured, they stay on one
    // line and move in from the edge.
    room: nowStart && view.coverNow != null ? `calc(100% - ${x(view.coverNow)} - 8px)` : undefined,
    spot: { x: at(view.coverNow ?? H), ...(view.coverNow != null ? { bottom: 12 } : { top: yPct(view.now[H], Y), lift: 10 }), align: nowStart ? 'start' : 'end', dx: nowStart ? 4 : 0 },
  })
  if (after) {
    const afterBottom = view.coverAfter != null ? (near ? 50 : 12) : null
    tags.push({
      line: 'after',
      text: t.after(view.coverAfter, endAfter),
      x: Math.min(H, view.coverAfter ?? H),
      y: afterBottom != null ? `calc(100% - ${afterBottom}px)` : `calc(${y(after[H])} - 10px)`,
      tx: '-100%',
      spot: { x: at(Math.min(H, view.coverAfter ?? H)), ...(afterBottom != null ? { bottom: afterBottom } : { top: yPct(after[H], Y), lift: 10 }), align: 'end' },
    })
  }
  if (send && after) {
    const mid = (after[arrive] + view.now[arrive]) / 2
    tags.push({ line: 'gap', text: t.send(view.sent), x: arrive, y: y(mid), spot: { x: at(arrive), top: yPct(mid, Y), align: 'start', dx: 4 } })
  }
  if (view.capped > 0 && cap) {
    const mid = capTop + view.capped / 2
    tags.push({ line: 'cap', text: t.capped(view.sent, cap.reason), x: arrive + capW, y: y(mid), spot: { x: at(arrive + capW), top: yPct(mid, Y), align: 'start', dx: 4 } })
  }
  if (view.gapDays > 0 && view.coverNow != null) {
    tags.push({ line: 'oos', text: t.outBefore(view.gapDays), x: view.coverNow, y: 'calc(100% - 30px)', tx: '2px', spot: { x: at(view.coverNow), bottom: 30, align: 'start', dx: 2 } })
  }
  const targetWords = t.target(target)
  // Measured: the tags in px (`bottom` px from the plot's bottom, or `top` % from its top less `lift` px), inside the
  // plot and kept apart by whole lines (a phone 6 px, wider only never on each other); a tag with no room left is for a screen reader only.
  const measured = !row && box != null && box.width > 0
  const phone = measured && box.width <= RUNWAY_PHONE_MAX
  const placed = new Map<string, number | null>()
  const shifts = new Map<string, number>()
  let ticksOut = new Set<number>()
  if (measured) {
    const metrics = phone ? RUNWAY_TAG_METRICS : RUNWAY_WIDE_METRICS
    const px = (pctX: number) => (pctX / 100) * box.width
    const boxes: RunwayTagBox[] = [
      { key: 'target', x: px(at(target)), y: 2 + RUNWAY_TAG_METRICS.line / 2, align: 'end', dx: -2, chars: targetWords.length, fixed: true },
      // A phone says the bands in the legend under the plot. Their words are lighter, so narrower, than a tag's.
      ...(phone ? [] : view.bands.flatMap((b, i): RunwayTagBox[] => (b.band.label && b.from < H
        ? [{ key: `band-${i}`, x: px(at(b.from)), y: 2 + RUNWAY_TAG_METRICS.line / 2, align: 'start', dx: 2, chars: Math.max(3.5, b.band.label.length * 0.85) }] : []))),
      ...tags.map((tag): RunwayTagBox => {
        const yPx = tag.spot.bottom != null ? box.height - tag.spot.bottom : ((tag.spot.top ?? 0) / 100) * box.height - (tag.spot.lift ?? 0)
        return { key: tag.line, x: px(tag.spot.x), y: yPx, align: tag.spot.align, dx: tag.spot.dx, chars: tag.text.length }
      }),
    ]
    for (const [key, value] of runwayTagLayout(boxes, box, metrics)) placed.set(key, value)
    for (const tag of boxes) shifts.set(tag.key, Math.round(runwayTagInside(tag, box.width, metrics).shift * 100) / 100)
    ticksOut = runwayTicksOut(view.ticks.map((k) => ({ day: k.day, kind: k.kind, chars: (k.day === 0 ? t.today : t.day(k.day)).length })), H, box.width)
  }
  const dropped = new Set([...placed].filter(([, value]) => value === null).map(([key]) => key))
  const shiftOf = (key: string): Record<string, string> => (shifts.get(key) ? { '--shift': `${shifts.get(key)}px` } : {})
  const styleOf = (tag: Tag): Record<string, string> => {
    const moved = placed.get(tag.line)
    return {
      '--x': x(tag.x),
      '--y': typeof moved === 'number' ? `${Math.round(moved * 100) / 100}px` : tag.y,
      ...(tag.tx ? { '--tx': tag.tx } : {}),
      ...shiftOf(tag.line),
      ...(tag.room && !measured ? { '--room': tag.room } : {}),
    }
  }
  /** A band's words moved down a line (their own place is the top edge). */
  const bandY = (key: string): Record<string, string> => {
    const y = placed.get(key)
    const own = 2 + RUNWAY_TAG_METRICS.line / 2
    return typeof y === 'number' && y !== own ? { '--by': `${Math.round((y - own) * 100) / 100}px` } : {}
  }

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
          ? <span key={i} className={`nds-runway-bandlbl${dropped.has(`band-${i}`) ? ' nds-vh' : ''}`} style={vars({ '--x': x(b.from), ...bandY(`band-${i}`), ...shiftOf(`band-${i}`) })}>{b.band.label}</span>
          : null)}
        <span className="nds-runway-targetlbl" style={vars({ '--x': x(target), ...shiftOf('target') })}>{targetWords}</span>
        {DOM_ORDER.flatMap((line) => tags.filter((tag) => tag.line === line)).map((tag) => (
          <span key={tag.line} className={`nds-runway-tag${dropped.has(tag.line) ? ' nds-vh' : ''}`} data-line={tag.line} style={vars(styleOf(tag))}>{tag.text}</span>
        ))}
        {cursor != null && !row && (
          <span className="nds-runway-cursor" style={vars({ '--x': x(cursor), '--y': y(view.now[cursor]) })} />
        )}
      </div>
      {!row && (
        <div className="nds-runway-axis" aria-hidden>
          {view.ticks.filter((k) => !ticksOut.has(k.day)).map((k) => (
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
