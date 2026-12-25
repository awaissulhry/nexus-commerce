'use client'

/** "Hold": why, and when it ends. It ends by itself before the ship-by time, so a hold never makes an order late. */
import { useState } from 'react'
import { Field, Listbox, Modal } from '@/design-system/components'
import { Button, Textarea } from '@/design-system/primitives'
import { waitChoices } from '../../fulfillment/outbound/_order/orderModalModel'
import { Foot } from './Foot'
import s from './windows.module.css'

export const HOLD_REASONS = ['Wait for the size', 'Wait for the address', 'Wait for stock', 'Check the buyer', 'Another reason'] as const
const NO_END = 'open'
/** "Today 15:00, 2 h before ship-by", "Tomorrow 09:00", "In 4 hours, today 13:10". */
const endWords = (e: { id: string; when: string }) => (e.id === 'latest' ? `${e.when}, 2 h before ship-by` : e.id === '4h' ? `In 4 hours: ${e.when}` : e.when)

export interface HoldPress { reason: string; until: string | null; note: string }
export function HoldWindow({ number, who, count = 1, shipBy, noParcel, busy, problem, onClose, onHold }: {
  problem?: string | null
  number: string; who: string | null; count?: number; shipBy: string | null
  /** No parcel is made yet: then only a time can end the hold. */
  noParcel: boolean
  busy: boolean; onClose: () => void; onHold: (press: HoldPress) => void
}) {
  const [now] = useState(() => new Date())
  const ends = waitChoices(shipBy, now)
  const [why, setWhy] = useState<string>(HOLD_REASONS[0])
  const [end, setEnd] = useState<string>(ends[0]?.id ?? NO_END)
  const [note, setNote] = useState('')
  const options = [
    ...ends.map((e) => ({ value: e.id, label: endWords(e) })),
    { value: NO_END, label: 'When I release it', ...(noParcel ? { heldReason: 'There is no parcel yet: choose a time' } : {}) },
  ]
  const until = ends.find((e) => e.id === end)?.until ?? null
  const held = busy ? 'One moment…' : why === 'Another reason' && !note.trim() ? 'Write the reason in the note' : !until && noParcel ? 'It must ship within 2 hours: there is no time left to wait' : null
  return (
    <Modal
      open onClose={() => { if (!busy) onClose() }} size="sm" sheet title={count > 1 ? `Hold ${count} orders` : 'Hold this order'} subtitle={count > 1 ? undefined : [number, who].filter(Boolean).join(' · ')}
      footer={<Foot problem={problem}><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={held} onClick={() => onHold({ reason: why === 'Another reason' ? note.trim() : why, until, note: why === 'Another reason' ? '' : note.trim() })}>Hold</Button></Foot>}
    >
      <div className={s.form}>
        <Field label="Why"><Listbox value={why} onChange={(v) => setWhy(String(v))} options={HOLD_REASONS.map((r) => ({ value: r, label: r }))} ariaLabel="Why" searchable={false} width="100%" /></Field>
        <Field label="It ends"><Listbox value={end} onChange={(v) => setEnd(String(v))} options={options} ariaLabel="It ends" searchable={false} width="100%" /></Field>
        <Field label="Note for the team"><Textarea rows={2} honourRows value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
        <p className={s.note}>No label can be printed while it is on hold. The clock of the channel does not stop.</p>
      </div>
    </Modal>
  )
}
