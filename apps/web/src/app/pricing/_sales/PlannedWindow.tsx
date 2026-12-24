'use client'

/** "Price change": a new master price that starts on a later day, for one or many products. It stays; it is not a sale. */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { keepOf } from '@nexus/shared/price-keep'
import { Plus } from 'lucide-react'
import { Banner, DateField, EmptyState, Modal, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl, Skeleton } from '@/design-system/primitives'
import type { PlannedAnswer, PriceRow, PriceSize } from '../_lib/answers'
import { at, command, send } from '../_lib/api'
import { nameOfSize } from '../_lib/model'
import { addDays, amountProblem, longDay, many, money, pct, shortTitle, signOf, today, toType, typedCents, typedNumber } from '../_lib/words'
import { usePriceRows } from '../_prices/usePriceRows'
import { useOffer } from '../_shell/messages'
import { useQuestion } from '../_shell/useQuestion'
import { ProductChips } from './ProductChips'
import { joinProducts, pickedOf, ProductPicker, type PickedProduct } from './ProductPicker'
import s from './sale.module.css'

type How = 'PRICE' | 'UP' | 'DOWN'
export interface PlannedStart { products?: PickedProduct[]; /** Open the list of products at once. */ pick?: boolean; day?: string; /** A change that waits already. */ changeIds?: string[]; productIds?: string[]; toCents?: number | null }
/** The next price that ends in .90, never lower than asked. */
const to90 = (cents: number) => Math.ceil((cents - 90) / 100) * 100 + 90

export function PlannedWindow({ start, onClose, onSent, kinds }: { start: PlannedStart; onClose: () => void; onSent: () => void; kinds?: ReactNode }) {
  const narrow = useNarrow(), offer = useOffer(), question = useQuestion(narrow)
  const read = usePriceRows(0, true), data = read.data
  const [products, setProducts] = useState<PickedProduct[] | null>(start.products ?? (start.productIds ? null : []))
  const [how, setHow] = useState<How>('PRICE')
  const [amount, setAmount] = useState(start.toCents ? toType(start.toCents) : '')
  const [in90, setIn90] = useState(true)
  const [day, setDay] = useState(start.day && start.day > today() ? start.day : addDays(today(), 1))
  const [picking, setPicking] = useState(false)
  // No product yet: the list to choose from opens by itself (after this window, so that it stands over it).
  useEffect(() => { if (start.pick) setPicking(true) }, [start.pick])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const change = start.changeIds
  useEffect(() => {
    if (products !== null || !data) return
    const wanted = new Set(start.productIds)
    setProducts(data.rows.flatMap((r): PickedProduct[] => { const mine = r.sizes.filter((z) => wanted.has(z.productId)); return !mine.length ? [] : mine.length === r.sizes.length ? [pickedOf(r)] : mine.map((z) => ({ ...pickedOf(r), id: z.productId, size: nameOfSize(z), sizes: 1 })) }))
  }, [products, data, start.productIds])

  const master = data?.master ?? 'EUR'
  const number = how === 'PRICE' ? typedCents(amount) : typedNumber(amount)
  const picked = useMemo(() => { const ids = new Set((products ?? []).map((p) => p.id)); return (data?.rows ?? []).flatMap((row) => row.sizes.filter((z) => ids.has(row.key) || ids.has(z.productId)).map((size) => ({ row, size }))) }, [products, data?.rows])
  const priceOf = (size: PriceSize): number | null => {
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
  }, [picked, how, number, in90])
  const go = picked.flatMap(({ size }) => { const cents = priceOf(size); return cents && cents > 0 && cents !== size.masterCents ? [{ productId: size.productId, priceCents: cents }] : [] })
  const missing = !products?.length ? 'Add products first' : number === null || number <= 0 ? amountProblem(amount, how === 'PRICE' ? 'A price' : 'A percent') ?? (how === 'PRICE' ? 'Type the new price' : 'Type how much') : day <= today() ? 'Choose a day after today' : !go.length ? 'No price changes' : null
  /** The first market that follows the master says what the new price leaves. */
  const follow = (size: PriceSize) => Object.entries(size.cells).filter(([k, c]) => c.follows && !c.off && data?.columns.find((x) => x.key === k)?.currency === master)
  const marginOf = (size: PriceSize, cents: number) => { const c = follow(size)[0]?.[1]; return !c || c.parts === null || !data ? null : keepOf(cents, data.parts[c.parts])?.margin ?? null }

  const submit = async () => {
    if (missing || busy) return
    // Three times as high or as low: mostly a comma in the wrong place. The Prices page asks the same.
    const far = picked.filter(({ size }) => { const cents = priceOf(size); return cents && size.masterCents && (cents >= size.masterCents * 3 || cents * 3 <= size.masterCents) })
    if (far.length && !(await question.ask({ title: 'Is the comma in the right place?', words: `${many(far.length, 'price')}: ${money(far[0].size.masterCents!, master)} becomes ${money(priceOf(far[0].size)!, master)}.`, yes: 'Yes, plan it', no: 'No, look again' }))) return
    setBusy(true)
    const answer = change && how === 'PRICE' ? await send<PlannedAnswer>('PATCH', at('/planned'), { ids: change, day, priceCents: number }) : await command<PlannedAnswer>('POST', at('/planned'), { day, lines: go })
    if (answer.data !== null && change && how !== 'PRICE') await command('POST', at('/planned/end'), { ids: change })
    setBusy(false)
    if (answer.data === null) { setError(answer.error); return }
    const ids = answer.data.ids
    offer(`${many(answer.data.count, 'price')} change on ${longDay(day)}. ${change ? '' : 'Until then nothing happens.'}`, change ? undefined : async () => { const back = await command('POST', at('/planned/end'), { ids }); onSent(); return back.error })
    onSent(); onClose()
  }
  const size = narrow ? undefined : 'sm' as const
  const sizes = (products ?? []).reduce((k, p) => k + p.sizes, 0)
  return (
    <Modal open onClose={onClose} size={kinds ? 'xxl' : 'xl'} headerActions={narrow ? undefined : kinds} title={change ? 'Change the planned price' : 'Price change on a later day'} subtitle="The new price stays. For some days only, make a sale." footer={(
      <>
        <span className={s.sum}>{missing ?? <><b>{go.length}</b> {go.length === 1 ? 'price changes' : 'prices change'} on <b>{longDay(day)}</b></>}</span><span className="grow" />
        {!narrow && <Button size="sm" onClick={onClose}>Cancel</Button>}
        <Button size={size} touch={narrow} variant="primary" heldReason={missing ?? (busy ? 'It is being saved' : null)} onClick={() => void submit()}>{change ? 'Save' : 'Plan it'}</Button>
      </>
    )}>
      {narrow && kinds}
      {error && <Banner tone="danger" title={error} onDismiss={() => setError(null)} />}
      <div className={s.panes}>
        <div className={s.form}>
          <div className={s.field}>
            <span className={s.fieldHead}>Products{sizes ? ` · ${many(sizes, 'size')}` : ''} {!change && <Button size={narrow ? 'sm' : 'xs'} touch={narrow} variant="ghost" onClick={() => setPicking(true)}><Plus size={12} aria-hidden /> Add products</Button>}</span>
            <ProductChips products={products} touch={narrow} onChange={setProducts} />
          </div>
          <div className={s.field}>
            <span>New master price</span>
            <div className={s.row}>
              <SegmentedControl size="sm" touch={narrow} ariaLabel="How" value={how} onChange={(v) => { setHow(v as How); setAmount('') }} options={[{ value: 'PRICE', label: 'New price' }, { value: 'UP', label: 'Up %' }, { value: 'DOWN', label: 'Down %' }]} />
              <span className={s.amount}><Input size={size} touch={narrow} inputMode="decimal" prefix={how === 'PRICE' ? signOf(master) : how === 'UP' ? '+' : '−'} suffix={how === 'PRICE' ? undefined : '%'} aria-label={how === 'PRICE' ? 'New price' : 'Percent'} value={amount} onChange={(e) => setAmount(e.target.value)} /></span>
              {how !== 'PRICE' && <Checkbox label="End in .90" checked={in90} onChange={(e) => setIn90(e.target.checked)} />}
            </div>
            <small className={s.muted}>Every market that follows the master price moves with it. A market with its own price keeps it.</small>
          </div>
          <div className={s.field}><span>From this day, at midnight</span><DateField size={size} ariaLabel="Day" min={addDays(today(), 1)} value={day} onChange={setDay} /></div>
        </div>
        <div className={s.preview}>
          {!data ? <div className={s.empty}>{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} height={22} />)}</div>
            : !lines.length ? <div className={s.empty}><EmptyState title={missing ?? ''} description="Then you see here the old and the new price of each product." action={products?.length === 0 ? <Button variant="primary" touch={narrow} onClick={() => setPicking(true)}>Add products</Button> : undefined} /></div> : (
              <div role="table" aria-label="Old and new prices" className={s.table} style={{ gridTemplateColumns: 'minmax(120px, 1fr) repeat(4, auto)' }}>
                <div role="row" className={s.tr} data-head="">{['Product', 'Now', 'New', 'Margin', 'Markets'].map((h) => <span role="columnheader" key={h}>{h}</span>)}</div>
                {lines.map((l) => {
                  const margin = l.next === null ? null : marginOf(l.sizes[0], l.next), n = follow(l.sizes[0]).length
                  return (
                    <div role="row" key={`${l.row.key}|${l.sizes[0].productId}`} className={s.tr}>
                      <span role="rowheader" className={s.lineName}><span>{shortTitle(l.row.name)}</span><small>{[l.row.colour, l.sizes.length === l.row.sizes.length ? null : l.sizes.map(nameOfSize).join(', ')].filter(Boolean).join(' · ')}</small></span>
                      <span role="cell">{l.now === null ? 'No price' : money(l.now, master)}</span>
                      <span role="cell"><b>{l.next === null ? '' : money(l.next, master)}</b></span>
                      <span role="cell" data-low={(margin !== null && margin < 20) || undefined}>{l.next === null ? '' : margin === null ? 'Not known' : pct(margin)}</span>
                      <span role="cell">{n === 0 ? 'None follows' : `${n} follow${n === 1 ? 's' : ''}`}</span>
                    </div>
                  )
                })}
              </div>
            )}
        </div>
      </div>
      {question.window}
      {picking && <ProductPicker data={data} error={read.error} touch={narrow} taken={new Set((products ?? []).map((p) => p.id))} onClose={() => setPicking(false)} onAdd={(more) => setProducts((was) => joinProducts(was ?? [], more, data?.rows ?? []))} />}
    </Modal>
  )
}
