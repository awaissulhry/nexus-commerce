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
