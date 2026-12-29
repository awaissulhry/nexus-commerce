'use client'

/** Purchase orders › an order › Lines: the size table, products, file, and the details of the order. */
import { useEffect, useState } from 'react'
import { Split, Upload } from 'lucide-react'
import { Card, Field, Listbox, useToast } from '@/design-system/components'
import { Button, Input, Pill, Select, Tag, Textarea } from '@/design-system/primitives'
import { typedCents } from '@/lib/typed-money'
import { DayField } from '../_buying/DayField'
import { pickFile } from '../_buying/pickFile'
import { ORDERS_API, readPlan, request, wordsOf } from '../_buying/api'
import { amount, HIDDEN, LANGUAGES, plural } from '../_buying/buyingWords'
import { dayIsOver, leftOut, linesOfSheet } from '../_buying/orderModel'
import { readSheet, SHEET_TYPES } from '../_buying/sheetFile'
import { piecesOf, putInto, rowPieces, totalOf, typeTotal } from '../_buying/sizeModel'
import { SizeLegend, SizeTable } from '../_buying/SizeTable'
import type { OrderWindow, PlanBlock } from '../_buying/types'
import { useSupplierNames } from '../_buying/useSupplierNames'
import { TAX_WORDS } from './poWindowModel'
import type { OrderEdit } from './useOrderEdit'
import s from '../_buying/buying.module.css'

const EVERY: Array<[string, string, { cadence: string; interval: number } | null]> = [['list', 'Save as a list', null], ['w1', 'Every week', { cadence: 'WEEKLY', interval: 1 }], ['w2', 'Every 2 weeks', { cadence: 'WEEKLY', interval: 2 }], ['w4', 'Every 4 weeks', { cadence: 'WEEKLY', interval: 4 }], ['w6', 'Every 6 weeks', { cadence: 'WEEKLY', interval: 6 }], ['m1', 'Every month', { cadence: 'MONTHLY', interval: 1 }], ['q1', 'Every 3 months', { cadence: 'QUARTERLY', interval: 1 }]]

export function LinesTab({ w, edit, narrow, editable, onChanged }: { w: OrderWindow; edit: OrderEdit; narrow: boolean; editable: boolean; onChanged: () => void }) {
  const { toast } = useToast()
  const now = edit.now!
  const draft = w.group === 'to-send'
  const [more, setMore] = useState<PlanBlock['more'] | null>(null)
  const [places, setPlaces] = useState<Array<{ id: string; name: string }>>([])
  const [repeat, setRepeat] = useState('no')
  const [list, setList] = useState<{ id: string; clock: boolean } | null>(null)
  const supplierId = w.supplier?.id
  const names = useSupplierNames({ enabled: draft && editable })
  useEffect(() => {
    if (!editable || !supplierId) return
    const stop = new AbortController()
    readPlan({ forSupplier: { supplierId, productIds: [] } }, stop.signal).then((p) => { setMore(p.blocks[0]?.more ?? []); setPlaces(p.warehouses.map((x) => ({ id: x.id, name: x.name }))) }).catch(() => setMore((m) => m ?? []))
    return () => stop.abort()
  }, [editable, supplierId])
  const open = (more ?? []).filter((m) => !now.rows.some((r) => r.key === m.key))
  const bring = async (ask: Parameters<typeof readPlan>[0], notRead: string[] = []) => {
    try {
      const p = await readPlan(ask)
      const missing = leftOut(p.notFound, notRead)
      if (missing) toast(missing, 'warning', { duration: 12_000 })
      if (p.blocks[0]) edit.change({ rows: putInto(now.rows, p.blocks[0].rows) })
    } catch (e) { toast(wordsOf(e), 'danger') }
  }
  const file = async (f: File | null) => {
    if (!f || !supplierId) return
    try { const { lines, notRead, problem } = linesOfSheet(await readSheet(f), typedCents); if (problem) toast(`${f.name}: ${[problem, ...notRead.slice(0, 4)].join(' ')}`, 'warning', { duration: 9000 }); else await bring({ forSupplier: { supplierId, lines } }, notRead) } catch (e) { toast(wordsOf(e), 'danger') }
  }
  const total = totalOf(now.rows)
  const minimum = w.details.minOrderCents
  // The lines take the new supplier's prices and currency; Undo gives the order back to the one before.
  const toSupplier = async (to: string | null) => {
    if (to === (supplierId ?? null) || !(await edit.save())) return
    const move = (id: string | null) => request<{ failed: Array<{ error: string }>; skipped: Array<{ reason: string }> }>('POST', `${ORDERS_API}/bulk-reassign-supplier`, { ids: [w.id], supplierId: id })
    try {
      const done = await move(to)
      if (done.failed[0] || done.skipped[0]) throw new Error(done.failed[0]?.error ?? done.skipped[0].reason)
      edit.drop()
      toast(<span className={s.row}>Now with {names?.find((x) => x.id === to)?.name}, at their prices. {supplierId && <Button size="sm" onClick={() => void move(supplierId).then(onChanged).catch((e) => toast(wordsOf(e), 'danger'))}>Undo</Button>}</span>, 'success', { duration: 10_000 })
    } catch (e) { toast(wordsOf(e), 'danger') }
    onChanged()
  }
  const forget = async (id: string) => { await request('DELETE', `/api/fulfillment/po-templates/${id}`); setList(null); setRepeat('no'); onChanged() }
  // One order, one list: another choice changes the list that was made here. (Each choice made a list of its own, and two clocks ordered twice.)
  const saveRepeat = async (choice: string) => {
    const every = EVERY.find(([id]) => id === choice)
    if (!every && !list) return
    const before = repeat
    setRepeat(choice)
    try {
      if (!every) { await forget(list!.id); toast('It does not repeat any more.', 'info'); return }
      const now = list ?? await request<{ id: string; name: string; clock: boolean }>('POST', `${ORDERS_API}/${w.id}/repeat`, { every: every[2] })
      if (list) await request('PUT', `${ORDERS_API}/repeat/${list.id}/every`, { every: every[2] })
      setList(now)
      toast(<span className={s.row}>{every[2] ? (now.clock ? `${every[1]}: Nexus makes a draft by itself.` : `${every[1]}, but the clock is switched off on the server. Press Order now in Repeat orders.`) : 'Saved in Repeat orders.'} <Button size="sm" onClick={() => void forget(now.id).catch((e) => toast(wordsOf(e), 'danger'))}>Undo</Button></span>, 'success', { duration: 12_000 })
      onChanged()
    } catch (e) { setRepeat(before); toast(wordsOf(e), 'danger') }
  }
  return (
    <>
      <div className={s.tools}>
        {editable ? (
          <>
            <div className={s.picker}><Listbox size="sm" width="100%" searchable ariaLabel="Add a product" placeholder={!supplierId ? 'Pick the supplier first' : more === null ? 'Reading their products…' : open.length ? '+ Add a product' : 'All their products are here'} disabled={!open.length} options={open.map((m) => ({ value: m.key, label: [m.name, m.colour].filter(Boolean).join(', ') }))} value="" onChange={(key) => { const m = open.find((x) => x.key === key); if (m && supplierId) void bring({ forSupplier: { supplierId, productIds: m.productIds } }) }} /></div>
            <Button size="sm" touch={narrow} heldReason={piecesOf(now.rows) ? null : 'Type how many pieces first'} onClick={() => edit.change({ rows: now.rows.map((r) => typeTotal(r, rowPieces(r))) })}><Split size={13} aria-hidden /> Split by past sales</Button>
            <Button size="sm" touch={narrow} heldReason={supplierId ? null : 'Pick the supplier first'} title="Excel or CSV with SKU and Quantity" onClick={() => void pickFile(SHEET_TYPES).then(file)}><Upload size={13} aria-hidden /> Lines from a file</Button>
          </>
        ) : <span className={s.muted}>{w.group === 'on-the-way' ? 'The goods are on the way: the lines stay as they are.' : w.deleted ? 'This draft is in the trash. Restore it to change it.' : w.editable ? 'You may look at this order, not change it.' : 'This order is closed. Order again makes a new one with the same lines.'}</span>}
        <span className={s.grow} />
        {minimum == null || total == null ? null : total >= minimum ? <Pill tone="success" size="sm" dot>Minimum {amount(minimum, w.currency, 'auto')} reached</Pill> : <Pill tone="warning" size="sm" dot>{amount(minimum - total, w.currency)} under the minimum</Pill>}
      </div>
      {now.rows.length ? <SizeTable label={`Lines of ${w.number}`} rows={now.rows} currency={w.currency} readOnly={!editable} came={!editable && w.received > 0} narrow={narrow} onChange={(rows) => edit.change({ rows })} /> : <div className={s.stateBox}><span className={s.muted}>No lines yet.</span></div>}
      {editable && <SizeLegend />}
      <div className={s.two}>
        <Card header="Order details">
          <div className={s.fields}>
            <div className={s.wide2}><Field label="Supplier">{draft && editable ? <Listbox size="sm" width="100%" searchable ariaLabel="Supplier" placeholder={names ? 'Pick a supplier' : 'Reading suppliers…'} disabled={!names?.length} options={(names ?? []).map((x) => ({ value: x.id, label: x.name }))} value={supplierId ?? ''} onChange={(id) => void toSupplier(id)} /> : <Input size="sm" touch={narrow} readOnly value={w.supplier?.name ?? 'No supplier'} />}</Field></div>
            <Field label="Warehouse">{editable && !w.details.shipToAddress ? <Select size="sm" touch={narrow} value={now.warehouseId ?? ''} onChange={(e) => edit.change({ warehouseId: e.target.value || null })}>{!now.warehouseId && <option value="">Pick one</option>}{(places.length ? places : w.warehouse ? [w.warehouse] : []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select> : <Input size="sm" touch={narrow} readOnly value={w.details.shipToAddress ? w.details.deliverTo?.lines.join(', ') ?? 'Another address' : w.warehouse?.name ?? 'Not set'} title={w.details.deliverTo?.lines.join('\n')} />}</Field>
            <Field label="We want it by" error={editable && (draft || now.date !== edit.start?.date) && dayIsOver(now.date) ? 'This day is over' : undefined}><DayField size="sm" ariaLabel="We want it by" disabled={!editable} value={now.date ?? ''} onChange={(date) => edit.change({ date: date || null })} /></Field>
            <div className={s.wide2}><Field label="Payment"><Input size="sm" touch={narrow} readOnly={!editable || now.paymentTerms === undefined} title={now.paymentTerms ?? undefined} value={now.paymentTerms === undefined ? HIDDEN : now.paymentTerms ?? ''} placeholder="Not known" onChange={(e) => edit.change({ paymentTerms: e.target.value })} /></Field></div>
            <Field label="Language of PDF"><Select size="sm" touch={narrow} disabled={!editable || !draft} title={draft ? undefined : 'Change it on the supplier: the next mail takes it'} value={now.language} onChange={(e) => edit.change({ language: e.target.value })}>{Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</Select></Field>
            <Field label="Tax"><Input size="sm" touch={narrow} readOnly title={w.details.tax ? 'It follows the country of the supplier' : !w.supplier ? 'Pick a supplier first' : w.unpricedLines ? 'A line has no price yet' : 'Set your VAT number in Settings › Company'} value={w.details.tax ? TAX_WORDS[w.details.tax.rule] : !w.supplier ? 'Needs a supplier' : w.unpricedLines ? 'Needs all prices' : 'Needs a VAT no.'} /></Field>
            <div className={s.wide2}><Field label="Their reference"><TheirNumber w={w} narrow={narrow} readOnly={!editable && !w.group.startsWith('on')} /></Field></div>
            <div className={s.wide2}><Field label="Repeat this order"><Select size="sm" touch={narrow} value={repeat} onChange={(e) => void saveRepeat(e.target.value)}><option value="no">No</option>{EVERY.map(([id, words]) => <option key={id} value={id}>{words}</option>)}</Select></Field></div>
          </div>
          {w.details.tax?.totalGrossCents != null && w.details.tax.rule === 'VAT' && <p className={`${s.sub} ${s.gapTop}`}>{amount(w.details.tax.totalNetCents, w.currency)} + VAT {amount(w.details.tax.ivaCents, w.currency)} = {amount(w.details.tax.totalGrossCents, w.currency)}</p>}
        </Card>
        <Card header="Note for the supplier" headerAction={<Tag>on the PDF</Tag>}>
          <Textarea aria-label="Note for the supplier" rows={3} maxLength={2000} className={s.noteBox} readOnly={!editable} placeholder={editable ? 'One size per carton. Put the SKU label on every bag.' : 'No note'} value={now.notes ?? ''} onChange={(e) => edit.change({ notes: e.target.value })} />
        </Card>
      </div>
      {!editable && w.received > 0 && w.closedShort > 0 && <span className={s.sub}>{plural(w.closedShort, 'piece')} never came: the order was closed without them.</span>}
    </>
  )
}

/** The number the supplier gave this order: saved when you leave the field. */
function TheirNumber({ w, narrow, readOnly }: { w: OrderWindow; narrow: boolean; readOnly: boolean }) {
  const { toast } = useToast()
  const [text, setText] = useState<string | null>(null)
  const save = async () => {
    if (text === null || text.trim() === (w.details.theirNumber ?? '')) { setText(null); return }
    try { await request('PUT', `${ORDERS_API}/${w.id}/their-number`, { number: text }); toast('Their reference is saved', 'success') } catch (e) { toast(wordsOf(e), 'danger') }
  }
  return <Input size="sm" touch={narrow} readOnly={readOnly} maxLength={120} placeholder="Not known yet" value={text ?? w.details.theirNumber ?? ''} onChange={(e) => setText(e.target.value)} onBlur={() => void save()} />
}
