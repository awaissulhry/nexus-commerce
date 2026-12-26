'use client'

/** What the Brain learned from your own orders and clicks: hours, places, late sales. Only to look at. */
import { useState } from 'react'
import type { AdsBrainProduct } from '@nexus/shared/ads-brain'
import { Listbox } from '@/design-system/components'
import { Skeleton, Tag } from '@/design-system/primitives'
import { Card } from '../../_parts/Card'
import { NotRead } from '../../_parts/states'
import { Table } from '../../_parts/Table'
import { Planned } from '../../_today/Step'
import { useRead } from '../../campaigns/_manager/read'
import { placeOf } from './brainWords'
import { learnedOf, type HoursView, type LateView } from './learnedWords'

export function Learned({ rows }: { rows: readonly AdsBrainProduct[] }) {
  const [pick, setPick] = useState<string | null>(null), p = rows.find((r) => r.id === pick) ?? rows[0] ?? null, q = p ? `market=${p.market}&productId=${encodeURIComponent(p.productId)}` : '', hours = useRead<HoursView>(p ? `/advertising/automation/brain/bid-brain/hour-factors?${q}` : null, { strict: true }), late = useRead<LateView>(p ? `/advertising/automation/brain/bid-brain/calibration?${q}` : null, { strict: true })
  if (!p) return null
  const wait = (!hours.data && !hours.error) || (!late.data && !late.error), lines = learnedOf(hours.data, late.data)
  return (
    <Card title="What it learned" sub={<>From your own orders and clicks. <Planned>Say that a thing is not true: </Planned></>} right={<Listbox size="sm" width={280} ariaLabel="Product" value={p.id} onChange={setPick} options={rows.map((r) => ({ value: r.id, label: placeOf(r) }))} />}>
      {(hours.error || late.error) && <NotRead what={[hours.error && !hours.data ? 'The hours and places' : null, late.error && !late.data ? 'The late sales' : null].filter(Boolean).join(' and ') || 'The newest numbers'} onRetry={() => { hours.again(); late.again() }}>The Brain works on as before.</NotRead>}
      {wait ? <Skeleton height={160} /> : !lines.length ? <p className="ads-sub">Nothing yet for this product. It needs more orders: about 14 days with clicks.</p>
        : <Table label="What the Brain learned" columns={['About', 'It learned', 'From', 'So it does this', 'How sure']} widths={['12%', '32%', '22%', '22%', '12%']} rows={lines.map((l) => ({ id: l.id, cells: [<Tag key="t">{l.about}</Tag>, <b key="b">{l.learned}</b>, l.from, l.does, l.sure] }))} />}
    </Card>
  )
}
