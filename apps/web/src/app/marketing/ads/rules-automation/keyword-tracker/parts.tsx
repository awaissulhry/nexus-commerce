'use client'

/** Small pieces of the page Rank & share: a share with its bar and how it moved, the sign of a search, the week of a number. */
import type { ReactNode } from 'react'
import { ArrowDownRight, ArrowUpRight, Eye } from 'lucide-react'
import { Tag, Tooltip } from '@/design-system/primitives'
import { ActCell, Two } from '../_searches/parts'
import { plural } from '../_searches/words'
import type { ActOf } from '../_searches/useActs'
import { bidsSaid, change, changeWords, int, lastDay, pct, signOf, type Row } from './rank'
import type { Kind } from './useRankTasks'

export type RankAct = ActOf<Row, Kind>
/** The bar is full at 20% of all views: almost no search has more. */
const FULL = 0.2
export function Moved({ v, weeks }: { v: number | null; weeks?: number | null }) {
  if (v === null) return null
  const gap = weeks ? <span className="ads-small ads-muted">in {weeks} weeks</span> : null
  if (!v) return <><span className="ads-r-move">same</span>{gap}</>
  return <><span className="ads-r-move" data-good={v > 0}>{v > 0 ? <ArrowUpRight size={12} aria-hidden /> : <ArrowDownRight size={12} aria-hidden />}{v > 0 ? '+' : '−'}{Math.abs(v).toFixed(1)}<span className="ads-sr"> points</span></span>{gap}</>
}
const NONE = {
  outside: { a: 'Outside the report', b: () => 'not counted for us', why: 'Buyers searched it. Amazon counts only some of your products here, and none of these is in this search. So it is a gap in the report, not a zero' },
  week: { a: 'None this week', b: (r: Row) => (r.seen ? `last ${pct(r.seen.share)} on ${lastDay(r.seen.week)}` : ''), why: 'Amazon sent no line of yours for this search this week. That is not a zero' },
  never: { a: 'Never measured', b: () => 'this is not zero', why: 'Amazon never sent a share of yours for this search. You may be too far down, or not there at all' },
} as const
export function ShareCell({ r }: { r: Row }) {
  if (r.share === null) { const n = NONE[r.none ?? 'never']; return <Tooltip label={n.why} portal><span className="ads-r-none"><Two right a={<span className="ads-muted">{n.a}</span>} b={n.b(r)} /></span></Tooltip> }
  return <span className="ads-r-share"><span><b>{pct(r.share)}</b><Moved v={r.move} weeks={r.gapWeeks} /></span><i aria-hidden><i style={{ width: `${Math.min(100, (r.share / FULL) * 100)}%` }} /></i></span>
}
export const noShare = (r: Row): { title: string; why: string } => ({ title: NONE[r.none ?? 'never'].a, why: NONE[r.none ?? 'never'].why })
/** The number, and below it a small word; the words of a row that was just changed cover both. */
export function SignCell({ r, act }: { r: Row; act?: RankAct | null }) {
  if (act) return <ActCell act={act} />
  const s = signOf(r)
  return s ? <Tooltip label={s.says} portal><span tabIndex={-1}><Tag tone={s.tone}>{s.word}</Tag></span></Tooltip> : <span className="ads-muted" title="Nexus found nothing special">–</span>
}
/** Under the name of a word: our best product in it, or that you watch it. */
export const underName = (r: Row, market: boolean): ReactNode => (market
  ? r.watched.length ? <span className="ads-r-eye"><Eye size={12} aria-hidden /> You watch it</span> : r.products ? `${plural(r.products, 'product')} of yours` : 'None of your products shows'
  : r.best ? `Best: ${r.best.name}${r.products > 1 ? `, and ${r.products - 1} more` : ''}` : 'None of your products shows')
export const searchesUnder = (r: Row): string => { const p = changeWords(change(r.searches, r.before)), when = r.gapWeeks ? `${r.gapWeeks} weeks before` : 'last week'; return !p ? 'no week to compare' : p === 'same' ? `same as ${when}` : `${p} to ${when}` }
export const cardSub = (r: Row): string => (r.best ? `Best: ${r.best.name}` : 'None of your products shows')
export { bidsSaid, int, pct }
