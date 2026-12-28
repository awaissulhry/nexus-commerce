'use client'

/**
 * "New sale": products, how much off, from and until, where; beside it what every market will get. A line that cannot go is left
 * out and named, with the button that solves it. One Send. The same window changes a sale and does one again.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { CommandKey } from '@/lib/command-key'
import { DateField, EmptyState, Modal, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Input, Pill, SegmentedControl, Skeleton } from '@/design-system/primitives'
import type { EndAnswer, PlanAnswer, PriceColumn, SaleAsk, SaleHow, SaleSaved } from '../_lib/answers'
import { at, command as press, send } from '../_lib/api'
import { placeName } from '../_lib/model'
import { addDays, amountProblem, lessWords, longDay, many, money, pct, shortDay, signOf, today, toType, typedCents, typedNumber } from '../_lib/words'
import { usePriceRows } from '../_prices/usePriceRows'
import { useOffer, useProblem } from '../_shell/messages'
import { formProblem, sameAsSaved, groupLines, groupWords, lowWords, seenLines, type SaleForm } from './plan'
import { ProductChips } from './ProductChips'
import { joinProducts, ProductPicker, type PickedProduct } from './ProductPicker'
import { savedProducts } from './savedProducts'
import s from './sale.module.css'
import { keptLong } from '@/lib/workspaces/kept'

export type { PickedProduct } from './ProductPicker'
export interface SaleStart {
  products?: PickedProduct[]
  /** Open the list of products at once. */
  pick?: boolean
  /** Change this sale, or do it again (`saleId` left out). */
  ask?: SaleAsk
  saleId?: string
  /** The mark of that sale when this window opened. The server refuses to save over a sale that somebody changed since. */
  seen?: string
  /** It runs: only its name and its last day can change. */
  running?: boolean
  name?: string
  firstDay?: string
  lastDay?: string
  /** A sentence under the days: "Winter sales by law in France: 6 Jan – 2 Feb." */
  hint?: string
  onProducts?: (products: PickedProduct[]) => void
}
const WHERE_KEY = 'nexus-sale-where'
const lastWhere = (): string[] => { try { return (JSON.parse(keptLong.get(WHERE_KEY, WHERE_KEY) ?? '[]') as unknown[]).filter((x): x is string => typeof x === 'string') } catch { return [] } }

export function SaleWindow({ start, onClose, onSent, kinds }: { start: SaleStart; onClose: () => void; onSent: () => void; /** The switch "Lower price · Buy more · Price on a day". */ kinds?: ReactNode }) {
  const narrow = useNarrow(), offer = useOffer(), problem = useProblem()
  const read = usePriceRows(0, true)
  const ask = start.ask
  const [products, setProducts] = useState<PickedProduct[] | null>(start.products ?? (ask ? null : []))
  const [lost, setLost] = useState<string[]>([])
  /** A person added or took away a product (the saved ones are found by themselves). */
  const [touched, setTouched] = useState(false)
  const [form, setForm] = useState<SaleForm>(() => {
    const first = start.firstDay ?? addDays(today(), 1)
    return {
      name: start.name ?? ask?.name ?? '', how: ask?.how ?? 'PERCENT', amount: ask ? (ask.how === 'PERCENT' ? String(ask.value) : toType(ask.value)) : '20', endsIn90: ask?.endsIn90 ?? true,
      firstDay: ask && !start.firstDay ? ask.firstDay : first, lastDay: start.lastDay ?? ask?.lastDay ?? addDays(first, 13), where: ask?.where ?? [], own: ask?.own ?? {},
    }
  })
  const set = (change: Partial<SaleForm>) => setForm((f) => ({ ...f, ...change }))
  const [picking, setPicking] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  // No product yet: the list to choose from opens by itself (after this window, so that it stands over it).
  useEffect(() => { if (start.pick) setPicking(true) }, [start.pick])
  const { onProducts } = start
  useEffect(() => { if (products) onProducts?.(products) }, [products, onProducts])
  const [lowToo, setLowToo] = useState(false)
  const [plan, setPlan] = useState<{ data: PlanAnswer; key: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const command = useRef(new CommandKey())

  // A sale that is changed or done again names sizes: the products they belong to are found in the list of Prices.
  const rows = read.data?.rows
  useEffect(() => {
    if (products !== null || !rows || read.wait || !ask) return
    const saved = savedProducts(ask.productIds, rows)
    setProducts(saved.products); setLost(saved.lost)
  }, [products, rows, read.wait, ask])
  // The places where these products are sold; ticked at the start: those of the last sale, else all.
  const places = useMemo<PriceColumn[]>(() => {
    if (!read.data) return []
    const ids = new Set((products ?? []).map((p) => p.id))
    const mine = read.data.rows.flatMap((r) => r.sizes.filter((z) => ids.has(r.key) || ids.has(z.productId)))
    // A saved product that the list does not hold: its places stay ticked.
    return mine.length ? read.data.columns.filter((c) => mine.some((z) => z.cells[c.key]) || (lost.length > 0 && ask?.where.includes(c.key))) : read.data.columns
  }, [read.data, products, lost, ask])
  const placed = useRef(!!ask)
  useEffect(() => {
    if (placed.current || read.wait || !places.length || !products?.length) return
    placed.current = true
    const last = lastWhere().filter((k) => places.some((c) => c.key === k))
    set({ where: last.length ? last : places.map((c) => c.key) })
  }, [places, products, read.wait])
  const tick = (next: string[]) => { placed.current = true; set({ where: next }) }
  const where = form.where.filter((k) => places.some((c) => c.key === k))

  const amount = form.how === 'PERCENT' ? typedNumber(form.amount) : typedCents(form.amount)
  // An amount is in one money: the one of the first market that is ticked.
  const currencies = [...new Set(places.filter((c) => where.includes(c.key)).map((c) => c.currency))]
  const currency = form.how === 'PERCENT' ? null : ask?.currency && currencies.includes(ask.currency) ? ask.currency : currencies[0] ?? 'EUR'
  const ids = products && [...products.map((p) => p.id), ...lost]
  const missing = ids === null ? read.wait ?? 'The products are read…' : formProblem({ ...form, where }, ids.length, amount, amountProblem(form.amount, form.how === 'PERCENT' ? 'A percent' : form.how === 'AMOUNT' ? 'An amount' : 'A price'))
  const body: SaleAsk | null = missing || amount === null ? null : { name: form.name.trim() || `Sale from ${shortDay(form.firstDay)}`, how: form.how, value: amount, currency, endsIn90: form.endsIn90, firstDay: form.firstDay, lastDay: form.lastDay, productIds: ids!, where, own: form.own }
  const key = body ? JSON.stringify({ ...body, name: '' }) : ''

  useEffect(() => {
    if (!key || start.running) return
    let gone = false
    const timer = window.setTimeout(() => {
      void send<PlanAnswer>('POST', at('/sales/check'), { ...(JSON.parse(key) as SaleAsk), name: 'Sale', ...(start.saleId ? { saleId: start.saleId } : {}) }).then((answer) => {
        if (gone) return
        if (answer.data === null) setError(answer.error)
        else { setError(null); setPlan({ data: answer.data, key }) }
      })
    }, plan ? 300 : 0)
    return () => { gone = true; window.clearTimeout(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the first question waits for nothing; later ones for the end of the typing
  }, [key, start.running, start.saleId])

  const old = !!plan && plan.key !== key
  const lines = key && plan ? plan.data.lines : []
  const low = lines.filter((l) => l.ok && l.ask), floor = lines.filter((l) => l.no === 'FLOOR'), dear = lines.filter((l) => l.no === 'NOT_LOWER'), other = lines.filter((l) => l.no === 'OTHER_SALE')
  // No rate for the money of a market: nobody can look at its floor. Said apart, sent only with a yes.
  const blind = low.filter((l) => l.noRate), loss = low.filter((l) => l.keepCents !== null && l.keepCents < 0)
  const out = lowToo ? floor : [...floor, ...low.filter((l) => !l.noRate)]
  const count = plan && key ? plan.data.count - (lowToo ? 0 : low.length) : 0
  const goes = lines.filter((l) => l.ok && (lowToo || !l.ask))
  const markets = new Set(goes.map((l) => l.column)).size
  const least = goes.reduce<number | null>((m, l) => (l.margin === null ? m : m === null ? l.margin : Math.min(m, l.margin)), null)
  const heldPlaces = new Set(plan?.data.columns.filter((c) => c.held).map((c) => c.key)), leftGroups = seenLines(lines.filter((l) => !goes.includes(l) && !heldPlaces.has(l.column)))
  const useFloor = out.filter((l) => l.useCents), goUnder = dear.filter((l) => l.useCents), under = new Set(goUnder.map((l) => `${l.useCents} ${l.currency}`))
  const use = (which: typeof lines) => set({ own: { ...form.own, ...Object.fromEntries(which.map((l) => [l.listingId, l.useCents!])) } })
  const busyPlaces = [...new Set(other.map((l) => l.column))]

  const submit = async () => {
    if (!body || busy) return
    setBusy(true); setError(null)
    const answer = start.running
      ? await send<SaleSaved>('PATCH', at(`/sales/${start.saleId}`), { ...ask, name: body.name, lastDay: body.lastDay, seen: start.seen })
      : await send<SaleSaved>(start.saleId ? 'PATCH' : 'POST', at(start.saleId ? `/sales/${start.saleId}` : '/sales'), { ...body, ...(lowToo ? { yes: true } : {}), ...(start.saleId ? { seen: start.seen } : {}) }, command.current)
    setBusy(false)
    if (answer.data === null) { setError(answer.error); return }
    const made = answer.data
    if (!made.saleId) { setError(made.question ?? made.refused[0]?.words ?? 'No price could be sent. Look at the lines at the right.'); return }
    keptLong.set(WHERE_KEY, JSON.stringify(where))
    const begins = body.firstDay <= today() ? 'runs' : 'is planned'
    if (start.saleId) offer(`“${body.name}” is changed.`)
    else offer(`“${body.name}” ${begins}: ${many(made.count, 'price')} in ${many(markets, 'market')}, from ${shortDay(body.firstDay)} to ${shortDay(body.lastDay)}.`, async () => {
      const end = await press<EndAnswer>('POST', at(`/sales/${made.saleId}/end`))
      onSent()
      return end.data === null ? end.error : end.data.failed[0]?.words ?? null
    })
    if (made.refused.length) problem(`${many(made.refused.length, 'price')} could not go: ${made.refused[0].words}`)
    onSent()
    onClose()
  }

  const size = narrow ? undefined : 'sm' as const
  const held = start.running ? 'The sale runs: only its name and its last day can change' : null
  const sizes = (products ?? []).reduce((k, p) => k + p.sizes, 0)
  const title = start.saleId ? 'Change the sale' : 'New sale'
  const verb = start.saleId ? (start.running ? 'Save' : `Save ${many(count, 'price')}`) : `Send ${many(count, 'price')}`
  const unchanged = !!start.saleId && !!ask && !touched && !lowToo && sameAsSaved(form, amount, ask)
  const heldSend = missing ?? (unchanged ? 'Nothing is changed yet' : start.running ? null : !plan || old ? (error ? error : 'The prices are worked out…') : count === 0 ? 'No price can be sent' : busy ? 'It is being sent' : null)

  return (
    <Modal open onClose={onClose} size={start.running ? 'md' : 'xxl'} title={title} headerActions={narrow ? undefined : kinds} subtitle={start.running ? 'It runs. Its name and its last day can change.' : `Nothing is sent before you press ${start.saleId ? 'Save' : 'Send'}`} footer={(
      <>
        {error ? <span className={`${s.sum} ${s.bad}`} role="alert">{error}</span> : !start.running && (
          <span className={s.sum} aria-live="polite">
            {plan && key ? <><b>{count.toLocaleString('en-GB')}</b> {count === 1 ? 'price' : 'prices'} in <b>{markets}</b> {markets === 1 ? 'market' : 'markets'}{least !== null && <> · lowest margin <b>{pct(least)}</b></>}{leftGroups > 0 && <> · <span className={s.bad}>{many(leftGroups, 'line')} not sent</span></>}</> : missing ?? ''}
          </span>
        )}
        <span className="grow" />
        {!narrow && <Button size="sm" onClick={onClose}>Cancel</Button>}
        <Button size={size} touch={narrow} variant="primary" heldReason={heldSend} onClick={() => void submit()}>{verb}</Button>
      </>
    )}>
      {narrow && kinds}
      <div className={s.panes} data-kinds={kinds ? '' : undefined} data-one={start.running || undefined}>
        <div className={s.form}>
          <label className={s.field}><span>Name, only you see it</span><Input size={size} touch={narrow} value={form.name} placeholder={`Sale from ${shortDay(form.firstDay)}`} onChange={(e) => set({ name: e.target.value })} /></label>
          {!start.running && (
            <div className={s.field}>
              <span className={s.fieldHead}>Products{sizes ? ` · ${many(sizes, 'size')}` : ''} <Button size={narrow ? 'sm' : 'xs'} touch={narrow} variant="ghost" ref={addButton} heldReason={products === null ? missing : null} onClick={() => setPicking(true)}><Plus size={12} aria-hidden /> Add products</Button></span>
              <ProductChips products={products} lost={lost} touch={narrow} onChange={(next) => { setTouched(true); setProducts(next) }} onLost={(next) => { setTouched(true); setLost(next) }} />
              {lost.length > 0 && <small className={s.muted}>Nexus has no price for {lost.length === 1 ? 'it' : 'them'} now, so it sends none.</small>}
            </div>
          )}
          {!start.running && (
            <div className={s.field}>
              <span>How much off</span>
              <div className={s.row}>
                <SegmentedControl size="sm" touch={narrow} ariaLabel="How much off" value={form.how} onChange={(v) => set({ how: v as SaleHow, amount: v === 'PERCENT' ? '20' : '', own: {} })} options={[{ value: 'PERCENT', label: '%' }, { value: 'AMOUNT', label: signOf(currency ?? currencies[0] ?? 'EUR') }, { value: 'PRICE', label: 'New price' }]} />
                <span className={s.amount}><Input size={size} touch={narrow} inputMode="decimal" prefix={form.how === 'PERCENT' ? '−' : form.how === 'AMOUNT' ? `−${signOf(currency!)}` : signOf(currency!)} suffix={form.how === 'PERCENT' ? '%' : undefined} aria-label={form.how === 'PRICE' ? 'New price' : 'Amount off'} value={form.amount} onChange={(e) => set({ amount: e.target.value, own: {} })} /></span>
                {form.how !== 'PRICE' && <Checkbox label="End in .90" checked={form.endsIn90} onChange={(e) => set({ endsIn90: e.target.checked, own: {} })} />}
              </div>
              {form.how !== 'PERCENT' && currencies.length > 1 && <small className={s.muted}>In {currency} only. Markets with other money are left out: use % for them.</small>}
            </div>
          )}
          <div className={s.field}>
            <span>From and until, both days are in the sale</span>
            <div className={s.dates}>
              {start.running ? <Input size={size} touch={narrow} disabled title={held!} aria-label={`First day. ${held}`} value={longDay(form.firstDay)} readOnly /> : <DateField size={size} ariaLabel="First day" min={today()} value={form.firstDay} onChange={(v) => set({ firstDay: v, ...(v && form.lastDay < v ? { lastDay: addDays(v, 13) } : {}) })} />}
              <DateField size={size} ariaLabel="Last day" min={form.firstDay > today() ? form.firstDay : today()} value={form.lastDay} onChange={(v) => set({ lastDay: v })} />
            </div>
            {start.hint && <small className={s.muted}>{start.hint}</small>}
          </div>
          {!start.running && (
            <div className={s.field}>
              <span className={s.fieldHead}>Where {places.length > 2 && <Button size={narrow ? 'sm' : 'xs'} touch={narrow} variant="link" onClick={() => tick(where.length === places.length ? [] : places.map((c) => c.key))}>{where.length === places.length ? 'None' : 'All'}</Button>}</span>
              <div className={s.markets}>
                {!read.data ? read.error ? <span className={s.bad}>The places could not be read. Close this window and try again.</span> : <Skeleton height={20} /> : places.map((c) => <Checkbox key={c.key} checked={where.includes(c.key)} label={placeName(c)} onChange={(e) => tick(e.target.checked ? places.map((p) => p.key).filter((k) => k === c.key || where.includes(k)) : where.filter((k) => k !== c.key))} />)}
              </div>
              {places.some((c) => c.channel === 'ETSY') && <small className={s.muted}>Etsy lets no app make a sale. We remind you to do it by hand.</small>}
            </div>
          )}
        </div>

        {!start.running && (
          <div className={s.preview} data-old={old || undefined} aria-busy={old}>
            {out.length > 0 && (
              <div className={s.notice} data-tone="danger">
                <span><b>{many(seenLines(out), 'line goes', 'lines go')} {out.length === loss.length ? 'under your costs' : 'under the floor'}</b> and {seenLines(out) === 1 ? 'is' : 'are'} left out.</span>
                <span className={s.noticeButtons}>
                  {useFloor.length > 0 && <Button size={size} touch={narrow} onClick={() => use(useFloor)}>Use the {out.length === loss.length ? 'lowest price that covers them' : 'floor price'}</Button>}
                  {low.length > blind.length && !lowToo && <Button size={size} touch={narrow} onClick={() => setLowToo(true)}>Send {low.length === 1 ? 'it' : 'them'} too</Button>}
                </span>
              </div>
            )}
            {blind.length > 0 && !lowToo && (
              <div className={s.notice} data-tone="warning">
                <span><b>No rate for {[...new Set(blind.map((l) => l.currency))].join(', ')} today.</b> Nexus cannot look at the floor of {many(seenLines(blind), 'line')}: {seenLines(blind) === 1 ? 'it is' : 'they are'} left out.</span>
                {low.length === blind.length && <Button size={size} touch={narrow} onClick={() => setLowToo(true)}>Send {blind.length === 1 ? 'it' : 'them'} too</Button>}
              </div>
            )}
            {dear.length > 0 && (
              <div className={s.notice} data-tone="danger">
                <span><b>{many(seenLines(dear), 'line is', 'lines are')} not lower than the last 30 days</b> and {seenLines(dear) === 1 ? 'is' : 'are'} left out. That is no discount (EU rule).</span>
                {goUnder.length > 0 && <Button size={size} touch={narrow} onClick={() => use(goUnder)}>{under.size === 1 ? `Use ${money(goUnder[0].useCents!, goUnder[0].currency)}` : 'Go just under it'}</Button>}
              </div>
            )}
            {lowToo && low.length > 0 && <div className={s.notice} data-tone="warning"><span><b>{many(low.length, 'price')}</b> {lowWords(low)} and {low.length === 1 ? 'goes' : 'go'} too.</span><Button size={size} touch={narrow} onClick={() => setLowToo(false)}>Leave out</Button></div>}
            {other.length > 0 && (
              <div className={s.notice} data-tone="warning">
                <span><b>{many(seenLines(other), 'line is', 'lines are')} in another sale.</b> That sale stays.</span>
                {busyPlaces.length === 1 && where.length > 1 && <Button size={size} touch={narrow} onClick={() => set({ where: where.filter((k) => k !== busyPlaces[0]) })}>Leave {plan!.data.columns.find((c) => c.key === busyPlaces[0])?.name} out</Button>}
              </div>
            )}
            {plan && key && plan.data.along > 0 && <div className={s.notice} data-tone="info"><span>eBay gives one discount to a whole listing: <b>{many(plan.data.along, 'more size')}</b> of these listings go on sale too.</span></div>}
            {!key ? <div className={s.empty}><EmptyState title={missing ?? ''} description="Then you see here what every market gets, before anything is sent." action={products?.length === 0 ? <Button variant="primary" touch={narrow} onClick={() => setPicking(true)}>Add products</Button> : undefined} /></div>
              : !plan ? (error ? null : <div className={s.empty} aria-busy="true" aria-label="The prices are worked out">{Array.from({ length: 9 }, (_, i) => <Skeleton key={i} height={22} />)}</div>)
                : <PlanTable plan={plan.data} narrow={narrow} lowToo={lowToo} />}
            {plan && key && <p className={s.muted}>Old price to show = the lowest price of the last 30 days (EU rule). Where an offer was lower, the buyer sees the smaller % in the yellow mark.</p>}
          </div>
        )}
      </div>
      {picking && <ProductPicker opener={addButton} data={read.data} error={read.error} touch={narrow} taken={new Set((products ?? []).map((p) => p.id))} onClose={() => setPicking(false)} onAdd={(more) => { setTouched(true); setProducts((was) => joinProducts(was ?? [], more, rows ?? [])) }} />}
    </Modal>
  )
}

/** What every market gets: one group for each place, with how the channel does it. */
function PlanTable({ plan, narrow, lowToo }: { plan: PlanAnswer; narrow: boolean; lowToo: boolean }) {
  const heads = narrow ? ['Product', 'Now', 'Sale price', 'Margin'] : ['Product', 'Now', 'Sale price', 'You keep', 'Margin', 'Old price to show']
  return (
    <div role="table" aria-label="What each market gets" className={s.table} data-narrow={narrow || undefined}>
      <div role="row" className={s.tr} data-head="">{heads.map((h) => <span role="columnheader" key={h}>{h}</span>)}</div>
      {plan.columns.map((c) => {
        // A place that takes nothing now says why once, not on every line.
        const groups = c.held ? [] : groupLines(plan.lines.filter((l) => l.column === c.key))
        const going = plan.lines.filter((l) => l.column === c.key && l.ok && (lowToo || !l.ask)).length
        return (
          <div role="rowgroup" key={c.key} className={s.group}>
            <div role="row" className={s.tr} data-group=""><span role="cell"><b>{c.name}</b> · {many(going, 'price')} · <span className={c.held ? s.bad : undefined}>{c.held ?? c.words}</span></span></div>
            {groups.map((g) => {
              const l = g.first, say = (v: number | null) => (v === null ? 'Not known' : money(v, l.currency)), off = !l.ok || (!!l.ask && !lowToo)
              const lower = l.oldCents !== null && l.nowCents !== null && l.oldCents < l.nowCents
              return (
                <div role="row" key={g.id} className={s.tr} data-out={off || undefined}>
                  <span role="rowheader" className={s.lineName} title={`${g.name}${g.colour ? `, ${g.colour}` : ''}${g.sizes ? `: ${g.sizes.join(', ')}` : ''}`}><span>{g.name}</span><small>{groupWords(g)}</small></span>
                  <span role="cell">{say(l.nowCents)}</span>
                  <span role="cell"><b>{l.saleCents === null ? '' : say(l.saleCents)}</b></span>
                  {off ? <span role="cell" className={s.note} data-tone={l.no === 'OTHER_SALE' ? 'warn' : 'bad'}>{l.words ?? l.ask}</span> : (
                    <>
                      {!narrow && <span role="cell">{say(l.keepCents)}</span>}
                      <span role="cell" data-low={(l.margin !== null && l.margin < 20) || undefined}>{l.margin === null ? 'Not known' : pct(l.margin)}</span>
                      {!narrow && <span role="cell" title={lower ? 'The lowest price of the last 30 days was lower than today’s price' : undefined}>{say(l.oldCents)}{lower && l.shownPercent !== null && <> <Pill tone="warning" size="sm">{lessWords(l.shownPercent)}</Pill></>}</span>}
                    </>
                  )}
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
