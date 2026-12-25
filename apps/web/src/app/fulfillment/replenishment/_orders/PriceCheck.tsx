'use client'

/**
 * Purchase orders › "Look at these prices": orders the nightly robot or a rule made, whose price differs from the supplier's
 * own price of today. Shown until a person has looked; an order they looked at does not come back.
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, Eye } from 'lucide-react'
import { Banner, Modal, SummaryTable, useNarrow, useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { ORDERS_API, request, wordsOf } from '../_buying/api'
import { amount, plural, signed } from '../_buying/buyingWords'
import type { Cents } from '../_buying/types'
import s from '../_buying/buying.module.css'

interface Line { sku: string; quantity: number; orderedAtCents?: Cents; supplierPriceCents?: Cents; differenceCents?: Cents }
interface Check { count: number; rows: Array<{ orderId: string; number: string; supplier: string | null; currency: string; robot: string; lines: Line[]; differenceCents?: Cents }> }

export function PriceCheck({ onOpen, held }: { onOpen: (id: string) => void; held: string | null }) {
  const narrow = useNarrow()
  const { toast } = useToast()
  const [check, setCheck] = useState<Check | null>(null)
  const [open, setOpen] = useState(false)
  const read = useCallback(() => { void request<Check>('GET', `${ORDERS_API}/price-check`).then(setCheck).catch(() => undefined) }, [])
  useEffect(read, [read])
  if (!check?.count) return null
  const looked = async () => {
    const before = check
    setCheck(null); setOpen(false)
    try { await request('POST', `${ORDERS_API}/price-check/looked`, { orderIds: before.rows.map((r) => r.orderId) }); toast('Good. They are not shown again.', 'success') } catch (e) { setCheck(before); toast(wordsOf(e), 'danger') }
  }
  const doneButton = <Button variant="primary" touch={narrow} heldReason={held} onClick={() => void looked()}><Check size={14} aria-hidden /> I looked at these</Button>
  return (
    <>
      <Banner tone="warning" title="Look at these prices" action={<Button size="sm" touch={narrow} onClick={() => setOpen(true)}><Eye size={13} aria-hidden /> Look</Button>}>
        {plural(check.count, 'order')} made by Nexus {check.count === 1 ? 'has' : 'have'} another price than the supplier&apos;s own price now: {check.rows.slice(0, 3).map((r) => r.number).join(', ')}{check.count > 3 ? ` and ${check.count - 3} more` : ''}.
      </Banner>
      {open && (
        <Modal open onClose={() => setOpen(false)} size="lg" initialFocus="dialog" title="Look at these prices" subtitle="Orders that Nexus made by itself. The price may be wrong, or the supplier has a new price list."
          footer={<div className={s.foot}><span className={`${s.muted} ${s.footAlone}`}>After your press they are not shown again.</span><span className={s.grow} /><Button touch={narrow} onClick={() => setOpen(false)}>Later</Button>{doneButton}</div>}>
          <SummaryTable label="Orders with another price" stackOnPhone density="roomy" columns={['Order', 'Supplier', 'Product', 'Pieces', 'In the order', 'Their price', 'Together']} align={[undefined, undefined, undefined, 'right', 'right', 'right', 'right']}
            rows={check.rows.flatMap((r) => r.lines.map((l, i) => ({ id: `${r.orderId}-${l.sku}`, cells: [i ? '' : <Button key="o" variant="link" inline className={s.tap} onClick={() => onOpen(r.orderId)}><b>{r.number}</b></Button>, i ? '' : r.supplier ?? 'No supplier', l.sku, l.quantity, amount(l.orderedAtCents, r.currency), amount(l.supplierPriceCents, r.currency), l.differenceCents == null ? amount(l.differenceCents, r.currency) : <b key="d" className={l.differenceCents > 0 ? s.bad : s.good}>{signed(l.differenceCents, r.currency)}</b>] })))} />
        </Modal>
      )}
    </>
  )
}
