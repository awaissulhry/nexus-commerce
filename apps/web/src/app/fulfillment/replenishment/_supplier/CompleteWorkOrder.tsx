'use client'

/**
 * Suppliers › Made in house › Work orders › Complete…: the pieces are made. It asks how many and into which warehouse of
 * our own, says what is booked (now → after), and one press books them once. The server claims the order and its stock in
 * one transaction: a second press, a cancelled order and pieces that came in through Inbound are refused, in its words here.
 */
import { useId, useRef, useState } from 'react'
import { Banner, Field, Modal, useNarrow } from '@/design-system/components'
import { Button, Input, Select } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { getBackendUrl } from '@/lib/backend-url'
import { completePlan, completeWords, firstPlace, parsePieces, withNote, type MakePlaces, type WorkOrderRow } from './inHouseModel'
import s from './supplier.module.css'

export function CompleteWorkOrder({ row, at, onClose, onDone }: {
  row: WorkOrderRow
  at: MakePlaces | null
  /** `changed` = the order is closed by somebody else: the list behind is old. */
  onClose: (changed: boolean) => void
  /** Booked: the toast's words. */
  onDone: (words: string) => void
}) {
  const narrow = useNarrow()
  const [made, setMade] = useState(String(row.wo.quantity))
  const [picked, setPicked] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<{ title: string; text: string; closed: boolean } | null>(null)
  const running = useRef(false)
  const formId = useId()
  const place = picked ?? firstPlace(at?.places ?? [])
  const plan = completePlan(row.wo, made, place, at)
  const n = parsePieces(made)
  const close = () => onClose(refused?.closed === true)
  const held = refused?.closed ? 'This work order is closed' : busy ? 'Booking…' : plan.held

  const book = async () => {
    if (held || n === null || running.current) return // Enter while the first press is on its way: nothing more is sent
    running.current = true
    setBusy(true)
    setRefused(null)
    let status: number | null = null
    let body: { error?: string; code?: string } | null = null
    try {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/work-orders/${encodeURIComponent(row.wo.id)}/complete`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actualQuantity: n, ...(n > 0 ? { locationId: place } : {}), ...(note.trim() ? { notes: withNote(row.wo.notes, note) } : {}) }),
      })
      status = res.status
      body = await res.json().catch(() => null)
    } catch { /* no answer: said below */ }
    running.current = false
    setBusy(false)
    const out = completeWords(row.ref, row.sku, n, at?.places.find(p => p.id === place)?.code ?? null, status, body)
    if (out.ok) onDone(out.text)
    else setRefused({ title: out.done ? 'Closed already' : out.sure ? 'Not booked' : 'Not sure', text: out.text, closed: out.done })
  }

  return (
    <Modal
      open
      size="md"
      onClose={close}
      closeHeld={busy ? 'The pieces are being booked' : null}
      title={`Complete ${row.ref}`}
      subtitle={`${row.name ?? 'A product no longer in Replenishment'}${row.sku ? ` · ${row.sku}` : ''} · planned ${row.wo.quantity}`}
      footer={(
        <>
          <Button touch={narrow} onClick={close} heldReason={busy ? 'The pieces are being booked' : null}>{refused?.closed ? 'Close' : 'Cancel'}</Button>
          <Button touch={narrow} variant="primary" type="submit" form={formId} heldReason={held}><SteadyWords now={busy ? 'Booking…' : plan.button} all={[plan.button, 'Booking…']} /></Button>
        </>
      )}
    >
      <form id={formId} className={s.dialogForm} onSubmit={e => { e.preventDefault(); void book() }}>
        <Field label="Pieces made">
          <Input touch={narrow} inputMode="numeric" autoFocus value={made} onChange={e => { setMade(e.target.value); setRefused(null) }} aria-label="Pieces made" />
        </Field>
        <Field label="Where they go" hint="Only warehouses of your own. Amazon FBA is Amazon's number.">
          <Select touch={narrow} aria-label="Where they go" value={place} disabled={!at?.places.length || n === 0} onChange={e => { setPicked(e.target.value); setRefused(null) }}>
            {!place && <option value="">Pick a warehouse</option>}
            {(at?.places ?? []).map(p => <option key={p.id} value={p.id}>{p.name && p.name !== p.code ? `${p.code} · ${p.name}` : p.code}</option>)}
          </Select>
        </Field>
        <Field label="Note">
          <Input touch={narrow} aria-label="Note" placeholder="What happened, if you want to say it" value={note} onChange={e => setNote(e.target.value)} />
        </Field>
        <div className={s.says} role="status">
          {refused
            ? <Banner tone="danger" title={refused.title}>{refused.text}</Banner>
            : <Banner tone="info" title={plan.title}>{plan.words}</Banner>}
        </div>
      </form>
    </Modal>
  )
}
