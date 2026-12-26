'use client'

/** Where the money of all campaigns goes, place by place, beside what it brings: one bar for money, one for sales, one for orders. */
import type { CSSProperties } from 'react'
import { Button } from '@/design-system/primitives'
import { Card } from '../../../_parts/Card'
import { euro0, int, pct } from '../../../_parts/money/format'
import { dateSaid } from '../../dayparting/_model/clock'
import { NEEDS_MONEY } from '../../../_shared/whole'
import { placeName, PLACES, type PlacesBoard, type Split } from '../_data/places'

export function SplitCard({ s, b, held, weakCount, hidden, onLess }: { s: Split; /** This person may not see money. */ hidden?: boolean; b: PlacesBoard; held: string | null; /** Campaigns that sell well at one place and lose at another. */ weakCount: number; onLess: () => void }) {
  const { total, places, weak, currency } = s, w = weak ? places.find((p) => p.key === weak)! : null, share = (v: number, of: number) => (of ? (v / of) * 100 : 0), late = b.dataThrough && b.dataThrough < b.to
  const lines = [...(currency ? [{ k: 'spend' as const, name: 'Money', f: (v: number) => euro0(v, currency) }, { k: 'sales' as const, name: 'Sales', f: (v: number) => euro0(v, currency) }] : [{ k: 'clicks' as const, name: 'Clicks', f: int }]), { k: 'orders' as const, name: 'Orders', f: int }]
  return (
    <Card title={w ? `${placeName(w.key)} ${w.key === 'page' ? 'cost' : 'costs'} ${pct(share(w.spend, total.spend))} of the money and ${w.key === 'page' ? 'bring' : 'brings'} ${pct(share(w.sales, total.sales))} of the sales` : 'What each place costs and brings'}
      sub={`Sponsored Products, ${b.days} days, ${dateSaid(b.from)} to ${dateSaid(b.dataThrough ?? b.to)}${late ? ': Amazon has not sent the newest days yet' : ''}. Few clicks at a place prove little.${currency ? '' : hidden ? ` ${NEEDS_MONEY}.` : ' These markets pay in different money, so amounts are not added up.'}`}
      right={<Button size="sm" variant="tonal" heldReason={held ?? (weakCount ? null : 'No campaign sells well at one place and loses money at another')} onClick={onLess}>Pay less in the weak places…</Button>}>
      <div className="ads-m-split">
        {lines.map((l) => <div className="line" key={l.k}><span><b>{l.f(total[l.k])}</b><em>{l.name}</em></span><div className="bar" role="img" aria-label={`${l.name}: ${places.map((p) => `${placeName(p.key)} ${l.f(p[l.k])}`).join(', ')}`}>{total[l.k] ? places.filter((p) => p[l.k] > 0).map((p) => <i key={p.key} style={{ flex: p[l.k], '--c': PLACES.find((x) => x.key === p.key)!.color } as CSSProperties}><span className="n">{placeName(p.key)}</span> <span className="v" title={l.f(p[l.k])}>{pct(share(p[l.k], total[l.k]))}</span></i>) : <span className="ads-sub">None in these days</span>}</div></div>)}
        {currency && <div className="line"><span><b>{total.sales ? pct((total.spend / total.sales) * 100) : '–'}</b><em>ACoS</em></span><div className="ads-row ads-m-legend">{places.map((p) => <span key={p.key} className="ads-lv" style={{ '--lv': PLACES.find((x) => x.key === p.key)!.color } as CSSProperties}><i />{placeName(p.key)}: <b>{pct(p.acos)}</b></span>)}</div></div>}
      </div>
    </Card>
  )
}
