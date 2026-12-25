'use client'

/**
 * What keeps long names and big numbers in their place on the money pages: a name ends in "…" and is read whole under the
 * pointer and on keyboard focus, a number in a tile takes a smaller letter, a graph counts in thousands when its numbers
 * would not fit beside it, and a column is as wide as its longest number.
 */
import type { ComponentProps, CSSProperties } from 'react'
import { MetricStrip, PerformanceGraph, SummaryTable, type ChartSeries } from '@/design-system/components'
import { AdsLink } from '../../_frame'
import { FullName } from '../../rules-automation/bid/_shared/FullName'
import { thousands, widthIn } from './room'
import './money.css'

export function Name({ full, href, cell, className }: { full: string; href?: string; /** The grid cell it stands in: it takes the focus of the cell when it is cut. */ cell?: HTMLElement | null; className?: string }) {
  return <FullName full={full} cell={cell} className={`ads-m-name${className ? ` ${className}` : ''}`}>{href ? <AdsLink className="ads-link" href={href}>{full}</AdsLink> : full}</FullName>
}
/** A button whose words change while it works: it is as wide as the longer ones, so nothing beside it moves. */
export const Swap = ({ words, busy, now }: { words: string; /** What it says while it works. */ busy: string; now: boolean }) => <span className="ads-m-swap"><span aria-hidden={now || undefined} data-off={now || undefined}>{words}</span><span aria-hidden={!now || undefined} data-off={!now || undefined}>{busy}</span></span>
/** A small table whose numbers are never broken: a column with a big number takes the room it needs, the names give it. */
export function Table({ widths, rows, ...p }: ComponentProps<typeof SummaryTable>) {
  // A column of words keeps room for a few letters in a line: its big neighbours may not press it flat. A width in px is that of a tick box.
  const first = p.columns.findIndex((_, i) => !/px$/.test(widths?.[i] ?? '')), words = p.columns.map((_, i) => !/px$/.test(widths?.[i] ?? '') && p.align?.[i] !== 'right')
  return <div className="ads-m-table"><SummaryTable {...p} widths={widths ?? p.columns.map(() => `${(100 / p.columns.length).toFixed(2)}%`)}
    rows={rows.map((r) => ({ ...r, cells: r.cells.map((c, i) => (words[i] ? <div key={i} className="ads-m-cell" style={{ '--least': p.columns.length < 3 ? '64px' : i === first ? '150px' : '88px' } as CSSProperties}>{c}</div> : c)) }))} /></div>
}
/** "18:00–23:00" stays on one line: the line may break before it and after it, not inside. */
export const joined = (text: string): string => text.replace(/(\d)–(?=\d)/g, '$1\u2060–\u2060')
export const Fig = ({ children }: { children: string }) => <span className="ads-m-fig" style={{ '--n': widthIn(children).toFixed(1) } as CSSProperties}>{children}</span>
export function Tiles({ metrics, ...rest }: ComponentProps<typeof MetricStrip>) {
  return <div className="ads-m-tiles"><MetricStrip {...rest} metrics={metrics.map((m) => (typeof m.value === 'string' || typeof m.value === 'number' ? { ...m, value: <Fig>{typeof m.value === 'number' ? m.value.toLocaleString('en-GB') : m.value}</Fig> } : m))} /></div>
}
export function Graph({ data, left, right, ...rest }: ComponentProps<typeof PerformanceGraph>) {
  const { rows, per } = thousands(data as never, [left, right])
  const side = (s: ChartSeries): ChartSeries => { const k = per[s.axis ?? 'left']; return k === 1 ? s : { ...s, label: `${s.label}, in thousands`, axisLabel: `${s.axisLabel ?? s.label}, in thousands`, ...(s.format ? { format: (v: number) => s.format!(v * k) } : {}) } }
  return <PerformanceGraph {...rest} data={rows as never} left={side(left)} right={side(right)} />
}
