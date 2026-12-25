'use client'

/**
 * What a press over many listings did, when some of them stayed as they were: the done ones with one Undo, then each listing that
 * stayed with its reason, the way to the sale that holds it, and "Try again" for the ones where nothing is wrong with the change.
 */
import { useState } from 'react'
import { RotateCw } from 'lucide-react'

import Link from '@/lib/workspaces/Link'
import { Modal, useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { UndoMessage } from '@/app/products/next/UndoMessage'
import { againIds, backWords, doneWords, stayedTitle, type PressResult } from './bulkResult'
import { plural } from './marketChips'
import styles from './readiness.module.css'

export const SALES_HREF = '/pricing/sales'

export interface BulkResultWindowProps {
  result: PressResult
  /** The words of the running second try. */
  busy: string | null
  onAgain: () => void
  onUndo: () => Promise<string | null | { said: string }>
  onClose: () => void
}

export function BulkResultWindow({ result, busy, onAgain, onUndo, onClose }: BulkResultWindowProps) {
  const phone = useNarrow()
  // Taken back: nothing is tried again after it.
  const [undone, setUndone] = useState(false)
  const again = undone ? [] : againIds(result)
  const undo = async () => {
    const answer = await onUndo()
    if (typeof answer !== 'string') setUndone(true)
    return answer
  }
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={stayedTitle(result)}
      footer={<>
        <Button onClick={onClose}>Close</Button>
        {again.length > 0 && <Button variant="primary" heldReason={busy} onClick={onAgain}><RotateCw size={13} aria-hidden /> Try again on {plural(again.length, 'listing')}</Button>}
      </>}
    >
      <div className={styles.bulkResult}>
        <p className={styles.toastLine} aria-live="polite">
          {result.jobs.length ? <UndoMessage key={result.jobs.length} words={doneWords(result)} done={backWords(result)} onUndo={undo} /> : doneWords(result)}
        </p>
        <ul className={styles.stayed}>
          {result.stayed.map((s, i) => (
            <li key={`${s.listingId}${i}`}>
              {s.name && <b>{s.name}</b>}
              <span>{s.words}</span>
              {s.saleId && <Button size="sm" variant="link" touch={phone} asChild><Link href={SALES_HREF}>Open sales</Link></Button>}
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  )
}
