'use client'

/**
 * Buying — the ONE Order window. From Suggestions, Suppliers, a draft, a repeat order and "New purchase order".
 * One block for each supplier; under each size: sold, here, on the way. Foot: Approve and send · n (main) or Draft only.
 * After the press the same window says, for each supplier, what happened (OrderResult).
 * A window that is closed with typed numbers can be opened again from the message at the bottom.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { FileSpreadsheet, FilePlus2, Mail, Send, Sparkles, StickyNote, X } from 'lucide-react'
import { Banner, Listbox, Modal, useNarrow, useToast } from '@/design-system/components'
import { Button, Input, Pill, Select, Tag, Textarea } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { CommandKey } from '@/lib/command-key'
import { typedCents } from '@/lib/typed-money'
import { DayField } from './DayField'
import { pickFile } from './pickFile'
import { ORDERS_API, placeOrders, readPlan, request, wordsOf } from './api'
import { amount, currencyName, inEuroWords, LANGUAGES, plural, sideBySide, toEuro } from './buyingWords'
import { addPieces, piecesToMinimum, putInto } from './sizeModel'
import { blockOf, blockPieces, blockTotal, leftOut, linesOfSheet, placeBody, rateWords, suppliersWords, togetherWords, typeLooseCost, whyNot, yesWords, type OrderBlock, type OrderSource, type OtherPlace } from './orderModel'
import { OrderResult } from './OrderResult'
import { readSheet, SHEET_TYPES } from './sheetFile'
import { CostField, SizeLegend, SizeTable } from './SizeTable'
import type { FileLine, Language, Plan, PlanAsk, SendResult } from './types'
import { useSupplierNames } from './useSupplierNames'
import s from './buying.module.css'

export interface OrderAsk {
  /** What the window starts with; left out: an empty one ("New purchase order"). */
  ask?: PlanAsk
  source: OrderSource
  title?: string
  /** What a person typed before they closed it. */
  kept?: { blocks: OrderBlock[]; plan: Plan }
}
interface Named { id: string; name: string }

export function OrderDialog({ start, onClose, onDone, onOpenOrder }: {
  start: OrderAsk
  /** `kept`: numbers were typed and nothing was sent. */
  onClose: (kept?: OrderAsk) => void
  /** Orders were made or changed: the page reads again. */
  onDone?: () => void
  onOpenOrder: (id: string | null) => void
}) {
  const narrow = useNarrow()
  const fresh = !start.ask
  const [plan, setPlan] = useState<Plan | null>(start.kept?.plan ?? null)
  const [blocks, setBlocks] = useState<OrderBlock[]>(start.kept?.blocks ?? [])
  const [reading, setReading] = useState(!!start.ask && !start.kept)
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [touched, setTouched] = useState(!!start.kept)
  const [results, setResults] = useState<{ action: 'send' | 'draft'; rows: SendResult[] } | null>(null)
  const [busy, setBusy] = useState<'send' | 'draft' | 'add' | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const suppliers: Named[] | null = useSupplierNames()
  const key = useRef(new CommandKey())
  // "Order again on purpose" of each supplier has its own key: a second press while the answer is lost makes no second order.
  const againKeys = useRef(new Map<string, CommandKey>())

  const read = useCallback((signal?: AbortSignal) => {
    if (!start.ask) return
    setReading(true); setError(null)
    readPlan(start.ask, signal).then((p) => { setPlan(p); setBlocks(p.blocks.map(blockOf)); setReading(false) })
      .catch((e) => { if ((e as { name?: string }).name === 'AbortError') return; setError(wordsOf(e)); setReading(false) })
  }, [start.ask])
  useEffect(() => { if (start.kept) return; const stop = new AbortController(); read(stop.signal); return () => stop.abort() }, [read, start.kept])

  const change = (next: (b: OrderBlock[]) => OrderBlock[]) => { setTouched(true); setProblem(null); setBlocks(next) }
  const set = (id: string, next: Partial<OrderBlock>) => change((all) => all.map((b) => (b.key === id ? { ...b, ...next } : b)))
  const rates = plan?.rates ?? []
  const n = blocks.length
  const pieces = blocks.reduce((sum, b) => sum + blockPieces(b), 0)
  const together = togetherWords(blocks, rates)
  const rate = rateWords(rates, plan?.ratesOf ?? null, blocks.map((b) => b.currency))
  const held = (action: 'send' | 'draft') => (reading ? 'Reading what to order' : busy === 'add' ? 'Adding the lines' : whyNot(blocks, action))

  /** A supplier or its lines come in: what the suggestions say for them, or an empty table. */
  const bring = async (ask: PlanAsk, supplierId: string, words?: string, notRead: string[] = []) => {
    setBusy('add'); setProblem(null)
    try {
      let p = await readPlan(ask)
      if (!p.blocks.length && !ask.forSupplier) p = await readPlan({ forSupplier: { supplierId } })
      setPlan((old) => old ?? p)
      const missing = leftOut(p.notFound, notRead)
      if (missing) setProblem(missing)
      const fresh = p.blocks[0]
      if (!fresh) { setProblem(words ?? 'Nothing was found for this supplier.'); return }
      change((all) => {
        const mine = all.find((b) => b.supplier.id === fresh.supplier.id)
        if (!mine) return [...all, blockOf(fresh)]
        const rows = putInto(mine.rows, fresh.rows)
        return all.map((b) => (b === mine ? { ...b, rows, more: b.more.filter((m) => !rows.some((r) => r.key === m.key)) } : b))
      })
      if (missing) setProblem(missing)
    } catch (e) { setProblem(wordsOf(e)) } finally { setBusy(null) }
  }
  const addSupplier = (id: string) => { if (id && !blocks.some((b) => b.supplier.id === id)) void bring({ supplierIds: [id] }, id) }
  const addLines = (supplierId: string, lines: FileLine[], notRead: string[] = []) => bring({ forSupplier: { supplierId, lines } }, supplierId, undefined, notRead)

  const press = async (action: 'send' | 'draft') => {
    setBusy(action); setProblem(null)
    try {
      const rows = await placeOrders(key.current, placeBody(note === null ? blocks : blocks.map((b) => ({ ...b, notes: note })), action, start.source))
      setResults({ action, rows }); onDone?.()
    } catch (e) { setProblem(wordsOf(e)) } finally { setBusy(null) }
  }
  /** One supplier again: "Order again on purpose". */
  const again = async (blockKey: string) => {
    const block = blocks.find((b) => b.key === blockKey)
    if (!block || !results) return
    const own = againKeys.current.get(blockKey) ?? new CommandKey()
    againKeys.current.set(blockKey, own)
    const [row] = await placeOrders(own, placeBody([{ ...block, again: true }], results.action, start.source))
    setResults((r) => r && { ...r, rows: r.rows.map((x) => (x.key === blockKey ? row : x)) }); onDone?.()
  }

  const close = () => onClose(touched && !results && n ? { ...start, kept: { blocks, plan: plan! } } : undefined)
  const oneOrder = n === 1 ? blocks[0].order : null
  const title = results ? (results.action === 'send' ? 'What happened' : results.rows.length === 1 ? 'Draft made' : 'Drafts made') : start.title ?? (fresh ? 'New purchase order' : oneOrder ? `Order ${oneOrder.number}` : 'Order')
  const footer: ReactNode = results ? (
    <div className={s.foot}>
      <span className={s.muted}>The orders stand on the Purchase orders page.</span><span className={s.grow} />
      <Button touch={narrow} onClick={() => onOpenOrder(null)}>Open the orders</Button>
      <Button variant="primary" touch={narrow} onClick={() => onClose()}>Done</Button>
    </div>
  ) : (
    <div className={s.foot}>
      {problem && <div className={s.footProblem} role="alert"><Banner tone="warning" onDismiss={() => setProblem(null)}>{problem}</Banner></div>}
      <span className={`${s.stack} ${s.footAlone}`}>
        <span className={s.whole}><b>{n}</b> {n === 1 ? 'supplier' : 'suppliers'} · <b>{pieces.toLocaleString('en-GB')}</b> pieces · <b>{sideBySide(blocks.map((b) => ({ currency: b.currency, cents: blockTotal(b) })))}</b></span>
        <span className={`${s.sub} ${s.whole}`}>{!n ? 'Nothing to order yet' : [together === undefined ? '' : together === null ? 'Euro value not known' : blocks.every((b) => b.currency === 'EUR') ? 'in euro' : `About ${amount(together, 'EUR', 'whole')} together`, rate].filter(Boolean).join(' · ')}</span>
      </span>
      <span className={s.grow} />
      <Button touch={narrow} onClick={close}>Cancel</Button>
      <Button touch={narrow} heldReason={busy ? 'One moment' : held('draft')} onClick={() => void press('draft')}><FilePlus2 size={14} aria-hidden /> <SteadyWords now={busy === 'draft' ? 'Saving…' : oneOrder ? 'Save the draft' : 'Draft only'} all={[oneOrder ? 'Save the draft' : 'Draft only', 'Saving…']} /></Button>
      <Button variant="primary" touch={narrow} heldReason={busy ? 'One moment' : held('send')} onClick={() => void press('send')}><Send size={14} aria-hidden /> <SteadyWords now={busy === 'send' ? 'Sending…' : `Approve and send · ${n}`} all={[`Approve and send · ${n}`, 'Sending…']} /></Button>
    </div>
  )

  return (
    <Modal
      open onClose={results ? () => onClose() : close} size="detail" initialFocus="dialog" busy={busy === 'send' || busy === 'draft'} title={title} footer={footer}
      subtitle={results ? `${plural(results.rows.length, 'order')} · ${sideBySide(results.rows.map((r) => ({ currency: r.currency, cents: r.totalCents })))}` : plan?.mail.on === false ? 'One order per supplier. Sending mail is switched off: after the press you copy the link and send it yourself.' : 'One order per supplier. Nothing goes out before you press the button.'}
    >
      {results ? <OrderResult rows={results.rows} sent={results.action === 'send'} narrow={narrow} onChange={(row) => { setResults((r) => r && { ...r, rows: r.rows.map((x) => (x.orderId === row.orderId ? { ...x, ...row, key: x.key } : x)) }); onDone?.() }} onAgain={again} onOpenOrder={onOpenOrder} /> : (
        <div className={s.body} aria-busy={reading || undefined} data-keeps-words="">
          {error && <Banner tone="danger" title="Could not read what to order" action={<Button size="sm" onClick={() => read()}>Try again</Button>}>{error}</Banner>}
          {fresh && <FreshLine narrow={narrow} suppliers={suppliers} chosen={blocks[0]?.supplier.id ?? ''} busy={busy !== null} onSupplier={addSupplier} onLines={addLines} onProblem={setProblem} />}
          {reading && <div className={s.reading} role="status">Reading what to order…</div>}
          {!!plan?.withoutSupplier.length && (
            <Banner tone="warning" title={`${plural(plan.withoutSupplier.length, 'product')} without a supplier`}>
              {plan.withoutSupplier.slice(0, 4).map((p) => p.sku).join(', ')}{plan.withoutSupplier.length > 4 ? ` and ${plan.withoutSupplier.length - 4} more` : ''}. Not in this order. Set the supplier in the product&apos;s window on Suggestions.
            </Banner>
          )}
          {n > 0 && <SizeLegend />}
          {blocks.map((b) => (
            <Block key={b.key} block={b} plan={plan!} narrow={narrow} onChange={(next) => set(b.key, next)} onRemove={() => change((all) => all.filter((x) => x.key !== b.key))} onAdd={(ids) => void bring({ forSupplier: { supplierId: b.supplier.id, productIds: ids } }, b.supplier.id)} onLines={(lines, notRead) => void addLines(b.supplier.id, lines, notRead)} onProblem={setProblem} />
          ))}
          {n === 0 && !fresh && !reading && !error && <Banner tone="info" title="No supplier in this order">{plan?.blocks.length ? 'Close this window, or add a supplier.' : 'Nothing waits to be ordered. Add a supplier to order all the same.'}</Banner>}
          {!reading && !error && !oneOrder && (n > 0 || !fresh) && (
            <div className={s.tools}>
              <div className={s.picker}><Listbox size="sm" width="100%" ariaLabel="Add a supplier" placeholder={suppliers ? '+ Add a supplier' : 'Reading suppliers…'} searchable disabled={!suppliers?.length || busy !== null} options={(suppliers ?? []).filter((x) => !blocks.some((b) => b.supplier.id === x.id)).map((x) => ({ value: x.id, label: x.name }))} value="" onChange={addSupplier} /></div>
              {n > 0 && note === null && <Button size="sm" touch={narrow} onClick={() => setNote(blocks.map((b) => b.notes).find(Boolean) ?? '')}><StickyNote size={13} aria-hidden /> {n === 1 ? 'Note for the supplier' : 'Note for the suppliers'}</Button>}
              {plan && (plan.limit.always || plan.limit.euroCents != null) && <span className={s.sub}>{plan.limit.always ? 'Every order waits' : `Orders over ${amount(plan.limit.euroCents, 'EUR', 'whole')} wait`} for a second yes. Change it in Settings › Company.</span>}
            </div>
          )}
          {oneOrder && note === null && <div className={s.tools}><Button size="sm" touch={narrow} onClick={() => setNote(blocks[0].notes ?? '')}><StickyNote size={13} aria-hidden /> {blocks[0].notes ? 'Change the note for the supplier' : 'Note for the supplier'}</Button></div>}
          {note !== null && n > 0 && <label className={s.noteField}><span>{n === 1 ? 'Note for the supplier' : 'Note for all these suppliers'}: it stands in the mail and on the PDF</span><Textarea rows={2} maxLength={2000} autoFocus value={note} onChange={(e) => { setTouched(true); setNote(e.target.value) }} /></label>}
        </div>
      )}
    </Modal>
  )
}

/** "New purchase order": pick a supplier, write it, or take the lines from a file. */
function FreshLine({ narrow, suppliers, chosen, busy, onSupplier, onLines, onProblem }: {
  narrow: boolean; suppliers: Named[] | null; chosen: string; busy: boolean; onSupplier: (id: string) => void; onLines: (supplierId: string, lines: FileLine[], notRead?: string[]) => void; onProblem: (words: string | null) => void
}) {
  const [words, setWords] = useState('')
  const [thinking, setThinking] = useState(false)
  const fill = async () => {
    setThinking(true); onProblem(null)
    try {
      const { draft } = await request<{ draft: { supplierId: string | null; items?: Array<{ sku?: string; quantityOrdered?: number; unitCostCents?: number }> } }>('POST', `${ORDERS_API}/ai-draft`, { prompt: words })
      const supplierId = draft?.supplierId || chosen
      const lines = (draft?.items ?? []).flatMap((i) => (i.sku ? [{ sku: i.sku, quantity: i.quantityOrdered ?? 0, ...(i.unitCostCents ? { unitCostCents: i.unitCostCents } : {}) }] : []))
      if (!supplierId) onProblem('No supplier was found in your words. Pick the supplier first.')
      else if (lines.length) onLines(supplierId, lines)
      else { onSupplier(supplierId); onProblem('No product was found in your words. Type the pieces in the table.') }
    } catch (e) { onProblem(wordsOf(e)) } finally { setThinking(false) }
  }
  return (
    <div className={s.tools}>
      <div className={s.picker}><Listbox ariaLabel="Supplier" size="sm" width="100%" placeholder={suppliers ? '1. Pick a supplier' : 'Reading suppliers…'} searchable disabled={!suppliers?.length || busy} options={(suppliers ?? []).map((x) => ({ value: x.id, label: x.name }))} value={chosen} onChange={onSupplier} /></div>
      <span className={s.muted}>or write it:</span>
      <Input size="sm" touch={narrow} fieldClassName={s.grow} leadingIcon={<Sparkles size={13} />} aria-label="Write what you need" placeholder={narrow ? '40 black jackets in M' : '100 black jackets in M and 40 in L, for 1 March'} value={words} onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && words.trim() && !thinking) void fill() }} />
      <Button size="sm" touch={narrow} heldReason={thinking ? 'Reading your words' : words.trim() ? null : 'Write what you need first'} onClick={() => void fill()}><SteadyWords now={thinking ? 'Reading…' : 'Fill in'} all={['Fill in', 'Reading…']} /></Button>
      <LinesFromFile narrow={narrow} heldReason={chosen ? null : 'Pick the supplier first'} onLines={(lines, notRead) => onLines(chosen, lines, notRead)} onProblem={onProblem} />
    </div>
  )
}

function LinesFromFile({ narrow, heldReason, onLines, onProblem }: { narrow: boolean; heldReason: string | null; onLines: (lines: FileLine[], notRead: string[]) => void; onProblem: (words: string | null) => void }) {
  const take = async (file: File | null) => {
    if (!file) return
    try { const { lines, notRead, problem } = linesOfSheet(await readSheet(file), typedCents); if (problem) onProblem(`${file.name}: ${[problem, ...notRead.slice(0, 4)].join(' ')}`); else onLines(lines, notRead) } catch (e) { onProblem(wordsOf(e)) }
  }
  return (
    <Button size="sm" touch={narrow} heldReason={heldReason} title="Excel or CSV with SKU and Quantity" onClick={() => void pickFile(SHEET_TYPES).then(take)}><FileSpreadsheet size={13} aria-hidden /> Lines from a file</Button>
  )
}

const PLACE_FIELDS: Array<[Exclude<keyof OtherPlace, 'addressLines'>, string]> = [['company', 'Company'], ['contactName', 'Person'], ['postalCode', 'Post code'], ['city', 'City'], ['country', 'Country (IT, DE…)'], ['phone', 'Phone'], ['instructions', 'What the driver must know']]

function Block({ block: b, plan, narrow, onChange, onRemove, onAdd, onLines, onProblem }: {
  block: OrderBlock; plan: Plan; narrow: boolean; onChange: (next: Partial<OrderBlock>) => void; onRemove: () => void; onAdd: (productIds: string[]) => void; onLines: (lines: FileLine[], notRead: string[]) => void; onProblem: (words: string | null) => void
}) {
  const total = blockTotal(b)
  const yes = yesWords(b, plan.limit, plan.rates)
  const minimum = b.supplier.minOrderCents
  const missing = useMemo(() => piecesToMinimum(b.rows, minimum), [b.rows, minimum])
  const cities = plan.warehouses.map((w) => w.city)
  const placeName = (w: Plan['warehouses'][number]) => (w.city && cities.filter((c) => c === w.city).length === 1 ? w.city : w.name)
  return (
    <section className={s.block} aria-label={`Order for ${b.supplier.name}`}>
      <div className={s.blockHead}>
        <h3>{b.supplier.name}</h3>
        {b.supplier.country && <Tag>{b.supplier.country}</Tag>}
        {!b.supplier.active && <Pill tone="warning" size="sm" dot>Paused supplier</Pill>}
        {minimum === null ? <Pill tone="neutral" size="sm">Minimum not known</Pill> : minimum === undefined || total == null ? null : !missing ? <Pill tone="success" size="sm" dot>Minimum {amount(minimum, b.currency, 'auto')} reached</Pill> : (
          <>
            <Pill tone="warning" size="sm" dot>{amount(missing.gapCents, b.currency)} under the minimum of {amount(minimum, b.currency, 'auto')}</Pill>
            {missing.pieces > 0 && <Button size="sm" touch={narrow} onClick={() => onChange({ rows: b.rows.map((r, i) => (i ? r : addPieces(r, missing.pieces))) })}>Add {plural(missing.pieces, 'piece')}</Button>}
          </>
        )}
        {b.waiting.slice(0, 2).map((w) => <Pill key={w.orderId} tone="warning" size="sm" dot>{w.number} waits too: {w.pieces} of the same</Pill>)}
        {yes && <Pill tone="info" size="sm" dot>{yes}</Pill>}
        <span className={s.grow} />
        <span className={s.sub}>{total === undefined ? '' : inEuroWords(toEuro(total, b.currency, plan.rates), b.currency)}</span>
        <span className={s.value}>{amount(total, b.currency)}</span>
        <Button variant="quiet" size="sm" touch={narrow} aria-label={`Leave out ${b.supplier.name}`} onClick={onRemove}><X size={14} aria-hidden /></Button>
      </div>
      <div className={s.blockBody}>
        {b.rows.length > 0 ? <SizeTable label={`Lines for ${b.supplier.name}`} rows={b.rows} currency={b.currency} narrow={narrow} onChange={(rows) => onChange({ rows })} />
          : <div className={s.muted}>{b.more.length ? 'Add a product, or take the lines from a file.' : 'This supplier has no product yet. Take the lines from a file, or set their products in Suppliers.'}</div>}
        {b.loose.map((l, i) => b.order || l.unitCostCents === undefined ? <div key={l.sku} className={s.sub}>Also in this order: {l.quantity} × {l.name} ({l.sku}), {l.freeOfCharge ? 'free of charge' : l.noPrice ? 'price not known' : `${amount(l.unitCostCents, b.currency)} each`}</div> : (
          <div key={l.sku} className={s.tools}><span className={s.sub}>Also in this order: {l.quantity} × {l.name} ({l.sku})</span>
            <span className={s.costBox}><CostField cents={l.unitCostCents} text={l.costTyped} placeholder={l.freeOfCharge ? 'Free' : 'Not known'} narrow={narrow} label={`${l.name}, cost each in ${b.currency}`} onText={(t) => onChange({ loose: typeLooseCost(b, i, t) })} onLeave={() => { if (typedCents(l.costTyped ?? '') !== undefined) onChange({ loose: b.loose.map((x, k) => (k === i ? { ...x, costTyped: undefined } : x)) }) }} /></span>
            <Button variant="quiet" size="sm" touch={narrow} aria-label={`Take out ${l.name}`} onClick={() => onChange({ loose: b.loose.filter((_, k) => k !== i) })}><X size={14} aria-hidden /></Button></div>
        ))}
        {!!b.oldPrices && <Banner tone="warning" title={`${plural(b.oldPrices, 'price')} of this supplier ${b.oldPrices === 1 ? 'stands' : 'stand'} in euro, and they sell in ${currencyName(b.currency)}`}>Nexus does not guess, so {b.oldPrices === 1 ? 'it is' : 'they are'} not in the table. Say it once: Suppliers › {b.supplier.name} › Products and costs.</Banner>}
        <div className={s.blockSet}>
          <label className={`${s.set} ${s.w1}`}><span>Warehouse</span>
            <Select size="sm" touch={narrow} value={b.place ? 'other' : b.warehouseId ?? ''} onChange={(e) => onChange(e.target.value === 'other' ? { place: {} } : { place: null, warehouseId: e.target.value || null })}>
              {!b.warehouseId && !b.place && <option value="">Pick one</option>}
              {plan.warehouses.map((w) => <option key={w.id} value={w.id}>{placeName(w)}</option>)}
              <option value="other">Another address…</option>
            </Select>
          </label>
          <span className={`${s.set} ${s.w2}`}><span>We want it by</span><DayField size="sm" ariaLabel={`We want it by, ${b.supplier.name}`} value={b.date?.slice(0, 10) ?? ''} onChange={(date) => onChange({ date: date || null })} /></span>
          <label className={`${s.set} ${s.w3}`}><span>Send to</span><Input size="sm" touch={narrow} type="email" leadingIcon={<Mail size={13} />} value={b.emailTo ?? ''} placeholder="No mail: you get a link to copy" onChange={(e) => onChange({ emailTo: e.target.value })} /></label>
          <label className={`${s.set} ${s.w4}`}><span>Mail and PDF in</span><Select size="sm" touch={narrow} value={b.language} onChange={(e) => onChange({ language: e.target.value as Language })}>{Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</Select></label>
          <span className={`${s.set} ${s.w5}`}>
            <Listbox size="sm" width="100%" searchable={b.more.length > 8} ariaLabel={`Add a product of ${b.supplier.name}`} placeholder={b.more.length ? `+ Add a product · ${b.more.length}` : 'All their products are here'} disabled={!b.more.length} options={b.more.map((p) => ({ value: p.key, label: [p.name, p.colour].filter(Boolean).join(', ') }))} value="" onChange={(id) => { const p = b.more.find((x) => x.key === id); if (p) onAdd(p.productIds) }} />
          </span>
        </div>
        {b.language === 'zh' && <span className={s.sub}>The mail is in Chinese, the PDF in English.</span>}
        {b.place && (
          <div className={s.place} role="group" aria-label="Another address">
            {PLACE_FIELDS.slice(0, 2).map(([field, label]) => <Input key={field} size="sm" touch={narrow} aria-label={label} placeholder={label} value={b.place?.[field] ?? ''} onChange={(e) => onChange({ place: { ...b.place, [field]: e.target.value } })} />)}
            <Input size="sm" touch={narrow} aria-label="Street" placeholder="Street and number" value={b.place.addressLines?.[0] ?? ''} onChange={(e) => onChange({ place: { ...b.place, addressLines: [e.target.value, ...(b.place?.addressLines ?? []).slice(1)] } })} />
            {PLACE_FIELDS.slice(2).map(([field, label]) => <Input key={field} size="sm" touch={narrow} aria-label={label} placeholder={label} value={b.place?.[field] ?? ''} onChange={(e) => onChange({ place: { ...b.place, [field]: e.target.value } })} />)}
          </div>
        )}
        {b.rows.length === 0 && <div className={s.tools}><LinesFromFile narrow={narrow} heldReason={null} onLines={onLines} onProblem={onProblem} /></div>}
      </div>
    </section>
  )
}

/** Opens the window from any page; what was typed is not lost when it is closed by mistake. */
export function useOrderWindow({ onDone, onOpenOrder }: { onDone?: () => void; onOpenOrder: (id: string | null) => void }): { open: (ask: OrderAsk) => void; isOpen: boolean; window: ReactNode } {
  const { toast } = useToast()
  const [ask, setAsk] = useState<{ n: number; start: OrderAsk } | null>(null)
  const count = useRef(0)
  const open = useCallback((start: OrderAsk) => setAsk({ n: ++count.current, start }), [])
  const window = ask && (
    <OrderDialog
      key={ask.n} start={ask.start} onDone={onDone}
      onOpenOrder={(id) => { setAsk(null); onOpenOrder(id) }}
      onClose={(kept) => { setAsk(null); if (kept) toast(<span className={s.row}>The order was not sent. {suppliersWords(kept.kept!.blocks.length)} {kept.kept!.blocks.length === 1 ? 'stands' : 'stand'} in it. <Button size="sm" onClick={() => open(kept)}>Open it again</Button></span>, 'info', { duration: 8_000 }) }}
    />
  )
  return { open, isOpen: !!ask, window }
}
