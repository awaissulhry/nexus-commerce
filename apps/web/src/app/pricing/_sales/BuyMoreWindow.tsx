'use client'

/**
 * "Buy more, pay less" on eBay: 2, 3 or 4 pieces give a percent off. The steps can be kept and used again. Beside them the real
 * price and what is left of each product with every cost in it. eBay cannot change an offer that runs: end it and make a new one.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Bookmark, Plus, Trash2 } from 'lucide-react'
import { CommandKey } from '@/lib/command-key'
import { DateField, EmptyState, Listbox, Modal, useNarrow } from '@/design-system/components'
import { Button, Input, Skeleton } from '@/design-system/primitives'
import type { SaleRow, Tier } from '../_lib/answers'
import { get, send } from '../_lib/api'
import { placeName } from '../_lib/model'
import { many, money, pct, shortTitle, today, typedNumber } from '../_lib/words'
import { usePriceRows } from '../_prices/usePriceRows'
import { useOffer, useProblem } from '../_shell/messages'
import { moreLines, tiersOf } from './buyMore'
import { ProductChips } from './ProductChips'
import { joinProducts, ProductPicker, type PickedProduct } from './ProductPicker'
import { savedSkus } from './savedProducts'
import s from './sale.module.css'

interface Kept { id: string; name: string; tiers: Tier[] }
interface Offer { id: string; name: string; marketplace: string; tiers: Tier[]; skus: string[] | null; startDate: string | null; endDate: string | null; updatedAt: string }
const PATH = '/ebay/volume-promotions'

export function BuyMoreWindow({ row, products: first, onProducts, onClose, onSent, kinds }: { row?: SaleRow; products?: PickedProduct[]; onProducts?: (products: PickedProduct[]) => void; onClose: () => void; onSent: () => void; kinds?: ReactNode }) {
  const narrow = useNarrow(), offer = useOffer(), problem = useProblem()
  const read = usePriceRows(0, true)
  const data = read.data
  const places = useMemo(() => (data?.columns ?? []).filter((c) => c.channel === 'EBAY' && !c.account), [data?.columns])
  const [name, setName] = useState(row?.name ?? '')
  const [place, setPlace] = useState(row?.where[0] ?? '')
  const [percents, setPercents] = useState<string[]>(() => (row?.how.tiers?.length ? row.how.tiers.map((t) => String(t.percentOff)) : ['5']))
  const [firstDay, setFirstDay] = useState(row?.firstDay ?? '')
  const [lastDay, setLastDay] = useState(row?.lastDay ?? '')
  const [products, setProducts] = useState<PickedProduct[] | null>(row ? null : first ?? [])
  // SKUs of the offer that the list of Prices does not hold: they stay in it.
  const [lost, setLost] = useState<string[]>([])
  useEffect(() => { if (products) onProducts?.(products) }, [products, onProducts])
  const [picking, setPicking] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const [lowToo, setLowToo] = useState(false)
  const [kept, setKept] = useState<Kept[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const id = row?.id.split(':')[1]
  /** The mark of the offer when this window read it: the server refuses to save over a newer one. */
  const [seen, setSeen] = useState<string>()
  /** One wish, one offer: pressed once more after no answer, the server gives the offer it made the first time. */
  const made = useRef(new CommandKey())

  useEffect(() => { void get<{ templates: Kept[] }>('/ebay/volume-tier-templates').then((a) => { if (a.data) setKept(a.data.templates) }) }, [])
  // An offer keeps SKUs: the products they belong to are found in the list of Prices. An offer that could not be read is no empty one: it is asked again with the next reading.
  useEffect(() => {
    if (products !== null || !data || read.wait || !id) return
    void get<{ promotion: Offer }>(`${PATH}/${id}`).then((a) => { if (a.data === null) { setError(a.error); return } const saved = savedSkus(a.data.promotion.skus ?? [], data.rows); setError(null); setSeen(a.data.promotion.updatedAt); setProducts(saved.products); setLost(saved.lost) })
  }, [products, data, read.wait, id])
  const key = place && places.some((c) => c.key === place) ? place : places[0]?.key ?? ''
  const column = places.find((c) => c.key === key)

  const { tiers, problem: badTiers } = tiersOf(percents)
  const picked = useMemo(() => { const ids = new Set((products ?? []).map((p) => p.id)); return (data?.rows ?? []).flatMap((r) => r.sizes.filter((z) => ids.has(r.key) || ids.has(z.productId)).map((size) => ({ row: r, size }))) }, [products, data?.rows])
  const lines = column && !badTiers && data ? moreLines(picked, key, tiers, data.parts) : []
  const notHere = picked.filter((p) => !p.size.cells[key]?.priceCents).length
  const goes = lines.filter((l) => lowToo || !l.low), left = lines.filter((l) => l.low)
  const skus = goes.flatMap((l) => l.sizes.map((z) => z.sku)), whole = [...skus, ...lost]
  const least = goes.reduce<number | null>((m, l) => { const v = l.steps.at(-1)?.margin ?? null; return v === null ? m : m === null ? v : Math.min(m, v) }, null)
  const missing = read.wait ?? (products === null ? 'The products are read…' : !places.length ? 'There is no eBay market here' : !products.length && !lost.length ? 'Add products first' : badTiers ?? (firstDay && lastDay && lastDay < firstDay ? 'The last day must not be before the first day' : !skus.length ? 'No size can go' : whole.length > 500 ? 'eBay takes 500 sizes in one offer. Take some out.' : null))

  const submit = async (alsoSend: boolean) => {
    if (missing || busy) return
    setBusy(true); setError(null)
    const body = { name: name.trim() || `Buy more on ${placeName(column!)}`, marketplace: column!.market, tiers, skus: whole, startDate: firstDay || null, endDate: lastDay || null }
    const saved = await send<{ promotion: Offer }>(id ? 'PATCH' : 'POST', id ? `${PATH}/${id}` : PATH, id ? { ...body, seen } : body, id ? undefined : made.current)
    if (saved.data === null) { setBusy(false); setError(saved.error); return }
    if (!alsoSend) { offer(`“${body.name}” is kept. Nothing was sent.`); onSent(); onClose(); return }
    const sent = await send<{ ok: boolean; liveMode?: boolean; error?: string; warnings?: string[] }>('POST', `${PATH}/${saved.data.promotion.id}/push`, {})
    setBusy(false)
    if (sent.data === null && (sent.status === 0 || sent.status >= 502)) problem(`“${body.name}” is kept. Nexus did not hear if eBay has it: look at it in the list before you send it again.`)
    else if (sent.data === null || !sent.data.ok) problem(`“${body.name}” is kept. ${sent.data?.error ?? sent.error}`)
    else if (sent.data.liveMode === false) problem(`“${body.name}” is kept. Nexus may not send offers to eBay yet: it is switched off here.`)
    else offer(`“${body.name}” is on ${placeName(column!)}: ${many(whole.length, 'size')}.`)
    onSent(); onClose()
  }
  const keepSteps = async () => {
    const answer = await send<{ template: Kept }>('POST', '/ebay/volume-tier-templates', { name: tiers.map((t) => `${t.minQty}: −${t.percentOff} %`).join(' · '), tiers })
    if (answer.data === null) problem(answer.error)
    else { const made = answer.data.template; setKept((all) => [made, ...all]); offer('These steps are kept for the next offer.', async () => { const gone = await send('DELETE', `/ebay/volume-tier-templates/${made.id}`); setKept((all) => all.filter((k) => k.id !== made.id)); return gone.error }) }
  }
  const same = kept.find((k) => JSON.stringify(k.tiers.map((t) => t.percentOff)) === JSON.stringify(tiers.map((t) => t.percentOff)))
  const size = narrow ? undefined : 'sm' as const
  const sizes = (products ?? []).reduce((k, p) => k + p.sizes, 0)
  const heads = narrow ? ['Product', 'Now', ...tiers.map((t) => `${t.minQty}+`)] : ['Product', 'Now', ...tiers.flatMap((t) => [`${t.minQty} or more`, 'Margin'])]
  return (
    <Modal open onClose={onClose} size="xxl" headerActions={narrow ? undefined : kinds} title={id ? 'Change “buy more”' : 'Buy more, pay less'} subtitle="On eBay only. Nothing is sent before you press Send" footer={(
      <>
        <span className={error ? `${s.sum} ${s.bad}` : s.sum} role={error ? 'alert' : undefined} aria-live={error ? undefined : 'polite'}>{error ? error : lines.length ? <><b>{whole.length}</b> {whole.length === 1 ? 'size' : 'sizes'} on <b>{column ? placeName(column) : ''}</b>{least !== null && <> · lowest margin <b>{pct(least)}</b></>}{left.length > 0 && !lowToo && <> · <span className={s.bad}>{many(left.length, 'line')} not sent</span></>}</> : missing}</span>
        <span className="grow" />
        <Button size={size} touch={narrow} heldReason={missing ?? (busy ? 'It is being kept' : null)} onClick={() => void submit(false)}>Keep, do not send</Button>
        <Button size={size} touch={narrow} variant="primary" heldReason={missing ?? (busy ? 'It is being sent' : null)} onClick={() => void submit(true)}>Send to eBay</Button>
      </>
    )}>
      {narrow && kinds}
      <div className={s.panes} data-kinds={kinds ? '' : undefined}>
        <div className={s.form}>
          <label className={s.field}><span>Name, only you see it</span><Input size={size} touch={narrow} value={name} placeholder="Two pairs of gloves" onChange={(e) => setName(e.target.value)} /></label>
          <div className={s.field}>
            <span className={s.fieldHead}>Products{sizes ? ` · ${many(sizes, 'size')}` : ''} <Button size={narrow ? 'sm' : 'xs'} touch={narrow} variant="ghost" ref={addButton} heldReason={products === null ? missing : null} onClick={() => setPicking(true)}><Plus size={12} aria-hidden /> Add products</Button></span>
            <ProductChips products={products} lost={lost} lostIs="SKU" touch={narrow} onChange={setProducts} onLost={setLost} />
          </div>
          <div className={s.field}>
            <span className={s.fieldHead}>How much off{kept.length > 0 && <Listbox size={size ?? 'md'} width={190} ariaLabel="Steps that were kept" placeholder="Steps you kept" value={same?.id ?? ''} onChange={(v) => { const k = kept.find((x) => x.id === v); if (k) setPercents(k.tiers.map((t) => String(t.percentOff))) }} options={kept.map((k) => ({ value: k.id, label: k.name }))} />}</span>
            {percents.map((p, i) => (
              <div key={i} className={s.step}>
                <span>{i + 2} pieces{i === 2 ? ' or more' : ''}</span>
                <span className={s.amount}><Input size={size} touch={narrow} inputMode="decimal" prefix="−" suffix="%" aria-label={`Percent off for ${i + 2} pieces`} value={p} onChange={(e) => setPercents((all) => all.map((x, j) => (j === i ? e.target.value : x)))} /></span>
                {i > 0 && i === percents.length - 1 && <Button variant="quiet" size="sm" touch={narrow} aria-label={`Take out the step for ${i + 2} pieces`} onClick={() => setPercents((all) => all.slice(0, -1))}><Trash2 size={13} aria-hidden /></Button>}
              </div>
            ))}
            <span className={s.row}>
              {percents.length < 3 && <Button size={size} touch={narrow} variant="ghost" onClick={() => setPercents((all) => [...all, String((typedNumber(all.at(-1) ?? '') ?? 0) + 3)])}><Plus size={12} aria-hidden /> {percents.length + 2} pieces</Button>}
              {!badTiers && !same && <Button size={size} touch={narrow} variant="link" onClick={() => void keepSteps()}><Bookmark size={12} aria-hidden /> Keep these steps</Button>}
            </span>
            <small className={s.muted}>eBay knows 2, 3 and 4 pieces. It counts them by itself.</small>
          </div>
          <div className={s.field}>
            <span>From and until, empty = from now, without a last day</span>
            <div className={s.dates}>
              <DateField size={size} ariaLabel="First day" clearable min={today()} value={firstDay} onChange={setFirstDay} />
              <DateField size={size} ariaLabel="Last day" clearable min={firstDay || today()} value={lastDay} onChange={setLastDay} />
            </div>
          </div>
          <div className={s.field}>
            <span>Where</span>
            {!data ? <Skeleton height={28} /> : <Listbox size={size ?? 'md'} width="100%" ariaLabel="Where" value={key} onChange={setPlace} options={places.map((c) => ({ value: c.key, label: placeName(c) }))} disabled={!!id} />}
          </div>
        </div>
        <div className={s.preview}>
          {left.length > 0 && !lowToo && <div className={s.notice} data-tone="danger"><span><b>{many(left.length, 'line goes', 'lines go')} under the floor</b> and {left.length === 1 ? 'is' : 'are'} left out.</span><Button size={size} touch={narrow} onClick={() => setLowToo(true)}>Send {left.length === 1 ? 'it' : 'them'} too</Button></div>}
          {left.length > 0 && lowToo && <div className={s.notice} data-tone="warning"><span><b>{many(left.length, 'line')}</b> under the floor {left.length === 1 ? 'goes' : 'go'} too.</span><Button size={size} touch={narrow} onClick={() => setLowToo(false)}>Leave out</Button></div>}
          {notHere > 0 && <div className={s.notice} data-tone="warning"><span><b>{many(notHere, 'size is', 'sizes are')} not on {column ? placeName(column) : 'eBay'}</b> and {notHere === 1 ? 'is' : 'are'} left out.</span></div>}
          {!lines.length ? <div className={s.empty}>{products === null || !data ? Array.from({ length: 6 }, (_, i) => <Skeleton key={i} height={22} />) : <EmptyState title={missing ?? 'Nothing to show'} description="Then you see here what a buyer pays for 2, 3 and 4 pieces, and what you keep." action={products.length ? undefined : <Button variant="primary" touch={narrow} onClick={() => setPicking(true)}>Add products</Button>} />}</div> : (
            <div role="table" aria-label="What a buyer pays and what you keep" className={s.table} style={{ gridTemplateColumns: `minmax(110px, 1fr) repeat(${heads.length - 1}, auto)` }}>
              <div role="row" className={s.tr} data-head="">{heads.map((h, i) => <span role="columnheader" key={i}>{h}</span>)}</div>
              {lines.map((l) => {
                const off = l.low && !lowToo, say = (v: number) => money(v, column!.currency)
                return (
                  <div role="row" key={`${l.row.key}|${l.sizes[0].productId}`} className={s.tr} data-out={off || undefined} title={l.words ?? undefined}>
                    <span role="rowheader" className={s.lineName}><span>{shortTitle(l.row.name)}</span><small>{[l.row.colour, l.sizes.length === l.row.sizes.length ? null : l.sizes.map((z) => z.size ?? z.sku).join(', ')].filter(Boolean).join(' · ')}</small></span>
                    <span role="cell">{say(l.nowCents)}</span>
                    {l.steps.map((step) => (narrow ? <span role="cell" key={step.minQty} data-low={(step.margin !== null && step.margin < 20) || undefined}><b>{say(step.priceCents)}</b></span>
                      : [<span role="cell" key={`p${step.minQty}`}><b>{say(step.priceCents)}</b></span>, <span role="cell" key={`m${step.minQty}`} data-low={(step.margin !== null && step.margin < 20) || undefined}>{step.margin === null ? 'Not known' : pct(step.margin)}</span>]))}
                  </div>
                )
              })}
            </div>
          )}
          {lines.length > 0 && <p className={s.muted}>The price of one piece. Margin after VAT, fee, one parcel for each piece, returns and cost: with more pieces in one parcel you keep more.</p>}
        </div>
      </div>
      {picking && <ProductPicker opener={addButton} data={data} error={read.error} only="EBAY" touch={narrow} taken={new Set((products ?? []).map((p) => p.id))} onClose={() => setPicking(false)} onAdd={(more) => setProducts((was) => joinProducts(was ?? [], more, data?.rows ?? []))} />}
    </Modal>
  )
}
