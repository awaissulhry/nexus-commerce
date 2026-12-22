'use client'

import { useRef, useState, type ReactNode } from 'react'
import { Undo2 } from 'lucide-react'
import { useToast } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import { basketNameOf } from '../../../lib/production/basket-name'
import { useOfficeApi } from '../../../lib/session/context'
import { ActKeys } from '../../../lib/team-hand/act-keys'
import { basketPieces, handReasonOf, stepPieces, takenBackOf, type HandBasket, type HandReasonKey, type TakeBackRow } from '../../../lib/team-hand/model'
import { doneForRequest, giveBasketRequest, giveOrderRequest, orderGivenCounts, startForRequest, takeBackRequest, widerOverride, type HandRequest, type HandScanAnswer } from '../../../lib/team-hand/requests'
import { goOf, HAND_ACTS_NS, type ForAct } from '../../../lib/team-hand/words'
import { overrideWarningsOf, type OverrideWarning } from '../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../lib/window-shell/view/DoItAnywayWindow'
import { sendHand } from './api'
import { askedNow, HAND_NS, handLost, handRefusalWords, handSkillWarnOf, handWarningWords, heldWarnings, sendUndo, undoAgain, undoLeft, undoOfDone, undoOfGive, undoOfOrder, undoOfStart, undoOfTakeBack, undoSaid, type HandUndo } from './model'
import { ForWindow } from './view/ForWindow'
import './hand.css'

/**
 * S5 N25 — the hand acts in the office, ONE engine for the basket window and the Teams person window: Give to · Give a whole order · Take
 * back (one, all) · Start for · Done for, over the same requests as the leader's phone (lib/team-hand).
 *   one act at a time    the host's window closes and a toast says it, with the act's ONE Undo; the page is read again
 *   warnings             409 `override/…` opens "Do it anyway…" over the window and sends the same act again with the reason; a whole order
 *                        asks step by step: the codes grow, the reason stays. What went before a Cancel stays done, with its Undo. PR-11: the
 *                        skills rule "warn" (409 `refusal/OVERRIDE_REASON_NEEDED`) is asked the same way (its reason: `overrideReason`).
 *                        PR-12: so is the give back of an Undo (a take back's, a give over a give's) to a person without the skill (runUndo).
 *                        FR-12 (R2 #7): a Cancel there keeps the Undo — the toast's button stays while the window asks, and a fresh toast
 *                        offers the held gives back again with the same keys (undoLeft)
 *   a lost answer        the same act sent again keeps its Idempotency-Key (ActKeys; an entry for a person: its client id)
 *   Start for · Done for open their own window (why it is entered for them, the pieces) over the host's
 */

/** Long enough to read and press Undo (the order's files' own is 8 seconds). */
const UNDO_MS = 10_000

export interface HandWho {
  readonly key: string
  /** The short name, as the buttons say it. */
  readonly label: string
}
type HandThing = Pick<HandBasket, 'bundleId' | 'code' | 'label' | 'pieces' | 'operationId' | 'department'>

/** An act as it is sent: its requests in order, and what it says when they went. */
interface Job<T> {
  readonly words: string
  readonly requests: readonly ((override?: OverrideInput) => HandRequest<T>)[]
  readonly done: (answers: readonly Answer<T>[], passed: OverrideInput | null) => void
}
/** What one of the requests answered: one that did not go left none, so each names its place. */
interface Answer<T> {
  readonly index: number
  readonly value: T
}
interface Sent<T> {
  readonly answers: readonly Answer<T>[]
  readonly passed: OverrideInput | null
}
/** A held act while "Do it anyway…" asks: go on with the reason, or leave it. */
interface Held {
  readonly words: string
  readonly warnings: readonly OverrideWarning[]
  readonly go: (override: OverrideInput) => void
  readonly leave: () => void
}
interface Entry {
  readonly act: ForAct
  readonly who: HandWho
  readonly basket: HandThing
  readonly good: number
  readonly reason: HandReasonKey | null
  readonly note: string
}

export interface HandActs {
  readonly busy: boolean
  /** The words of the last refusal (null: none). */
  readonly problem: string | null
  readonly give: (who: HandWho, basket: Pick<HandThing, 'bundleId' | 'code'>) => void
  readonly giveOrder: (who: HandWho, order: { readonly salesOrderId: string; readonly number: string }) => void
  readonly takeBack: (who: HandWho, rows: readonly TakeBackRow[]) => void
  readonly openFor: (act: ForAct, who: HandWho, basket: HandThing) => void
  readonly clear: () => void
  /** The windows over the host's: the entry for a person, "Do it anyway…". */
  readonly windows: ReactNode
}

export interface HandActsHost {
  /** Something changed (an act, its Undo, or somebody else meanwhile): read again. */
  readonly onChanged: () => void
  /** An act went: the host closes its window, so the toast's Undo can be pressed (an open DS window makes the page under it inert). */
  readonly onDone: () => void
}

export function useHandActs({ onChanged, onDone }: HandActsHost): HandActs {
  const api = useOfficeApi()
  const t = useT(HAND_NS)
  const th = useT(HAND_ACTS_NS)
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [held, setHeld] = useState<Held | null>(null)
  const [entry, setEntry] = useState<Entry | null>(null)
  const sending = useRef(false)
  const keys = useRef(new ActKeys())
  const lostEntry = useRef<{ readonly body: string; readonly id: string } | null>(null)

  /** Each request of an Undo with its key, made once: pressed again (after a lost answer), the same keys. */
  const keyed = (undo: HandUndo): HandUndo => undo.map((step) => ({ ...step, idempotencyKey: step.idempotencyKey ?? newIdempotencyKey() }))

  /** `giveWords`: the button of "Do it anyway…" when a give back of the Undo is held (a take back's: the give's own "Give it to Omar"). */
  const say = (words: string, undo?: HandUndo | null, giveWords = t('undo.undo')) => {
    if (!undo || undo.length === 0) return toast(words, 'success')
    offerUndo(words, keyed(undo), giveWords)
  }

  /** A toast with its Undo: `steps` are keyed already, so pressed again — or offered again after a Cancel (FR-12) — they keep their keys. */
  const offerUndo = (words: string, steps: HandUndo, giveWords: string) =>
    toast(<UndoLine words={words} undo={t('undo.undo')} onUndo={async () => (await runUndo(steps, words, giveWords)) === 'over'} />, 'success', { duration: UNDO_MS })

  /**
   * The Undo: its requests in order; what changed since stays and is said. 'over': done (the button goes); 'again': it may be pressed
   * again (a lost answer); 'asks': "Do it anyway…" is open. Video build PR-12: the gives back a warning held (the person lacks the skill:
   * the rule "hold" or "warn"; another team's basket or person) ask "Do it anyway…" — ONE window for all of them, in the give's words;
   * its reason sends only them again (`before`: how many went already). Before, they were said as "Somebody changed it after you".
   * FR-12 (R2 #7): Cancel leaves them as they are and keeps the Undo — the toast's button stays while the window asks ('asks' is not
   * 'over'), and on Cancel a fresh toast (`words`: the act's; "Partly undone…" when some went) offers the held gives back again, the
   * same steps with the same Idempotency-Keys (undoLeft). Before, the button went when the window opened and Cancel dropped the Undo.
   */
  const runUndo = async (steps: HandUndo, words: string, giveWords: string, before = 0): Promise<'over' | 'again' | 'asks'> => {
    const sent = await sendUndo(steps, (step) => sendHand(api, step))
    if (sent.lost) {
      toast(undoSaid(sent.error, t), 'danger')
      return 'again'
    }
    const went = before + sent.went
    if (sent.held.length > 0) {
      if (sent.went > 0) onChanged()
      // One reason, one set of keys: after a lost answer the window stands again, and the same reason sends the same requests.
      let tried: { readonly reason: string; readonly steps: HandUndo } | null = null
      const again = (override: OverrideInput): HandUndo => {
        const reason = JSON.stringify(override)
        const next = tried?.reason === reason ? tried.steps : keyed(undoAgain(sent.held, override))
        tried = { reason, steps: next }
        return next
      }
      const ask: Held = {
        words: giveWords,
        warnings: handWarningWords(heldWarnings(sent.held), t),
        go: (override) => {
          setHeld(null)
          void runUndo(again(override), words, giveWords, went).then((state) => (state === 'again' ? setHeld(ask) : undefined))
        },
        leave: () => {
          setHeld(null)
          const left = undoLeft(sent.held, went)
          if (left.again.length > 0) offerUndo(left.partly ? t('undo.partly') : words, left.again, giveWords)
          else if (left.partly) toast(t('undo.done'), 'success')
        },
      }
      setHeld(ask)
      return 'asks'
    }
    toast(went > 0 ? t('undo.done') : sent.error ? undoSaid(sent.error, t) : t('undo.changed'), went > 0 ? 'success' : 'danger')
    onChanged()
    return 'over'
  }

  async function run<T>(job: Job<T>, from = 0, before: Sent<T> = { answers: [], passed: null }): Promise<void> {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setProblem(null)
    setHeld(null)
    const answers = [...before.answers]
    let stopped: unknown = null
    for (let index = from; index < job.requests.length; index++) {
      const built = job.requests[index]!(before.passed ?? undefined)
      const request = built.idempotencyKey ? { ...built, idempotencyKey: built.idempotencyKey } : keys.current.keyed(built)
      try {
        answers.push({ index, value: await sendHand(api, request) })
        keys.current.answered(request, false)
      } catch (error) {
        keys.current.answered(request, handLost(error))
        const warnings = askedNow(overrideWarningsOf(error) ?? handSkillWarnOf(error) ?? [], before.passed?.codes ?? [])
        if (warnings.length > 0) {
          sending.current = false
          setBusy(false)
          const sent: Sent<T> = { answers, passed: before.passed }
          return setHeld({
            words: job.words,
            warnings: handWarningWords(warnings, t),
            go: (override) => void run(job, index, { answers, passed: widerOverride(before.passed, override.codes, override.reason) }),
            leave: () => {
              setHeld(null)
              if (sent.answers.length > 0) finish(job, sent, null)
            },
          })
        }
        stopped = error
        if (handLost(error)) break
      }
    }
    sending.current = false
    setBusy(false)
    finish(job, { answers, passed: before.passed }, stopped)
  }

  function finish<T>(job: Job<T>, sent: Sent<T>, stopped: unknown): void {
    if (sent.answers.length > 0) {
      job.done(sent.answers, sent.passed)
      if (stopped) toast(t('said.partly'), 'danger')
      onDone()
    } else if (stopped) setProblem(handRefusalWords(stopped, t))
    // Changed meanwhile: the list is read again, so the next act is on what is true now.
    if (sent.answers.length > 0 || !handLost(stopped)) onChanged()
  }

  // ---- the acts --------------------------------------------------------------------------------------------------------------------

  const give: HandActs['give'] = (who, basket) =>
    void run({
      words: t('act.giveTo', { name: who.label }),
      requests: [(override) => giveBasketRequest(who.key, [basket.bundleId], override)],
      done: ([answer], passed) => say(t('said.given', { code: basketNameOf(basket.code), name: who.label }), answer ? undoOfGive(answer.value, basket.bundleId, passed ?? undefined) : null),
    })

  const giveOrder: HandActs['giveOrder'] = (who, order) =>
    void run({
      words: t('act.giveOrderTo', { name: who.label }),
      requests: [(override) => giveOrderRequest(order.salesOrderId, who.key, override)],
      done: ([answer]) => {
        const counts = answer ? orderGivenCounts(answer.value) : { given: 0, leftOut: 0 }
        // S5 end check: a basket done at its step already is left out of the give, and the line says so (never dropped without a word).
        const words = [t('said.orderGiven', { number: order.number, name: who.label, count: counts.given }), ...(counts.leftOut > 0 ? [t('said.orderLeftOut', { count: counts.leftOut })] : [])].join(' ')
        say(words, answer ? undoOfOrder(answer.value) : null)
      },
    })

  const takeBack: HandActs['takeBack'] = (who, rows) => {
    if (rows.length === 0) return
    void run({
      words: t('act.takeBackFrom', { name: who.label }),
      requests: rows.map((row) => (override?: OverrideInput) => takeBackRequest(row, override)),
      done: (answers, passed) => {
        const taken = answers.map((answer) => takenBackOf(rows[answer.index]!, answer.value.takenBack))
        const baskets = answers.flatMap((answer) => rows[answer.index]!.baskets)
        const words = baskets.length === 1 ? t('said.takenBack', { code: basketNameOf(baskets[0]!.code), name: who.label }) : t('said.takenBackAll', { count: baskets.length, name: who.label })
        say(words, undoOfTakeBack(who.key, taken, passed ?? undefined), t('act.giveTo', { name: who.label }))
      },
    })
  }

  const openFor: HandActs['openFor'] = (act, who, basket) => {
    setProblem(null)
    setEntry({ act, who, basket, good: basketPieces(basket), reason: null, note: '' })
  }

  const sendEntry = (): void => {
    if (!entry) return
    const { act, who, basket } = entry
    const reason = handReasonOf(entry.reason, entry.note)
    if (!reason || !basket.operationId) return
    const body = { code: basket.code, workOrderOperationId: basket.operationId, workerId: who.key, ...reason }
    const go = goOf(act, who.label, entry.good, basketPieces(basket))
    const scanId = (override?: OverrideInput): string => {
      const text = JSON.stringify([act, body, entry.good, override ?? null])
      if (lostEntry.current?.body !== text) lostEntry.current = { body: text, id: newIdempotencyKey() }
      return lostEntry.current.id
    }
    void run<HandScanAnswer>({
      words: th(go.key, go.params),
      requests: [(override) => (act === 'start' ? startForRequest(body, scanId(override), override) : doneForRequest({ ...body, good: entry.good }, scanId(override), override))],
      done: ([answer]) => {
        lostEntry.current = null
        setEntry(null)
        const named = { code: basketNameOf(basket.code), name: who.label }
        if (!answer) return
        if (act === 'start') return say(t('said.started', named), undoOfStart(answer.value, newIdempotencyKey()))
        say(t('said.done', named), undoOfDone(answer.value, newIdempotencyKey()))
      },
    })
  }

  const windows = (
    <>
      {entry ? (
        <ForWindow
          model={{ open: held === null, act: entry.act, name: entry.who.label, basket: entry.basket, good: entry.good, reason: entry.reason, note: entry.note, busy, problem }}
          actions={{
            onClose: () => {
              if (busy) return
              setProblem(null)
              setEntry(null)
            },
            onPieces: (step) => setEntry((now) => (now ? { ...now, good: stepPieces(now.good, step, basketPieces(now.basket)) } : now)),
            onReason: (reason) => setEntry((now) => (now ? { ...now, reason } : now)),
            onNote: (note) => setEntry((now) => (now ? { ...now, note } : now)),
            onGo: sendEntry,
          }}
        />
      ) : null}
      <DoItAnywayWindow open={held !== null} onClose={() => held?.leave()} warnings={held?.warnings ?? []} act={{ words: held?.words ?? '', run: (override) => held?.go(override), busy }} />
    </>
  )
  return { busy, problem: entry ? null : problem, give, giveOrder, takeBack, openFor, clear: () => setProblem(null), windows }
}

/** "B-0000CH: given to Omar. Undo" — pressed once; after a lost answer, or while "Do it anyway…" asks (FR-12), it may be pressed again. */
function UndoLine({ words, undo, onUndo }: { readonly words: string; readonly undo: string; readonly onUndo: () => Promise<boolean> }) {
  const [state, setState] = useState<'ready' | 'going' | 'over'>('ready')
  return (
    <span className="fw-hd-toast">
      {words}
      {state === 'over' ? null : (
        <Button size="sm" variant="secondary" disabled={state === 'going'} onClick={() => (setState('going'), void onUndo().then((over) => setState(over ? 'over' : 'ready')))}>
          <Undo2 size={14} aria-hidden /> {undo}
        </Button>
      )}
    </span>
  )
}
