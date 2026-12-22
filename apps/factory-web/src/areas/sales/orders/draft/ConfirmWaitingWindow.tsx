'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { Banner, useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { todayIn } from '../../../../lib/order-draft/model'
import { pictureReader } from '../../../../lib/record-picture/api'
import { useOfficeApi } from '../../../../lib/session/context'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { useFlowWords } from '../record/flow-words'
import { promiseProblemOf } from './confirm-model'
import { confirmWaiting, lookAtWaiting, type WaitingAnswer, type WaitingLook } from './look-api'
import { answersBody, NO_ANSWERS, openCount, withLate, type ConfirmAnswers } from './questions'
import { useConfirmUndo } from './use-confirm-undo'
import { lateQuestionsOf } from './use-confirm-order'
import { ConfirmHead } from './view/ConfirmOrderWindowView'
import { ConfirmDays, ConfirmQuestions } from './view/ConfirmQuestions'
import '../../../../lib/order-draft/order-draft.css'

/**
 * The same Confirm window for an order that waits for our yes again (its confirm was taken back): its lines stand, so it asks the day and what is
 * open of the customer. The yes says the day too (one message to the customer). Over the credit limit, or a rule for a second person: the order
 * waits for that yes, and the message says so.
 */
export function ConfirmWaitingWindow({ orderId, subtitle, requested, onClose, onConfirmed }: { readonly orderId: string; readonly subtitle: string; readonly requested: string | null; readonly onClose: () => void; readonly onConfirmed: () => void }) {
  const api = useOfficeApi()
  const f = useFlowWords()
  const { toast } = useToast()
  const pictures = useMemo(() => pictureReader(api), [api])
  const today = useMemo(() => todayIn(), [])
  const confirmed = useConfirmUndo(onConfirmed)
  const [look, setLook] = useState<WaitingLook | null>(null)
  const [promise, setPromise] = useState('')
  const [noDate, setNoDate] = useState(false)
  const [touched, setTouched] = useState(false)
  const [answers, setAnswers] = useState<ConfirmAnswers>(NO_ANSWERS)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // One key while the body is the same: a press after a lost answer never confirms twice.
  const key = useRef<{ body: string; key: string } | null>(null)

  useEffect(() => {
    const abort = new AbortController()
    lookAtWaiting(api, orderId, abort.signal).then(
      (read) => {
        setLook(read)
        setPromise((typed) => typed || (read.promiseDate && read.promiseDate >= today ? read.promiseDate : (read.usualDay?.day ?? '')))
      },
      () => (abort.signal.aborted ? undefined : setProblem(f('cf.readFailed'))),
    )
    return () => abort.abort()
  }, [api, orderId, today, f])

  const said = touched ? promiseProblemOf(promise, today, noDate) : null
  const questions = look?.questions ?? []
  const open = openCount([], questions, answers)
  const held = busy ? f('cr.reading') : look === null ? (problem ?? f('cr.reading')) : look.held ?? (said ? f(said) : open > 0 ? f('cf.toAnswer', { count: open }) : null)
  const answer = (over: Partial<ConfirmAnswers>) => setAnswers((now) => ({ ...now, ...over }))

  const send = () => {
    setTouched(true)
    if (!look || held || promiseProblemOf(promise, today, noDate)) return
    // Their number is changed on the order itself: here it is only gone past.
    const { override } = answersBody(look, [], answers)
    const body = { version: look.version, promiseDate: noDate ? null : promise, ...(override ? { override } : {}) }
    const text = JSON.stringify(body)
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    setBusy(true)
    setProblem(null)
    confirmWaiting(api, orderId, body, key.current.key).then(
      (made: WaitingAnswer) => {
        onClose()
        onConfirmed()
        if (made.confirmed) confirmed({ orderId, number: made.number, told: made.told })
        else toast(f(`cf.waits.${made.waitsFor ?? 'YES'}`, { number: made.number }), 'warning')
      },
      (error: unknown) => {
        setBusy(false)
        const late = lateQuestionsOf(error, override?.codes ?? [])
        if (late) return setLook((now) => (now ? { ...now, ...withLate(now, late) } : now))
        if (isApiError(error) && error.kind === 'conflict') void lookAtWaiting(api, orderId).then(setLook, () => undefined)
        setProblem(f(isApiError(error) && error.kind === 'forbidden' ? 'cf.forbidden' : isApiError(error) && error.kind === 'conflict' ? 'cf.changed' : 'cf.failed'))
      },
    )
  }

  return (
    <WindowShell
      open
      size="lg"
      icon={null}
      onClose={onClose}
      title={<ConfirmHead recordId={orderId} source="order" read={pictures} subtitle={subtitle} />}
      closeHeld={busy ? f('cr.reading') : null}
      more={<span className="fw-cf-back">{f('cf.backLater')}</span>}
      act={{ words: f('lm.confirm.act'), icon: <Check aria-hidden />, held, busy, onAct: send }}
    >
      <div className="fw-od-dialog">
        {problem ? <Banner tone="danger" title={problem} /> : null}
        <ConfirmDays promise={promise} noDate={noDate} wanted={requested} usual={look?.usualDay ?? null} problem={said ? f(said) : null} today={today} onPromise={(value) => (setPromise(value), setTouched(true))} onNoDate={setNoDate} />
        {look?.held ? (
          <Banner tone="warning" title={look.held} />
        ) : (
          <ConfirmQuestions model={{ look, sizes: [], questions, answers, customer: null, numberHere: false }} actions={{ onTick: (code, on) => answer({ ticks: { ...answers.ticks, [code]: on } }), onWords: (words) => answer({ words }) }} />
        )}
      </div>
    </WindowShell>
  )
}
