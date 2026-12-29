'use client'

/**
 * Prices on a phone: one card for each product, its markets in two columns. A press on a market opens one sheet: the new price with
 * what is left of it, for all sizes or for one, and the sizes that lost the Buy Box with their button.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import { Modal, Thumbnail } from '@/design-system/components'
import { Button, Input, Skeleton } from '@/design-system/primitives'
import type { PriceColumn, PriceSize } from '../_lib/answers'
import { cellOf, listingsOf, most, nameOfSize, newPrice, placeName, type CellView, type FamilyRow } from '../_lib/model'
import { amountProblem, many, money, pct, shortTitle, signOf, toType, typedCents } from '../_lib/words'
import { usePrices } from './ctx'
import { NewPriceWords } from './PriceBox'
import { EndWords } from './PriceCell'
import s from './prices.module.css'

export interface PhoneAt { rowKey: string; column: string; size: string | null }
const STEP = 12

function CardFace({ view, column, money: seesMoney }: { view: CellView; column: PriceColumn; money: boolean }) {
  if (!view.cells.length) return <span className={s.cell}><span className={s.none}>Not sold here</span></span>
  return (
    <span className={s.cell} data-tone={view.tone} data-off={view.off || undefined}>
      <span className={s.line}><span className={s.cardPrice}>{view.priceCents === null ? 'No price' : money(view.priceCents, column.currency)}</span>{view.margin !== null && seesMoney && <span className={s.margin} data-tone={view.marginTone}>{pct(view.margin)}</span>}</span>
      <span className={s.sub}><span className={s.cardWhy}>{view.why}</span><EndWords view={view} /></span>
    </span>
  )
}

/** Where it is sold, the account in a line of its own: each in one line, all of it in the hint and in the head of the sheet. */
function MarketName({ column }: { column: PriceColumn }) {
  const account = column.account, place = placeName({ ...column, account: null })
  return <span className={s.cardMarketName} title={placeName(column)}><span>{place}</span>{account && <span className={s.cardMarketAccount}>{account}</span>}</span>
}

export function PhonePrices({ rows, total, chips, search, onSearch, loading, trouble, nothing, at, onAt }: {
  rows: readonly FamilyRow[]; total: number; chips: ReactNode[]; search: string; onSearch: (text: string) => void; loading: boolean; trouble: ReactNode; nothing: ReactNode
  at: PhoneAt | null; onAt: (at: PhoneAt | null) => void
}) {
  const api = usePrices()
  const [most_, setMost] = useState(STEP)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = end.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const seen = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setMost((n) => n + STEP) }, { rootMargin: '600px' })
    seen.observe(el)
    return () => seen.disconnect()
  }, [rows.length, most_])
  const columns = [...api.columns.values()]
  const open = at ? rows.find((r) => r.row.key === at.rowKey) : undefined
  return (
    <div className={s.phone}>
      <Input type="search" touch aria-label="Search a product or SKU" placeholder="Product or SKU" leadingIcon={<Search size={15} aria-hidden />} value={search} onChange={(e) => onSearch(e.target.value)} />
      {chips.length > 0 && <div className={s.phoneChips} role="group" aria-label="Needs action">{chips}</div>}
      {trouble}
      {loading && [0, 1, 2].map((i) => <Skeleton key={i} height={290} />)}
      {nothing}
      {rows.slice(0, most_).map((r) => {
        const costs = most(r.sizes.map((z) => z.costCents)) ?? null
        return (
          <article key={r.id} className={s.card}>
            <div className={s.cardHead}>
              <Thumbnail src={r.row.photo} alt="" size="lg" />
              <span className={s.cardName}><b title={r.row.name}>{shortTitle(r.row.name)}</b><span className={s.cardSub}>{r.row.colour ? `${r.row.colour} · ` : ''}{many(r.sizes.length, 'size')}{api.money ? ` · cost ${costs === null ? 'not known' : money(costs, api.master)}` : ''}</span></span>
              <Button touch onClick={() => { const key = columns.find((c) => r.sizes.some((z) => z.cells[c.key]))?.key; if (key) api.why(r, key) }}>Why</Button>
            </div>
            <div className={s.cardMarkets}>
              {columns.map((c) => {
                const view = cellOf(r.sizes, c.key, true, api.money)
                const words = view.priceCents === null ? 'not sold here' : `${money(view.priceCents, c.currency)}, ${view.why}${view.end ? `, ${view.end.words}` : ''}`
                if (!view.cells.length) return <span key={c.key} className={s.cardMarket}><MarketName column={c} /><CardFace view={view} column={c} money={api.money} /></span>
                return <Button key={c.key} variant="quiet" className={s.cardMarket} aria-label={`${shortTitle(r.row.name)} on ${placeName(c)}: ${words}`} onClick={() => onAt({ rowKey: r.row.key, column: c.key, size: null })}><MarketName column={c} /><CardFace view={view} column={c} money={api.money} /></Button>
              })}
            </div>
          </article>
        )
      })}
      {most_ < rows.length ? <div ref={end} className={s.more}><Button touch onClick={() => setMost((n) => n + STEP)}>Show more ({rows.length - most_})</Button></div>
        : rows.length > 0 && <p className={s.cardSub} style={{ textAlign: 'center' }}>{rows.length} of {total} products</p>}
      {at && open && api.columns.get(at.column) && <PriceSheet key={`${at.rowKey}|${at.column}|${at.size}`} row={open} column={api.columns.get(at.column)!} first={at.size} onClose={() => onAt(null)} />}
    </div>
  )
}

function PriceSheet({ row, column, first, onClose }: { row: FamilyRow; column: PriceColumn; first: string | null; onClose: () => void }) {
  const api = usePrices()
  const sold = row.sizes.filter((z) => z.cells[column.key])
  const [size, setSize] = useState<PriceSize | null>(() => sold.find((z) => z.productId === first) ?? null)
  const target = size ? row.under.find((u) => u.size.productId === size.productId) ?? row : row
  const list = listingsOf(target, column.key)
  const now = (z: PriceSize | null) => toType(most((z ? [z] : sold).map((x) => x.cells[column.key].normalCents)) ?? null)
  const [text, setText] = useState(() => now(size))
  // Nobody typed yet: over sizes with different prices the box shows the most common one, and that is no wish to give it to all.
  const [touched, setTouched] = useState(false)
  const cents = typedCents(text), view = newPrice(list.map((l) => l.cell), cents, api.parts)
  const problem = amountProblem(text)
  const pick = (z: PriceSize | null, price?: number) => { setSize(z); setTouched(price !== undefined); setText(price === undefined ? now(z) : toType(price)) }
  const save = (yes?: ['LOW']) => { if (cents !== null) { onClose(); api.save(target, column.key, cents, yes) } }
  const held = api.heldEdit ?? (view.state === 'EMPTY' ? problem ?? 'Type a price' : view.state === 'SAME' ? 'It is this price already' : !touched ? 'Type a price first' : view.state === 'WALL' ? 'Under the floor' : view.state === 'OVER' ? 'Over the ceiling' : view.state === 'LOW' ? (view.noRate || view.limit === 'CEILING' ? 'Choose above' : 'Choose above: the lowest price, or send it all the same') : null)
  return (
    <Modal open onClose={onClose} title={placeName(column)} subtitle={`${shortTitle(row.row.name)}${row.row.colour ? `, ${row.row.colour}` : ''}`} size="sm" sheet footer={(
      <><Button touch onClick={() => { onClose(); api.why(target, column.key) }}>Why this price?</Button><span className="grow" /><Button touch variant="primary" heldReason={held} onClick={() => save()}>Save and send</Button></>
    )}>
      <div className={s.sheet}>
        <div className={s.popHead}><b>{size ? `Size ${nameOfSize(size)}` : `All ${many(sold.length, 'size')}`}</b>{size && <Button variant="link" touch onClick={() => pick(null)}>All sizes</Button>}</div>
        <Input touch prefix={signOf(column.currency)} inputMode="decimal" data-autofocus aria-label={`New price on ${placeName(column)}`} value={text} aria-invalid={!!problem || undefined} onChange={(e) => { setText(e.target.value); setTouched(true) }} />
        <NewPriceWords touch problem={problem} list={list} view={view} cents={cents} column={column} armed={false} onUse={(v) => { setText(toType(v)); setTouched(true) }} onSend={() => save(['LOW'])} />
        <ul className={s.sheetSizes} aria-label="Sizes">
          {sold.map((z) => {
            const v = cellOf([z], column.key, false, api.money), end = v.end
            return (
              <li key={z.productId}>
                <span className={s.sizeName}>{nameOfSize(z)}</span>
                <span className={s.cell} style={{ height: 'auto', padding: 0 }}><span className={s.line}><span className={s.cardPrice}>{v.priceCents === null ? 'No price' : money(v.priceCents, column.currency)}</span></span><span className={s.sub}><span>{v.why}{v.margin === null ? '' : ` · ${pct(v.margin)}`}{end?.kind === 'WORD' && <> · <EndWords view={v} /></>}</span></span></span>
                {end?.kind === 'ACT' && end.does === 'type' ? <Button touch onClick={() => pick(z, end.cents)}>Win: {toType(end.cents ?? null)}</Button>
                  : end?.kind === 'ACT' && end.does === 'send' ? <Button touch heldReason={api.heldEdit} onClick={() => api.sendAgain(row.under.find((u) => u.size === z)!, column.key)}>Send again</Button>
                    : <Button touch variant="link" aria-label={`Change size ${nameOfSize(z)} only`} onClick={() => pick(z)}>Change</Button>}
              </li>
            )
          })}
        </ul>
      </div>
    </Modal>
  )
}
