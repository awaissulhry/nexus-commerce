'use client'

import { useRef, useState } from 'react'
import { XCircle } from 'lucide-react'
import { useToast } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { newIdempotencyKey } from '../../../../lib/api/client'
import type { DraftRecord } from '../../../../lib/order-draft/schema'
import { fieldLines, writeProblem, type Notice } from '../../inquiries/model'
import { useWords } from '../../inquiries/parts'
import { RefuseWindow } from '../../inquiries/view/pane/catalogue/RefuseWindow'
import { useEndUndo } from '../record/take-back/use-end-undo'

/**
 * "Refuse…" on the page of a sent order, beside its Confirm: the window that Incoming opens, the reason the customer reads, and the message with
 * its Undo at the foot of the page. `send` is the page's own write (after the ones still on their way); `onDone` reads the page again; `reread` too, and
 * says the state it found: a no that came too late says why, for the window goes with the state it was for.
 */
export function RefuseOrder({ requestId, number, customer, held, send, onDone, reread }: { readonly requestId: string; readonly number: string; readonly customer: string; readonly held: string | null; readonly send: (reason: string, key: string) => Promise<unknown>; readonly onDone: () => void; readonly reread: () => Promise<DraftRecord['request']['status'] | null> }) {
  const { t } = useWords()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const ended = useEndUndo(onDone)
  const { toast } = useToast()
  const key = useRef<{ readonly reason: string; readonly key: string } | null>(null)
  const close = () => {
    if (busy) return
    setOpen(false)
    setNotice(null)
  }
  const submit = async () => {
    if (busy) return
    // The same words sent again after a lost answer are the same press.
    const words = reason.trim()
    if (key.current?.reason !== words) key.current = { reason: words, key: newIdempotencyKey() }
    setBusy(true)
    setNotice(null)
    try {
      await send(words, key.current.key)
      setOpen(false)
      ended({ kind: 'REFUSE', id: requestId, number })
      onDone()
    } catch (error) {
      const problem = writeProblem(error, number)
      setNotice({ key: problem.key, params: problem.params, tone: 'danger', lines: fieldLines(problem.paths) })
      if (problem.stale) {
        key.current = null
        const now = await reread()
        if (now !== null && now !== 'SENT') toast(t('catalogue.notRefused', { number, why: t(`catalogue.held.${now}`) }), 'danger')
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button size="sm" variant="danger-outline" heldReason={held} onClick={() => setOpen(true)}>
        <XCircle size={14} aria-hidden /> {t('catalogue.refuse')}…
      </Button>
      {open ? <RefuseWindow number={number} customer={customer} reason={reason} busy={busy} notice={notice} onReason={setReason} onSubmit={() => void submit()} onClose={close} /> : null}
    </>
  )
}
