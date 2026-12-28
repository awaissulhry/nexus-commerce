'use client'

/** One place of a campaign in a cell of the list: its %, and what it brings. A number that would not hold is no box: it says who sets it. */
import { Clock } from 'lucide-react'
import { euro0, pct } from '../../../_parts/money/format'
import { fitWidth } from '../../../_parts/fitWidth'
import { EditNum } from '../../../_parts/money/parts'
import { acosAt, at, bestOf, placeName, planned, shutOf, verdictOf, type PlaceCamp, type PlaceKey } from '../_data/places'
import { pctFault } from '../_model/draft'

/** What stands beside the %: the ACoS or why there is none, what the place cost and brought (or what the plan does), and how often the ad was seen at the top. */
export function wordsOf(c: PlaceCamp, place: PlaceKey, value: number | null = at(c, place).pct) {
  const n = at(c, place), acos = acosAt(c, place), v = verdictOf(c, place), best = bestOf(c) === place, range = planned(c, place) ? c.plan!.range[place]! : null, changed = value !== n.pct, money = c.currency
  const says = v === 'none' ? 'No numbers' : v === 'few' ? `${n.clicks} ${n.clicks === 1 ? 'click' : 'clicks'}, few` : v === 'noSale' ? 'No sale' : acos == null ? `${n.orders} ${n.orders === 1 ? 'order' : 'orders'}` : `ACoS ${pct(acos)}${v === 'loses' ? ', loses' : best ? ', best' : ''}`
  const plan = range && (range.from === range.to ? `plan: always ${range.to}%` : `plan: ${range.from} to ${range.to}%`)
  const under = plan ?? (changed ? `was +${n.pct}%, not sent` : n.old != null ? `was +${n.old}%, on its way` : v === 'none' ? (n.read ? 'No click' : 'Amazon sent none') : n.spendCents === undefined ? `${n.orders} ${n.orders === 1 ? 'order' : 'orders'}` : `${euro0(n.spendCents, money)} → ${euro0(n.salesCents, money)}`)
  return { n, v, best, range, changed, says, under, seen: place === 'top' && !changed && n.old == null ? ` · ${c.seenPct == null ? 'not measured' : `seen ${Math.round(c.seenPct)}%`}` : '' }
}
/** The column of a place is as wide as its longest line: these numbers are never cut. */
export function placeRoom(rows: readonly PlaceCamp[], place: PlaceKey): number {
  const box = rows.some((c) => at(c, place).pct > 99 && !shutOf(c, place) && !planned(c, place)) ? 124 : 112 // "150 %" needs a wider box
  return Math.max(fitWidth(rows.map((c) => { const w = wordsOf(c, place); return w.under + w.seen }).concat(rows.map((c) => `was +${at(c, place).pct}%, not sent`)), { min: place === 'top' ? 284 : 220, max: 640, more: box + 4, px: 11.5, weight: 400 }), fitWidth(rows.map((c) => wordsOf(c, place).says), { min: 0, max: 640, more: box }))
}

export function PlaceCell({ c, place, value, onChange }: { c: PlaceCamp; place: PlaceKey; /** The new number while it is not sent. */ value: number | null; onChange: (v: number | null) => void }) {
  const { n, v, best, range, changed, says, under, seen } = wordsOf(c, place, value), label = `${placeName(place)}, ${c.name}`
  return (
    <span className="ads-m-place">
      {range ? <span className="set" title={`The hourly plan “${c.plan!.name}” sets this. A number typed here is gone in 15 minutes`}><Clock size={13} aria-hidden />+{n.pct}%</span> : <EditNum value={value} was={n.pct} quiet none="–" unit="%" w={70} label={label} held={shutOf(c, place)} bad={changed ? pctFault(value) : null} onChange={onChange} />}
      <span className="res"><b className={v === 'loses' || v === 'noSale' ? 'ads-m-bad' : v === 'few' || v === 'none' ? 'ads-muted' : best ? 'ads-m-good' : undefined}>{says}</b><em>{under}{seen && <span title="Amazon’s own number: in how many of 100 searches your ad stood at the top">{seen}</span>}</em></span>
    </span>
  )
}
