'use client'

/**
 * "Not sure if the channel took the cancel": a person looks at the order there and says what they saw. Nexus asks no channel a
 * second time, so without this answer the parcel would stand still for ever (POST /api/orders/:id/cancel/answer).
 */
import { Banner, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'

export function CancelAnswer({ number, channel, open, busy, onClose, onAnswer }: { number: string; channel: string; open: boolean; busy: boolean; onClose: () => void; onAnswer: (cancelled: boolean) => void }) {
  const held = busy ? 'Working…' : null
  return (
    <Modal open={open} onClose={onClose} size="md" title={`Is order ${number} cancelled on ${channel}?`} subtitle={`Look at the order on ${channel} first.`}
      footer={<>
        <Button data-autofocus onClick={onClose}>I look first</Button>
        <Button heldReason={held} onClick={() => onAnswer(false)}>No, it is open there</Button>
        <Button variant="danger" heldReason={held} onClick={() => onAnswer(true)}>Yes, it is cancelled</Button>
      </>}>
      <Banner tone="info" title="What happens then">
        Yes: Nexus cancels the order too, voids its parcels and puts the stock back. No: the parcel may ship again, and you can cancel once more.
      </Banner>
    </Modal>
  )
}

/** Cancelled in Nexus, but the channel says it shipped: a person looks there, and one answer ends it (cancelled-but-shipped.ts). */
export function ShippedAnswer({ number, channel, busy, onClose, onShipped }: { number: string; channel: string; busy: boolean; onClose: () => void; onShipped: () => void }) {
  return (
    <Modal open onClose={() => { if (!busy) onClose() }} size="md" title={`Did order ${number} ship?`} subtitle={`Nexus cancelled it, but ${channel} says that it shipped. Look at the order on ${channel} first.`}
      footer={<>
        <Button data-autofocus heldReason={busy ? 'Working…' : null} onClick={onClose}>I look first</Button>
        <Button variant="primary" heldReason={busy ? 'Working…' : null} onClick={onShipped}>Yes, it shipped</Button>
      </>}>
      <Banner tone="info" title="What happens then">
        The order is shipped in Nexus too, and its sale counts again. Pieces that came back into stock at the cancel stay in stock until you count them. If it did not ship, correct it on {channel}: Nexus reads it again by itself.
      </Banner>
    </Modal>
  )
}
