'use client'

/** The tab Returns: what comes back of this order, and the money. A row opens the one return window, the same as on the Returns page. */
import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import type { OrderWindowData } from '@nexus/shared/orders'
import { Card, EmptyState, useNarrow } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { centsWords } from '../../fulfillment/_lib/money'
import { ReturnHere } from '../../fulfillment/returns/_asks/OneAsk'
import { dateWords } from '../../messages/_lib/timeWords'
import type { OrderActs } from './useOrderActs'
import s from './orderWindow.module.css'

export function ReturnsPart({ order, acts }: { order: OrderWindowData; acts: OrderActs }) {
  const narrow = useNarrow()
  const [open, setOpen] = useState<string | null>(null)
  const { row, returns, actions } = order
  const size = narrow ? 'md' as const : 'sm' as const
  const make = <Button size={size} touch={narrow} variant={returns.length ? 'secondary' : 'primary'} heldReason={actions.return.held} onClick={() => acts.run('return', row)}><RotateCcw size={13} aria-hidden />Write down a return</Button>
  if (!returns.length) return <EmptyState icon={<RotateCcw size={22} />} title="No return" description={actions.return.held ? `A return is possible later. ${actions.return.held}` : `When the buyer asks on ${row.channelName}, it stands here. They asked in another way? Write it down.`} action={make} />
  return (
    <div className={s.col}>
      <Card header={returns.length > 1 ? `Returns (${returns.length})` : 'The return'} headingLevel={3} padded={false}>
        {returns.map((back) => (
          <div key={back.id} className={s.rate}>
            <span>
              <span className={s.name}>{back.number ?? 'Return without a number'} <Tag tone={back.tone}>{back.words}</Tag></span>
              <span className={s.sub}>{[dateWords(back.at), back.reason, back.items.map((item) => `${item.quantity} × ${item.sku}`).join(', '), back.paidBackCents !== null && `${centsWords(back.paidBackCents, back.currency)} paid back`].filter(Boolean).join(' · ')}</span>
            </span>
            <span className={s.row}>
              <Button size={size} touch={narrow} onClick={() => setOpen(back.id)}>Open the return</Button>
              {back.paidBackCents === null && <Button size={size} touch={narrow} variant="primary" heldReason={actions.refund.held} onClick={() => acts.run('refund', row, back.id)}>Pay back</Button>}
            </span>
          </div>
        ))}
      </Card>
      <div className={s.row}>{make}</div>
      {open && <ReturnHere returnId={open} onClose={() => setOpen(null)} />}
    </div>
  )
}
