'use client'

/** "Price change": a new master price that starts on a later day, for one or many products. It stays; it is not a sale. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { keepOf } from '@nexus/shared/price-keep'
import { Plus } from 'lucide-react'
import { DateField, EmptyState, Modal, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl, Skeleton } from '@/design-system/primitives'
import type { PlannedAnswer, PriceRow, PriceSize } from '../_lib/answers'
import { at, command, send } from '../_lib/api'
import { checkMaster } from '../_lib/master'
import { nameOfSize } from '../_lib/model'
import { addDays, amountProblem, longDay, many, money, pct, shortTitle, signOf, today, toType, typedCents, typedNumber } from '../_lib/words'
import { usePriceRows } from '../_prices/usePriceRows'
import { useOffer } from '../_shell/messages'
import { useQuestion } from '../_shell/useQuestion'
import { ProductChips } from './ProductChips'
import { joinProducts, ProductPicker, type PickedProduct } from './ProductPicker'
import { savedProducts } from './savedProducts'
import s from './sale.module.css'

type How = 'PRICE' | 'UP' | 'DOWN'
export interface PlannedStart { products?: PickedProduct[]; /** Open the list of products at once. */ pick?: boolean; day?: string; /** A change that waits already: its sizes, and what each one gets. */ changeIds?: string[]; productIds?: string[]; toCents?: Array<number | null>; onProducts?: (products: PickedProduct[]) => void }
/** The next price that ends in .90, never lower than asked. */
const to90 = (cents: number) => Math.ceil((cents - 90) / 100) * 100 + 90

export function PlannedWindow({ start, onClose, onSent, kinds }: { start: PlannedStart; onClose: () => void; onSent: () => void; kinds?: ReactNode }) {
  const narrow = useNarrow(), offer = useOffer(), question = useQuestion(narrow)
  const read = usePriceRows(0, true), data = read.data
  const [products, setProducts] = useState<PickedProduct[] | null>(start.products ?? (start.productIds ? null : []))
  // Sizes of the change that the list of Prices does not hold: their change stays.
  const [lost, setLost] = useState<string[]>([])
  const [how, setHow] = useState<How>('PRICE')
  // A change that waits: each size keeps the price that was planned for it until a new number is typed.
  const planned = useMemo(() => new Map((start.productIds ?? []).map((id, i) => [id, start.toCents?.[i] ?? null])), [start.productIds, start.toCents])
  const plans = [...new Set(planned.values())]
  const [amount, setAmount] = useState(plans.length === 1 ? toType(plans[0]) : '')
  const [in90, setIn90] = useState(true)
  const [day, setDay] = useState(start.day && start.day > today() ? start.day : addDays(today(), 1))
  const [picking, setPicking] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  // No product yet: the list to choose from opens by itself (after this window, so that it stands over it).
  useEffect(() => { if (start.pick) setPicking(true) }, [start.pick])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const change = start.changeIds
  /** The sizes behind each line of the list, as they were at the start: a line that is taken out takes these out of the change, and nothing else does. */
  const behind = useRef<ReadonlyMap<string, readonly string[]>>(new Map())
  useEffect(() => {
    if (products !== null || !data || read.wait) return
    const saved = savedProducts(start.productIds ?? [], data.rows)
    behind.current = new Map(data.rows.map((r) => [r.key, r.sizes.map((z) => z.productId)]))
    setProducts(saved.products); setLost(saved.lost)
  }, [products, data, read.wait, start.productIds])

  const master = data?.master ?? 'EUR'
  const number = how === 'PRICE' ? typedCents(amount) : typedNumber(amount)
  const keeps = !!change && how === 'PRICE' && plans.length > 1 && amount.trim() === ''
  const { onProducts } = start
  useEffect(() => { if (products) onProducts?.(products) }, [products, onProducts])
  const picked = useMemo(() => { const ids = new Set((products ?? []).map((p) => p.id)); return (data?.rows ?? []).flatMap((row) => row.sizes.filter((z) => ids.has(row.key) || ids.has(z.productId)).map((size) => ({ row, size }))) }, [products, data?.rows])
  const priceOf = (size: PriceSize): number | null => {
    if (keeps) return planned.get(size.productId) ?? null
    if (number === null) return null
    if (how === 'PRICE') return number
    if (size.masterCents === null) return null
    const raw = Math.round(size.masterCents * (1 + (how === 'UP' ? number : -number) / 100))
    return in90 ? to90(raw) : raw
  }
  // One line for the sizes that get the same.
  const lines = useMemo(() => {
    const groups = new Map<string, { row: PriceRow; sizes: PriceSize[]; now: number | null; next: number | null }>()
    for (const { row, size } of picked) { const next = priceOf(size), k = `${row.key}|${size.masterCents}|${next}`; const g = groups.get(k); if (g) g.sizes.push(size); else groups.set(k, { row, sizes: [size], now: size.masterCents, next }) }
    return [...groups.values()]
    // eslint-disable-next-line react-hooks/exhaustive-deps -- priceOf reads only the values named here
  }, [picked, how, number, in90, keeps])
  const go = picked.flatMap(({ size }) => { const cents = priceOf(size); return cents && cents > 0 && cents !== size.masterCents ? [{ productId: size.productId, priceCents: cents }] : [] })
  // The same walls and the same questions as for a price of today, for the markets that follow the master price.
  const asks = picked.flatMap(({ size }) => { const cents = priceOf(size); return cents && cents > 0 ? [{ size, cents }] : [] })
  const looked = data ? checkMaster(asks, { columns: data.columns, parts: data.parts, master, day }) : null
  const [wall] = looked ? [...looked.no.entries()].map(([id, words]) => `${picked.length > 1 ? `Size ${nameOfSize(picked.find((p) => p.size.productId === id)!.size)}: ` : ''}${words}`) : []
  // A percent of a price that nobody knows: that size would lose its plan.
  const blank = change && how !== 'PRICE' ? lost.length + picked.filter((p) => p.size.masterCents === null).length : 0
  const missing = products === null || read.wait ? read.wait ?? 'The products are read…' : !products.length && !lost.length ? 'Add products first' : blank ? `${many(blank, 'size has', 'sizes have')} no price now. Type a new price, or take ${blank === 1 ? 'it' : 'them'} out.` : !keeps && (number === null || number <= 0) ? amountProblem(amount, how === 'PRICE' ? 'A price' : 'A percent') ?? (how === 'PRICE' ? 'Type the new price' : 'Type how much') : day <= today() ? 'Choose a day after today' : !go.length ? 'No price changes' : wall ?? null
  /** The first market that follows the master says what the new price leaves. */
  const follow = (size: PriceSize) => Object.entries(size.cells).filter(([k, c]) => c.follows && !c.off && data?.columns.find((x) => x.key === k)?.currency === master)
  const marginOf = (size: PriceSize, cents: number) => { const c = follow(size)[0]?.[1]; return !c || c.parts === null || !data ? null : keepOf(cents, data.parts[c.parts])?.margin ?? null }

  const submit = async () => {
    if (missing || busy) return
    // A comma in the wrong place, a loss, a sale that would be no discount: the Prices page asks the same.
    if (looked?.asks.length && !(await question.ask({ title: 'Plan this price?', words: looked.asks.join(' '), yes: 'Yes, plan it', no: 'No, look again' }))) return
    setBusy(true); setError(null)
    const here = new Set([...lost, ...(products ?? []).flatMap((p) => [p.id, ...(behind.current.get(p.id) ?? [])])])
    // Sizes that were taken out of the list: their change does not come.
    const taken = (i: number) => !here.has(start.productIds?.[i] ?? '')
    const kept = (change ?? []).filter((_, i) => !taken(i)), out = (change ?? []).filter((_, i) => taken(i))
    const answer = change && how === 'PRICE' ? await send<PlannedAnswer>('PATCH', at('/planned'), { ids: kept, day, ...(keeps || (plans.length === 1 && plans[0] === number) ? {} : { priceCents: number }) }) : await command<PlannedAnswer>('POST', at('/planned'), { day, lines: go })
    const drop = answer.data === null || !change ? [] : how === 'PRICE' ? out : change
    const gone = drop.length ? await command('POST', at('/planned/end'), { ids: drop }) : null
    setBusy(false)
    if (answer.data === null) { setError(answer.error); return }
    if (gone?.error) { setError(`The new price is planned, but the old plan of ${many(drop.length, 'size')} still waits: ${gone.error}`); onSent(); return }
    const ids = answer.data.ids
    offer(`${many(answer.data.count, 'price')} change on ${longDay(day)}. ${change ? '' : 'Until then nothing happens.'}`, change ? undefined : async () => { const back = await command('POST', at('/planned/end'), { ids }); onSent(); return back.error })
    onSent(); onClose()
  }
  const size = narrow ? undefined : 'sm' as const
  const sizes = (products ?? []).reduce((k, p) => k + p.sizes, 0)
  return (
    <Modal open onClose={onClose} size={kinds ? 'xxl' : 'xl'} headerActions={narrow ? undefined : kinds} title={change ? 'Change the planned price' : 'Price change on a later day'} subtitle="The new price stays. For some days only, make a sale." footer={(
      <>
        <span className={error ? `${s.sum} ${s.bad}` : s.sum} role={error ? 'alert' : undefined}>{error ?? missing ?? <><b>{go.length}</b> {go.length === 1 ? 'price changes' : 'prices change'} on <b>{longDay(day)}</b></>}</span><span className="grow" />
        {!narrow && <Button size="sm" onClick={onClose}>Cancel</Button>}
        <Button size={size} touch={narrow} variant="primary" heldReason={missing ?? (busy ? 'It is being saved' : null)} onClick={() => void submit()}>{change ? 'Save' : 'Plan it'}</Button>
      </>
    )}>
      {narrow && kinds}
      <div className={s.panes} data-kinds={kinds ? '' : undefined}>
        <div className={s.form}>
          <div className={s.field}>
            <span className={s.fieldHead}>Products{sizes ? ` · ${many(sizes, 'size')}` : ''} {!change && <Button size={narrow ? 'sm' : 'xs'} touch={narrow} variant="ghost" ref={addButton} onClick={() => setPicking(true)}><Plus size={12} aria-hidden /> Add products</Button>}</span>
            <ProductChips products={products} lost={lost} touch={narrow} onChange={setProducts} onLost={setLost} />
          </div>
          <div className={s.field}>
            <span>New master price</span>
            <div className={s.row}>
              <SegmentedControl size="sm" touch={narrow} ariaLabel="How" value={how} onChange={(v) => { setHow(v as How); setAmount('') }} options={[{ value: 'PRICE', label: 'New price' }, { value: 'UP', label: 'Up %' }, { value: 'DOWN', label: 'Down %' }]} />
              <span className={s.amount}><Input size={size} touch={narrow} inputMode="decimal" prefix={how === 'PRICE' ? signOf(master) : how === 'UP' ? '+' : '−'} suffix={how === 'PRICE' ? undefined : '%'} aria-label={how === 'PRICE' ? 'New price' : 'Percent'} placeholder={keeps ? 'As planned' : undefined} value={amount} onChange={(e) => setAmount(e.target.value)} /></span>
              {how !== 'PRICE' && <Checkbox label="End in .90" checked={in90} onChange={(e) => setIn90(e.target.checked)} />}
            </div>
            {keeps && <small className={s.muted}>Each size keeps its own planned price, from {money(Math.min(...plans.filter((v) => v !== null)), master)} to {money(Math.max(...plans.filter((v) => v !== null)), master)}. Type a price to give all of them the same.</small>}
            {looked?.asks.map((words) => <small key={words} className={s.bad}>{words}</small>)}
            <small className={s.muted}>Every market that follows the master price moves with it. A market with its own price keeps it.</small>
          </div>
          <div className={s.field}><span>From this day, at midnight</span><DateField size={size} ariaLabel="Day" min={addDays(today(), 1)} value={day} onChange={setDay} /></div>
        </div>
        <div className={s.preview}>
          {!data ? <div className={s.empty}>{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} height={22} />)}</div>
            : !lines.length ? <div className={s.empty}><EmptyState title={missing ?? ''} description="Then you see here the old and the new price of each product." action={products?.length === 0 ? <Button variant="primary" touch={narrow} onClick={() => setPicking(true)}>Add products</Button> : undefined} /></div> : (
              <div role="table" aria-label="Old and new prices" className={s.table} style={{ gridTemplateColumns: narrow ? 'minmax(96px, 1fr) repeat(3, auto)' : 'minmax(120px, 1fr) repeat(4, auto)' }}>
                <div role="row" className={s.tr} data-head="">{['Product', 'Now', 'New', 'Margin', ...(narrow ? [] : ['Markets'])].map((h) => <span role="columnheader" key={h}>{h}</span>)}</div>
                {lines.map((l) => {
                  const margin = l.next === null ? null : marginOf(l.sizes[0], l.next), n = follow(l.sizes[0]).length
                  const markets = n === 0 ? (narrow ? 'no market follows' : 'None follows') : `${narrow ? many(n, 'market') : n} follow${n === 1 ? 's' : ''}`
                  return (
                    <div role="row" key={`${l.row.key}|${l.sizes[0].productId}`} className={s.tr}>
                      <span role="rowheader" className={s.lineName}><span>{shortTitle(l.row.name)}</span><small>{[l.row.colour, l.sizes.length === l.row.sizes.length ? null : l.sizes.map(nameOfSize).join(', '), /* On a phone a fifth column stood half outside the window. */ narrow ? markets : null].filter(Boolean).join(' · ')}</small></span>
                      <span role="cell">{l.now === null ? 'No price' : money(l.now, master)}</span>
                      <span role="cell"><b>{l.next === null ? '' : money(l.next, master)}</b></span>
                      <span role="cell" data-low={(margin !== null && margin < 20) || undefined} title={looked?.askOf.get(l.sizes[0].productId)}>{l.next === null ? '' : margin === null ? 'Not known' : pct(margin)}</span>
                      {!narrow && <span role="cell">{markets}</span>}
                    </div>
                  )
                })}
              </div>
            )}
        </div>
      </div>
      {question.window}
      {picking && <ProductPicker opener={addButton} data={data} error={read.error} touch={narrow} taken={new Set((products ?? []).map((p) => p.id))} onClose={() => setPicking(false)} onAdd={(more) => setProducts((was) => joinProducts(was ?? [], more, data?.rows ?? []))} />}
    </Modal>
  )
}
