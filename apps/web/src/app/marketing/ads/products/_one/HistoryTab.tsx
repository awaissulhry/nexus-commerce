'use client'

/** History: ads, price, stock, photos and stage on one line, newest first. */
import { useMemo, useState } from 'react'
import type { AdsHappened, AdsProductHistory } from '@nexus/shared/ads-products'
import type { AdsTodayChange } from '@nexus/shared/ads-today'
import { EmptyState } from '@/design-system/components'
import { Button, SegmentedControl, Tag } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { Card } from '../../_parts/Card'
import { NotRead } from '../../_parts/states'
import { Table } from '../../_parts/Table'
import { changeWords, MAKER, titleOf, underOf } from '../../_today/change'
import { listOf } from '../../_today/values'
import { count, whenCap } from '../../campaigns/_manager/format'
import { keywordWords } from '../../campaigns/_manager/levels'
import type { Read } from '../../rules-automation/dayparting/_data/api'
import { ADS } from '../_list/model'
import { happenedWords, KIND } from './one'
import { Got } from './parts'

const HELP = { better: ['positive', 'Better'], same: ['neutral', 'The same'], worse: ['danger', 'Worse'], early: ['info', 'Too early'] } as const
/** A change of the ads has the words of the Change log. */
const asLog = (h: AdsHappened): AdsTodayChange => ({ id: h.id, at: h.at, channel: 'amazon', market: h.market, currency: h.currency, maker: (h.maker ?? 'engine') as AdsTodayChange['maker'], by: h.by, makerId: null, what: h.what, name: keywordWords(h.name ?? ''), campaign: h.campaignId ? { id: h.campaignId, name: h.name ?? '' } : null, unit: h.unit, before: h.before, after: h.after, why: null, evidence: null, went: h.what === 'note' ? 'note' : 'arrived', error: null, tries: null, back: { can: 'no', why: '' }, count: h.n, run: null })
export function happenedLine(h: AdsHappened): { what: string; under: string; change: string; by: string } {
  const by = h.by ?? (h.maker ? MAKER[h.maker as keyof typeof MAKER] ?? h.maker : h.kind === 'stock' ? '–' : 'Nobody wrote down who')
  if (h.kind !== 'ads') return { ...happenedWords(h), under: '', by }
  const c = asLog(h); return { what: titleOf(c), under: `${underOf(c)}${h.n > 1 ? `, ${count(h.n)} at once` : ''}`, change: changeWords(c), by }
}
export function HistoryTab({ id, read, what, onWhat }: { id: string; read: Read<AdsProductHistory>; what: 'all' | 'ads' | 'shop'; onWhat: (v: 'all' | 'ads' | 'shop') => void }) {
  const [many, setMany] = useState(30), lines = read.data?.lines, shown = useMemo(() => (lines ?? []).filter((h) => what === 'all' || (what === 'ads') === (h.kind === 'ads' || h.kind === 'stage')), [lines, what]), now = useMemo(() => new Date(), [])
  return (
    <Got read={read} what="its history" rows={9}>{(d) => (
      <>
        {d.unread.length > 0 && <NotRead what={listOf(d.unread).replace(/^./, (c) => c.toUpperCase())} onRetry={() => void read.again()}>The other lines are right. What is missing does not mean that nothing happened.</NotRead>}
        <Card title="Everything that happened" sub="Ads, price, stock, photos and stage on one line, newest first. What an hourly plan does each hour is left out." right={<SegmentedControl size="sm" ariaLabel="Show" value={what} onChange={(v) => { onWhat(v as 'all'); setMany(30) }} options={[{ value: 'all', label: 'All' }, { value: 'ads', label: 'Ads' }, { value: 'shop', label: 'Price, stock, photos' }]} />}>
          {!shown.length ? <EmptyState title="Nothing happened" description="Nothing of this kind was changed in these days." /> : <Table label="History" density="roomy" stackOnPhone columns={['When', 'Kind', 'What', 'Change', 'By', 'Did it help?']} widths={['14%', '10%', '34%', '17%', '14%', '11%']} rows={shown.slice(0, many).map((h) => { const w = happenedLine(h); return { id: h.id, cells: [whenCap(h.at, now), <Tag key="k">{KIND[h.kind]}</Tag>, <span key="w" className="ads-two-line ads-wraps"><b>{w.what}</b>{w.under && <em>{w.under}</em>}</span>, w.change, w.by, h.help ? <Tag key="h" tone={HELP[h.help][0]}>{HELP[h.help][1]}</Tag> : <span key="h" className="ads-muted">Not judged</span>] } })} />}
          {shown.length > many && <div><Button size="sm" onClick={() => setMany((n) => n + 50)}>Show {Math.min(50, shown.length - many)} more</Button></div>}
          <p className="ads-sub">{d.total > d.lines.length ? `The newest ${count(d.lines.length)} of ${count(d.total)}. ` : ''}To take back a change of the ads: <AdsLink className="ads-link" href={`${ADS}/changelog?product=${encodeURIComponent(id)}`}>Change log</AdsLink>.</p>
        </Card>
      </>)}</Got>
  )
}
