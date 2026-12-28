'use client'

/** Stock: how long the pieces last against the next delivery, how old they are, when it was sold out, whom buyers take instead. */
import { LockKeyhole, Truck } from 'lucide-react'
import type { AdsProductFacts, AdsProductStock } from '@nexus/shared/ads-products'
import { RunwayChart } from '@/design-system/charts/runway'
import { Button, Tag } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { Card } from '../../_parts/Card'
import { NotRead } from '../../_parts/states'
import { Table } from '../../_parts/Table'
import { listOf, plural } from '../../_today/values'
import { count, dayWords, whenWords } from '../../campaigns/_manager/format'
import type { Read } from '../../rules-automation/dayparting/_data/api'
import { ADS, PRODUCTS } from '../_list/model'
import { DoNow, Got } from './parts'

const DAY = 86_400_000
/** Days from today to a day; one that is over is 0. */
export const daysTo = (day: string, now: number): number => Math.max(0, Math.round((Date.parse(`${day}T00:00:00Z`) - Math.floor(now / DAY) * DAY) / DAY))
export function StockTab({ id, name, facts, read, now = Date.now() }: { id: string; name: string; facts: AdsProductFacts | null; read: Read<AdsProductStock>; now?: number }) {
  return (
    <>
      <DoNow id={id} facts={facts} only={['sold_out', 'ends_soon', 'old_stock']} onCost={() => undefined} />
      <Got read={read} what="its stock" rows={8}>{(s) => {
        const come = s.arrivals.filter((a) => !a.late), late = s.arrivals.filter((a) => a.late), next = come[0], gap = next && s.days !== null ? daysTo(next.day, now) - s.days : 0
        const title = s.units === null ? 'Its stock is not known' : s.units <= 0 ? 'Sold out' : s.days === null ? plural(s.units, 'piece') : gap > 0 ? `Ends ${plural(gap, 'day')} before the next delivery` : `${plural(s.days, 'day')} of stock`
        return (
          <>
            {s.unread.length > 0 && <NotRead what={listOf(s.unread).replace(/^./, (c) => c.toUpperCase())} onRetry={() => void read.again()}>What stands below is right. What is missing says “Not known”.</NotRead>}
            <Card title={title} sub={s.units === null ? undefined : `${plural(s.units, 'piece')}: ${count(s.atAmazon)} at Amazon, ${count(s.here)} here. ${next ? `${count(next.units)} more on ${dayWords(next.day)}.` : 'No delivery is planned.'}`} right={<Button size="sm" asChild><AdsLink href="/fulfillment/replenishment"><Truck size={13} aria-hidden /> Order in Commerce</AdsLink></Button>}>
              {s.units !== null && s.perDay ? <RunwayChart label={`Stock of ${name}`} speed={s.perDay} onHand={Math.max(0, s.units)} inbound={come.map((a) => ({ day: daysTo(a.day, now), units: a.units }))} targetDays={30} startDate={new Date(now)} bands={[{ until: 14, tone: 'bad', label: 'Ends soon' }, { until: 30, tone: 'warn', label: '' }, { until: 400, tone: 'neutral', label: '' }]} /> : <p className="ads-sub">{s.units === null ? 'Try again later.' : 'It sells too little to say how long it lasts.'}</p>}
              {late.length > 0 && <p className="ads-check warn"><Truck size={14} aria-hidden /><span><b>{plural(late.length, 'delivery', 'deliveries')} {late.length === 1 ? 'is' : 'are'} late:</b> {late.map((a) => `${count(a.units)} for ${dayWords(a.day)}`).join(', ')}. The picture does not count them.</span></p>}
              <p className="ads-p-note"><LockKeyhole size={13} aria-hidden /><span>Nexus reads these numbers. It never changes how many pieces are at Amazon.</span></p>
            </Card>
            <div className="ads-p-two">
              <Card title="Lower the ads when it ends soon" sub="By your own press. You see each bid before you say yes, and you give them back when the goods are here." right={<Tag>By itself: planned</Tag>}>
                <div className="ads-row"><Button size="sm" asChild><AdsLink href={`${ADS}/campaigns?level=keywords&product=${encodeURIComponent(id)}`}>Its bids</AdsLink></Button>{s.units !== null && s.units <= 0 && <Button size="sm" variant="tonal" asChild><AdsLink href={`${ADS}/health?win=hold-${encodeURIComponent(id)}`}>Put all bids low…</AdsLink></Button>}</div>
                <p className="ads-sub">A product that is sold out keeps its campaigns: very low bids, never a pause.</p>
              </Card>
              <Card title="Old stock" sub={s.ages ? `Pieces at Amazon by age, ${whenWords(s.ages.at)}. Over 180 days they cost more.` : 'Pieces at Amazon by age.'}>
                {!s.ages ? <p className="ads-sub">Amazon sent no report about it.</p> : <div className="ads-p-ages">{([['Up to 90 days', s.ages.to90, 'ok'], ['91 to 180', s.ages.to180, 'mid'], ['Over 180', s.ages.over180, 'old']] as const).map(([k, n, tone]) => <span key={k} data-a={tone} data-zero={!n || undefined} style={{ flex: Math.max(n, (s.ages!.to90 + s.ages!.to180 + s.ages!.over180) * 0.2, 1) }}><i /><b>{count(n)}</b><em>{k}</em></span>)}</div>}
              </Card>
            </div>
            <div className="ads-p-two">
              <Card title="Sister product" sub="Which product do buyers take when this one is gone?" right={<Button size="sm" asChild><AdsLink href={`/products/${encodeURIComponent(id)}`}>Choose in Commerce</AdsLink></Button>}>{!s.sisters.length ? <p className="ads-sub">{s.unread.includes('sister products') ? 'Not known.' : 'Not chosen.'}</p> : <ul className="ads-p-watch">{s.sisters.map((x) => <li key={x.id}><span className="t"><b><AdsLink className="ads-link" href={`${PRODUCTS}/${encodeURIComponent(x.id)}`}>{x.name}</AdsLink></b><em>{x.sharePct} of 100 buyers take it</em></span><b className="n">{x.days === null ? 'Stock not known' : `${plural(x.days, 'day')} of stock`}</b></li>)}</ul>}</Card>
              <Card title="Sold out in the last year" sub={s.soldOut.length ? 'Each size that was gone, newest first.' : undefined}>{!s.soldOut.length ? <p className="ads-sub">{s.unread.includes('sold-out days') ? 'Not known.' : 'No size was.'}</p> : <Table narrow label="Sold out in the last year" density="roomy" columns={['Size', 'From', 'To']} rows={s.soldOut.slice(0, 8).map((o, i) => ({ id: `${o.sku}${i}`, cells: [<b key="b">{o.sku}</b>, dayWords(o.from), o.to ? dayWords(o.to) : <Tag key="t" tone="danger">Still gone</Tag>] }))} />}</Card>
            </div>
          </>
        )
      }}</Got>
    </>
  )
}
