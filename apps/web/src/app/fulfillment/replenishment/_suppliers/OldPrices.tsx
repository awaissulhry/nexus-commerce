'use client'

/**
 * Suppliers › a supplier: "Dollars or euro? Say it once." Nexus once wrote every price as euro, also of a supplier who sells in
 * dollars. Nobody can tell from the number, so nothing is guessed: a person sees both answers and presses one, for all old
 * prices of this supplier, with Undo. Until then no order takes such a price by itself.
 */
import { useState } from 'react'
import { Banner, Card, SummaryTable, useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { SUPPLIERS_API, request, wordsOf } from '../_buying/api'
import { amount, currencyName, plural, shortDay } from '../_buying/buyingWords'
import { useWindowRead } from '../_window/useWindowRead'
import type { SupplierProductRow } from './supplierTypes'
import s from '../_buying/buying.module.css'

interface OldPriceRead { currency: string; count: number; rate: { perEuro: number; of: string } | null; rows: Array<{ productId: string; sku: string; name: string; costCents?: number; wasIn: string; theirsCents?: number; euroCents?: number | null }> }
const SHOWN = 6

export function OldPrices({ id, currency, rows, narrow, held, onChanged }: { id: string; currency: string; rows: readonly SupplierProductRow[]; narrow: boolean; held: string | null; onChanged: () => void }) {
  // Only a supplier with a row in another money is asked at all, and only a person who sees the prices.
  const some = currency !== 'EUR' && rows.some((r) => r.costIn !== currency && (r.costCents != null || r.costPerSize))
  return some ? <Ask id={id} narrow={narrow} held={held} onChanged={onChanged} /> : null
}

function Ask({ id, narrow, held, onChanged }: { id: string; narrow: boolean; held: string | null; onChanged: () => void }) {
  const { toast } = useToast()
  const read = useWindowRead<OldPriceRead>(`${SUPPLIERS_API}/${encodeURIComponent(id)}/old-prices`)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const p = read.data
  if (read.error && !p) return <Banner tone="warning" title="Could not read the old prices" action={<Button size="sm" onClick={read.reload}>Try again</Button>}>{read.error}</Banner>
  if (!p?.count || p.rows[0]?.costCents === undefined) return null
  const theirs = currencyName(p.currency)
  const back = async (undo: unknown[]) => {
    try { for (let i = 0; i < undo.length; i += 400) await request('PUT', `${SUPPLIERS_API}/${id}/products-and-costs`, { rows: undo.slice(i, i + 400) }); toast('The old prices are back', 'success') } catch (e) { toast(wordsOf(e), 'danger') }
    read.reload(); onChanged()
  }
  const say = async (is: 'theirs' | 'euro') => {
    setBusy(true); setProblem(null)
    try {
      const done = await request<{ saved: number; undo: unknown[] }>('POST', `${SUPPLIERS_API}/${id}/old-prices`, { is, count: p.count })
      toast(<span className={s.row}>{plural(done.saved, 'price')} {done.saved === 1 ? 'stands' : 'stand'} in {theirs} now. <Button size="sm" onClick={() => void back(done.undo)}>Undo</Button></span>, 'success', { duration: 20_000 })
    } catch (e) { setProblem(wordsOf(e)) } finally { setBusy(false) }
    read.reload(); onChanged()
  }
  const grey = held ?? (busy ? 'Saving…' : null)
  const rate = p.rate ? `€1 = ${amount(Math.round(p.rate.perEuro * 100), p.currency)}, rate of ${shortDay(p.rate.of)}` : null
  return (
    <Card header={`${theirs[0].toUpperCase()}${theirs.slice(1)} or euro? Say it once`} description={`${plural(p.count, 'price')} of this supplier ${p.count === 1 ? 'stands' : 'stand'} in euro, and they sell in ${theirs}. Was the number in ${theirs}, or really in euro? No order takes ${p.count === 1 ? 'it' : 'them'} before you say it.`}>
      <div className={s.col}>
        <SummaryTable label="What each answer does" stackOnPhone columns={['Product', 'Stands now as', `If it was ${theirs}`, 'If it was euro']} align={[undefined, 'right', 'right', 'right']}
          rows={p.rows.slice(0, SHOWN).map((r) => ({ id: r.productId, cells: [<span key="p" className={s.stack}><b>{r.name || r.sku}</b><span className={s.sub}>{r.sku}</span></span>, amount(r.costCents, r.wasIn), <b key="t">{amount(r.theirsCents, p.currency)}</b>, <b key="e">{amount(r.euroCents, p.currency)}</b>] }))} />
        {p.count > SHOWN && <span className={s.sub}>and {p.count - SHOWN} more, in the same way.</span>}
        <div className={s.tools}>
          <Button size="sm" variant="primary" touch={narrow} heldReason={grey} onClick={() => void say('theirs')}>They were {theirs}</Button>
          <Button size="sm" touch={narrow} heldReason={grey ?? (p.rate ? null : `No rate for ${theirs} is stored, so euro cannot be turned`)} onClick={() => void say('euro')}>They were euro</Button>
          <span className={s.sub}>{rate ?? `No rate for ${theirs} is stored.`}</span>
        </div>
        {problem && <Banner tone="danger" title="Not saved" onDismiss={() => setProblem(null)}>{problem}</Banner>}
      </div>
    </Card>
  )
}
