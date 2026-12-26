'use client'

/** Small parts of the Budget Manager: a number with its bar, very low bids, the curve of a month, held controls. */
import dynamic from 'next/dynamic'
import type { ReactNode } from 'react'
import { Moon } from 'lucide-react'
import { Tag } from '@/design-system/primitives'
import { euro0 } from '../_parts/money/format'
import type { CurvePoint } from './_model/month'
import './manager.css'

/** A number, its part of a whole, and (as a line) where it should be today. */
export const BarNum = ({ value, sub, part, mark, bad }: { value: ReactNode; sub?: ReactNode; part: number | null; mark?: number | null; bad?: boolean }) => (
  <span className="ads-m-bar"><span className="t" data-grows><b>{value}</b><em>{sub}</em></span><span className="b" data-tone={bad ? 'bad' : undefined}>{part != null && <i style={{ width: `${Math.max(0, Math.min(100, part))}%` }} />}{mark != null && <u style={{ left: `${mark}%` }} />}</span></span>
)
export const LowTag = ({ says, title }: { says: string; title?: string }) => <span title={title}><Tag tone="warning"><Moon size={11} aria-hidden style={{ display: 'inline', verticalAlign: '-1px', marginRight: 3 }} />{says}</Tag></span>
/** Everything inside is shown, nothing can be changed. */
export const Held = ({ on, children }: { on: boolean; children: ReactNode }) => (on ? <fieldset className="ads-m-fs" disabled>{children}</fieldset> : <>{children}</>)

/** Drawn with the chart library, which is big: the list of the page does not wait for it. */
const Burn = dynamic(() => import('@/design-system/components/BurnDownChart').then((m) => m.BurnDownChart), { ssr: false, loading: () => null })
export const Curve = ({ data, capCents, currency, height, done }: { data: CurvePoint[]; capCents: number; currency: string | null; height: number; done: number }) => {
  // Beside the curve there is room for six figures: a bigger month is said in millions.
  const big = Math.max(capCents / 100, ...data.flatMap((p) => [p.actual ?? 0, p.expected, p.forecast ?? 0])) >= 1_000_000, short = big && currency ? new Intl.NumberFormat('en-GB', { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 }) : null
  const say = (v: number) => (short ? short.format(v) : euro0(v * 100, currency))
  return <div style={{ minHeight: height }}><Burn data={data} capValue={capCents ? Math.round(capCents / 100) : null} capLabel={capCents ? `Limit ${say(capCents / 100)}` : undefined} format={say} height={height} todayDay={done || null} /></div>
}
export const hourWords = (iso: string | null): string | null => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : null)
/** Under a switch that was moved: the grid's own "Not saved" stands beside it, and these columns are too narrow for that. */
export const Unsaved = () => <em className="ads-m-new">Not saved</em>
