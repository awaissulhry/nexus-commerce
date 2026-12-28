'use client'

/**
 * "Hold": why, and when it ends. It ends by itself before the ship-by time, so a hold never makes an order late. An order that IS late has
 * no such time left: it is held until a person releases it, also when no parcel is made yet, and the window says what that costs at Amazon.
 */
import { useState } from 'react'
import { Banner, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Textarea } from '@/design-system/primitives'
import { Foot } from './Foot'
import { amazonWords, HOLD_REASONS, holdEnds } from './holdModel'
import s from './windows.module.css'

export interface HoldPress { reason: string; until: string | null; note: string }
export function HoldWindow({ number, who, count = 1, shipBy, noParcel, amazonLate = 0, busy, problem, onClose, onHold }: {
  problem?: string | null
  number: string; who: string | null; count?: number; shipBy: string | null
  /** No parcel is made yet: then only a time can end the hold, as long as the order is not late. */
  noParcel: boolean
  /** How many of them are Amazon orders whose ship-by time is over. */
  amazonLate?: number
  busy: boolean; onClose: () => void; onHold: (press: HoldPress) => void
}) {
  // As they were when the window opened: nothing in it moves while a person reads.
  const [{ ends, first, held: noTime }] = useState(() => holdEnds(shipBy, noParcel, new Date()))
  const [costs] = useState(() => amazonWords(amazonLate, count))
  const [why, setWhy] = useState<string>(HOLD_REASONS[0])
  const [end, setEnd] = useState<string>(first)
  const [note, setNote] = useState('')
  const until = ends.find((e) => e.value === end)?.until ?? null
  const held = busy ? 'One moment…' : why === 'Another reason' && !note.trim() ? 'Write the reason in the note' : noTime
  return (
    <Modal
      open onClose={() => { if (!busy) onClose() }} size="sm" sheet title={count > 1 ? `Hold ${count} orders` : 'Hold this order'} subtitle={count > 1 ? undefined : [number, who].filter(Boolean).join(' · ')}
      footer={<Foot problem={problem}><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={held} onClick={() => onHold({ reason: why === 'Another reason' ? note.trim() : why, until, note: why === 'Another reason' ? '' : note.trim() })}>Hold</Button></Foot>}
    >
      <div className={s.form}>
        {costs && <Banner tone="warning" title={costs.title}>{costs.words}</Banner>}
        <Field label="Why"><Listbox value={why} onChange={(v) => setWhy(String(v))} options={HOLD_REASONS.map((r) => ({ value: r, label: r }))} ariaLabel="Why" searchable={false} width="100%" /></Field>
        <Field label="It ends"><Listbox value={end} onChange={(v) => setEnd(String(v))} options={ends.map(({ value, label, heldReason }) => ({ value, label, ...(heldReason ? { heldReason } : {}) }))} ariaLabel="It ends" searchable={false} width="100%" /></Field>
        <Field label="Note for the team"><Textarea rows={2} honourRows value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
        <p className={s.note}>No label can be printed while it is on hold. The clock of the channel does not stop.</p>
      </div>
    </Modal>
  )
}
