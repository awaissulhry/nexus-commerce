'use client'

/** "Add cost": one cost for every size of the product that has none. The profit is counted again at once, also of the old days. */
import { useState } from 'react'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { NOT_AN_AMOUNT, amountError, typedCents } from '@/lib/typed-money'
import type { ProfitProduct } from '../_lib/answers'
import { send } from '../_lib/api'
import { euros, plural, shortTitle } from '../_lib/words'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { useOffer } from '../_shell/InsightsShell'
import f from '../_parts/insights.module.css'
import s from './profit.module.css'

const write = async (ids: readonly string[], cents: number | null): Promise<string | null> => {
  const answer = await send<{ updated: number; skipped: number }>('PATCH', '/products/costs', { updates: ids.map((productId) => ({ productId, costPrice: cents === null ? null : cents / 100 })) })
  if (answer.error !== null) return answer.error
  return answer.data.skipped ? `${plural(answer.data.skipped, 'size')} did not take the cost. Try again.` : null
}

export function CostWindow({ product, onClose, onChanged }: { product: ProfitProduct; onClose: () => void; onChanged: () => void }) {
  const offer = useOffer()
  const [typed, setTyped] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const cents = typedCents(typed)
  const good = typeof cents === 'number' && cents > 0
  const without = product.sizes.filter((z) => z.goods === null)
  const pieces = without.reduce((n, z) => n + z.pieces, 0), sales = without.reduce((n, z) => n + z.sales, 0)
  const after = good ? (product.profit ?? 0) + product.notCounted - cents * pieces : null
  const ids = product.withoutCostIds
  const save = async () => {
    if (!good) return
    setBusy(true)
    const wrong = await write(ids, cents)
    setBusy(false)
    onChanged()
    if (wrong) { setProblem(wrong); return }
    onClose()
    offer('Cost saved. The profit is counted again.', async () => { const bad = await write(ids, null); onChanged(); return bad })
  }
  return (
    <Modal open onClose={onClose} size="sm" sheet title={`Add cost: ${shortTitle(product.name)}`} subtitle={[product.sub, product.sku].filter(Boolean).join(' · ') || undefined}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Saving…' : cents === null ? 'Type the cost first' : !good ? amountError(typed) ?? NOT_AN_AMOUNT : null} onClick={() => void save()}><SteadyWords now={busy ? 'Saving…' : 'Save cost'} all={['Save cost', 'Saving…']} /></Button></>}>
      <div className={s.form}>
        {problem && <Banner tone="danger" title={problem} />}
        <Field label="What one piece costs you, without VAT" hint={`${ids.length === 1 ? 'For the one size' : `For the ${plural(ids.length, 'size')}`} without a cost. You can give one size its own cost in the product.`} error={typed.trim() && !good ? amountError(typed) ?? NOT_AN_AMOUNT : undefined}>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && good && !busy) void save() }} inputMode="decimal" prefix="€" placeholder="12,50" className={s.amount} data-autofocus />
        </Field>
        <p className={s.effect} aria-live="polite">{after === null ? `Sold: ${plural(pieces, 'piece')} for ${euros(sales)}. After fees, shipping and ads ${euros(product.notCounted)} is left.` : <>Then the profit of this product is <b>{euros(after)}</b>.</>}</p>
        <p className={f.small}>Orders that kept no cost use it too, also the old ones. Buyers see nothing.</p>
      </div>
    </Modal>
  )
}
