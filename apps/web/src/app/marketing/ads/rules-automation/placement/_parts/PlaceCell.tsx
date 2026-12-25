'use client'

/** One place of a campaign in a cell of the list: its %, and what it brings. A number that would not hold is no box: it says who sets it. */
import { Clock } from 'lucide-react'
import { euro0, pct } from '../../../_parts/money/format'
import { EditNum } from '../../../_parts/money/parts'
import { acosAt, at, bestOf, placeName, planned, shutOf, verdictOf, type PlaceCamp, type PlaceKey } from '../_data/places'
import { pctFault } from '../_model/draft'

export function PlaceCell({ c, place, value, onChange }: { c: PlaceCamp; place: PlaceKey; /** The new number while it is not sent. */ value: number | null; onChange: (v: number | null) => void }) {
  const n = at(c, place), acos = acosAt(c, place), v = verdictOf(c, place), best = bestOf(c) === place, range = planned(c, place) ? c.plan!.range[place]! : null, changed = value !== n.pct, label = `${placeName(place)}, ${c.name}`, money = c.currency
  const says = v === 'none' ? 'No numbers' : v === 'few' ? `${n.clicks} ${n.clicks === 1 ? 'click' : 'clicks'}, few` : v === 'noSale' ? 'No sale' : acos == null ? `${n.orders} ${n.orders === 1 ? 'order' : 'orders'}` : `ACoS ${pct(acos)}${v === 'loses' ? ', loses' : best ? ', best' : ''}`
  const plan = range && (range.from === range.to ? `plan: always ${range.to}%` : `plan: ${range.from} to ${range.to}%`), under = plan ?? (changed ? `was +${n.pct}%, not sent` : v === 'none' ? (n.read ? 'No click' : 'Amazon sent none') : n.spendCents === undefined ? `${n.orders} ${n.orders === 1 ? 'order' : 'orders'}` : `${euro0(n.spendCents, money)} → ${euro0(n.salesCents, money)}`)
  return (
    <span className="ads-m-place">
      {range ? <span className="set" title={`The hourly plan “${c.plan!.name}” sets this. A number typed here is gone in 15 minutes`}><Clock size={13} aria-hidden />+{n.pct}%</span> : <EditNum value={value} was={n.pct} quiet unit="%" w={70} label={label} held={shutOf(c, place)} bad={changed ? pctFault(value) : null} onChange={onChange} />}
      <span className="res"><b className={v === 'loses' || v === 'noSale' ? 'ads-m-bad' : v === 'few' || v === 'none' ? 'ads-muted' : best ? 'ads-m-good' : undefined}>{says}</b><em>{under}{place === 'top' && <span title="Amazon’s own number: in how many of 100 searches your ad stood at the top"> · {c.seenPct == null ? 'not measured' : `seen ${Math.round(c.seenPct)}%`}</span>}</em></span>
    </span>
  )
}
