'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { XCircle } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { newIdempotencyKey } from '../../../../lib/api/client'
import type { AnsweredBy } from '../../inquiries/catalogue-model'
import { fieldLines, writeProblem, type Notice } from '../../inquiries/model'
import { useWords } from '../../inquiries/parts'
import { RefuseWindow } from '../../inquiries/view/pane/catalogue/RefuseWindow'
import { useEndUndo } from '../record/take-back/use-end-undo'

export interface RefuseOrderInput {
  readonly requestId: string
  readonly number: string
  /** Null: not read (yet, or this time); an open window goes on with the name it has. */
  readonly customer: string | null
  /** The server lets this person refuse it, now. */
  readonly offered: boolean
  readonly held: string | null
  /** Who answered it, and how; null: it still waits. */
  readonly answered: AnsweredBy | null
  /** The reason it was refused with. */
  readonly refusedWith: string | null
  /** The page's own write, after the ones still on their way. */
  readonly send: (reason: string, key: string) => Promise<unknown>
  /** Reads the page again. */
  readonly onDone: () => void
}

/**
 * "Refuse…" on the page of a sent order, beside its Confirm: the window that Incoming opens, the reason the customer reads, and the message with
 * its Undo at the foot of the page. The button goes when a colleague answers meanwhile; an open window stays, says who did what, and keeps the
 * typed reason in sight.
 */
export function useRefuseOrder(input: RefuseOrderInput | null): { readonly button: ReactNode; readonly window: ReactNode } {
  const { t } = useWords()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const latest = useRef(input)
  latest.current = input
  const named = useRef('')
  if (input?.customer) named.current = input.customer
  const ended = useEndUndo(() => latest.current?.onDone())
  const key = useRef<{ readonly reason: string; readonly key: string } | null>(null)
  // Sent, and only the answer was lost: these words stand there as the no. It is this press, said as every no is said.
  const sent = input?.answered?.how === 'REFUSED' && key.current !== null && input.refusedWith === key.current.reason
  useEffect(() => {
    if (!open || busy || !sent || !input) return
    setOpen(false)
    setReason('')
    setNotice(null)
    ended({ kind: 'REFUSE', id: input.requestId, number: input.number })
  }, [open, busy, sent, input, ended])
  if (!input) return { button: null, window: null }
  const { requestId, number, offered, held, answered, send, onDone } = input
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
      setReason('')
      ended({ kind: 'REFUSE', id: requestId, number })
      onDone()
    } catch (error) {
      const problem = writeProblem(error, number)
      setNotice({ key: problem.key, params: problem.params, tone: 'danger', lines: fieldLines(problem.paths) })
      if (problem.stale) {
        key.current = null
        onDone()
      }
    } finally {
      setBusy(false)
    }
  }
  return {
    button: offered ? (
      <Button size="sm" variant="danger-outline" heldReason={held} onClick={() => setOpen(true)}>
        <XCircle size={14} aria-hidden /> {t('catalogue.refuse')}…
      </Button>
    ) : null,
    window: open ? <RefuseWindow number={number} customer={named.current} reason={reason} busy={busy} notice={notice} answered={answered} onReason={setReason} onSubmit={() => void submit()} onClose={close} /> : null,
  }
}
