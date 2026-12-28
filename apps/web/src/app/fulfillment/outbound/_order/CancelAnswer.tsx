'use client'

/**
 * "Not sure if the channel took the cancel": a person looks at the order there and says what they saw. Nexus asks no channel a
 * second time, so without this answer the parcel would stand still for ever (POST /api/orders/:id/cancel/answer).
 */
import { useState } from 'react'
import { Banner, Modal } from '@/design-system/components'
import { Button, Checkbox } from '@/design-system/primitives'
import { Foot } from '../../../orders/_window/Foot'
import s from '../../../orders/_window/windows.module.css'

export function CancelAnswer({ number, channel, open, busy, problem, onClose, onAnswer }: { problem?: string | null; number: string; channel: string; open: boolean; busy: boolean; onClose: () => void; onAnswer: (cancelled: boolean) => void }) {
  const held = busy ? 'Working…' : null
  return (
    <Modal open={open} onClose={onClose} size="md" title={`Is order ${number} cancelled on ${channel}?`} subtitle={`Look at the order on ${channel} first.`}
      footer={<Foot problem={problem}>
        <Button data-autofocus onClick={onClose}>I look first</Button>
        <Button heldReason={held} onClick={() => onAnswer(false)}>No, it is open there</Button>
        <Button variant="danger" heldReason={held} onClick={() => onAnswer(true)}>Yes, it is cancelled</Button>
      </Foot>}>
      <Banner tone="info" title="What happens then">
        Yes: Nexus cancels the order too, voids its parcels and puts the stock back. No: the parcel may ship again, and you can cancel once more.
      </Banner>
    </Modal>
  )
}

const pieces = (n: number) => `${n} ${n === 1 ? 'piece' : 'pieces'}`
/** What stands under the question, and the words of the tick; `tick` null = there is nothing to take out. Pure. */
export function wentQuestion(went: { part: boolean; pieces: number; shared: number }): { tick: string | null; note: string | null } {
  if (went.part) return { tick: null, note: 'Only a part of it shipped. The order is open again, and Nexus keeps its pieces as for every order.' }
  return {
    tick: went.pieces ? `${pieces(went.pieces)} came back into stock at the cancel. Take ${went.pieces === 1 ? 'it' : 'them'} out again?` : null,
    note: went.shared ? `${pieces(went.shared)} ${went.shared === 1 ? 'stands' : 'stand'} in stock you share with another business. Count ${went.shared === 1 ? 'it' : 'them'} by hand.` : null,
  }
}
/** The words after the answer. */
export function wentWords(answer: { part: boolean; took: number; look: number }): string {
  return [
    answer.part ? 'The order is partly shipped now.' : 'The order is shipped now.', answer.took > 0 && `${pieces(answer.took)} left the stock.`, answer.look > 0 && `Count ${pieces(answer.look)} by hand.`,
  ].filter(Boolean).join(' ')
}

/** Cancelled in Nexus, but the channel says it shipped: a person looks there, and one answer ends it (cancelled-but-shipped.ts). */
export function ShippedAnswer({ number, channel, went, busy, problem, onClose, onShipped }: { problem?: string | null; number: string; channel: string; went: { part: boolean; pieces: number; shared: number }; busy: boolean; onClose: () => void; onShipped: (takePieces: boolean) => void }) {
  const [take, setTake] = useState(false)
  const { tick, note } = wentQuestion(went)
  return (
    <Modal open onClose={() => { if (!busy) onClose() }} size="md" title={`Did order ${number} ship?`} subtitle={`Nexus cancelled it, but ${channel} says that it shipped. Look at the order on ${channel} first.`}
      footer={<Foot problem={problem}>
        <Button data-autofocus heldReason={busy ? 'Working…' : null} onClick={onClose}>I look first</Button>
        <Button variant="primary" heldReason={busy ? 'Working…' : null} onClick={() => onShipped(take)}>Yes, it shipped</Button>
      </Foot>}>
      <div className={s.form}>
        {tick && <Checkbox label={tick} checked={take} onChange={() => setTake(!take)} />}
        <Banner tone="info" title="What happens then">
          The order is shipped in Nexus too, and its sale counts again. {tick && 'Without the tick the stock stays as it is. '}{note && `${note} `}If it did not ship, correct it on {channel}: Nexus reads it again by itself.
        </Banner>
      </div>
    </Modal>
  )
}
