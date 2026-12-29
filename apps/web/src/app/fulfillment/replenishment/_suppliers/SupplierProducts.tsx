'use client'

/** Suppliers › a supplier › Products and costs: one row for each product and colour, with what one sale earns. */
import { useState } from 'react'
import { ChevronDown, ChevronUp, Plus, Search, Trash2, Upload } from 'lucide-react'
import { Banner, Card, EmptyState, Field, FileDropzone, FileRow, Modal, Sparkline, Thumbnail, useToast } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { Button, Input, Pill, Tag, Toggle } from '@/design-system/primitives'
import { Hidden } from '@/app/_shared/hidden/Hidden'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { amountError, NOT_WHOLE, typedCents, typedWhole } from '@/lib/typed-money'
import { pickFile } from '../_buying/pickFile'
import { SUPPLIERS_API, request, wordsOf } from '../_buying/api'
import { amount, HIDDEN_WHY, plural, shortDay, signed } from '../_buying/buyingWords'
import { readSheet, SHEET_MAX, SHEET_TYPES } from '../_buying/sheetFile'
import { CostField } from '../_buying/SizeTable'
import type { WindowRead } from '../_window/useWindowRead'
import { compareList, readyRows, rowsOfSheet, type PriceListRow } from './priceList'
import { OldPrices } from './OldPrices'
import { effectOf, findRows, isUnread, sameOf, settle, textOf, typeInto, typeText, valueOf, type CostEdits, type NumberField, type SizeEdit } from './supplierProductModel'
import type { SupplierProductRow, SupplierProducts, SupplierSize } from './supplierTypes'
import s from '../_buying/buying.module.css'
import w from './supplierWindow.module.css'

const HEADS = ['Product', 'Their number', 'Cost each', 'Last 4 orders', 'Real cost', 'Profit of one sale', 'Minimum', 'Carton', 'Days', 'Buy here']
const NUM = new Set([2, 4, 5, 6, 7, 8])
const nameOf = (r: SupplierProductRow) => [r.name, r.colour].filter(Boolean).join(' ')

export function ProductsTab({ id, read, edits, onEdits, narrow, held, onChanged }: { id: string; read: WindowRead<SupplierProducts>; edits: CostEdits; onEdits: (e: CostEdits) => void; narrow: boolean; held: string | null; onChanged: () => void }) {
  const { toast } = useToast()
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [unknown, setUnknown] = useState<PriceListRow[]>([])
  const [notRead, setNotRead] = useState<string[]>([])
  const p = read.data
  if (!p) return read.error ? <EmptyState title="Could not read their products" description={read.error} action={<Button onClick={read.reload}>Try again</Button>} /> : <div className={s.reading} role="status">Reading their products…</div>
  const x = p.supplier
  const list = findRows(p.rows, q)
  const type: Typing = { set: (sizes, next) => onEdits(typeInto(edits, sizes, next)), text: (sizes, field, text) => onEdits(typeText(edits, sizes, field, text)), leave: (sizes) => onEdits(settle(edits, sizes)) }
  const press = async (work: () => Promise<unknown>, words: string) => { try { await work(); toast(words, 'success') } catch (e) { toast(wordsOf(e), 'danger') } onChanged() }
  const makeMain = async (r: SupplierProductRow) => {
    try {
      const { undo } = await request<{ undo: unknown[] }>('PUT', `${SUPPLIERS_API}/${id}/products-and-costs`, { rows: [{ productIds: r.productIds, isPrimary: true }] })
      toast(<span className={s.row}>{nameOf(r)} is bought here from now on. <Button size="sm" onClick={() => void press(() => request('PUT', `${SUPPLIERS_API}/${id}/products-and-costs`, { rows: undo }), 'As before')}>Undo</Button></span>, 'success', { duration: 10_000 })
    } catch (e) { toast(wordsOf(e), 'danger') }
    onChanged()
  }
  const askFirst = x.priceList?.askFirst !== false

  /** Their price list: what is found, which costs differ. They are filled in as "not saved", or saved at once. */
  const readList = async (f: File | null) => {
    if (!f) return
    try {
      const rows = rowsOfSheet(await readSheet(f))
      if (!rows.length) throw new Error('The file needs a head with "SKU" (or "Supplier SKU") and "Cost".')
      const match = compareList(rows, p.rows, typedCents, x.currency)
      await request('PUT', `${SUPPLIERS_API}/${id}/price-list`, { file: { name: f.name, bytes: f.size, found: match.found, lines: match.lines, different: match.changes.length } })
      setUnknown(match.unknown); setNotRead(match.notRead)
      if (!match.changes.length) toast(`${f.name}: ${plural(match.found, 'product')} found, no cost is different.`, 'success')
      else if (askFirst) {
        let next: CostEdits = edits
        for (const c of match.changes) next = typeInto(next, p.rows.flatMap((r) => r.each).filter((e) => c.productIds.includes(e.productId)), { costCents: c.toCents })
        onEdits(next); toast(`${plural(match.changes.length, 'cost')} differ. Look at them, then press Save.`, 'warning', { duration: 9000 })
      } else {
        const { undo } = await request<{ undo: unknown[] }>('PUT', `${SUPPLIERS_API}/${id}/products-and-costs`, { rows: match.changes.map((c) => ({ productIds: c.productIds, costCents: c.toCents })) })
        toast(<span className={s.row}>{plural(match.changes.length, 'cost')} changed. <Button size="sm" onClick={() => void press(() => request('PUT', `${SUPPLIERS_API}/${id}/products-and-costs`, { rows: undo }), 'The old costs are back')}>Undo</Button></span>, 'success', { duration: 15_000 })
      }
      onChanged()
    } catch (e) { toast(wordsOf(e), 'danger', { duration: 9000 }) }
  }
  const addUnknown = async () => {
    const ready = readyRows(unknown, typedCents)
    if (ready.notRead.length) setNotRead(ready.notRead)
    if (!ready.rows.length) { setUnknown([]); return }
    try {
      const done = await request<{ summary: { created: number; updated: number; failed: number } }>('POST', `${SUPPLIERS_API}/bulk-import`, { rows: ready.rows.map(({ supplierName: _name, ...r }) => ({ ...r, supplierId: id })), defaultSupplierId: id })
      toast(`${plural(done.summary.created, 'product')} added${done.summary.failed ? `. ${done.summary.failed} lines name no product of yours` : ''}`, done.summary.created ? 'success' : 'warning'); setUnknown([])
    } catch (e) { toast(wordsOf(e), 'danger') }
    onChanged()
  }
  const addButton = <Button size="sm" variant={p.rows.length ? 'secondary' : 'primary'} touch={narrow} heldReason={held} onClick={() => setAdding(true)}><Plus size={13} aria-hidden /> Add product</Button>
  const listButton = <Button size="sm" touch={narrow} heldReason={held} title="Excel or CSV with SKU and Cost" onClick={() => void pickFile(SHEET_TYPES).then(readList)}><Upload size={13} aria-hidden /> Read a price list</Button>
  const note = x.priceList?.file
  return (
    <>
      <OldPrices id={id} currency={x.currency} rows={p.rows} narrow={narrow} held={held} onChanged={onChanged} />
      {p.rows.length === 0 ? <Banner tone="info" title="Nothing from this supplier yet" action={<span className={s.row}>{addButton}{listButton}</span>}>Add a product, or read their price list from a file.</Banner> : (
        <>
          <div className={s.tools}>
            <Input size="sm" touch={narrow} type="search" leadingIcon={<Search size={13} />} aria-label="Search their products" placeholder="Product, SKU, their number" value={q} onChange={(e) => setQ(e.target.value)} fieldClassName={w.search} />
            {addButton}{listButton}<span className={s.grow} /><span className={s.muted}>Costs in {x.currency}. A new cost counts for new orders only.</span>
          </div>
          <GridDensityProvider value="cozy">
            <div role="table" aria-label={`Products of ${x.name}`} className={w.table}>
              <div role="row" className={`${w.row} ${w.head}`}>{HEADS.map((h, i) => <span role="columnheader" key={h} className={NUM.has(i) ? w.num : undefined}>{h}</span>)}</div>
              {list.map((r) => <Row key={r.key} r={r} p={p} edits={edits} narrow={narrow} held={held} open={open === r.key} onOpen={() => setOpen((o) => (o === r.key ? null : r.key))} type={type} onMain={() => void makeMain(r)} onRemove={() => void press(async () => { for (const productId of r.productIds) await request('DELETE', `${SUPPLIERS_API}/${id}/products/${productId}`) }, `${nameOf(r)} is not bought here any more`)} />)}
              {list.length === 0 && <div className={s.stateBox}><span className={s.muted}>No product fits "{q}".</span></div>}
            </div>
          </GridDensityProvider>
        </>
      )}
      {unknown.length > 0 && <Banner tone="info" title={`${plural(unknown.length, 'line')} of the list ${unknown.length === 1 ? 'is' : 'are'} not among their products`} action={<Button size="sm" touch={narrow} heldReason={held} onClick={() => void addUnknown()}>Add them</Button>} onDismiss={() => setUnknown([])}>{unknown.slice(0, 6).map((u) => u.sku || u.supplierSku).join(', ')}{unknown.length > 6 ? ` and ${unknown.length - 6} more` : ''}.</Banner>}
      {notRead.length > 0 && <Banner tone="warning" title={`${plural(notRead.length, 'price')} of the list ${notRead.length === 1 ? 'was' : 'were'} not taken`} onDismiss={() => setNotRead([])}>{notRead.slice(0, 6).join(' · ')}{notRead.length > 6 ? ` and ${notRead.length - 6} more` : ''}. The old ones stay.</Banner>}
      <div className={s.half}>
        <Card header="Price list from them" headerAction={note ? <Tag>{note.found} of {plural(p.rows.length, 'product')} found</Tag> : <Tag>None yet</Tag>}>
          <div className={s.col}>
            {note ? <FileRow name={note.name} size={note.bytes} status={`Read ${shortDay(note.at)} · ${note.different ? `${plural(note.different, 'cost')} ${note.different === 1 ? 'was' : 'were'} different` : 'no cost was different'}`} onReplace={held ? undefined : () => void pickFile(SHEET_TYPES).then(readList)} /> : !held && <FileDropzone onFiles={(f) => void readList(f[0])} accept={SHEET_TYPES} maxBytes={SHEET_MAX} hint="Excel or CSV with SKU (or their number) and Cost" />}
            <label className={`${s.row} ${s.tall}`}><Toggle checked={askFirst} disabled={!!held} onChange={(on) => void press(() => request('PUT', `${SUPPLIERS_API}/${id}/price-list`, { askFirst: on }), on ? 'You are asked first' : 'New costs from a price list are saved at once, with Undo')} aria-label="Ask me before a cost changes" /> Ask me before a cost changes</label>
          </div>
        </Card>
        <Terms p={p} id={id} narrow={narrow} held={held} onChanged={onChanged} />
      </div>
      {adding && <AddProduct id={id} currency={x.currency} onClose={() => setAdding(false)} onDone={() => { setAdding(false); onChanged() }} />}
    </>
  )
}

/** What the fields of the table do with what is typed. */
interface Typing { set: (sizes: readonly SupplierSize[], next: SizeEdit) => void; text: (sizes: readonly SupplierSize[], field: NumberField, text: string) => void; leave: (sizes: readonly SupplierSize[]) => void }
/** The same text in all sizes: it was typed in the row. */
const rowText = (r: SupplierProductRow, edits: CostEdits, field: NumberField) => { const all = r.each.map((e) => textOf(e, edits, field)); return all.length && all.every((t) => t === all[0]) ? all[0] : undefined }

function Row({ r, p, edits, narrow, held, open, onOpen, type, onMain, onRemove }: { r: SupplierProductRow; p: SupplierProducts; edits: CostEdits; narrow: boolean; held: string | null; open: boolean; onOpen: () => void; type: Typing; onMain: () => void; onRemove: () => void }) {
  const currency = r.costIn ?? p.supplier.currency
  const e = effectOf(r, edits, p.perEuro)
  const cost = sameOf(r, edits, 'costCents')
  const past = (r.lastOrders ?? []).flatMap((o) => (o.costCents == null ? [] : [o.costCents]))
  const [first, last] = [past[0], past[past.length - 1]]
  const diff = e.diff ?? 0
  return (
    <>
      <div role="row" className={w.row}>
        <span role="rowheader" className={w.who}><Thumbnail src={r.photoUrl} alt="" hoverPreview={false} /><span className={s.stack}><b title={r.name}>{r.name}</b><span className={`${s.sub} ${s.mark}`}>{r.colour && <>{r.colour} · </>}<Button variant="link" inline className={`${w.each} ${s.tap}`} aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} names, prices and days of each size of ${nameOf(r)}`} onClick={onOpen}>{r.sizes ? `${r.sizes.first} to ${r.sizes.last}` : r.sku}{open ? <ChevronUp size={11} aria-hidden /> : <ChevronDown size={11} aria-hidden />}</Button></span></span></span>
        <span role="cell" data-label="Their number"><Input size="sm" touch={narrow} readOnly={!!held} aria-label={`Their number for ${nameOf(r)}`} placeholder={r.each.some((x) => x.supplierSku) ? 'by size' : 'Not known'} value={(sameOf(r, edits, 'supplierSku') as string | null) ?? ''} onChange={(ev) => type.set(r.each, { supplierSku: ev.target.value })} /></span>
        <span role="cell" data-label="Cost each" className={w.num}>
          {r.costCents === undefined && !r.costPerSize ? <Hidden why={HIDDEN_WHY} /> : held ? <b>{cost == null ? (r.costPerSize ? 'by size' : 'Not known') : amount(cost, currency)}</b> : <CostField cents={cost ?? null} text={rowText(r, edits, 'costCents')} narrow={narrow} placeholder={r.costPerSize ? 'by size' : 'Not known'} label={`Cost of ${nameOf(r)} in ${currency}`} onText={(t) => type.text(r.each, 'costCents', t)} onLeave={() => type.leave(r.each)} />}
          <span className={`${s.sub} ${diff > 0 ? s.bad : diff < 0 ? s.good : ''}`}>{diff ? `${signed(diff, currency)} new` : r.costSince ? `since ${shortDay(r.costSince)}` : ''}</span>
        </span>
        <span role="cell" data-label="Last 4 orders">{past.length > 1 ? <><Sparkline values={past} label={`Cost of ${nameOf(r)}, last ${past.length} orders`} shape="step" width={96} height={24} format={(v) => amount(v, currency)} /><span className={s.sub}>{first === last ? 'no change' : `${amount(first, currency)} → ${amount(last, currency)}`}</span></> : <span className={s.sub}>{past.length ? `once, ${amount(first, currency)}` : 'no order yet'}</span>}</span>
        <span role="cell" data-label="Real cost" className={w.num}><b>{amount(e.real, 'EUR')}</b><span className={s.sub}>{e.real == null ? (p.perEuro ? '' : 'no rate') : r.onTopCents ? 'all costs in' : 'goods only'}</span></span>
        <span role="cell" data-label="Profit of one sale" className={w.num}><b className={diff && typeof e.profit === 'number' && typeof e.before === 'number' ? (e.profit < e.before ? s.bad : s.good) : undefined}>{amount(e.profit, 'EUR')}</b><span className={s.sub}>{diff && e.before != null ? `was ${amount(e.before, 'EUR')}` : r.sale?.priceCents != null ? `at ${amount(r.sale.priceCents, 'EUR')}` : 'no price yet'}</span></span>
        <span role="cell" data-label="Minimum" className={w.num}>{sameOf(r, edits, 'moq') ?? 'by size'}<span className={s.sub}>{r.each.length > 1 ? 'per size' : 'pieces'}</span></span>
        <span role="cell" data-label="Carton" className={w.num}>{r.each.some((x) => valueOf(x, edits, 'casePack') != null) ? sameOf(r, edits, 'casePack') ?? 'by size' : <span className={s.muted} title="Not known">–</span>}<span className={s.sub}>pieces</span></span>
        <span role="cell" data-label="Days" className={w.num}>{r.days}<span className={s.sub}>until here</span></span>
        <span role="cell" data-label="Buy here">{r.main ? <Pill tone="success" size="sm" dot>Main</Pill> : <Button size="sm" touch={narrow} heldReason={held} onClick={onMain}>Make main</Button>}</span>
      </div>
      {open && <Sizes r={r} currency={currency} edits={edits} narrow={narrow} held={held} type={type} onRemove={onRemove} />}
    </>
  )
}

/** Every size apart: what the factory calls it, its price, minimum, carton, and its own days. */
function Sizes({ r, currency, edits, narrow, held, type, onRemove }: { r: SupplierProductRow; currency: string; edits: CostEdits; narrow: boolean; held: string | null; type: Typing; onRemove: () => void }) {
  const text = (e: SupplierSize, field: 'supplierSku' | 'factoryName' | 'factorySize', label: string) => <Input size="sm" touch={narrow} readOnly={!!held} aria-label={`${label}, ${e.label}`} value={valueOf(e, edits, field) ?? ''} onChange={(ev) => type.set([e], { [field]: ev.target.value })} />
  const number = (e: SupplierSize, field: Exclude<NumberField, 'costCents'>, label: string) => { const typed = textOf(e, edits, field); const bad = isUnread(field, typed); return <Input size="sm" touch={narrow} inputMode="numeric" readOnly={!!held} aria-label={`${label}, ${e.label}`} aria-invalid={bad || undefined} title={bad ? NOT_WHOLE : undefined} placeholder={field === 'moq' ? '1' : '–'} value={typed ?? valueOf(e, edits, field) ?? ''} onChange={(ev) => type.text([e], field, ev.target.value)} onBlur={() => { if (typed !== undefined) type.leave([e]) }} /> }
  return (
    <div className={w.sizes} role="group" aria-label={`Each size of ${nameOf(r)}`}>
      <div className={`${w.size} ${w.head}`} aria-hidden>{['Size', 'Their number', 'Their name', 'Their size', `Cost (${currency})`, 'Minimum', 'Carton', 'Days in all', 'Days to make', 'Pieces a day', 'Days on the way'].map((h) => <span key={h}>{h}</span>)}</div>
      {r.each.map((e) => (
        <div key={e.productId} className={w.size}>
          <b title={e.sku}>{e.label}</b>{text(e, 'supplierSku', 'Their number')}{text(e, 'factoryName', 'Their name')}{text(e, 'factorySize', 'Their size')}
          {e.costCents === undefined ? <Hidden why={HIDDEN_WHY} /> : held ? <span>{amount(valueOf(e, edits, 'costCents'), currency)}</span> : <CostField cents={(valueOf(e, edits, 'costCents') as number | null) ?? null} text={textOf(e, edits, 'costCents')} narrow={narrow} placeholder="–" label={`Cost, ${e.label}`} onText={(t) => type.text([e], 'costCents', t)} onLeave={() => type.leave([e])} />}
          {number(e, 'moq', 'Minimum')}{number(e, 'casePack', 'Carton')}{number(e, 'leadTimeDaysOverride', 'Days in all')}{number(e, 'productionTimeDaysOverride', 'Days to make')}{number(e, 'productionUnitsPerDayOverride', 'Pieces a day')}{number(e, 'shippingTimeDaysOverride', 'Days on the way')}
        </div>
      ))}
      <div className={s.tools}><span className={s.sub}>Empty days: the days of the supplier count.</span><span className={s.grow} /><Button size="sm" variant="danger-outline" touch={narrow} heldReason={held} onClick={onRemove}><Trash2 size={13} aria-hidden /> Not bought here any more</Button></div>
    </div>
  )
}

function Terms({ p, id, narrow, held, onChanged }: { p: SupplierProducts; id: string; narrow: boolean; held: string | null; onChanged: () => void }) {
  const { toast } = useToast()
  const x = p.supplier
  const save = async (body: Record<string, unknown>) => { try { await request('PATCH', `${SUPPLIERS_API}/${id}`, body); toast('Saved', 'success') } catch (e) { toast(wordsOf(e), 'danger') } onChanged() }
  /** Whole days; a text that is none says so and changes nothing ("12,5" was 125 days). */
  const days = (text: string, then: (n: number | null) => void) => { const n = typedWhole(text); if (n === undefined) toast('Days are whole numbers, like 45.', 'danger'); else then(n === null ? null : Math.min(n, 999)) }
  return (
    <Card header="Minimum and payment">
      <div className={s.fields3}>
        <Field label="Minimum order"><SavedInput narrow={narrow} readOnly={!!held || x.minOrderCents === undefined} suffix={x.currency} placeholder={x.minOrderCents === undefined ? 'Hidden' : 'Not known'} value={x.minOrderCents == null ? '' : String(x.minOrderCents / 100)} onSave={(text) => { const c = typedCents(text); if (c === undefined) { toast(amountError(text, 'This is not an amount. Write it like 1500 or 1500.50.')!, 'danger'); return } void save({ minOrderCents: c }) }} /></Field>
        <Field label="Days to make"><SavedInput narrow={narrow} readOnly={!!held} suffix="days" value={String(x.days)} onSave={(text) => days(text, (n) => { if (n != null) void save({ productionTimeDays: n, ...(x.daysOnTheWay == null ? { leadTimeDays: n } : {}) }) })} /></Field>
        <Field label="Days on the way"><SavedInput narrow={narrow} readOnly={!!held} suffix="days" placeholder="Not known" value={x.daysOnTheWay == null ? '' : String(x.daysOnTheWay)} onSave={(text) => days(text, (n) => void save({ shippingTimeDays: n }))} /></Field>
        <div className={s.full}><Field label="Payment"><SavedInput narrow={narrow} readOnly={!!held || x.paymentTerms === undefined} placeholder={x.paymentTerms === undefined ? 'Hidden' : 'Not known'} value={x.paymentTerms ?? ''} onSave={(text) => void save({ paymentTerms: text.trim() || null })} /></Field></div>
      </div>
    </Card>
  )
}
/** Saved when you leave the field, or with Enter. */
export function SavedInput({ value, onSave, narrow, readOnly, suffix, placeholder, type, label, maxLength }: { value: string; onSave: (text: string) => void; narrow: boolean; readOnly?: boolean; suffix?: string; placeholder?: string; type?: string; label?: string; maxLength?: number }) {
  const [text, setText] = useState<string | null>(null)
  const done = () => { if (text !== null && text !== value) onSave(text); setText(null) }
  return <Input size="sm" touch={narrow} type={type} aria-label={label} readOnly={readOnly} suffix={suffix} placeholder={placeholder} maxLength={maxLength} value={text ?? value} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape' && text !== null) { e.stopPropagation(); setText(null) } }} />
}

function AddProduct({ id, currency, onClose, onDone }: { id: string; currency: string; onClose: () => void; onDone: () => void }) {
  const [skus, setSkus] = useState('')
  const [cost, setCost] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const list = [...new Set(skus.split(/[\s,;]+/).filter(Boolean))]
  const cents = typedCents(cost)
  const addWords = list.length > 1 ? `Add ${list.length} products` : 'Add'
  const held = busy ? 'Saving…' : !list.length ? 'Write a SKU first' : cents === undefined ? amountError(cost)! : null
  const save = async () => {
    if (held) return
    setBusy(true); setError(null)
    const missing: string[] = []
    for (const sku of list) { try { await request('POST', `${SUPPLIERS_API}/${id}/products`, { sku, ...(cents == null ? {} : { costCents: cents }) }) } catch (e) { missing.push(/not found/.test(wordsOf(e)) ? `${sku}: no product with this SKU` : `${sku}: ${wordsOf(e)}`) } }
    if (missing.length) { setError(missing.join(' · ')); setBusy(false); setSkus(missing.map((m) => m.split(':')[0]).join(' ')) } else onDone()
  }
  return (
    <Modal open onClose={onClose} size="sm" busy={busy} title="Add a product" subtitle="They make it for us. One or more SKUs."
      footer={<div className={s.foot}><span className={s.grow} /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void save()}><SteadyWords now={busy ? 'Saving…' : addWords} all={[addWords, 'Saving…']} /></Button></div>}>
      <div className={s.body}>
        <Field label="SKU" error={error ?? undefined}><Input value={skus} placeholder="SKU-001 SKU-002" onChange={(e) => setSkus(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} /></Field>
        <Field label="Cost each" hint="Leave it empty when you do not know it"><Input inputMode="decimal" suffix={currency} value={cost} onChange={(e) => setCost(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} /></Field>
      </div>
    </Modal>
  )
}
