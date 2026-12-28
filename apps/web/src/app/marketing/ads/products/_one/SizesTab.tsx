'use client'

/** Sizes and colours: who finds their size, what comes back and why, and where the ads can spend less on one colour. */
import { useState } from 'react'
import { LockKeyhole } from 'lucide-react'
import type { AdsProductFacts, AdsProductSizes } from '@nexus/shared/ads-products'
import { Button, SegmentedControl, Tag } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { Card } from '../../_parts/Card'
import { NotRead } from '../../_parts/states'
import { Table } from '../../_parts/Table'
import { listOf } from '../../_today/values'
import { count, percent } from '../../campaigns/_manager/format'
import type { Read } from '../../rules-automation/dayparting/_data/api'
import { ADS } from '../_list/model'
import { LINE } from './one'
import { DoNow, Got, SizeRun } from './parts'

export function SizesTab({ id, facts, read, onCost }: { id: string; facts: AdsProductFacts | null; read: Read<AdsProductSizes>; onCost: () => void }) {
  const [show, setShow] = useState<'stock' | 'back'>('stock'), out = !!facts?.stock && facts.stock.units <= 0, bids = `${ADS}/campaigns?level=keywords&product=${encodeURIComponent(id)}`
  return (
    <>
      <DoNow id={id} facts={facts} only={['sizes']} onCost={onCost} />
      <Card title={!facts ? 'Its sizes could not be read' : out ? 'All sizes are sold out' : facts.servedPct === null ? 'Sizes and colours' : `${facts.servedPct} of 100 buyers find their size`} sub={show === 'stock' ? 'The bar shows how many buyers want this size in a year. The number is the stock of today.' : 'What came back in the last 12 months.'} right={<SegmentedControl size="sm" ariaLabel="Show" value={show} onChange={(v) => setShow(v as 'stock')} options={[{ value: 'stock', label: 'Stock' }, { value: 'back', label: 'Returns' }]} />}>
        {show === 'stock' ? facts?.colours.length ? <SizeRun colours={facts.colours} action={(_c, served) => (served !== null && served < LINE && !out ? <Tag tone="warning">Few find theirs</Tag> : <span className="ads-sub">{out ? 'Sold out' : 'Complete enough'}</span>)} /> : <p className="ads-sub">{facts ? 'It has one size.' : 'Try again later.'}</p>
          : <Got read={read} what="its returns">{(r) => (r.unread.includes('returns') || r.unread.includes('sales') ? <NotRead what="Its returns" onRetry={() => void read.again()} /> : !r.sizes.length ? <p className="ads-sub">Nothing was sold and nothing came back.</p> : <><Table label="Returns by size" density="roomy" stackOnPhone columns={['Size', 'Sold', 'Came back', 'Of 100 sold', 'Too small', 'Too large']} align={[undefined, 'right', 'right', 'right', 'right', 'right']} rows={r.sizes.slice(0, 40).map((x) => ({ id: `${x.colour}|${x.size}`, cells: [<b key="b">{[x.colour, x.size].filter(Boolean).join(', ') || 'One size'}</b>, count(x.sold), count(x.back), x.pct === null ? '–' : r.normalPct !== null && x.back >= 3 && x.pct > r.normalPct * 1.5 ? <Tag key="t" tone="warning">{percent(x.pct, 1)}</Tag> : percent(x.pct, 1), x.small || '–', x.large || '–'] }))} />{r.normalPct !== null && <p className="ads-sub">In this category {percent(r.normalPct, 1)} comes back.</p>}</>)}</Got>}
        <p className="ads-p-note"><LockKeyhole size={13} aria-hidden /><span>Sizes that are gone stay in the campaigns. Amazon does not show them, so they cost nothing, and they are back at once when the stock is back.</span></p>
      </Card>
      <Got read={read} what="its ad groups" rows={3}>{(r) => (
        <Card title="Where can you spend less on one colour?" sub="A bid belongs to an ad group, not to a colour." right={<Button size="sm" asChild><AdsLink href={bids}>Its bids</AdsLink></Button>}>
          {r.unread.length > 0 && !r.groups.length ? <NotRead what={listOf(r.unread).replace(/^./, (c) => c.toUpperCase())} onRetry={() => void read.again()} /> : !r.groups.length ? <p className="ads-sub">Its sizes have no colour, or it has no Amazon ads.</p> : <Table narrow label="Colours and ad groups" density="roomy" stackOnPhone columns={['Colour', 'Own ad groups', 'Shared with others', 'So you can']} widths={['28%', '18%', '22%', '32%']} align={[undefined, 'right', 'right', 'left']} rows={r.groups.map((g) => ({ id: g.colour, cells: [<b key="b">{g.colour}</b>, g.own, g.shared, !g.own && !g.shared ? 'Nothing, it has no ads' : !g.own ? 'Change only all colours together' : g.shared ? `Change ${g.own} of ${g.own + g.shared}` : 'Change all its bids'] }))} />}
          <p className="ads-sub">On eBay one listing has one ad for all sizes and colours. There you can only lower the rate of the whole listing. <b>Planned:</b> Nexus lowers a colour by itself.</p>
        </Card>)}</Got>
    </>
  )
}
