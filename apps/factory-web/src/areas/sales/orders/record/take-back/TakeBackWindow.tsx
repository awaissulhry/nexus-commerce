'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Archive, Ban, CalendarDays, Check, Flag, Printer, RotateCcw, type LucideIcon } from 'lucide-react'
import { Banner, Field, useToast } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { newIdempotencyKey } from '../../../../../lib/api/client'
import { isApiError } from '../../../../../lib/api/errors'
import { Textarea } from '../../../../../lib/i18n/ds-parts'
import { useLocale } from '../../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../../lib/session/context'
import { useToastPlace } from '../../../../../lib/undo/place'
import { undoRefusalSaid } from '../../../../../lib/undo/model'
import { useUndoWords } from '../../../../../lib/undo/words'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { setPriority } from '../../depth/api'
import { changePromise } from '../../api'
import { readTakeBacks, takeConfirmBack, takeEndBack, takePrintBack, type TakeBackAct, type TakeBacks } from '../../draft/look-api'
import { useFlowWords } from '../flow-words'
import { actsSaid, leavesOf, needsWindow, refusalText } from './model'
import { endMessage } from './standing'
import './take-back.css'

const ICON: Readonly<Record<TakeBackAct['kind'], LucideIcon>> = { PROMISE: CalendarDays, PRIORITY: Flag, PRINT: Printer, CONFIRM: Check, CANCEL: Ban, CLOSE: Archive }
const REASON_MIN = 3

/**
 * ⋯ › "Take back…": what was done by hand on the order, newest first; each goes back with one press, or says why not now with the link to what
 * stands in the way. A second step is asked only when the customer was told (a reason) or the confirm leaves something behind (said before the
 * press). Nothing is deleted: each take-back is a line in Changes.
 */
export function TakeBackWindow({ orderId, number, onClose, onDone }: { readonly orderId: string; readonly number: string; readonly onClose: () => void; readonly onDone: () => void }) {
  const api = useOfficeApi()
  const f = useFlowWords()
  const u = useUndoWords()
  const locale = useLocale()
  const { toast } = useToast()
  const { hrefOf } = useToastPlace()
  const [read, setRead] = useState<TakeBacks | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [step, setStep] = useState<TakeBackAct | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const keys = useRef(new Map<string, string>())

  const load = (signal?: AbortSignal) => readTakeBacks(api, orderId, signal).then(setRead, () => (signal?.aborted ? undefined : setProblem(f('tb.readFailed'))))
  useEffect(() => {
    const abort = new AbortController()
    void load(abort.signal)
    return () => abort.abort()
  }, [api, orderId])

  const back = async (act: TakeBackAct) => {
    if (!read || busy) return
    const words = reason.trim()
    const id = `${act.kind}|${act.at}|${words}`
    const key = keys.current.get(id) ?? newIdempotencyKey()
    keys.current.set(id, key)
    setBusy(true)
    setProblem(null)
    const why = words ? { reason: words } : {}
    try {
      if (act.kind === 'CONFIRM') await takeConfirmBack(api, orderId, why, key)
      else if (act.kind === 'PRINT') await takePrintBack(api, orderId, { ...why, ...(act.print ? { printId: act.print.id } : {}) }, key)
      else if (act.kind === 'CANCEL' || act.kind === 'CLOSE') await takeEndBack(api, orderId, act.kind === 'CANCEL' ? 'cancel' : 'close', why, key)
      else if (act.kind === 'PROMISE') await changePromise(api, orderId, { version: read.version, promiseDate: act.from!, reason: words || f('tb.promiseReason') }, key)
      else await setPriority(api, orderId, { version: read.version, priorityLevel: act.from as 'NORMAL', ...(act.from === 'URGENT' ? { urgentReason: f('tb.priorityReason') } : {}) }, key)
      if (act.kind !== 'PROMISE' && act.kind !== 'PRIORITY') endMessage(act.kind, orderId)
      onClose()
      onDone()
      toast(f(`tb.done.${act.kind}`, { number }), 'success')
    } catch (error) {
      setBusy(false)
      setProblem(refusalText(undoRefusalSaid(error, locale, u, isApiError(error) && error.kind === 'invalid' ? f('tb.reasonFirst') : null)))
      void load()
    }
  }

  if (step && read) {
    const leaves = leavesOf(step, read, f)
    const said = actsSaid(read, f, locale).find((row) => row.act.kind === step.kind)
    return (
      <WindowShell open size="md" icon={RotateCcw} tone="blue" onClose={() => (setStep(null), setProblem(null))} title={f(`tb.title.${step.kind}`)} subtitle={said?.title} act={{ words: f('tb.press'), icon: <RotateCcw aria-hidden />, busy, held: step.door.asksReason && reason.trim().length < REASON_MIN ? f('tb.reasonFirst') : null, onAct: () => void back(step) }}>
        {problem ? <Banner tone="danger" title={problem} /> : null}
        {step.told ? <Banner tone="info" title={f(`tb.toldWords.${step.kind}`)} /> : null}
        {leaves.length > 0 ? <ul className="fw-tb-leaves">{leaves.map((words) => <li key={words}>{words}</li>)}</ul> : null}
        {step.door.asksReason ? (
          <Field label={f('tb.why')} hint={f('tb.whyHint')}>
            <Textarea rows={2} maxLength={500} value={reason} autoFocus onChange={(event) => setReason(event.target.value)} />
          </Field>
        ) : null}
      </WindowShell>
    )
  }

  const rows = read ? actsSaid(read, f, locale) : []
  return (
    <WindowShell open size="lg" icon={RotateCcw} tone="blue" onClose={onClose} title={f('tb.window')} subtitle={f('tb.subtitle', { number })} more={<span className="fw-tb-note">{f('tb.nothingDeleted')}</span>}>
      {problem ? <Banner tone="danger" title={problem} /> : null}
      {read === null && !problem ? <Skeleton height={96} /> : null}
      {read && rows.length === 0 ? <p className="fw-tb-note">{f('tb.empty')}</p> : null}
      <ul className="fw-tb-list">
        {rows.map((row) => {
          const Icon = ICON[row.act.kind]
          const href = row.record && hrefOf ? hrefOf(row.record) : null
          return (
            <li key={row.act.kind}>
              <Icon size={18} aria-hidden />
              <span className="fw-tb-said">
                <strong>{row.title}</strong>
                <small>{row.line}</small>
              </span>
              {row.held ? (
                <span className="fw-tb-held">
                  {f('tb.notNow', { why: row.held })} {href && row.record ? <Link href={href}>{f('tb.see', { label: row.record.label })}</Link> : null}
                </span>
              ) : (
                <Button size="sm" variant="secondary" heldReason={busy ? f('tb.busy') : null} onClick={() => (needsWindow(row.act, read ? leavesOf(row.act, read, f) : []) ? setStep(row.act) : void back(row.act))}>
                  {f(needsWindow(row.act, read ? leavesOf(row.act, read, f) : []) ? 'tb.pressMore' : 'tb.press')}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </WindowShell>
  )
}
