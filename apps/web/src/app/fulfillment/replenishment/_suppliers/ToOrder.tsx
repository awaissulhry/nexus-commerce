'use client'

/** Suppliers › To order: for each supplier what is missing, how urgent it is, and ONE button that opens the Order window. */
import { useMemo } from 'react'
import { Container, Download } from 'lucide-react'
import { StageBar } from '@/design-system/charts/stage-bar'
import { EmptyState, Thumbnail } from '@/design-system/components'
import { csvFileName, downloadCsv, GridDensityProvider } from '@/design-system/grid'
import { Button, Pill } from '@/design-system/primitives'
import { withLock } from '@/app/_shared/hidden/Hidden'
import { amount, HIDDEN_WHY, inEuroWords, plural, sideBySide, toEuro } from '../_buying/buyingWords'
import { totalOf, rowTotal } from '../_buying/sizeModel'
import type { Plan } from '../_buying/types'
import { LEVEL_WORDS } from '../_suggestions/supplyModel'
import { FbaSendCard } from '../_supplier/FbaSendCard'
import { bandsOf, byWords, toOrderCsv, type ToOrderBand, type Urgent } from './toOrderModel'
import { EMPTY } from './suppliersParams'
import s from '../_buying/buying.module.css'
import t from './toOrder.module.css'

const TONE = { OUT: 'danger', CRITICAL: 'danger', LOW: 'warning', OK: 'success', OVER: 'neutral' } as Record<string, 'danger' | 'warning' | 'success' | 'neutral'>
const HEADS = ['Supplier and product', 'Supply status', 'Sold 30 d', 'In stock', 'On the way', 'Lasts', 'Order', 'Value', 'Order by', '']

export function ToOrder({ plan, urgent, late, fills, narrow, held, onOrder, onTopUp, onOpen }: {
  plan: Plan; urgent: ReadonlyMap<string, Urgent>; late: ReadonlyMap<string, number | null>
  /** How full the container of a supplier gets, and what would fill it. */
  fills: ReadonlyMap<string, { words: string; topUp: string | null }>
  narrow: boolean; held: string | null; onOrder: (supplierId: string) => void; onTopUp: (supplierId: string) => void; onOpen: (id: string) => void
}) {
  const bands = useMemo(() => bandsOf(plan.blocks, urgent), [plan, urgent])
  if (!bands.length) return <div className={s.stateBox}><EmptyState title={EMPTY.order[0]} description={EMPTY.order[1]} /></div>
  const euro = bands.map((b) => ({ id: b.block.supplier.id, label: b.block.supplier.name, cents: toEuro(totalOf(b.block.rows), b.block.currency, plan.rates) }))
  const known = euro.every((e) => typeof e.cents === 'number')
  return (
    <GridDensityProvider value="compact">
      <div className={s.above}>
        <section className={narrow ? `${s.bar} ${t.valuePhone}` : s.bar} aria-label="Value to order"><div className={s.grow}>
          {known ? <StageBar title="Value to order" label="Value to order in euro" size="sm" variant="share" summary={`${sideBySide(bands.map((b) => ({ currency: b.block.currency, cents: totalOf(b.block.rows) })))}${bands.some((b) => b.block.currency !== 'EUR') ? ' · in euro below' : ''}`} segments={euro.map((e) => ({ id: e.id, label: e.label, value: Math.round((e.cents as number) / 100) }))} />
            : <span><b>Value to order</b> {withLock(sideBySide(bands.map((b) => ({ currency: b.block.currency, cents: totalOf(b.block.rows) }))), HIDDEN_WHY)}</span>}
        </div></section>
        <div role="table" aria-label="To order, by supplier" className={narrow ? `${t.table} ${t.phone}` : t.table}>
          <div role="row" className={`${t.row} ${t.head}`}>{HEADS.map((h, i) => <span role="columnheader" key={h || 'do'} className={i > 1 && i < 8 ? t.num : undefined}>{h}</span>)}</div>
          {bands.map((b) => <Band key={b.block.key} b={b} plan={plan} late={late.get(b.block.supplier.id) ?? null} fill={fills.get(b.block.supplier.id)} narrow={narrow} held={held} onOrder={onOrder} onTopUp={onTopUp} onOpen={onOpen} />)}
        </div>
        <FbaSendCard enabled />
        <div className={s.tools}>
          <span className={`${s.sub} ${s.grow}`}>Sold, in stock and on the way: only the sizes to order. Lasts = what you have and what is on the way, at the speed of the last 30 days.</span>
          <Button size="sm" touch={narrow} onClick={() => downloadCsv(csvFileName('to-order'), toOrderCsv(bands, urgent))}><Download size={13} aria-hidden /> Export CSV</Button>
        </div>
        {plan.withoutSupplier.length > 0 && <span className={s.sub}>{plural(plan.withoutSupplier.length, 'product')} need stock but have no supplier: {plan.withoutSupplier.slice(0, 5).map((p) => p.sku).join(', ')}{plan.withoutSupplier.length > 5 ? ` and ${plan.withoutSupplier.length - 5} more` : ''}. Set the supplier in the product&apos;s window on Suggestions.</span>}
      </div>
    </GridDensityProvider>
  )
}

function Band({ b, plan, late, fill, narrow, held, onOrder, onTopUp, onOpen }: { b: ToOrderBand; plan: Plan; late: number | null; fill?: { words: string; topUp: string | null }; narrow: boolean; held: string | null; onOrder: (id: string) => void; onTopUp: (id: string) => void; onOpen: (id: string) => void }) {
  const x = b.block.supplier
  const total = totalOf(b.block.rows)
  const by = byWords(b.byDays)
  const minimum = x.minOrderCents
  const reached = minimum != null && total != null && total >= minimum
  return (
    <div role="rowgroup" aria-label={x.name}>
      <div role="row" className={`${t.row} ${t.band}`}>
        <span role="cell" className={t.name}><Button variant="link" inline className={s.tap} onClick={() => onOpen(x.id)}><b>{x.name}</b></Button><span className={s.sub}>{[x.country, x.contact ?? 'contact not known', `here in ${plural(x.days, 'day')}${late ? `, ${late} late on average` : ''}`].filter(Boolean).join(' · ')}</span></span>
        <span role="cell" className={t.min}>
          {minimum === undefined || total === undefined ? null : minimum === null ? <Pill size="sm" tone="neutral">Minimum not known</Pill> : total === null ? <Pill size="sm" tone="warning" dot>A price is not known</Pill>
            : <Pill size="sm" tone={reached ? 'success' : 'warning'} dot>{reached ? `Minimum ${amount(minimum, b.block.currency, 'auto')} reached` : `${amount(minimum - total, b.block.currency)} under the minimum of ${amount(minimum, b.block.currency, 'auto')}`}</Pill>}
          {b.block.waiting.length > 0 && <Pill size="sm" tone="warning" dot>{b.block.waiting[0].number} waits too</Pill>}
          {fill && <span className={s.sub}>{fill.words}</span>}
          {fill?.topUp && <Button size="sm" touch={narrow} heldReason={held} onClick={() => onTopUp(x.id)}><Container size={13} aria-hidden /> {fill.topUp}</Button>}
        </span>
        <span role="cell" data-label="Order" className={t.num}><b>{b.pieces}</b></span>
        <span role="cell" data-label="Value" className={t.num} title={inEuroWords(toEuro(total, b.block.currency, plan.rates), b.block.currency)}><b>{withLock(amount(total, b.block.currency), HIDDEN_WHY)}</b></span>
        <span role="cell" data-label="Order by" className={by.tone === 'bad' ? s.bad : by.tone === 'warn' ? s.warn : undefined}>{by.words}</span>
        <span role="cell" className={t.do}><Button variant="primary" size="sm" touch={narrow} heldReason={held ?? (x.active ? null : 'This supplier is paused')} aria-label={`Order ${b.pieces} pieces from ${x.name}`} onClick={() => onOrder(x.id)}>Order · {b.pieces.toLocaleString('en-GB')}</Button></span>
      </div>
      {b.rows.map((r) => (
        <div role="row" key={r.row.key} className={t.row}>
          <span role="cell" className={t.prod}><Thumbnail src={r.row.photoUrl} alt="" /><span className={s.stack}><b title={r.row.name}>{r.row.name}</b><span className={s.sub} title={r.sizes}>{[r.row.colour, r.sizes || r.row.sku].filter(Boolean).join(' · ')}</span></span></span>
          <span role="cell"><span className={s.row}>{r.level ? <Pill size="sm" dot tone={TONE[r.level] ?? 'neutral'}>{LEVEL_WORDS[r.level]}</Pill> : <span className={s.muted}>Not known</span>}<span className={s.sub}>{r.level ? r.levelSizes : ''}</span></span></span>
          <span role="cell" data-label="Sold 30 d" className={t.num}>{r.sold}</span><span role="cell" data-label="In stock" className={t.num}>{r.here}</span><span role="cell" data-label="On the way" className={t.num}>{r.way}</span>
          <span role="cell" data-label="Lasts" className={t.num}>{r.lasts == null ? 'no sales' : r.lasts > 365 ? '> 1 year' : plural(r.lasts, 'day')}</span><span role="cell" data-label="Order" className={t.num}>{r.pieces}</span>
          <span role="cell" data-label="Value" className={t.num}>{withLock(amount(rowTotal(r.row), b.block.currency), HIDDEN_WHY)}</span><span role="cell" className={t.gone}>{byWords(r.byDays).words}</span><span role="cell" className={t.gone} />
        </div>
      ))}
    </div>
  )
}
