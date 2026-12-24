'use client'

/**
 * The order window — "Let the parcel wait…": why, and until when. The wait stops the shipment, the label and "Mark
 * shipped" everywhere, and ends by itself, at the latest 2 hours before the ship-by time (the server holds the same rule).
 */
import { useState } from 'react'
import { Field, Modal } from '@/design-system/components'
import { Button, Input, RadioCard } from '@/design-system/primitives'
import { waitChoices, type OutboundOrder } from './orderModalModel'
import styles from './orderModal.module.css'

export const WAIT_REASON_MAX = 200

export function WaitModal({ order, open, busy, onClose, onWait }: { order: OutboundOrder; open: boolean; busy: boolean; onClose: () => void; onWait: (reason: string, until: string) => void }) {
  const [reason, setReason] = useState('')
  const [pick, setPick] = useState('latest')
  const choices = waitChoices(order.shipByDate, new Date())
  const until = (choices.find((c) => c.id === pick) ?? choices[0])?.until
  const held = busy ? 'Working…' : !until ? 'It must ship too soon: there is no time left to wait' : !reason.trim() ? 'Write why it waits first' : null
  const save = () => { if (!held && until) onWait(reason.trim(), until) }
  return (
    <Modal open={open} onClose={onClose} size="md" title="Let the parcel wait?" subtitle="No shipment, no label and no “Mark shipped” until then. After that it ships as ordered, by itself."
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" heldReason={held} onClick={save}>Let it wait</Button>
      </>}>
      <div className={styles.reasons}>
        <Field label="Why does it wait?" htmlFor="order-wait-reason">
          <Input id="order-wait-reason" data-autofocus value={reason} maxLength={WAIT_REASON_MAX} onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save() }} placeholder="The buyer may want another size" />
        </Field>
        <div className={styles.reasons} role="radiogroup" aria-label="Until when does it wait?">
          <p className={styles.reasonsHead}>Until when?</p>
          {choices.map((c) => <RadioCard key={c.id} name="order-wait-until" checked={c.until === until} selected={c.until === until} onChange={() => setPick(c.id)} title={c.title} description={c.when} />)}
        </div>
      </div>
    </Modal>
  )
}
