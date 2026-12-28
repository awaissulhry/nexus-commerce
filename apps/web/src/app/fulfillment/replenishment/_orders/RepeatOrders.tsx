'use client'

/** Purchase orders › Repeat orders: saved lists, with or without a clock. "Order now" opens the Order window with the list. */
import { useCallback, useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Banner, EmptyState, Field, Modal, SummaryTable, useToast } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { Button, Input, Select, Tag } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { DayField } from '../_buying/DayField'
import { ORDERS_API, readPlan, request, wordsOf } from '../_buying/api'
import { amount, longDay, plural } from '../_buying/buyingWords'
import { Thumbs } from '../_buying/cells'
import { costOf, piecesOf, unreadWords } from '../_buying/sizeModel'
import { SizeTable } from '../_buying/SizeTable'
import type { Cents, Photo, SizeRow } from '../_buying/types'
import type { OrderAsk } from '../_buying/OrderDialog'
import { EMPTY } from './ordersParams'
import { everyWords } from './repeatWords'
import s from '../_buying/buying.module.css'

interface Repeat {
  id: string; name: string; supplier: { id: string; name: string } | null; currency: string; pieces: number; totalCents?: Cents; products: Photo[]; productCount: number
  schedule: { id: string; cadence: string; interval: number; nextRunAt: string; isActive: boolean } | null; last: { id: string; number: string; at: string } | null
}
const LISTS = '/api/fulfillment/po-templates'

export function RepeatOrders({ narrow, held, openOrder, onOpen, onChanged }: { narrow: boolean; held: string | null; openOrder: (ask: OrderAsk) => void; onOpen: (id: string) => void; onChanged: () => void }) {
  const { toast } = useToast()
  const [data, setData] = useState<{ clock: boolean; rows: Repeat[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [edit, setEdit] = useState<Repeat | null>(null)
  const read = useCallback(() => { setError(null); void request<{ clock: boolean; rows: Repeat[] }>('GET', `${ORDERS_API}/repeat`).then(setData).catch((e) => setError(wordsOf(e))) }, [])
  useEffect(read, [read])
  const changed = () => { read(); onChanged() }
  const remove = async (r: Repeat) => {
    setData((d) => d && { ...d, rows: d.rows.filter((x) => x.id !== r.id) })
    try {
      await request('DELETE', `${LISTS}/${r.id}`)
      toast(<span className={s.row}>{r.name} is deleted. <Button size="sm" onClick={() => void request('POST', `${ORDERS_API}/repeat/${r.id}/restore`).then(changed).catch((e) => toast(wordsOf(e), 'danger'))}>Undo</Button></span>, 'info', { duration: 10_000 })
    } catch (e) { toast(wordsOf(e), 'danger') }
    changed()
  }
  if (error && !data) return <div className={s.stateBox}><EmptyState title="Could not read the repeat orders" description={error} action={<Button onClick={read}>Try again</Button>} /></div>
  if (!data) return <div className={s.reading} role="status">Reading…</div>
  const clocks = data.rows.some((r) => r.schedule?.isActive)
  return (
    <GridDensityProvider value="compact">
      <div className={s.above}>
        {!data.clock && clocks && <Banner tone="warning" title="Repeat orders do not run by themselves now">Schedules are switched off on the server. Press Order now when you need one.</Banner>}
        {data.rows.length === 0 ? <div className={s.stateBox}><EmptyState title={EMPTY.repeat[0]} description={EMPTY.repeat[1]} /></div> : (
          <section className={s.sheet}>
            <SummaryTable label="Repeat orders" density="roomy" stackOnPhone columns={['List', 'Supplier', 'Products', 'How often', 'Next', 'Pieces', 'Value', 'Last order', 'Do']} widths={['16%', '15%', '9%', '11%', '11%', '6%', '9%', '8%', '15%']} align={[undefined, undefined, undefined, undefined, undefined, 'right', 'right', undefined, 'right']}
              rows={data.rows.map((r) => ({ id: r.id, cells: [
                <b key="n">{r.name}</b>, r.supplier?.name ?? 'No supplier', <Thumbs key="t" products={r.products} count={r.productCount} />, everyWords(r.schedule),
                !r.schedule?.isActive ? 'Never by itself' : data.clock ? longDay(r.schedule.nextRunAt) : <span key="x"><span className={s.warn}>{longDay(r.schedule.nextRunAt)}</span> <Tag>switched off</Tag></span>,
                r.pieces, amount(r.totalCents, r.currency), r.last ? <Button key="l" variant="link" inline className={s.tap} onClick={() => onOpen(r.last!.id)}>{r.last.number}</Button> : 'None yet',
                <span key="b" className={`${s.row} ${s.resultButtons}`}><Button size="sm" touch={narrow} heldReason={held} onClick={() => setEdit(r)}>Edit</Button><Button size="sm" variant="primary" touch={narrow} heldReason={held ?? (r.supplier ? null : 'This list has no supplier')} onClick={() => openOrder({ ask: { listId: r.id }, source: 'REPEAT', title: r.name })}>Order now</Button></span>,
              ] }))} />
          </section>
        )}
      </div>
      {edit && <EditRepeat list={edit} clock={data.clock} narrow={narrow} onClose={() => setEdit(null)} onDone={() => { setEdit(null); toast('The list is saved', 'success'); changed() }} onRemove={() => { const r = edit; setEdit(null); void remove(r) }} />}
    </GridDensityProvider>
  )
}

const UNITS: Array<[string, string]> = [['none', 'Never by itself'], ['WEEKLY', 'weeks'], ['MONTHLY', 'months'], ['QUARTERLY', 'quarters'], ['DAILY', 'days']]
function EditRepeat({ list, clock, narrow, onClose, onDone, onRemove }: { list: Repeat; clock: boolean; narrow: boolean; onClose: () => void; onDone: () => void; onRemove: () => void }) {
  const on = list.schedule?.isActive ? list.schedule : null
  const [name, setName] = useState(list.name)
  const [unit, setUnit] = useState(on?.cadence ?? 'none')
  const [every, setEvery] = useState(String(on?.interval ?? 1))
  const [next, setNext] = useState(on?.nextRunAt.slice(0, 10) ?? '')
  const [rows, setRows] = useState<SizeRow[] | null>(null)
  /** Lines without a product of ours: not in the table, and kept as they are. */
  const [loose, setLoose] = useState<Array<{ productId: null; sku: string; quantityOrdered: number; unitCostCents?: number; freeOfCharge?: boolean }>>([])
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { void readPlan({ listId: list.id }).then((p) => { setRows(p.blocks[0]?.rows ?? []); setLoose((p.blocks[0]?.loose ?? []).map((l) => ({ productId: null, sku: l.sku, quantityOrdered: l.quantity, ...(l.unitCostCents === undefined ? {} : { unitCostCents: l.unitCostCents ?? 0, freeOfCharge: l.freeOfCharge === true }) }))) }).catch((e) => setError(wordsOf(e))) }, [list.id])
  const n = Math.floor(Number(every))
  const held = busy ? 'Saving…' : !name.trim() ? 'Give the list a name' : unit !== 'none' && !(n >= 1 && n <= 52) ? 'Write a number from 1 to 52' : touched && rows && unreadWords(rows) ? unreadWords(rows) : touched && rows && !piecesOf(rows) && !loose.length ? 'Type how many pieces first' : null
  const save = async () => {
    setBusy(true); setError(null)
    try {
      await request('PATCH', `${LISTS}/${list.id}`, {
        name: name.trim(), ...(touched && rows ? { items: rows.flatMap((r) => r.cells.filter((c) => c.quantity > 0).map((c) => ({ productId: c.productId, sku: c.sku, supplierSku: c.theirNumber ?? null, quantityOrdered: c.quantity, ...(costOf(r, c) === undefined ? {} : { unitCostCents: costOf(r, c) ?? 0, freeOfCharge: c.freeOfCharge === true }), note: c.note ?? null }))).concat(loose as never) } : {}),
      })
      const was = on ? `${on.cadence}|${on.interval}|${on.nextRunAt.slice(0, 10)}` : 'none'
      if (was !== (unit === 'none' ? 'none' : `${unit}|${n}|${next}`)) await request('PUT', `${ORDERS_API}/repeat/${list.id}/every`, { every: unit === 'none' ? null : { cadence: unit, interval: n, nextRunAt: next ? `${next}T06:00:00.000Z` : null } })
      onDone()
    } catch (e) { setError(wordsOf(e)); setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="detail" initialFocus="dialog" busy={busy} title={list.name} subtitle={`${list.supplier?.name ?? 'No supplier'}. The clock only makes a draft: nothing is sent by itself.`}
      footer={<div className={s.foot}><Button variant="danger-outline" touch={narrow} className={s.footAlone} onClick={onRemove}><Trash2 size={14} aria-hidden /> Delete this list</Button><span className={s.grow} /><Button touch={narrow} onClick={onClose}>Cancel</Button><Button variant="primary" touch={narrow} heldReason={held} onClick={() => void save()}><SteadyWords now={busy ? 'Saving…' : 'Save'} all={['Save', 'Saving…']} /></Button></div>}>
      <div className={s.body}>
        {error && <Banner tone="danger" title="This did not work">{error}</Banner>}
        <div className={s.fields}>
          <Field label="Name"><Input size="sm" touch={narrow} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Every" hint={unit !== 'none' && !clock ? 'The clock is switched off on the server' : undefined}><span className={s.row}>{unit !== 'none' && <Input size="sm" touch={narrow} inputMode="numeric" aria-label="How many" value={every} onChange={(e) => setEvery(e.target.value.replace(/\D/g, '').slice(0, 2))} />}<Select size="sm" touch={narrow} aria-label="How often" value={unit} onChange={(e) => setUnit(e.target.value)}>{UNITS.map(([v, words]) => <option key={v} value={v}>{words}</option>)}</Select></span></Field>
          {unit !== 'none' && <Field label="Next time"><DayField size="sm" ariaLabel="Next time" value={next} onChange={setNext} /></Field>}
        </div>
        {rows === null ? <div className={s.reading} role="status">{error ? '' : 'Reading the lines…'}</div> : <SizeTable label={`Lines of ${list.name}`} rows={rows} currency={list.currency} narrow={narrow} onChange={(r) => { setTouched(true); setRows(r) }} />}
        {rows && <span className={s.sub}>{plural(piecesOf(rows), 'piece')} each time. The price is the supplier&apos;s own price of the day.</span>}
      </div>
    </Modal>
  )
}
