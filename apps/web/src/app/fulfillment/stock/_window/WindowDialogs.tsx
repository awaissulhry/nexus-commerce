'use client'

/**
 * ISR v2 ST-4 — the product window's write dialogs (DS Modal over the window; Esc closes only the top one and the focus
 * goes back to the button that opened it):
 *
 *   AdjustDialog    set the count of ONE own warehouse: the absolute number + the number seen (compare-and-swap), one
 *                   of the ten reasons (Recount first; only those that fit the number), one Idempotency-Key per press.
 *                   Only own warehouse levels are offered: Amazon FBA is never adjustable here.
 *   MoveDialog      own warehouse → another own warehouse, at most the units available there (reserved units stay).
 *   ReserveDialog   hold units of one own warehouse: Manual hold / For an order / Promotion, optional end.
 *   ReleaseDialog   "Release N units?" for a manual hold of this business.
 *
 * Each dialog sends through `productWindowApi.ts` and hands the answer to the window, which shows the 409 banner,
 * the refusal's own words or the toast, and reads the product again.
 */
import { useEffect, useMemo, useState } from 'react'
import { Banner, Field, Modal, useNarrow } from '@/design-system/components'
import { Button, Input, Select } from '@/design-system/primitives'
import { countReason, countWay, reasonGroups } from '../_overview/bulkModel'
import { DEFAULT_COUNT_REASON, countKeyName, countPayload, deltaWords, parseCount, type CountAnswer } from '../_overview/countModel'
import { moveStock, readLocations, releaseHold, reserveStock, setCount, type Answer, type StockLocationLite } from './productWindowApi'
import type { LocationRow } from './productWindowModel'
import s from './productWindow.module.css'

export interface AdjustResult { answer: CountAnswer; where: string; seen: number; typed: number; reasonId: string; locationId: string }

export function AdjustDialog({ productId, sku, rows, start, onClose, onDone }: {
  productId: string; sku: string; rows: LocationRow[]; start: LocationRow | null; onClose: () => void; onDone: (r: AdjustResult) => void
}) {
  const narrow = useNarrow()
  const own = rows.filter((r) => r.editable)
  const [locationId, setLocationId] = useState(start?.locationId ?? own[0]?.locationId ?? '')
  const row = own.find((r) => r.locationId === locationId) ?? null
  // The number the person SAW when the warehouse was chosen: sent as `expected` (compare-and-swap). A live refresh of
  // the window does not move it; the server answers 409 when on hand changed meanwhile.
  const [seen, setSeen] = useState(row?.onHand ?? 0)
  const [draft, setDraft] = useState(String(row?.onHand ?? 0))
  const [chosen, setChosen] = useState(DEFAULT_COUNT_REASON)
  const [busy, setBusy] = useState(false)
  const [bad, setBad] = useState<string | null>(null)
  useEffect(() => { setSeen(row?.onHand ?? 0); setDraft(String(row?.onHand ?? 0)); setBad(null) }, [row?.locationId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!row) return null
  const value = parseCount(draft)
  const unchanged = value !== null && value === seen
  const way = countWay(seen, value)
  const reason = countReason(chosen, way)
  const save = async () => {
    // Enter in a field where nobody typed, and a second Enter while the first one is on its way: nothing is sent.
    if (busy || unchanged) return
    if (value === null) { setBad('Type a whole number of 0 or more.'); return }
    if (value < row.reserved) { setBad(`${row.reserved} ${row.reserved === 1 ? 'unit is' : 'units are'} reserved here: the count cannot go below that.`); return }
    setBusy(true)
    const t = { productId, locationId: row.locationId }
    const answer = await setCount(countPayload(t, seen, value, reason), countKeyName(t))
    setBusy(false)
    onDone({ answer, where: `${row.code} · ${sku}`, seen, typed: value, reasonId: reason, locationId: row.locationId })
  }
  return (
    <Modal open onClose={onClose} size="sm" title="Set the count" subtitle={`${sku} · own warehouses only (Amazon FBA is read only)`}
      footer={<>
        <Button touch={narrow} onClick={onClose}>Cancel</Button>
        <Button variant="primary" touch={narrow} onClick={() => void save()} heldReason={busy ? 'Saving…' : unchanged ? 'The count is the same: nothing to save.' : null}>Save the count</Button>
      </>}>
      <form className={s.dialogForm} onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Field label="Warehouse">
          <Select touch={narrow} value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            {own.map((r) => <option key={r.locationId} value={r.locationId}>{r.code} · on hand {r.onHand}</option>)}
          </Select>
        </Field>
        <Field label={`New count (was ${seen})`} hint={value !== null ? `${deltaWords(seen, value) || 'no change'} · ${row.reserved} reserved stay reserved${row.onHand !== seen ? ` · it reads ${row.onHand} now` : ''}` : undefined} error={bad}>
          <Input touch={narrow} inputMode="numeric" autoFocus value={draft} onChange={(e) => { setDraft(e.target.value); setBad(null) }} aria-label="New count" />
        </Field>
        <Field label="Reason" hint="Deterioration, Destruction and Internal use are kept for the Italian fiscal stock reconciliation.">
          <Select touch={narrow} value={reason} onChange={(e) => setChosen(e.target.value)}>
            {reasonGroups(way).map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.reasons.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </optgroup>
            ))}
          </Select>
        </Field>
      </form>
    </Modal>
  )
}

/** The server said no and nothing was written: the window stays open with what was typed and says why. No answer (0) and a
 *  server fault go to the window behind it, which reads the numbers again. */
export const refusedHere = (a: Pick<Answer<unknown>, 'ok' | 'status'>): boolean => !a.ok && a.status >= 400 && a.status < 500

export function MoveDialog({ productId, sku, rows, start, onClose, onDone }: {
  productId: string; sku: string; rows: LocationRow[]; start: LocationRow | null; onClose: () => void; onDone: (a: Answer<unknown>, words: string) => void
}) {
  const narrow = useNarrow()
  const own = rows.filter((r) => r.editable)
  const [from, setFrom] = useState(start?.locationId ?? own.find((r) => r.available > 0)?.locationId ?? '')
  const [to, setTo] = useState('')
  const [qty, setQty] = useState('')
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const [targets, setTargets] = useState<StockLocationLite[] | null>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    void readLocations(ctrl.signal).then((l) => setTargets(l ?? [])).catch(() => {})
    return () => ctrl.abort()
  }, [])
  const src = own.find((r) => r.locationId === from) ?? null
  const options = useMemo(() => (targets ?? []).filter((l) => l.type === 'WAREHOUSE' && l.isActive !== false && l.id !== from), [targets, from])
  useEffect(() => { if (!options.some((o) => o.id === to)) setTo(options[0]?.id ?? '') }, [options, to])
  const n = parseCount(qty)
  const err = n === null ? (qty ? 'Type a whole number.' : null) : n <= 0 ? 'Move at least 1.' : src && n > src.available ? `At most ${src.available}: reserved units stay where they are.` : null
  const held = busy ? 'Moving…' : !src ? 'Choose where from.' : !to ? (targets === null ? 'Reading the warehouses…' : 'No other own warehouse to move to.') : n === null || err ? 'Type how many to move.' : null
  const save = async () => {
    if (!src || !to || n === null || err) return
    setBusy(true)
    setRefused(null)
    const a = await moveStock({ productId, fromLocationId: src.locationId, toLocationId: to, quantity: n })
    setBusy(false)
    if (refusedHere(a)) { setRefused(a.words); return }
    onDone(a, `${n} × ${sku} moved ${src.code} → ${options.find((o) => o.id === to)?.code ?? ''}`)
  }
  return (
    <Modal open onClose={onClose} size="sm" title="Move stock" subtitle={`${sku} · between own warehouses`}
      footer={<>
        <Button touch={narrow} onClick={onClose}>Cancel</Button>
        <Button variant="primary" touch={narrow} heldReason={held} onClick={() => void save()}>Move</Button>
      </>}>
      <form className={s.dialogForm} onSubmit={(e) => { e.preventDefault(); void save() }}>
        {refused && <Banner tone="danger" title="Not moved">{refused}</Banner>}
        <div className={s.two}>
          <Field label="From">
            <Select touch={narrow} value={from} onChange={(e) => setFrom(e.target.value)}>
              {own.map((r) => <option key={r.locationId} value={r.locationId}>{r.code} · {r.available} available</option>)}
            </Select>
          </Field>
          <Field label="To">
            <Select touch={narrow} value={to} onChange={(e) => setTo(e.target.value)} disabled={!options.length}>
              {options.map((o) => <option key={o.id} value={o.id}>{o.code}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Units" error={err} hint={src ? `${src.available} available at ${src.code}` : undefined}>
          <Input touch={narrow} inputMode="numeric" autoFocus value={qty} onChange={(e) => setQty(e.target.value)} aria-label="Units to move" />
        </Field>
        {src && src.available > 0 && <span><Button size="sm" touch={narrow} type="button" onClick={() => setQty(String(src.available))}>All {src.available}</Button></span>}
      </form>
    </Modal>
  )
}

const HOLD_REASONS = [
  { id: 'MANUAL_HOLD', label: 'Manual hold' },
  { id: 'PENDING_ORDER', label: 'For an order' },
  { id: 'PROMOTION', label: 'Promotion' },
] as const

export function ReserveDialog({ productId, sku, rows, start, onClose, onDone }: {
  productId: string; sku: string; rows: LocationRow[]; start: LocationRow | null; onClose: () => void; onDone: (a: Answer<unknown>, words: string) => void
}) {
  const narrow = useNarrow()
  const own = rows.filter((r) => r.editable)
  const [loc, setLoc] = useState(start?.locationId ?? own.find((r) => r.available > 0)?.locationId ?? own[0]?.locationId ?? '')
  const [qty, setQty] = useState('')
  const [reason, setReason] = useState<(typeof HOLD_REASONS)[number]['id']>('MANUAL_HOLD')
  const [orderId, setOrderId] = useState('')
  const [hours, setHours] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const row = own.find((r) => r.locationId === loc) ?? null
  const n = parseCount(qty)
  const h = hours.trim() ? Number(hours.trim().replace(',', '.')) : null
  const err = !qty.trim() ? 'Type how many pieces' : n === null ? 'Type a whole number.' : n <= 0 ? 'Reserve at least 1.' : row && n > row.available ? `At most ${row.available} available at ${row.code}.` : null
  const hoursErr = h != null && (!Number.isFinite(h) || h <= 0) ? 'Type hours above 0, or leave it empty.' : null
  const held = busy ? 'Reserving…' : !row ? 'Choose a warehouse.' : err ?? hoursErr ?? (reason === 'PENDING_ORDER' && !orderId.trim() ? 'Type the order number.' : null)
  const save = async () => {
    if (!row || n === null || held) return
    setBusy(true)
    setRefused(null)
    const a = await reserveStock({ productId, locationId: row.locationId, quantity: n, reason, ...(orderId.trim() ? { orderId: orderId.trim() } : {}), ...(h ? { ttlMs: Math.round(h * 3600_000) } : {}), ...(note.trim() ? { note: note.trim() } : {}) })
    setBusy(false)
    if (refusedHere(a)) { setRefused(a.words); return }
    onDone(a, `${n} × ${sku} reserved at ${row.code}`)
  }
  return (
    <Modal open onClose={onClose} size="sm" title="New reservation" subtitle={`${sku} · reserved units stay on the shelf and leave Available`}
      footer={<>
        <Button touch={narrow} onClick={onClose}>Cancel</Button>
        <Button variant="primary" touch={narrow} heldReason={held} onClick={() => void save()}>Reserve</Button>
      </>}>
      <form className={s.dialogForm} onSubmit={(e) => { e.preventDefault(); void save() }}>
        {refused && <Banner tone="danger" title="Not reserved">{refused}</Banner>}
        <div className={s.two}>
          <Field label="Warehouse">
            <Select touch={narrow} value={loc} onChange={(e) => setLoc(e.target.value)}>
              {own.map((r) => <option key={r.locationId} value={r.locationId}>{r.code} · {r.available} available</option>)}
            </Select>
          </Field>
          <Field label="Units" error={qty.trim() ? err : null}>
            <Input touch={narrow} inputMode="numeric" autoFocus value={qty} onChange={(e) => setQty(e.target.value)} aria-label="Units to reserve" />
          </Field>
        </div>
        <Field label="Why">
          <Select touch={narrow} value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>
            {HOLD_REASONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </Select>
        </Field>
        {reason === 'PENDING_ORDER' && (
          <Field label="Order number" hint="As it stands on the order."><Input touch={narrow} value={orderId} onChange={(e) => setOrderId(e.target.value)} aria-label="Order number" /></Field>
        )}
        <Field label="Ends after (hours)" hint={reason === 'PENDING_ORDER' ? 'Empty: until the order ships or is cancelled.' : 'Empty: until you release it.'} error={hoursErr}>
          <Input touch={narrow} inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} aria-label="Ends after hours" />
        </Field>
        <Field label="Note" hint="Kept with the reservation. Stock › Reserved shows it.">
          <Input touch={narrow} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
        </Field>
      </form>
    </Modal>
  )
}

export function ReleaseDialog({ reservationId, units, onClose, onDone }: { reservationId: string; units: number; onClose: () => void; onDone: (a: Answer<unknown>, words: string) => void }) {
  const narrow = useNarrow()
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    const a = await releaseHold(reservationId)
    setBusy(false)
    onDone(a, `${units} ${units === 1 ? 'unit' : 'units'} released`)
  }
  return (
    <Modal open onClose={onClose} size="sm" title={`Release ${units} ${units === 1 ? 'unit' : 'units'}?`} subtitle="They go back to Available at once."
      footer={<>
        <Button data-autofocus touch={narrow} onClick={onClose}>Keep reserved</Button>
        <Button variant="primary" touch={narrow} heldReason={busy ? 'Releasing…' : null} onClick={() => void go()}>Release</Button>
      </>} />
  )
}
