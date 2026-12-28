'use client'

/** Inbound › Arrivals — the question before several shipments get one new status: which ones move, which ones stay and why, and the reason of a cancel. */
import { useState } from 'react'
import { Banner, Field, Modal, useNarrow } from '@/design-system/components'
import { Button, Select } from '@/design-system/primitives'
import { CANCEL_REASONS } from '../_window/editModel'
import { shipmentTitle } from './arrivalsModel'
import { MOVE_WORDS, moveHeld, type BulkMove, type MoveSplit } from './bulkStatus'
import s from './arrivals.module.css'

export function BulkStatusDialog({ to, split, held, onClose, onGo }: {
  to: BulkMove; split: MoveSplit; held: string | null; onClose: () => void; onGo: (reason?: string) => void
}) {
  const narrow = useNarrow()
  const [reason, setReason] = useState<string>(CANCEL_REASONS[0])
  const cancels = to === 'CANCELLED'
  const words = MOVE_WORDS[to]
  const total = split.go.length + split.stay.length
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      sheet={narrow}
      title={words.title(split.go.length || total)}
      subtitle={cancels ? 'Nothing was received on them, so stock does not change.' : undefined}
      footer={(
        <>
          <Button size={narrow ? 'md' : 'sm'} touch={narrow} onClick={onClose}>{cancels ? (total === 1 ? 'Keep it' : 'Keep them') : 'Close'}</Button>
          <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant={cancels ? 'danger' : 'primary'} heldReason={held ?? moveHeld(split, to)} onClick={() => onGo(cancels ? reason : undefined)}>
            {words.go(split.go.length)}
          </Button>
        </>
      )}
    >
      {split.stay.length > 0 && (
        <Banner tone="warning" title={`${split.stay.length} of the ${total} ${split.stay.length === 1 ? 'stays' : 'stay'} as ${split.stay.length === 1 ? 'it is' : 'they are'}`}>
          {split.stay.map((x) => x.why).join(' ')}
        </Banner>
      )}
      {split.go.length > 0 && (
        <p className={s.dialogText}>
          {split.go.map(shipmentTitle).join(', ')}{cancels ? `: nothing more is expected from ${split.go.length === 1 ? 'it' : 'them'}. This cannot be undone.` : '.'}
        </p>
      )}
      {cancels && split.go.length > 0 && (
        <div className={s.dialogField}>
          <Field label="Reason (shown in the history of each)">
            <Select size="sm" value={reason} onChange={(e) => setReason(e.target.value)}>
              {CANCEL_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </Select>
          </Field>
        </div>
      )}
    </Modal>
  )
}
