'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConfirmFeedback, type FeedbackKind } from '@nexus/ui/floor'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useLiveChanges } from '../../../record-panels/live'
import { zxingCamera } from '../../camera'
import { useFloor, useFloorRouter } from '../../FloorApp'
import { useFloorKeys } from '../../keys'
import { isTrolleyLabel, readScan } from '../../scan/scan-model'
import { AsOfMemory, codeKey } from '../shared/as-of'
import { queuedView } from '../shared/queued'
import { floorStepUp } from '../shared/step-up' // owr-ov-c5c6-web (C61): the person's PIN after the reason
import type { TaskProblem } from '../shared/task-api'
import {
  addRollAnyway,
  addRollOrKeep,
  confirmFabric,
  countOrKeep,
  fetchLay,
  fetchOpenTrolleys,
  fetchProcesses,
  fetchRecut,
  fetchRecuts,
  fetchStickers,
  fetchTicket,
  fetchWaitingTickets,
  makeRun,
  moveProcess,
  moveRecut,
  printRecut,
  receiveTrolleyAnyway,
  reprintRun,
  scanTicketMove,
  scanTrolley,
  trolleyOrKeep,
  undoRollOrKeep,
  type LayView,
  type RollBody,
  type OpenTrolleys,
  type RecutsWaiting,
  type TicketCard,
  type Trolley,
  type TrolleyMove,
  type WaitingTicket,
} from './api'
import { applyKeptCount, applyKeptRoll, applyKeptUndo, countProblem, fabricBody, fabricScan, fabricStart, isTrolleyCode, rollAnywayOf, rollBody, rollDraftOf, rollHeld, sameCode, sendHeld, stepOf, toggleMissing, trolleyCodeOf, type RollDraft } from './model'
import { receiveAnywayOf } from './receive-anyway'
import { FabricCutView, type FabricAction, type FabricStep, type Wrong } from './view/FabricCutView'
// F-SA-247: an order change on a work order of the ticket opens before its lay is started, once per tablet ("Got it" never sent).
import { useOrderChangeGate } from '../mywork/use-order-change-gate'
import { OrderChangeGate } from '../mywork/view/OrderChangeGate'
import type { DoneLine } from './view/parts'

/**
 * The live SCR-182 (`/floor/fabriccut`; B-W2b-121 on the API of B-W2b-112, -116 and -117). One cutting table, one job at a time:
 * the ticket → the lay spread roll by roll → both ends counted → the cut → ply stickers → fabric used; beside it the recut tickets
 * waiting and the trolleys to sewing.
 *
 *   online first  a roll, Undo last roll, the count at both ends, a trolley's load / unload / send / receive: a network failure
 *                 keeps them on the tablet (`production.lay.*`, `production.trolley.*`) under the try's id; the lay on screen moves
 *                 at once (model.ts applyKept…) and the strip shows their ticks
 *   online only   the start and end scans, ply stickers, fabric used, recut start / finish / print, a secondary process's tap: held
 *                 with the reason offline
 *   kept          what this tablet read this visit (the tickets, cards, lays, recuts, trolleys) opens offline with its as-of time
 * Live: cut_ticket / lay / ply_run / cut_consumption / recut_ticket / cut_issue / secondary_process changes read the screen again.
 * Never a person, never money.
 * owr-ov-c5c6-web (design/finish-audit-2026-12-03 BLOCKS C61; owr-ov-c6's server): a roll the office stops with the override kit's
 * warnings (a quality concession a signed-in quality inspector or production manager may give) keeps the roll as it was sent (its body,
 * its client id) and opens the floor's "Do it anyway…"; Add roll sends it again ONLINE with the reason (never queued); the office then
 * asks the person's PIN (403 stepUp → POST /floor/step-up) and the same roll goes once more. Who may not pass it reads the refusal.
 * owr-s5-ov-c3b-web (BLOCKS C63; owr-s5-ov-c3b's server): "Receive here" — a team leader at another line's tablet receives a trolley:
 * 409 `override/OTHER_LINE` keeps the receipt as it was sent (its body, its client id) and opens the floor's "Do it anyway…"; Receive
 * here sends it again ONLINE with the reason (never queued) under the same key, and the office re-routes the trolley to this line. A
 * worker reads today's refusal.
 */

/** owr-s5-ov-c3b-web (C63): the body of a trolley's receipt (trolley, the bundles named missing). */
type ReceiveBody = Extract<TrolleyMove, { kind: 'production.trolley.receive' }>['body']

const WAITING = new AsOfMemory<readonly WaitingTicket[]>(1)
const RECUTS = new AsOfMemory<RecutsWaiting>(1)
const OPEN = new AsOfMemory<OpenTrolleys>(1)
const CARDS = new AsOfMemory<TicketCard>(60)
const LAYS = new AsOfMemory<LayView>(60)
const TROLLEYS = new AsOfMemory<Trolley>(60)
const LIVE = new Set(['cut_ticket.changed', 'lay.changed', 'ply_run.changed', 'cut_consumption.changed', 'recut_ticket.changed', 'cut_issue.changed', 'secondary_process.changed'])

type Done = Omit<DoneLine, 'ticks'> & { readonly queued: string | null }

export function FloorFabricCut() {
  const store = useFloor()
  const router = useFloorRouter()
  const confirm = useConfirmFeedback()
  const feedback = useCallback((kind: FeedbackKind) => confirm(kind, document.getElementById('fw-fc-flash')), [confirm])
  const { frame, onFrame } = store.frame('tile.fabriccut', { showHome: true })
  const { api, me, device, online, queue, queueSnapshot, sessionEnded, locale } = store
  const permissions = useMemo(() => new Set(me?.permissions ?? []), [me?.permissions])
  const mayCut = permissions.has('production.cut')
  const may = useMemo(() => ({ trolleys: permissions.has('production.trolleys'), secondary: permissions.has('production.secondary') }), [permissions])
  const deviceId = me?.device.id ?? device?.device.id ?? null
  const lang: 'it' | 'en' = locale === 'it' ? 'it' : 'en'

  const [step, setStep] = useState<FabricStep>(() => {
    if (!mayCut) return { kind: 'noPermission' }
    const kept = WAITING.get('site')
    return { kind: 'start', tickets: kept?.value ?? null, asOf: kept ? kept.asOf : null, recuts: RECUTS.get('site')?.value.rows.length ?? null }
  })
  const [done, setDone] = useState<Done | null>(null)
  const [notice, setNotice] = useState<TaskProblem | null>(null)
  const acting = useRef(false)
  // owr-ov-c5c6-web (C61): the roll the office stopped with the kit's warnings, as it was sent, and the reason once given.
  const heldRoll = useRef<{ readonly layId: string; readonly body: RollBody; readonly clientEventId: string; readonly draft: RollDraft; readonly override: OverrideInput | null } | null>(null)
  // owr-s5-ov-c3b-web (C63): the receipt another line's trolley stopped with the kit's OTHER_LINE, as it was sent, and what follows it.
  const heldReceive = useRef<{ readonly body: ReceiveBody; readonly clientEventId: string; readonly after: (trolley: Trolley | null) => void } | null>(null)
  const shown = useRef(step)
  shown.current = step
  const taken = useRef(false)
  // F-SA-247: the work orders of the ticket on the table — their newest order changes, read with the ticket, live, kept for the visit.
  const ticketOrders = step.kind === 'ticket' ? ordersOf(step.card) : []
  const orderGate = useOrderChangeGate({ api, online, workOrderIds: ticketOrders, enabled: mayCut && permissions.has('floor.work') })

  const ended = useCallback(
    (problem: TaskProblem) => {
      if (problem.kind === 'signedOut') void sessionEnded()
    },
    [sessionEnded],
  )

  // ---- reads ----------------------------------------------------------------------------------------------------------------------

  const loadStart = useCallback(async () => {
    const [tickets, recuts] = await Promise.all([fetchWaitingTickets(api), fetchRecuts(api)])
    if (recuts.ok) RECUTS.keep('site', recuts.value)
    else ended(recuts.problem)
    const recutCount = recuts.ok ? recuts.value.rows.length : (RECUTS.get('site')?.value.rows.length ?? null)
    if (tickets.ok) {
      WAITING.keep('site', tickets.value)
      return setStep((now) => (now.kind === 'start' ? { ...now, tickets: tickets.value, asOf: null, recuts: recutCount } : now))
    }
    ended(tickets.problem)
    const kept = WAITING.get('site')
    setStep((now) => (now.kind === 'start' ? { ...now, tickets: kept?.value ?? [], asOf: kept?.asOf ?? null, recuts: recutCount } : now))
  }, [api, ended])

  /** A lay as the office has it now (kept for the visit), else what this tablet holds. */
  const layOf = useCallback(
    async (layId: string): Promise<{ lay: LayView; asOf: string | null } | null> => {
      if (online) {
        const answer = await fetchLay(api, layId)
        if (answer.ok) {
          LAYS.keep(layId, answer.value)
          return { lay: answer.value, asOf: null }
        }
        ended(answer.problem)
      }
      const kept = LAYS.get(layId)
      return kept ? { lay: kept.value, asOf: kept.asOf } : null
    },
    [api, online, ended],
  )

  const openSpread = useCallback(
    async (card: TicketCard) => {
      const layId = card.lay?.id
      if (!layId) return
      const kept = LAYS.get(layId)
      setStep({ kind: 'spread', card, lay: kept?.value ?? null, asOf: online ? null : (kept?.asOf ?? null), draft: null, field: 'plies' })
      const found = await layOf(layId)
      setStep((now) => (now.kind === 'spread' && now.card.ticket.id === card.ticket.id ? { ...now, lay: found?.lay ?? now.lay, asOf: found?.asOf ?? now.asOf } : now))
      if (!found && !kept) setStep({ kind: 'problem', problem: { kind: online ? 'unavailable' : 'offline' }, code: card.ticket.number, retry: () => void openSpread(card) })
    },
    [layOf, online],
  )

  const openStickers = useCallback(
    async (card: TicketCard) => {
      const run = [...card.plyRuns].reverse().find((entry) => entry.status !== 'VOID') ?? null
      setStep({ kind: 'stickers', card, run, stickers: null, job: null, notPrinted: false })
      if (!run || !online) return
      const stickers = await fetchStickers(api, run.id, lang)
      if (stickers.ok) setStep((now) => (now.kind === 'stickers' && now.run?.id === run.id ? { ...now, stickers: stickers.value.slice(0, 4) } : now))
    },
    [api, lang, online],
  )

  const openFabric = useCallback(
    async (card: TicketCard) => {
      const layId = card.lay?.id
      if (!layId) return
      const kept = LAYS.get(layId)
      setStep({ kind: 'fabric', card, lay: kept?.value ?? null, value: kept?.value.fabricUsed ? fabricStart(kept.value.fabricUsed) : null })
      const found = await layOf(layId)
      if (found) setStep((now) => (now.kind === 'fabric' && now.card.ticket.id === card.ticket.id ? { ...now, lay: found.lay, value: now.value ?? (found.lay.fabricUsed ? fabricStart(found.lay.fabricUsed) : null) } : now))
    },
    [layOf],
  )

  /** The ticket's step, from where its lay stands. */
  const goToStep = useCallback(
    (card: TicketCard) => {
      setNotice(null)
      const at = stepOf(card.ticket.status, card.lay?.status ?? null)
      if (at === 'spread') return void openSpread(card)
      if (at === 'cut') return setStep({ kind: 'cut', card })
      if (at === 'stickers') return void openStickers(card)
      setStep({ kind: 'ticket', card, asOf: null })
    },
    [openSpread, openStickers],
  )

  const openTicket = useCallback(
    async (code: string) => {
      setNotice(null)
      const kept = CARDS.get(codeKey(code))
      if (!online) {
        if (kept) return setStep({ kind: 'ticket', card: kept.value, asOf: kept.asOf })
        feedback('warning')
        return setStep((now) => (now.kind === 'start' ? { ...now, wrong: { why: 'notOnTablet', code } } : now))
      }
      setStep({ kind: 'loading', code })
      const answer = await fetchTicket(api, code)
      if (answer.ok) {
        CARDS.keep(codeKey(answer.value.ticket.code), answer.value)
        feedback('success')
        return setStep({ kind: 'ticket', card: answer.value, asOf: null })
      }
      ended(answer.problem)
      if (answer.problem.kind === 'refused' && answer.problem.code === 'TICKET_IS_RECUT') return void openRecutRef.current(code)
      if (answer.problem.kind === 'offline' && kept) return setStep({ kind: 'ticket', card: kept.value, asOf: kept.asOf })
      feedback('error')
      const wrong: Wrong | null = answer.problem.kind === 'notFound' ? { why: 'notFound', code } : answer.problem.kind === 'invalid' ? { why: 'typo', code } : null
      if (wrong) {
        const back = WAITING.get('site')
        return setStep({ kind: 'start', tickets: back?.value ?? null, asOf: null, recuts: RECUTS.get('site')?.value.rows.length ?? null, wrong })
      }
      setStep({ kind: 'problem', problem: answer.problem, code, retry: () => void openTicket(code) })
    },
    [api, online, feedback, ended],
  )

  const openRecuts = useCallback(async () => {
    setNotice(null)
    const kept = RECUTS.get('site')
    setStep({ kind: 'recuts', list: kept?.value ?? null, asOf: online ? null : (kept?.asOf ?? null) })
    if (!online) return
    const answer = await fetchRecuts(api)
    if (answer.ok) {
      RECUTS.keep('site', answer.value)
      return setStep((now) => (now.kind === 'recuts' ? { ...now, list: answer.value, asOf: null } : now))
    }
    ended(answer.problem)
    if (!kept) setStep({ kind: 'problem', problem: answer.problem, code: null, retry: () => void openRecuts() })
  }, [api, online, ended])

  const openRecut = useCallback(
    async (code: string) => {
      setNotice(null)
      if (!online) {
        feedback('warning')
        return setStep((now) => (now.kind === 'recuts' ? { ...now, wrong: { why: 'notOnTablet', code } } : now))
      }
      setStep({ kind: 'loading', code })
      const answer = await fetchRecut(api, code)
      if (answer.ok) {
        feedback('success')
        return setStep({ kind: 'recut', card: answer.value, printed: null })
      }
      ended(answer.problem)
      feedback('error')
      if (answer.problem.kind === 'refused' && answer.problem.code === 'TICKET_IS_CUT') return void openTicket(code)
      const kept = RECUTS.get('site')
      if (answer.problem.kind === 'notFound') return setStep({ kind: 'recuts', list: kept?.value ?? null, asOf: null, wrong: { why: 'notFound', code } })
      setStep({ kind: 'problem', problem: answer.problem, code, retry: () => void openRecut(code) })
    },
    [api, online, feedback, ended, openTicket],
  )
  const openRecutRef = useRef(openRecut)
  openRecutRef.current = openRecut

  const openTrolleys = useCallback(async () => {
    setNotice(null)
    if (!may.trolleys) return
    const kept = OPEN.get('site')
    setStep({ kind: 'trolleys', open: kept?.value ?? null, asOf: online ? null : (kept?.asOf ?? null) })
    if (!online) return
    const answer = await fetchOpenTrolleys(api)
    if (answer.ok) {
      OPEN.keep('site', answer.value)
      for (const row of answer.value.rows) TROLLEYS.keep(row.trolleyCode, row)
      return setStep((now) => (now.kind === 'trolleys' ? { ...now, open: answer.value, asOf: null } : now))
    }
    ended(answer.problem)
    if (!kept) setStep({ kind: 'problem', problem: answer.problem, code: null, retry: () => void openTrolleys() })
  }, [api, online, may.trolleys, ended])

  const openTrolley = useCallback(
    async (raw: string) => {
      setNotice(null)
      const code = trolleyCodeOf(raw)
      if (!isTrolleyCode(code)) {
        feedback('error')
        return setStep((now) => (now.kind === 'trolleys' || now.kind === 'trolley' ? { ...now, wrong: { why: 'notTrolley', code } } : now))
      }
      const kept = TROLLEYS.get(code)
      const fresh = { kept: [], picked: null, missing: [], process: null } as const
      if (!online) {
        // A label this tablet has not seen: a scan starts a load (B-W2b-117: one open trolley per label per site).
        const trolley = kept?.value ?? null
        feedback('success')
        return setStep({ kind: 'trolley', code, trolley, next: trolley ? (trolley.status === 'SENT' ? 'RECEIVE' : trolley.status === 'LOADING' ? 'LOAD' : 'NONE') : 'LOAD', asOf: kept?.asOf ?? null, ...fresh })
      }
      setStep({ kind: 'loading', code })
      const answer = await scanTrolley(api, code)
      if (answer.ok) {
        if (answer.value.trolley) TROLLEYS.keep(code, answer.value.trolley)
        feedback('success')
        return setStep({ kind: 'trolley', code, trolley: answer.value.trolley, next: answer.value.next, asOf: null, ...fresh })
      }
      ended(answer.problem)
      feedback('error')
      setStep({ kind: 'problem', problem: answer.problem, code, retry: () => void openTrolley(raw) })
    },
    [api, online, feedback, ended],
  )

  useEffect(() => {
    if (taken.current || !me || !mayCut) return
    taken.current = true
    const handed = store.takeScan()
    void loadStart()
    // B-W2b-F17: Home hands a trolley's label at the sewing line (its receipt) and a cut ticket at the cutting table.
    if (handed && isTrolleyLabel(handed) && may.trolleys) void openTrolley(handed)
    else if (handed) void openTicket(handed)
  }, [me, mayCut, may.trolleys, store, loadStart, openTicket, openTrolley])

  // Another tablet or the office moved what is on screen: read it again (a hint, never applied as it came).
  const refresh = useCallback(() => {
    const now = shown.current
    if (acting.current) return
    if (now.kind === 'start') void loadStart()
    if ((now.kind === 'spread' && !now.draft) || now.kind === 'count') {
      const layId = now.card.lay?.id
      if (layId)
        void layOf(layId).then((found) => {
          if (found) setStep((step) => ((step.kind === 'spread' || step.kind === 'count') && step.card.lay?.id === layId ? { ...step, lay: found.lay } : step))
        })
    }
    if (now.kind === 'recuts') void openRecuts()
    if (now.kind === 'trolleys') void openTrolleys()
    if (now.kind === 'trolley' && now.trolley && !now.busy)
      void scanTrolley(api, now.code).then((answer) => {
        if (answer.ok) setStep((step) => (step.kind === 'trolley' && step.code === now.code ? { ...step, trolley: answer.value.trolley, next: answer.value.next } : step))
      })
  }, [api, loadStart, layOf, openRecuts, openTrolleys])
  useLiveChanges({ onChange: (change) => void (LIVE.has(change.type) && refresh()), onReconnect: refresh }, mayCut && online)

  // ---- writes -----------------------------------------------------------------------------------------------------------------------

  const once = async (work: () => Promise<void>) => {
    if (acting.current) return
    acting.current = true
    try {
      await work()
    } finally {
      acting.current = false
    }
  }

  const refused = (problem: TaskProblem) => {
    ended(problem)
    feedback('error')
    setNotice(problem)
  }

  const startTicket = (): Promise<void> | void => {
    // F-SA-247: a CHECK order change not "got" here, on any work order of the lay, opens first; after Got it the start goes on.
    const first = shown.current
    if (first.kind === 'ticket' && !orderGate.before(ordersOf(first.card), () => void startTicket())) return
    return startLay()
  }

  const startLay = () =>
    once(async () => {
      const now = shown.current
      if (now.kind !== 'ticket' || !online) return
      setNotice(null)
      setStep({ ...now, busy: true })
      const answer = await scanTicketMove(api, 'start', now.card.ticket.code, newIdempotencyKey())
      if (!answer.ok) {
        // owr-s5-gh-fabric-p2 (glitch hunt S5-31): started or cut meanwhile (another table, an answer lost on the way): the card is read
        // again and the step it is at opens — before, the card stayed on Start and Start only met the same refusal.
        if (answer.problem.kind === 'refused' && (answer.problem.code === 'TICKET_STARTED' || answer.problem.code === 'TICKET_DONE')) {
          const card = await fetchTicket(api, now.card.ticket.code)
          if (card.ok) {
            CARDS.keep(codeKey(card.value.ticket.code), card.value)
            feedback('warning')
            return goToStep(card.value)
          }
        }
        refused(answer.problem)
        return setStep({ ...now, busy: false })
      }
      CARDS.keep(codeKey(answer.value.ticket.code), answer.value)
      feedback('success')
      setDone({ kind: 'started', code: answer.value.ticket.number, queued: null })
      await openSpread(answer.value)
    })

  /** The roll on the lay as the office answered it: the strip says so, the next roll's scan follows. */
  const rollAdded = (now: Extract<FabricStep, { kind: 'spread' }>, layId: string, draft: RollDraft, value: LayView) => {
    LAYS.keep(layId, value)
    feedback(value.warnings && value.warnings.length > 0 ? 'warning' : 'success')
    setDone({ kind: 'roll', code: draft.code, count: value.rolls.find((row) => row.code === draft.code)?.plies ?? 0, queued: null })
    setStep({ ...now, lay: value, asOf: null, draft: null, field: 'plies', busy: false, warnings: (value.warnings ?? []).map((warning) => warning.code), wrong: null, anyway: null, pin: null })
  }

  const addRoll = () =>
    once(async () => {
      const now = shown.current
      if (now.kind !== 'spread' || !now.lay || !now.draft || now.anyway || now.pin) return
      const { lay, draft } = now
      if (rollHeld(draft, lay.spread.needed)) return void feedback('warning')
      setNotice(null)
      setStep({ ...now, busy: true })
      // owr-ov-c5c6-web (C61): the roll's id made here — a roll stopped with the kit's warnings is sent again under it.
      const body = rollBody(draft)
      const clientEventId = newIdempotencyKey()
      const sent = await addRollOrKeep(api, queue, online, deviceId, lay.lay.id, body, clientEventId)
      if (sent.answer) {
        if (!sent.answer.ok) {
          const warnings = rollAnywayOf(sent.answer.problem)
          if (warnings) {
            heldRoll.current = { layId: lay.lay.id, body, clientEventId, draft, override: null }
            feedback('warning')
            return setStep({ ...now, busy: false, anyway: { warnings } })
          }
          refused(sent.answer.problem)
          return setStep({ ...now, busy: false })
        }
        return rollAdded(now, lay.lay.id, draft, sent.answer.value)
      }
      const kept = applyKeptRoll(lay, draft)
      LAYS.keep(lay.lay.id, kept)
      feedback('success')
      setDone({ kind: 'roll', code: draft.code, count: kept.rolls.find((row) => row.code === draft.code)?.plies ?? 0, queued: sent.kept.clientEventId })
      setStep({ ...now, lay: kept, draft: null, field: 'plies', busy: false, warnings: [], wrong: null })
    })

  /**
   * owr-ov-c5c6-web (C61): the held roll again with the reason (online only) — added; or the office asks the PIN (the PIN step); or new
   * warnings (the window again); or a refusal (the window closes, the notice says why).
   */
  const sendHeldRoll = async (now: Extract<FabricStep, { kind: 'spread' }>, override: OverrideInput) => {
    const held = heldRoll.current
    if (!held) return
    heldRoll.current = { ...held, override }
    const answer = await addRollAnyway(api, deviceId, held.layId, held.body, held.clientEventId, override)
    if (answer.ok) {
      heldRoll.current = null
      return rollAdded(now, held.layId, held.draft, answer.value)
    }
    if (answer.problem.kind === 'stepUp') return setStep({ ...now, busy: false, anyway: null, pin: { problem: null } })
    const more = rollAnywayOf(answer.problem)
    if (more && more.some((warning) => !override.codes.includes(warning.code))) {
      feedback('warning')
      return setStep({ ...now, busy: false, anyway: { warnings: more }, pin: null })
    }
    heldRoll.current = null
    refused(answer.problem)
    setStep({ ...now, busy: false, anyway: null, pin: null })
  }

  const rollAnyway = (override: OverrideInput) =>
    once(async () => {
      const now = shown.current
      if (now.kind !== 'spread' || !now.anyway) return
      setNotice(null)
      if (!online) {
        heldRoll.current = null
        refused({ kind: 'offline' })
        return setStep({ ...now, anyway: null })
      }
      setStep({ ...now, anyway: { ...now.anyway, busy: true } })
      await sendHeldRoll({ ...now, anyway: null }, override)
    })

  const rollPin = (pin: string) =>
    once(async () => {
      const now = shown.current
      const override = heldRoll.current?.override ?? null
      if (now.kind !== 'spread' || !now.pin || !override) return
      if (!online) return setStep({ ...now, pin: { problem: 'offline' } })
      setStep({ ...now, pin: { problem: null, busy: true } })
      const proved = await floorStepUp(api, pin)
      if (!proved.ok) {
        if (proved.problem === 'signedOut') return void sessionEnded()
        feedback('error')
        return setStep({ ...now, pin: { problem: proved.problem } })
      }
      await sendHeldRoll({ ...now, pin: null }, override)
    })

  /** Cancel (the window) or Back (the PIN step): the roll is not sent, it stays drafted. */
  const dropHeldRoll = () => {
    const now = shown.current
    heldRoll.current = null
    if (now.kind === 'spread') setStep({ ...now, anyway: null, pin: null, busy: false })
  }

  const undoRoll = () =>
    once(async () => {
      const now = shown.current
      if (now.kind !== 'spread' || !now.lay || now.lay.rolls.length === 0) return
      const { lay } = now
      const last = lay.rolls[lay.rolls.length - 1]!
      setNotice(null)
      setStep({ ...now, busy: true })
      const sent = await undoRollOrKeep(api, queue, online, deviceId, lay.lay.id, last)
      if (sent.answer) {
        if (!sent.answer.ok) {
          refused(sent.answer.problem)
          // owr-s5-gh-undo (S5-02): the office's last roll is another one: show the lay as the office has it.
          if (sent.answer.problem.kind === 'refused' && sent.answer.problem.code === 'NOT_LAST_ROLL') {
            const fresh = await layOf(lay.lay.id)
            if (fresh) return setStep({ ...now, lay: fresh.lay, asOf: fresh.asOf, busy: false })
          }
          return setStep({ ...now, busy: false })
        }
        LAYS.keep(lay.lay.id, sent.answer.value)
        feedback('warning')
        setDone({ kind: 'undo', code: last.code, queued: null })
        return setStep({ ...now, lay: sent.answer.value, busy: false, warnings: [] })
      }
      const kept = applyKeptUndo(lay)
      LAYS.keep(lay.lay.id, kept)
      feedback('warning')
      setDone({ kind: 'undo', code: last.code, queued: sent.kept.clientEventId })
      setStep({ ...now, lay: kept, busy: false, warnings: [] })
    })

  const countSave = () =>
    once(async () => {
      const now = shown.current
      if (now.kind !== 'count') return
      const problem = countProblem({ left: now.left, right: now.right }, now.lay.spread.plies)
      if (problem === 'differ') {
        feedback('error')
        return setStep({ ...now, differ: { left: now.left!, right: now.right! } })
      }
      if (problem) return void feedback('warning')
      const count = { left: now.left!, right: now.right! }
      setNotice(null)
      setStep({ ...now, busy: true })
      const sent = await countOrKeep(api, queue, online, deviceId, now.lay.lay.id, count)
      if (sent.answer) {
        if (!sent.answer.ok) {
          if (sent.answer.problem.kind === 'refused' && sent.answer.problem.code === 'PLIES_DIFFER') {
            feedback('error')
            return setStep({ ...now, busy: false, differ: count })
          }
          refused(sent.answer.problem)
          return setStep({ ...now, busy: false })
        }
        LAYS.keep(now.lay.lay.id, sent.answer.value)
        feedback('success')
        setDone({ kind: 'count', code: now.card.ticket.number, count: count.left, queued: null })
        return setStep({ kind: 'cut', card: cardWith(now.card, sent.answer.value) })
      }
      const kept = applyKeptCount(now.lay, count, new Date().toISOString())
      LAYS.keep(now.lay.lay.id, kept)
      feedback('success')
      setDone({ kind: 'count', code: now.card.ticket.number, count: count.left, queued: sent.kept.clientEventId })
      setStep({ kind: 'cut', card: cardWith(now.card, kept) })
    })

  const finish = () =>
    once(async () => {
      const now = shown.current
      if (now.kind !== 'cut' || !online) return
      setNotice(null)
      setStep({ ...now, busy: true })
      const answer = await scanTicketMove(api, 'finish', now.card.ticket.code, newIdempotencyKey())
      if (!answer.ok) {
        refused(answer.problem)
        return setStep({ ...now, busy: false })
      }
      CARDS.keep(codeKey(answer.value.ticket.code), answer.value)
      feedback('success')
      setDone({ kind: 'cut', code: answer.value.ticket.number, queued: null })
      await openStickers(answer.value)
    })

  const printRun = (again: boolean) =>
    once(async () => {
      const now = shown.current
      if (now.kind !== 'stickers' || !online || !now.card.lay) return
      setNotice(null)
      setStep({ ...now, busy: true })
      const answer = again && now.run ? await reprintRun(api, now.run.id, lang, newIdempotencyKey()) : await makeRun(api, now.card.lay.id, lang, newIdempotencyKey())
      if (!answer.ok) {
        refused(answer.problem)
        return setStep({ ...now, busy: false })
      }
      const { run, job, preview } = answer.value
      feedback(job ? 'success' : 'warning')
      setStep({ ...now, run, job, notPrinted: job === null, stickers: preview && preview.length > 0 ? preview.slice(0, 4) : now.stickers, busy: false })
      if (!preview || preview.length === 0) {
        const stickers = await fetchStickers(api, run.id, lang)
        if (stickers.ok) setStep((step) => (step.kind === 'stickers' && step.run?.id === run.id ? { ...step, stickers: stickers.value.slice(0, 4) } : step))
      }
    })

  const fabricSave = () =>
    once(async () => {
      const now = shown.current
      if (now.kind !== 'fabric' || !online || !now.lay?.fabricUsed || now.value === null) return
      const body = fabricBody(now.value, now.lay.fabricUsed)
      if (!body) return void feedback('warning')
      setNotice(null)
      setStep({ ...now, busy: true })
      const answer = await confirmFabric(api, now.lay.lay.id, body, newIdempotencyKey())
      if (!answer.ok) {
        refused(answer.problem)
        return setStep({ ...now, busy: false })
      }
      LAYS.keep(now.lay.lay.id, answer.value)
      feedback('success')
      setDone({ kind: 'fabric', code: now.card.ticket.number, queued: null })
      setStep({ ...now, lay: answer.value, busy: false, saved: true })
    })

  const recutMove = () =>
    once(async () => {
      const now = shown.current
      if (now.kind !== 'recut' || !online || now.card.next.next === 'NONE') return
      const move = now.card.next.next === 'START' ? 'start' : 'finish'
      setNotice(null)
      setStep({ ...now, busy: true })
      const answer = await moveRecut(api, move, now.card.ticket.code, newIdempotencyKey())
      if (!answer.ok) {
        refused(answer.problem)
        return setStep({ ...now, busy: false })
      }
      feedback('success')
      setDone({ kind: move === 'start' ? 'recutStarted' : 'recutDone', code: answer.value.ticket.number, count: answer.value.ticket.quantity, line: answer.value.ticket.bundle?.code ?? '', queued: null })
      if (move === 'finish') return void openRecuts()
      setStep({ ...now, card: answer.value, busy: false })
    })

  const recutPrint = () =>
    once(async () => {
      const now = shown.current
      if (now.kind !== 'recut' || !online) return
      setNotice(null)
      setStep({ ...now, busy: true })
      const answer = await printRecut(api, now.card.ticket.id, lang, newIdempotencyKey())
      if (!answer.ok) {
        refused(answer.problem)
        return setStep({ ...now, busy: false })
      }
      feedback(answer.value.job ? 'success' : 'warning')
      setStep({ ...now, card: { ...now.card, ticket: answer.value.ticket }, printed: answer.value, busy: false })
    })

  /**
   * A trolley step, online first; the office's answer replaces the trolley on screen, a kept one says so. owr-s5-ov-c3b-web (C63): a
   * receipt (made with its `clientEventId`) that another line's trolley stopped with the kit's OTHER_LINE opens "Receive here" instead.
   */
  const trolleyStep = (move: TrolleyMove, after: (trolley: Trolley | null, kept: string | null, warnings: readonly string[]) => void, clientEventId?: string) =>
    once(async () => {
      const now = shown.current
      if (now.kind !== 'trolley' || now.anyway) return
      setNotice(null)
      setStep({ ...now, busy: true })
      const sent = await trolleyOrKeep(api, queue, online, deviceId, move, clientEventId)
      if (sent.answer) {
        if (!sent.answer.ok) {
          const warnings = move.kind === 'production.trolley.receive' && clientEventId ? receiveAnywayOf(sent.answer.problem) : null
          if (warnings && move.kind === 'production.trolley.receive' && clientEventId) {
            heldReceive.current = { body: move.body, clientEventId, after: (trolley) => after(trolley, null, []) }
            feedback('warning')
            return setStep({ ...now, busy: false, anyway: { warnings } })
          }
          refused(sent.answer.problem)
          setStep({ ...now, busy: false })
          const problem = sent.answer.problem
          if (move.kind === 'production.trolley.load' && problem.kind === 'refused' && problem.code === 'PROCESS_PENDING') {
            const processes = await fetchProcesses(api, move.body.bundle)
            if (processes.ok) {
              // The process's own panel says why and offers its tap: the refusal's line would say it twice.
              setNotice(null)
              setStep((step) => (step.kind === 'trolley' ? { ...step, process: processes.value } : step))
            }
          }
          return
        }
        TROLLEYS.keep(now.code, sent.answer.value.trolley)
        return after(sent.answer.value.trolley, null, (sent.answer.value.warnings ?? []).map((warning) => warning.code))
      }
      after(null, sent.kept.clientEventId, [])
    })

  const load = (bundle: string) => {
    const now = shown.current
    if (now.kind !== 'trolley' || now.next !== 'LOAD') return
    void trolleyStep({ kind: 'production.trolley.load', body: { trolley: now.code, bundle } }, (trolley, kept, warnings) => {
      feedback(warnings.length > 0 ? 'warning' : 'success')
      setDone({ kind: 'load', code: bundle, line: now.code, queued: kept })
      setStep((step) => (step.kind === 'trolley' ? { ...step, trolley: trolley ?? step.trolley, kept: kept ? [...step.kept, bundle] : step.kept, busy: false, warnings, process: null, wrong: null } : step))
    })
  }

  const unload = () => {
    const now = shown.current
    if (now.kind !== 'trolley' || !now.picked) return
    const bundle = now.picked
    void trolleyStep({ kind: 'production.trolley.unload', body: { trolley: now.code, bundle } }, (trolley, kept) => {
      feedback('warning')
      setDone({ kind: 'unload', code: bundle, line: now.code, queued: kept })
      setStep((step) => (step.kind === 'trolley' ? { ...step, trolley: trolley ?? (step.trolley ? { ...step.trolley, bundles: step.trolley.bundles.filter((entry) => entry.bundle.code !== bundle), counts: { ...step.trolley.counts, bundles: Math.max(0, step.trolley.counts.bundles - 1) } } : null), kept: step.kept.filter((code) => code !== bundle), picked: null, busy: false } : step))
    })
  }

  const sendTrolley = () => {
    const now = shown.current
    if (now.kind !== 'trolley' || now.next !== 'LOAD' || sendHeld(now.trolley, now.kept.length)) return
    const count = (now.trolley?.counts.bundles ?? 0) + now.kept.length
    void trolleyStep({ kind: 'production.trolley.send', body: { trolley: now.code } }, (trolley, kept) => {
      feedback('success')
      setDone({ kind: 'send', code: now.code, count, line: trolley?.line.code ?? now.trolley?.line.code ?? '', queued: kept })
      void openTrolleys()
    })
  }

  const receive = () => {
    const now = shown.current
    if (now.kind !== 'trolley' || now.next !== 'RECEIVE' || now.anyway) return
    const missing = now.missing
    // owr-s5-ov-c3b-web (C63): the receipt's id made here — "Receive here" sends it again under it.
    void trolleyStep(
      { kind: 'production.trolley.receive', body: { trolley: now.code, ...(missing.length > 0 ? { missing } : {}) } },
      (trolley, kept) => {
        feedback(missing.length > 0 ? 'warning' : 'success')
        setDone({ kind: 'receive', code: now.code, count: (trolley ?? now.trolley)?.counts.bundles ?? 0, line: (trolley ?? now.trolley)?.line.code ?? '', queued: kept })
        void openTrolleys()
      },
      newIdempotencyKey(),
    )
  }

  /**
   * owr-s5-ov-c3b-web (C63): the window's Receive here — the held receipt again with the reason (online only, the same body and key);
   * the window closes FIRST (owr-b-66), then today's tail (the trolley kept, the done strip with its new line, the list read again). New
   * warnings: the window again; any other answer: the notice says why.
   */
  const receiveAnyway = (override: OverrideInput) =>
    once(async () => {
      const now = shown.current
      const held = heldReceive.current
      if (now.kind !== 'trolley' || !now.anyway || !held) return
      setNotice(null)
      if (!online) {
        heldReceive.current = null
        refused({ kind: 'offline' })
        return setStep({ ...now, anyway: null })
      }
      setStep({ ...now, anyway: { ...now.anyway, busy: true } })
      const answer = await receiveTrolleyAnyway(api, deviceId, held.body, held.clientEventId, override)
      if (answer.ok) {
        heldReceive.current = null
        setStep({ ...now, anyway: null, busy: false })
        TROLLEYS.keep(now.code, answer.value.trolley)
        queue.remember?.('production.trolley.receive', { ...held.body }, held.clientEventId)
        return held.after(answer.value.trolley)
      }
      const more = receiveAnywayOf(answer.problem)
      if (more && more.some((warning) => !override.codes.includes(warning.code))) {
        feedback('warning')
        return setStep({ ...now, anyway: { warnings: more } })
      }
      heldReceive.current = null
      setStep({ ...now, anyway: null, busy: false })
      refused(answer.problem)
    })

  /** owr-s5-ov-c3b-web (C63): Cancel / Esc / Back on the window — the receipt is not sent; the trolley stays as it was on screen. */
  const dropHeldReceive = () => {
    const now = shown.current
    heldReceive.current = null
    if (now.kind === 'trolley') setStep({ ...now, anyway: null, busy: false })
  }

  const processMove = () =>
    once(async () => {
      const now = shown.current
      if (now.kind !== 'trolley' || !now.process?.next || !online || !may.secondary) return
      const { processId, move } = now.process.next
      setNotice(null)
      setStep({ ...now, busy: true })
      const answer = await moveProcess(api, processId, move, newIdempotencyKey())
      if (!answer.ok) {
        refused(answer.problem)
        return setStep({ ...now, busy: false })
      }
      feedback('success')
      setDone({ kind: 'process', code: now.process.bundle.code, queued: null })
      const again = await fetchProcesses(api, now.process.bundle.code)
      setStep((step) => (step.kind === 'trolley' ? { ...step, busy: false, process: again.ok && (again.value.next || again.value.toSewing) ? again.value : null } : step))
    })

  // ---- scans ------------------------------------------------------------------------------------------------------------------------

  const onScan = async (raw: string) => {
    const now = shown.current
    if (!me) return
    const read = readScan(raw, me.scanTag)
    if (read.kind === 'badge') {
      if (await store.switchTo(read.code)) feedback('error')
      return
    }
    const wrong = (why: Wrong['why'], code: string) => {
      feedback('error')
      setStep((step) => withWrong(step, { why, code }))
    }
    const { code, label, misread, ticketLike } = fabricScan(read, raw)
    const misreadLabel = () => wrong(read.kind === 'otherFactory' ? 'otherFactory' : 'typo', read.code)
    switch (now.kind) {
      case 'start':
      case 'ticket':
      case 'stickers':
      case 'fabric':
      case 'problem':
        if (label) return wrong('notTicket', code)
        if ((now.kind === 'ticket' || now.kind === 'stickers' || now.kind === 'fabric') && sameCode(code, now.card.ticket.code)) return
        return void openTicket(code)
      case 'spread': {
        if (!now.lay) return
        if (sameCode(code, now.card.ticket.code)) return wrong('notRoll', code)
        if (ticketLike) return misread ? misreadLabel() : wrong('notRoll', code)
        if (label && label !== 'roll') return wrong('notRoll', code)
        // owr-ov-c5c6-web (C61): while the window or the PIN step is open a scan does nothing.
        if (now.anyway || now.pin) return
        // The same roll scanned again adds it (scan → Add: one tap or a second scan).
        if (now.draft && sameCode(code, now.draft.code)) return void addRoll()
        setNotice(null)
        feedback('success')
        return setStep({ ...now, draft: rollDraftOf(code, now.lay.spread.needed, now.lay.rolls.find((row) => sameCode(row.code, code)) ?? null), field: 'plies', wrong: null, warnings: [] })
      }
      case 'cut':
        if (sameCode(code, now.card.ticket.code)) return void finish()
        return wrong('otherTicket', code)
      case 'recuts':
      case 'recut':
        if (label) return wrong('notTicket', code)
        return void openRecut(code)
      case 'trolleys':
        if (label) return wrong('notTrolley', code)
        return void openTrolley(code)
      case 'trolley': {
        // owr-s5-ov-c3b-web (C63): while "Receive here" is open a scan does nothing.
        if (now.anyway) return
        if (label === 'bundle') {
          if (now.next === 'LOAD') return load(code)
          if (now.next === 'RECEIVE') return setStep({ ...now, missing: now.missing.filter((entry) => !sameCode(entry, code)) })
          return wrong('notTrolley', code)
        }
        if (label) return wrong('notBundle', code)
        // The trolley's own label again at the line confirms the receipt (design "scanning the trolley label confirms receipt").
        if (sameCode(code, now.code)) return now.next === 'RECEIVE' ? receive() : undefined
        if (ticketLike) return misreadLabel()
        return void openTrolley(code)
      }
      default:
        return
    }
  }

  // ---- the actions ------------------------------------------------------------------------------------------------------------------

  const back = () => {
    setNotice(null)
    const now = shown.current
    switch (now.kind) {
      case 'start':
      case 'noPermission':
        return router.push('/floor')
      case 'spread':
        // owr-ov-c5c6-web (C61): Back leaves the window or the PIN step first (the roll stays drafted, nothing sent).
        if (now.anyway || now.pin) return dropHeldRoll()
        if (now.draft) return setStep({ ...now, draft: null, field: 'plies' })
        return setStep({ kind: 'ticket', card: now.card, asOf: null })
      case 'count':
        if (now.differ) return setStep({ ...now, differ: null })
        return void openSpread(now.card)
      case 'cut':
        return void openSpread(now.card)
      case 'fabric':
        if (now.saved) {
          setStep({ kind: 'start', tickets: WAITING.get('site')?.value ?? null, asOf: null, recuts: RECUTS.get('site')?.value.rows.length ?? null })
          return void loadStart()
        }
        return void openStickers(now.card)
      case 'recut':
        return void openRecuts()
      case 'trolley':
        // owr-s5-ov-c3b-web (C63): Back leaves the window first (nothing sent).
        if (now.anyway) return dropHeldReceive()
        return void openTrolleys()
      default:
        setStep({ kind: 'start', tickets: WAITING.get('site')?.value ?? null, asOf: null, recuts: RECUTS.get('site')?.value.rows.length ?? null })
        return void loadStart()
    }
  }

  const onAction = (action: FabricAction) => {
    const now = shown.current
    switch (action.type) {
      case 'scan':
        return void onScan(action.code)
      case 'back':
        return back()
      case 'home':
        return router.push('/floor')
      case 'retry': {
        // owr-s5-gh-fabric-p2 (glitch hunt S5-36): Try again runs the read that failed (the ticket, the lay, the recuts, the trolley).
        const now = shown.current
        if (now.kind === 'problem' && now.retry) return now.retry()
        setStep({ kind: 'start', tickets: WAITING.get('site')?.value ?? null, asOf: null, recuts: null })
        return void loadStart()
      }
      case 'openTicket':
        return void openTicket(action.code)
      case 'openRecuts':
        setDone(null)
        return void openRecuts()
      case 'openTrolleys':
        setDone(null)
        return void openTrolleys()
      case 'startTicket':
        return void startTicket()
      case 'toStep':
        return now.kind === 'ticket' ? goToStep(now.card) : undefined
      case 'rollField':
        return now.kind === 'spread' ? setStep({ ...now, field: action.field }) : undefined
      case 'rollValue': {
        if (now.kind !== 'spread' || !now.draft) return
        const value = action.value
        const draft = now.draft
        if (now.field === 'plies') return setStep({ ...now, draft: { ...draft, plies: value, pliesTouched: true } })
        if (now.field === 'splices') return setStep({ ...now, draft: { ...draft, splices: Math.max(0, Math.round(value ?? 0)) } })
        if (now.field === 'endLoss') return setStep({ ...now, draft: { ...draft, endLoss: value } })
        return setStep({ ...now, draft: { ...draft, endReturned: value } })
      }
      case 'addRoll':
        return void addRoll()
      // owr-ov-c5c6-web (C61): the window's Add roll with the reason, its Cancel, the PIN after it.
      case 'rollAnyway':
        return void rollAnyway(action.override)
      case 'rollAnywayClose':
        return now.kind === 'spread' && now.anyway?.busy ? undefined : dropHeldRoll()
      case 'rollPin':
        return void rollPin(action.pin)
      case 'undoRoll':
        return void undoRoll()
      case 'toCount':
        if (now.kind !== 'spread' || !now.lay) return
        setNotice(null)
        return setStep({ kind: 'count', card: now.card, lay: now.lay, left: now.lay.spread.plies || null, right: now.lay.spread.plies || null, differ: null })
      case 'countLeft':
        return now.kind === 'count' ? setStep({ ...now, left: action.value }) : undefined
      case 'countRight':
        return now.kind === 'count' ? setStep({ ...now, right: action.value }) : undefined
      case 'countSave':
        return void countSave()
      case 'recount':
        return now.kind === 'count' ? setStep({ ...now, differ: null }) : undefined
      case 'finish':
        return void finish()
      case 'makeRun':
        return void printRun(false)
      case 'reprintRun':
        return void printRun(true)
      case 'toFabric':
        return now.kind === 'stickers' ? void openFabric(now.card) : undefined
      case 'fabricValue':
        return now.kind === 'fabric' ? setStep({ ...now, value: action.value }) : undefined
      case 'fabricSave':
        return void fabricSave()
      case 'openRecut':
        return void openRecut(action.code)
      case 'recutMove':
        return void recutMove()
      case 'recutPrint':
        return void recutPrint()
      case 'openTrolley':
        return void openTrolley(action.code)
      case 'pickBundle':
        if (now.kind !== 'trolley' || now.anyway) return
        if (now.next === 'RECEIVE') return setStep({ ...now, missing: toggleMissing(now.missing, action.code) })
        return setStep({ ...now, picked: now.picked === action.code ? null : action.code })
      case 'unload':
        return unload()
      case 'send':
        return sendTrolley()
      case 'receive':
        return receive()
      // owr-s5-ov-c3b-web (C63): the window's Receive here (with the reason) and its Cancel / Esc.
      case 'receiveAnyway':
        return void receiveAnyway(action.override)
      case 'receiveAnywayClose':
        return now.kind === 'trolley' && now.anyway?.busy ? undefined : dropHeldReceive()
      case 'processMove':
        return void processMove()
    }
  }

  // Enter = the step's main action (design floor.fabriccut keys), Esc = back.
  const enter = (): FabricAction | null => {
    switch (step.kind) {
      case 'ticket':
        return stepOf(step.card.ticket.status, step.card.lay?.status ?? null) === 'start' ? { type: 'startTicket' } : { type: 'toStep' }
      case 'spread':
        // owr-ov-c5c6-web (C61): the window and the PIN step take their own keys.
        return step.draft && !step.anyway && !step.pin ? { type: 'addRoll' } : null
      case 'count':
        return step.differ ? { type: 'recount' } : { type: 'countSave' }
      case 'cut':
        return { type: 'finish' }
      case 'stickers':
        return step.run ? { type: 'toFabric' } : { type: 'makeRun' }
      case 'recut':
        return { type: 'recutMove' }
      case 'fabric':
        return step.saved ? null : { type: 'fabricSave' }
      case 'trolley':
        // owr-s5-ov-c3b-web (C63): the window takes its own keys.
        if (step.anyway) return null
        return step.next === 'RECEIVE' ? { type: 'receive' } : step.next === 'LOAD' ? { type: 'send' } : null
      default:
        return null
    }
  }
  useFloorKeys({ enter: () => void ((action) => action && onAction(action))(enter()), escape: () => back() })

  if (!me) return null

  const doneLine: DoneLine | null = done ? { ...done, ticks: done.queued ? (queuedView(queueSnapshot, done.queued)?.ticks ?? 'saved') : 'recorded' } : null

  return (
    <>
      <FabricCutView model={{ frame, online, step, done: doneLine, notice, may }} onFrame={onFrame} onAction={onAction} camera={zxingCamera} />
      {/* F-SA-247: the order change before the lay is started. */}
      <OrderChangeGate
        open={orderGate.open}
        onGotIt={() => {
          feedback('success')
          orderGate.gotItNow()
        }}
        onBack={orderGate.close}
      />
    </>
  )
}

/** F-SA-247: the work orders a ticket's lay cuts for, once each, in the ticket's order. */
function ordersOf(card: TicketCard): string[] {
  return [...new Set(card.lines.map((line) => line.workOrder.id))]
}

/** The card with its lay as the table left it (status and count), so the next step opens without a read. */
function cardWith(card: TicketCard, lay: LayView): TicketCard {
  return card.lay ? { ...card, lay: { ...card.lay, status: lay.lay.status, counted: lay.lay.counted?.left ?? null, version: lay.lay.version } } : card
}

/** The step with what was scanned wrong said under its scan field (the steps that have one). */
function withWrong(step: FabricStep, wrong: Wrong): FabricStep {
  switch (step.kind) {
    case 'start':
    case 'spread':
    case 'cut':
    case 'recuts':
    case 'trolleys':
    case 'trolley':
      return { ...step, wrong }
    default:
      return step
  }
}
