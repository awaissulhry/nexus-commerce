'use client'

/**
 * ISR v2 ST-9 — the page's dialogs (DS Modal; Esc closes, the focus goes back to the button that opened it):
 *
 *   OpenRecallDialog   S08b: a product picker (not a raw id, ST-1 §6.3), the lot list of that product, the reason buyers
 *                      may read. Opening is safe twice: an open recall on the lot comes back as it is (S08s).
 *   NewLotDialog       S08s: product, lot, supplier lot, units, expiry — for stock that came in before lots were kept;
 *                      it books no units.
 *   ReleaseDialog      S08s: "Release 2 reservations on XAVIA-HLM-WHT-M?" lists them first (reservations carry no lot,
 *                      so every open reservation on the product is released).
 */
import { useEffect, useRef, useState } from 'react'
import { Info, Search } from 'lucide-react'
import { Banner, DateField, Field, Modal, useNarrow } from '@/design-system/components'
import { Button, Input, Select } from '@/design-system/primitives'
import type { ApiReservation } from '../_reserved/reservedModel'
import { newRun } from '../_overview/bulkApi'
import { createLot, findProducts, openRecall, readProductLots, readProductReservations, type PickProduct, type WriteAnswer } from './lotsApi'
import { dayWords, newLotBody, newLotHeld, recallRef, unitsWords, type ApiLot, type ApiRecall, type NewLotForm } from './lotsModel'
import s from './lots.module.css'

function ProductPicker({ picked, onPick, autoFocus }: { picked: PickProduct | null; onPick: (p: PickProduct | null) => void; autoFocus?: boolean }) {
  const narrow = useNarrow()
  const [query, setQuery] = useState(picked ? `${picked.name} (${picked.sku})` : '')
  const [picks, setPicks] = useState<PickProduct[] | null>(null)
  const [words, setWords] = useState<string | null>(null)
  useEffect(() => {
    const q = query.trim()
    if (picked && q === `${picked.name} (${picked.sku})`) return
    if (q.length < 2) { setPicks(null); setWords(null); return }
    const ctl = new AbortController()
    const t = window.setTimeout(() => {
      findProducts(q, ctl.signal)
        .then((found) => { setPicks(found); setWords(found.length ? null : `Nothing matches “${q}”.`) })
        .catch(() => { if (!ctl.signal.aborted) setWords('The product search did not answer. Try again.') })
    }, 250)
    return () => { ctl.abort(); window.clearTimeout(t) }
  }, [query, picked])
  return (
    <div className={s.picker}>
      <Input
        touch={narrow} type="search" autoFocus={autoFocus} aria-label="Product: type a SKU or a name" placeholder="Type a SKU or a name"
        leadingIcon={<Search size={14} aria-hidden />} value={query}
        onChange={(e) => { setQuery(e.target.value); if (picked) onPick(null) }}
      />
      {picks && picks.length > 0 && !picked && (
        <ul className={s.picks} aria-label="Products found">
          {picks.map((p) => (
            <li key={p.id}>
              <Button variant="quiet" block className={s.pick} onClick={() => { onPick(p); setQuery(`${p.name} (${p.sku})`); setPicks(null) }}>
                <span>{p.name}</span><span className={s.mono}>{p.sku}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {words && <p className={s.sub} role="status">{words}</p>}
    </div>
  )
}

export interface OpenRecallDone { recall: ApiRecall; alreadyOpen: boolean }

export function OpenRecallDialog({ start, actor, onClose, onDone }: {
  start?: { product: PickProduct; lotId: string } | null
  actor: string | null
  onClose: () => void
  onDone: (done: OpenRecallDone) => void
}) {
  const narrow = useNarrow()
  const [product, setProduct] = useState<PickProduct | null>(start?.product ?? null)
  const [lots, setLots] = useState<ApiLot[] | null>(null)
  const [lotId, setLotId] = useState(start?.lotId ?? '')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const now = Date.now()
  useEffect(() => {
    setLots(null)
    if (!product) return
    const ctl = new AbortController()
    readProductLots(product.id, ctl.signal)
      .then((found) => { setLots(found); setLotId((id) => (found.some((l) => l.id === id) ? id : found[0]?.id ?? '')) })
      .catch(() => { if (!ctl.signal.aborted) setRefusal('The lots of this product could not be read. Try again.') })
    return () => ctl.abort()
  }, [product])
  const held = busy ? 'Opening…' : !product ? 'Pick the product first.' : !lotId ? (lots && !lots.length ? 'This product has no lots.' : 'Pick the lot.') : !reason.trim() ? 'Type the reason.' : null
  const go = async () => {
    if (held) return
    setBusy(true)
    setRefusal(null)
    const a = await openRecall({ lotId, reason: reason.trim(), openedBy: actor })
    setBusy(false)
    if (a.ok && a.body?.recall) onDone({ recall: a.body.recall, alreadyOpen: !!a.body.alreadyOpen })
    else setRefusal(a.error ?? 'The recall was not opened.')
  }
  return (
    <Modal open onClose={onClose} size="md" title="Open a recall"
      footer={<>
        <Button touch={narrow} onClick={onClose}>Cancel</Button>
        <Button touch={narrow} variant="danger" heldReason={held} onClick={() => void go()}>Open recall</Button>
      </>}>
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); void go() }}>
        {refusal && <Banner tone="danger" title={refusal} onDismiss={() => setRefusal(null)} />}
        <Field label="Product"><ProductPicker picked={product} onPick={setProduct} autoFocus={!start} /></Field>
        <Field label="Lot">
          <Select touch={narrow} value={lotId} onChange={(e) => setLotId(e.target.value)} disabled={!lots || !lots.length} aria-label="Lot">
            {!lots && <option value="">{product ? 'Reading the lots…' : 'Pick the product first'}</option>}
            {lots && !lots.length && <option value="">No lots for this product</option>}
            {lots?.map((l) => <option key={l.id} value={l.id}>{l.lotNumber} · {l.unitsRemaining} left · received {dayWords(l.receivedAt, now)}</option>)}
          </Select>
        </Field>
        <Field label="Reason (buyers may read it)">
          <Input touch={narrow} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <p className={s.note}><Info size={13} aria-hidden /> Opening it stops FEFO from picking the lot at once. Orders in flight are not cancelled by themselves.</p>
      </form>
    </Modal>
  )
}

export function NewLotDialog({ onClose, onDone }: { onClose: () => void; onDone: (lot: ApiLot) => void }) {
  const narrow = useNarrow()
  const run = useRef(newRun())
  const [product, setProduct] = useState<PickProduct | null>(null)
  const [form, setForm] = useState<NewLotForm>({ productId: '', lotNumber: '', supplierLot: '', units: '', expires: '' })
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const f = { ...form, productId: product?.id ?? '' }
  const held = busy ? 'Saving…' : newLotHeld(f)
  const set = (k: keyof NewLotForm) => (e: { target: { value: string } }) => setForm((x) => ({ ...x, [k]: e.target.value }))
  const go = async () => {
    if (held) return
    setBusy(true)
    setRefusal(null)
    const a: WriteAnswer<ApiLot> = await createLot(run.current, newLotBody(f))
    setBusy(false)
    if (a.ok && a.body) onDone(a.body)
    else setRefusal(a.status === 409 ? `${f.lotNumber.trim()} already exists for this product. Nothing new was made.` : a.error ?? 'The lot was not saved.')
  }
  return (
    <Modal open onClose={onClose} size="md" title="New lot"
      footer={<>
        <Button touch={narrow} onClick={onClose}>Cancel</Button>
        <Button touch={narrow} variant="primary" heldReason={held} onClick={() => void go()}>Save lot</Button>
      </>}>
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); void go() }}>
        {refusal && <Banner tone="danger" title={refusal} onDismiss={() => setRefusal(null)} />}
        <Field label="Product"><ProductPicker picked={product} onPick={setProduct} autoFocus /></Field>
        <div className={s.pair}>
          <Field label="Lot"><Input touch={narrow} value={form.lotNumber} maxLength={120} onChange={set('lotNumber')} /></Field>
          <Field label="Supplier lot"><Input touch={narrow} value={form.supplierLot} maxLength={120} onChange={set('supplierLot')} /></Field>
        </div>
        <div className={s.pair}>
          <Field label="Units"><Input touch={narrow} inputMode="numeric" value={form.units} onChange={set('units')} /></Field>
          <Field label="Expires"><DateField value={form.expires} onChange={(v) => setForm((x) => ({ ...x, expires: v }))} clearable placeholder="—" ariaLabel="Expires (leave empty: no expiry)" /></Field>
        </div>
        <p className={s.note}><Info size={13} aria-hidden /> For stock that came in before lots were kept. It books no units: it names units already on the shelf.</p>
      </form>
    </Modal>
  )
}

export function ReleaseDialog({ recall, sku, productId, onClose, onConfirm }: {
  recall: { id: string; lotNumber: string }
  sku: string
  productId: string
  onClose: () => void
  onConfirm: () => Promise<void>
}) {
  const narrow = useNarrow()
  const [list, setList] = useState<ApiReservation[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const ctl = new AbortController()
    readProductReservations(productId, ctl.signal).then(setList).catch(() => { if (!ctl.signal.aborted) setFailed(true) })
    return () => ctl.abort()
  }, [productId])
  const units = list?.reduce((t, r) => t + r.quantity, 0) ?? 0
  const held = busy ? 'Releasing…' : failed ? 'The reservations could not be read; close and try again.' : !list ? 'Reading the reservations…' : list.length === 0 ? 'Nothing is reserved on this product.' : null
  const go = async () => {
    if (held) return
    setBusy(true)
    try { await onConfirm() } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="sm"
      title={list ? `Release ${list.length} ${list.length === 1 ? 'reservation' : 'reservations'} on ${sku}?` : `Release the reservations on ${sku}?`}
      footer={<>
        <Button data-autofocus touch={narrow} onClick={onClose}>Keep them</Button>
        <Button variant="danger" touch={narrow} heldReason={held} onClick={() => void go()}>{list ? `Release ${unitsWords(units)}` : 'Release'}</Button>
      </>}>
      <p className={s.confirmLine}>Reservations have no lot, so every active reservation on the product is released (recall {recallRef(recall.id)} on {recall.lotNumber}):</p>
      {failed && <p className={s.danger}>The reservations could not be read.</p>}
      {list && list.length > 0 && (
        <ul className={s.resList}>
          {list.map((r) => (
            <li key={r.id}>
              <span className={s.label}>{r.orderId ? `#${r.order?.number ?? r.orderId}` : r.reason === 'MANUAL_HOLD' ? 'Manual reservation' : r.reason.replace(/_/g, ' ').toLowerCase()}</span>
              <span>{unitsWords(r.quantity)} · {r.location.code}{r.order ? ` · ${r.order.channelLabel} order` : ''}</span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
