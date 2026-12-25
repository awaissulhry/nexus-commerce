'use client'

/**
 * What keeps long names and big numbers in their place on the money pages: a name ends in "…" and is read whole under the
 * pointer and on keyboard focus, a number in a tile takes a smaller letter, a graph counts in thousands when its numbers
 * would not fit beside it, and a column is as wide as its longest number.
 */
import type { ComponentProps, CSSProperties, ReactNode } from 'react'
import { MetricStrip, PerformanceGraph, SummaryTable, type ChartSeries } from '@/design-system/components'
import { Tag } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { Table as Wide } from '../Table'
import { thousands, widthIn } from './room'
import './money.css'

/** The frame says it whole (`_frame/CutNames.tsx`), in a grid the grid does. */
export function Name({ full, href, className }: { full: string; href?: string; className?: string }) {
  return <span className={`ads-m-name${className ? ` ${className}` : ''}`}>{href ? <AdsLink className="ads-link" href={href}>{full}</AdsLink> : full}</span>
}
/** A button whose words change while it works: it is as wide as the longer ones, so nothing beside it moves. */
export const Swap = ({ words, busy, now }: { words: ReactNode; /** What it says while it works. */ busy: string; now: boolean }) => <span className="ads-m-swap"><span aria-hidden={now || undefined} data-off={now || undefined}>{words}</span><span aria-hidden={!now || undefined} data-off={!now || undefined}>{busy}</span></span>
/**
 * A small table whose numbers are never broken: a column with a big number takes the room it needs, the names give it. One of
 * six columns and more is the shared table of the ads pages, which becomes one block for each row when it has no room.
 */
export function Table({ widths, ...p }: ComponentProps<typeof SummaryTable>) {
  const say = { ...p, widths: widths ?? p.columns.map(() => `${(100 / p.columns.length).toFixed(2)}%`) }
  return <div className="ads-m-table">{p.columns.length > 5 ? <Wide {...say} /> : <SummaryTable {...say} />}</div>
}
/** "18:00–23:00" stays on one line: the line may break before it and after it, not inside. */
export const joined = (text: string): string => text.replace(/(\d)–(?=\d)/g, '$1\u2060–\u2060')
/** What happened to a line, in a table: a word or two stand in a tag, a sentence and every refusal are text that goes on in the next line. */
export const Said = ({ tone, children }: { tone: 'positive' | 'neutral' | 'danger'; children: string }) => (tone === 'danger' || children.length > 22 ? <span className={tone === 'danger' ? 'ads-m-bad' : tone === 'positive' ? 'ads-m-good' : undefined}>{children}</span> : <Tag tone={tone}>{children}</Tag>)
export const Fig = ({ children }: { children: string }) => <span className="ads-m-fig" style={{ '--n': widthIn(children).toFixed(1) } as CSSProperties}>{children}</span>
export function Tiles({ metrics, ...rest }: ComponentProps<typeof MetricStrip>) {
  return <div className="ads-m-tiles"><MetricStrip {...rest} metrics={metrics.map((m) => (typeof m.value === 'number' || (typeof m.value === 'string' && !/[a-z]{4}/.test(m.value)) ? { ...m, value: <Fig>{typeof m.value === 'number' ? m.value.toLocaleString('en-GB') : m.value}</Fig> } : m))} /></div>
}
export function Graph({ data, left, right, ...rest }: ComponentProps<typeof PerformanceGraph>) {
  const { rows, per } = thousands(data as never, [left, right])
  const side = (s: ChartSeries): ChartSeries => { const k = per[s.axis ?? 'left']; return k === 1 ? s : { ...s, label: `${s.label}, in thousands`, axisLabel: `${s.axisLabel ?? s.label}, in thousands`, ...(s.format ? { format: (v: number) => s.format!(v * k) } : {}) } }
  return <PerformanceGraph {...rest} data={rows as never} left={side(left)} right={side(right)} />
}
