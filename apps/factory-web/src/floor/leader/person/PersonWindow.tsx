'use client'

import { useEffect, useRef, useState } from 'react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { onBehalfReasonText } from '@nexus/factory-domain/production/onbehalf/rules'
import { useT } from '../../../lib/i18n/provider'
import { ActKeys } from '../../../lib/team-hand/act-keys'
import { HAND_ACT_ICON } from '../../../lib/team-hand/icons'
import { basketPieces, handPersonOf, handReasonOf, stepPieces, takeBackOf, takeBackRows, takenBackOf, type HandBasket, type HandReasonKey, type TakeBackRow, type TakenBack } from '../../../lib/team-hand/model'
import { doneForPayload, doneForRequest, startForPayload, startForRequest, takeBackRequest, widerOverride } from '../../../lib/team-hand/requests'
import { goOf, HAND_ACTS_NS, type ForAct } from '../../../lib/team-hand/words'
import type { OverrideWarning } from '../../../lib/window-shell/override'
import { useFloor } from '../../FloorApp'
import { answerLost, sendHand, sendHandOnce, type BasketTeam } from '../../basket/api'
import { BASKET_NS } from '../../basket/parts'
import { problemWordsOf } from '../../basket/refusal'
import { undoStore, type UndoPicture } from '../../basket/undo/store'
import { onlineFirst } from '../../queue/online-first'
import { kindReasonOf, otherKindAlone, otherKindWarnings } from '../../tasks/shared/anyway'
import type { TaskProblem } from '../../tasks/shared/task-api'
import { FloorDoItAnyway } from '../../tasks/shared/view/FloorDoItAnyway'
import { GiveWindow, type GiveFrom } from '../GiveWindow'
import { newWarningsOf } from '../give'
import { personWarningsOf } from './warnings'
import { ForPersonView, type ForPersonAction } from './view/ForPersonView'
import { PersonSheetView, type PersonSheetAction } from './view/PersonSheetView'

/**
 * S5 N25 (owner round 2026-12-17; session-5 plan.md § 2 N25; pictures floor-person, floor-donefor) — the person window's container on the
 * team leader's phone: a person of Who has what, what they have now and the hand acts, over the SAME data, words and requests as the
 * office (lib/team-hand). One window at a time (never a sheet over a sheet): Start for and Done for take its place and Cancel brings it
 * back; so do Give to another…, A basket… and A whole order… (the Give to… window). An act that went through closes everything: the Undo
 * bar at the foot of the page has its ONE Undo.
 *   Start for · Done for   online first, kept on this phone with no network (the queue's `production.scan.onBehalfStart` and `.onBehalf`);
 *                          the office's warnings (another team's basket or person, their other work, a station of other work) ask
 *                          "Do it anyway?" in the floor's window and go again
 *   Take back · all        online only: one take back per give; what changed meanwhile stays and is said
 */

type Step = { readonly kind: 'person' } | { readonly kind: 'for'; readonly act: ForAct; readonly basket: HandBasket } | { readonly kind: 'give'; readonly from: GiveFrom }
interface Draft {
  readonly good: number
  readonly reason: HandReasonKey | null
  readonly note: string
}
/** A give that came back: the baskets this window showed of it (the bar's words), and what its Undo gives back. */
interface TakenGive extends TakenBack {
  readonly baskets: readonly HandBasket[]
}
/** What "Do it anyway?" holds: a Start for or a Done for (its sheet stands behind), or a take back with what is left of it. */
type Anyway =
  | { readonly kind: 'for'; readonly warnings: readonly OverrideWarning[]; readonly passed: OverrideInput | null; readonly kindReason?: string; readonly asksKind?: boolean }
  | { readonly kind: 'takeBack'; readonly warnings: readonly OverrideWarning[]; readonly passed: OverrideInput | null; readonly rows: readonly TakeBackRow[]; readonly done: readonly TakenGive[] }

const EMPTY: Draft = { good: 1, reason: null, note: '' }

export function PersonWindow({ personKey, team, readAt, onClose, onChanged, onPassOn = null }: { readonly personKey: string; readonly team: BasketTeam; readonly readAt: number; readonly onClose: () => void; readonly onChanged: () => void; /** They go home: their baskets are offered to the others (../day); absent or null: nothing to offer. */ readonly onPassOn?: (() => void) | null }) {
  const { api, me, online, queue, sessionEnded, floorLocale: locale } = useFloor()
  const tb = useT(BASKET_NS)
  const th = useT(HAND_ACTS_NS)
  const feedback = useConfirmFeedback()
  const person = handPersonOf(team, personKey, me?.worker.id ?? null)
  const [step, setStep] = useState<Step>({ kind: 'person' })
  // The first basket stands open: its acts are one tap away.
  const [open, setOpen] = useState<string | null>(person?.baskets[0]?.bundleId ?? null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [anyway, setAnyway] = useState<Anyway | null>(null)
  const sending = useRef(false)
  const keys = useRef(new ActKeys())

  // Not in the team any more (the list was read again): there is nobody to show.
  const gone = person === null
  useEffect(() => {
    if (gone) onClose()
  }, [gone, onClose])
  if (!me || !person) return null

  const name = person.mine ? th('person.you') : person.label
  const picOf = (basket: HandBasket): UndoPicture => ({ id: basket.bundleId, label: basket.label, picture: basket.picture ? { ...basket.picture, expiresAt: basket.picture.expiresAt ?? null } : null, at: readAt })
  const refused = (problem: TaskProblem): void => {
    if (problem.kind === 'signedOut') return void sessionEnded()
    feedback('error')
    setSaid(problemWordsOf(problem, tb))
  }
  const ended = (): void => {
    feedback('success')
    onChanged()
    onClose()
  }

  // ---- Start for · Done for ------------------------------------------------------------------------------------------------------

  const sendFor = async (override?: OverrideInput, kindReason?: string) => {
    if (step.kind !== 'for' || sending.current) return
    const { act, basket } = step
    const reason = handReasonOf(draft.reason, draft.note)
    if (!reason || !basket.operationId) return
    const entry = { code: basket.code, workOrderOperationId: basket.operationId, workerId: person.key, ...reason }
    sending.current = true
    setBusy(true)
    setSaid(null)
    const extra = kindReason ? { kindReason } : {}
    // Kept on this phone, nobody can be asked when it goes: the entry's own reason also says why a step of other work is done at this station.
    const payload = { ...(act === 'start' ? startForPayload(entry) : doneForPayload({ ...entry, good: draft.good })), kindReason: kindReason ?? kindReasonOf(onBehalfReasonText(reason.reasonCode, reason.note ?? null)) }
    const sent = await onlineFirst(queue, {
      online,
      kind: act === 'start' ? 'production.scan.onBehalfStart' : 'production.scan.onBehalf',
      payload,
      attempt: (clientScanId) => {
        const request = act === 'start' ? startForRequest(entry, clientScanId, override) : doneForRequest({ ...entry, good: draft.good }, clientScanId, override)
        return sendHand(api, { ...request, body: { ...request.body, ...extra } })
      },
    }).catch(() => null)
    sending.current = false
    setBusy(false)
    if (!sent) {
      setAnyway(null)
      feedback('error')
      return setSaid(tb('dock.failed'))
    }
    if (sent.answer && !sent.answer.ok) {
      const { problem } = sent.answer
      const passed = { passed: override ?? null, ...(kindReason ? { kindReason } : {}) }
      if (!kindReason && otherKindAlone(problem)) {
        feedback('warning')
        return setAnyway({ kind: 'for', warnings: otherKindWarnings(tb), asksKind: true, ...passed })
      }
      const warnings = newWarningsOf(personWarningsOf(problem, tb, th) ?? [], override?.codes ?? [])
      if (warnings.length > 0) {
        feedback('warning')
        return setAnyway({ kind: 'for', warnings, ...passed })
      }
      setAnyway(null)
      return refused(problem)
    }
    setAnyway(null)
    const kept = sent.kept?.clientEventId
    const scanId = sent.answer?.ok ? (sent.answer.value.scan?.id ?? null) : null
    const groupId = sent.answer?.ok ? (sent.answer.value.movedGroupId ?? null) : null
    if (act === 'start') {
      if (scanId || kept) undoStore.put(me.worker.id, { kind: 'startFor', scanId, ...(kept ? { kept } : {}), code: basket.code, to: person.name, pic: picOf(basket) })
    } else if (scanId || groupId || kept) {
      undoStore.put(me.worker.id, { kind: 'done', scanId, ...(groupId ? { groupId } : {}), ...(kept ? { kept } : {}), code: basket.code, from: null, to: null, toReady: false, forPerson: person.name, pic: picOf(basket) })
    }
    ended()
  }

  // ---- Take back -----------------------------------------------------------------------------------------------------------------

  const takeBack = async (rows: readonly TakeBackRow[], before: readonly TakenGive[], override?: OverrideInput) => {
    if (sending.current || rows.length === 0) return
    if (!online) return refused({ kind: 'offline' })
    sending.current = true
    setBusy(true)
    setSaid(null)
    const done = [...before]
    let stopped: TaskProblem | null = null
    for (const [index, row] of rows.entries()) {
      const answer = await sendHandOnce(api, keys.current, takeBackRequest(row, override))
      if (answer.ok) {
        done.push({ baskets: row.baskets, ...takenBackOf(row, answer.value.takenBack) })
        continue
      }
      const warnings = newWarningsOf(personWarningsOf(answer.problem, tb, th) ?? [], override?.codes ?? [])
      if (warnings.length > 0) {
        sending.current = false
        setBusy(false)
        feedback('warning')
        return setAnyway({ kind: 'takeBack', warnings, passed: override ?? null, rows: rows.slice(index), done })
      }
      stopped = answer.problem
      if (stopped.kind === 'signedOut' || answerLost(answer)) break
    }
    sending.current = false
    setBusy(false)
    setAnyway(null)
    endTakeBack(done, stopped, override ?? null)
  }

  /** What came back is on the Undo bar as ONE act; what did not is said here, in the window. */
  const endTakeBack = (done: readonly TakenGive[], stopped: TaskProblem | null, passed: OverrideInput | null): void => {
    const baskets = done.flatMap((one) => one.baskets)
    const [first] = baskets
    if (first) undoStore.put(me.worker.id, { kind: 'takeBack', code: baskets.length === 1 ? first.code : null, count: baskets.length, from: person.name, workerId: person.key, bundleIds: done.flatMap((one) => one.bundleIds), wholeSteps: done.flatMap((one) => one.wholeSteps), ...(passed ? { passed } : {}), pic: baskets.length === 1 ? picOf(first) : null })
    if (!stopped) return ended()
    if (stopped.kind === 'signedOut') return void sessionEnded()
    if (first) onChanged()
    if (!first) refused(stopped)
    else {
      feedback('error')
      setSaid(th('said.partly'))
    }
    // Changed meanwhile: the list is read again, so the next tap acts on what is true now.
    if (!first && (stopped.kind === 'conflict' || stopped.kind === 'notFound' || stopped.kind === 'refused')) onChanged()
  }

  // ---- the two views -------------------------------------------------------------------------------------------------------------

  const onPerson = (action: PersonSheetAction) => {
    switch (action.type) {
      case 'passOn':
        return onPassOn?.()
      case 'close':
        return busy ? undefined : onClose()
      case 'basket':
        return setOpen((now) => (now === action.bundleId ? null : action.bundleId))
      case 'takeBackAll':
        return void takeBack(takeBackRows(person.baskets), [])
      case 'giveBasket':
        return setStep({ kind: 'give', from: { kind: 'person', key: person.key } })
      case 'giveOrder':
        return setStep({ kind: 'give', from: { kind: 'personOrder', key: person.key } })
      case 'act': {
        const basket = person.baskets.find((one) => one.bundleId === action.bundleId)
        if (!basket) return setSaid(th('said.gone'))
        setSaid(null)
        if (action.act === 'takeBack') return void takeBack(takeBackOf(person.baskets, basket), [])
        if (action.act === 'give') return setStep({ kind: 'give', from: { kind: 'basket', bundleId: basket.bundleId, code: basket.code } })
        setDraft({ ...EMPTY, good: basketPieces(basket) })
        return setStep({ kind: 'for', act: action.act, basket })
      }
    }
  }
  const onFor = (action: ForPersonAction) => {
    switch (action.type) {
      case 'close':
        if (busy) return
        setSaid(null)
        return setStep({ kind: 'person' })
      case 'pieces':
        return step.kind === 'for' ? setDraft((now) => ({ ...now, good: stepPieces(now.good, action.step, basketPieces(step.basket)) })) : undefined
      case 'reason':
        return setDraft((now) => ({ ...now, reason: action.key }))
      case 'note':
        return setDraft((now) => ({ ...now, note: action.words }))
      case 'go':
        return void sendFor()
    }
  }
  const anywayWords = (): string => {
    if (!anyway || anyway.kind === 'takeBack' || step.kind !== 'for') return th('act.takeBack')
    const go = goOf(step.act, name, draft.good, basketPieces(step.basket))
    return th(go.key, go.params)
  }
  const runAnyway = (override: OverrideInput): void => {
    if (!anyway) return
    if (anyway.kind === 'takeBack') return void takeBack(anyway.rows, anyway.done, widerOverride(anyway.passed, override.codes, override.reason))
    if (anyway.asksKind) return void sendFor(anyway.passed ?? undefined, kindReasonOf(override.reason))
    void sendFor(widerOverride(anyway.passed, override.codes, override.reason), anyway.kindReason)
  }
  /** Cancel of "Do it anyway?": what was taken back before it stays taken back, with its Undo. */
  const leaveAnyway = (): void => {
    const held = anyway
    setAnyway(null)
    if (held?.kind === 'takeBack' && held.done.length > 0) endTakeBack(held.done, null, held.passed)
  }

  return (
    <>
      {step.kind === 'give' ? (
        <GiveWindow
          open
          from={step.from}
          team={team}
          onChanged={() => {
            onChanged()
            onClose()
          }}
          onClose={() => setStep({ kind: 'person' })}
        />
      ) : null}
      {step.kind === 'for' ? (
        <ForPersonView model={{ open: anyway === null, act: step.act, name, basket: step.basket, good: draft.good, reason: draft.reason, note: draft.note, online, busy, said, locale }} onAction={onFor} />
      ) : null}
      {step.kind === 'person' ? <PersonSheetView model={{ open: anyway === null, person, basket: open, online, busy, said, locale, readAt, passesOn: onPassOn !== null }} onAction={onPerson} /> : null}
      <FloorDoItAnyway open={anyway !== null} onClose={leaveAnyway} warnings={anyway?.warnings ?? []} act={{ words: anywayWords(), icon: HAND_ACT_ICON[step.kind === 'for' ? step.act : 'takeBack'], busy, run: runAnyway }} />
    </>
  )
}
