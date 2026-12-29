'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { MoveReason, RouteReason } from '@nexus/factory-domain/production/baskets/moves'
import type { PromiseReasonCode } from '@nexus/factory-domain/sales/portal-orders/promise'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useChatPanel } from '../../../lib/record-frame/chat-panel'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { ActKeys } from '../../../lib/team-hand/act-keys'
import { stoppedBasketsOf } from '../../../lib/team-hand/give-many'
import { useUndo } from '../../../lib/undo/use-undo'
import type { FirstAnswer } from '@nexus/factory-domain/production/one-first/rules'
import { overrideWarningsOf, type OverrideWarning } from '../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../lib/window-shell/view/DoItAnywayWindow'
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { useAskToBuy } from '../../purchasing/requests/ask/AskToBuy'
import { changePromise, getOrder } from '../../sales/orders/api'
import { PrintStartWindow } from '../../sales/orders/record/print/PrintStartWindow'
import { useCoalesced, useLive } from '../_shared/hooks'
import { promiseReasonFor, proposedPromise } from '../baskets/parts/from-the-floor/model'
import { PromiseWindow, type PromiseWindowModel } from '../baskets/parts/from-the-floor/PromiseWindow'
import { handLost, handRefusalWords, handSkillWarnOf, handWarningWords, HAND_NS } from '../hand/model'
import { getOrderTeams, putOrderTeams } from '../teams/api'
import { useGiveWindow } from '../teams/use-give'
import { GiveTeamsWindow } from '../teams/view/GiveTeamsWindow'
import { ORDER_TEAMS_NS } from '../teams/model'
import { answerFirst } from '../one-first/api'
import { refusalSaid } from '../one-first/model'
import { useOneFirst } from '../one-first/use-one-first'
import { answerCall, answerLate, askSales, changeRoute, giveMany, holdBaskets, holdWork, liftHolds, markFirst, moveMany, normalRoute, readNow, reopenCall, takeBackTask, undoGive, undoMove, undoRoute, type Now, type NowFirst, type NowBasket, type NowCall, type NowLate, type NowRow, type NowTeam } from './api'
import { useComes } from './comes'
import { actFor, basketNames, departmentsOf, editsOf, firstPane, firstTicks, liftable, nextOpen, NO_ROUTE_CHANGE, NOW_NAMESPACES, NOW_NS, nowRights, openRowOf, rowsShown, SHOW_ALL, siteOf, tickedOf, type Pane, type PlaceChoice, type RouteDraft, type Show, workOf } from './model'
import { PrintPart } from './parts/PrintPart'
import { NowView, type HoldDraft } from './view/NowView'
import { askWords } from './view/words'

/**
 * `/w/<company>/production/now` — Production › Now: the page of the person who runs production. One read; the list, the row that is open and
 * its ticks live here; every act is a command of its own module (./api.ts).
 *
 *   an act       sent once (a lost answer keeps its key: the second press is the same act), then the page reads itself again; the row goes down
 *                when nothing is left to do on it, and the next one opens. What the server can take back says so with ONE Undo
 *   a warning    409 `override/…` (a missing skill, another team's basket, not packed yet) opens "Do it anyway…", and the same act goes again
 *   no right     no dead button: what only Sales, Quality or the warehouse may do is asked of them, or said in words
 *   live         a scan, a call, a hold or a release reads the page again (a burst is one read); the open row and its ticks stay
 */
export function NowPage() {
  return (
    <WithMessages namespaces={[...NOW_NAMESPACES, ORDER_TEAMS_NS]}>
      <Container />
    </WithMessages>
  )
}

const LIVE_WAIT_MS = 1500
const LIVE = /^(production\.|help_call\.|workorder\.|quality\.hold_|sales_order\.|order\.)/

/** An act: how it is sent, what "Do it anyway…" calls it, and what is said when it went. */
interface Act<T> {
  readonly name: string
  /** What is sent, for its key: the same act pressed again after a lost answer is the same act. */
  readonly body: Readonly<Record<string, unknown>>
  readonly words: string
  readonly send: (key: string, override: OverrideInput | null) => Promise<T>
  readonly done: (answer: T) => void
}

const NEW_HOLD: HoldDraft = Object.freeze({ whole: false, reason: null, note: '' })

function Container() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const scope = useOfficeScope()
  const locale = useLocale()
  const t = useT(NOW_NS)
  const th = useT(HAND_NS)
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const chat = useChatPanel()
  const prefix = usePathname().replace(/\/production\/now\/?$/, '')
  const rights = useMemo(() => nowRights(session.permissions), [session.permissions])
  const siteId = scope.siteId

  const [now, setNow] = useState<Now | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [show, setShow] = useState<Show>(SHOW_ALL)
  // A link opens the row of its order (a notice of the bell).
  const asked = useSearchParams()?.get('open') ?? null
  const [open, setOpen] = useState<string | null>(null)
  const [side, setSide] = useState(false)
  const [ticks, setTicks] = useState<readonly string[]>([])
  const [pane, setPane] = useState<Pane | null>(null)
  const [route, setRoute] = useState<RouteDraft>(NO_ROUTE_CHANGE)
  const [hold, setHold] = useState<HoldDraft>(NEW_HOLD)
  const [askText, setAskText] = useState('')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [held, setHeld] = useState<{ readonly words: string; readonly warnings: readonly OverrideWarning[]; readonly go: (override: OverrideInput) => void } | null>(null)
  const [starting, setStarting] = useState<string | null>(null)
  const [promise, setPromise] = useState<(PromiseWindowModel & { readonly orderId: string; readonly late: NowLate | null; readonly version: number | null }) | null>(null)
  const keys = useRef(new ActKeys())
  const readId = useRef(0)
  const rowsRef = useRef<readonly NowRow[]>([])

  // ---- the read ----
  const load = useCallback(
    async (acted: string | null = null, signal?: AbortSignal): Promise<void> => {
      const id = ++readId.current
      try {
        const answer = await readNow(api, siteId, signal)
        if (id !== readId.current) return
        const before = rowsRef.current
        rowsRef.current = answer.rows
        setNow(answer)
        setProblem(null)
        if (acted) setOpen(nextOpen(before, answer.rows, acted))
      } catch (error) {
        if (id !== readId.current || signal?.aborted) return
        setProblem(isForbidden(error) ? 'read.forbidden' : 'read.failed')
      }
    },
    [api, siteId],
  )
  useEffect(() => {
    const controller = new AbortController()
    rowsRef.current = []
    setNow(null)
    void load(null, controller.signal)
    return () => controller.abort()
  }, [load])
  const soon = useCoalesced(() => void load(), LIVE_WAIT_MS)
  useLive((change) => (LIVE.test(change.type) ? soon() : undefined), soon)

  // ---- the row that is open, and what is ticked on it ----
  const departments = useMemo(() => (now ? departmentsOf(now, locale) : new Map()), [now, locale])
  const shown = useMemo(() => rowsShown(now?.rows ?? [], show), [now, show])
  const row = openRowOf(shown, open ?? (asked ? (shown.find((one) => one.orderId === asked)?.key ?? null) : null))
  const rowKey = row?.key ?? null
  const { settles, pick, acted, takes } = useComes(rowKey)
  const ticked = row ? tickedOf(row, ticks) : []
  // Another row: its own ticks and its own pane; the same row read again keeps what the person ticked.
  const openedFor = useRef<string | null>(null)
  const wanted = useRef<{ readonly pane: Pane; readonly words: string } | null>(null)
  useEffect(() => {
    if (openedFor.current === rowKey) return
    openedFor.current = rowKey
    setTicks(row ? firstTicks(row) : [])
    const asked = wanted.current
    wanted.current = null
    setPane(row ? (asked?.pane ?? firstPane(row, rights)) : null)
    setRoute(NO_ROUTE_CHANGE)
    setHold(NEW_HOLD)
    setAskText(asked?.words ?? '')
    setSaid(null)
  }, [rowKey, row, rights])

  // ---- one way to act ----
  const act = useCallback(
    async <T,>(rowOfAct: NowRow, input: Act<T>, override: OverrideInput | null = null): Promise<void> => {
      const request = keys.current.keyed({ method: 'POST' as const, path: input.name, body: { ...input.body, override }, schema: undefined as never })
      setBusy(true)
      setSaid(null)
      try {
        const answer = await input.send(request.idempotencyKey, override)
        keys.current.answered(request, false)
        setHeld(null)
        input.done(answer)
        await load(rowOfAct.key)
        acted()
      } catch (error) {
        const lost = handLost(error)
        keys.current.answered(request, lost)
        const warnings = overrideWarningsOf(error) ?? handSkillWarnOf(error)
        if (warnings) {
          const codes = [...new Set([...(override?.codes ?? []), ...warnings.map((warning) => warning.code)])]
          setHeld({ words: input.words, warnings: handWarningWords(warnings, th), go: (next) => void act(rowOfAct, input, { ...next, reason: next.reason || (override?.reason ?? ''), codes }) })
        } else {
          setHeld(null)
          // A share out is all or nothing: each basket that stopped it is named, with why.
          const stopped = stoppedBasketsOf(error)
          setSaid(stopped ? stopped.map((one) => one.words[locale === 'it' ? 'it' : 'en']).join(' ') : handRefusalWords(error, th))
          if (!lost) void load()
        }
      } finally {
        setBusy(false)
      }
    },
    [acted, load, th, locale],
  )
  /** `left`: how many baskets the Undo could not take back (worked on, moved or given on since): said, never hidden. */
  const undoable = <T,>(message: string, undo: (key: string) => Promise<T>, left: (answer: T) => number = () => 0) =>
    doneWithUndo({
      message,
      undo: async (key) => {
        const stayed = left(await undo(key))
        if (stayed === 0) return 'undone'
        toast(t('said.undonePart', { count: stayed }), 'warning')
        return 'said'
      },
      refusal: (error) => refusalSaid(error, locale)?.join(' ') ?? handRefusalWords(error, th),
      onAnswer: () => void load(),
    })
  const named = (baskets: readonly NowBasket[]): string => {
    const { names, more } = basketNames(baskets)
    return more > 0 ? t('said.andMore', { names, count: more }) : names
  }

  // ---- give, move, route ----
  const give = (person: { readonly workerId: string; readonly name: string }) => {
    if (!row || ticked.length === 0) return
    void act(row, {
      name: 'give',
      body: { workerId: person.workerId, bundleIds: ticks },
      words: t('give.to', { name: person.name }),
      send: (key, override) => giveMany(api, person.workerId, ticked.map((basket) => basket.bundleId), ticked.filter((basket) => basket.given !== null || basket.state !== 'WAITING').map((basket) => basket.bundleId), override, key),
      done: (answer) => {
        const went = new Set(answer.gives.flatMap((one) => one.bundleIds))
        undoable(t('said.gave', { baskets: named(ticked.filter((basket) => went.has(basket.bundleId))), name: person.name }), (key) => undoGive(api, answer.groupId, key), (back) => back.changed.length)
      },
    })
  }

  const teamsWindow = useGiveWindow(api, { siteId, sites: scope.sites.map((site) => site.id), onSaved: () => void load(rowKey) })
  const giveTeam = async (team: NowTeam) => {
    if (!row?.orderId) return
    const orderId = row.orderId
    // Printed and split between teams: the cards name them, so what may still change is asked in the whole window.
    const before = await getOrderTeams(api, orderId).catch(() => null)
    if (before === null || (before.printed && before.mode === 'SPLIT')) return teamsWindow.open(orderId, row.number)
    void act(row, {
      name: 'team',
      body: { orderId, teamId: team.id, version: before.version },
      words: t('give.to', { name: team.name }),
      send: (key) => putOrderTeams(api, orderId, { version: before.version, rows: [{ teamId: team.id, inCharge: true, basketShare: null }] }, key),
      done: (answer) => undoable(t('said.team', { order: row.number ?? '', name: team.name }), (key) => putOrderTeams(api, orderId, { version: answer.version, rows: before.rows.map((one) => ({ teamId: one.team.id, inCharge: one.inCharge, basketShare: one.basketShare })) }, key)),
    })
  }

  const move = (place: PlaceChoice, reason: MoveReason | null) => {
    if (!row || ticked.length === 0) return
    const name = place.departmentId ? (departments.get(place.departmentId)?.shortName ?? '') : t('place.ready')
    void act(row, {
      name: 'move',
      body: { bundleIds: ticks, to: place.departmentId, reason },
      words: t('move.to', { name }),
      send: (key, override) => moveMany(api, { bundleIds: ticked.map((basket) => basket.bundleId), departmentId: place.departmentId, back: place.where === 'BACK', reason, override }, key),
      done: (answer) => (answer.moved === 0 ? setSaid(answer.stayWords.join(' ') || t('said.nothing')) : undoable([t('said.moved', { count: answer.moved, name }), ...answer.stayWords].join(' '), (key) => undoMove(api, answer.groupId, key))),
    })
  }

  const routed = (answer: { readonly groupId: string; readonly changed: number; readonly stayWords?: readonly string[] }) =>
    answer.changed === 0 ? setSaid((answer.stayWords ?? []).join(' ') || t('said.nothing')) : undoable([t('said.routed', { count: answer.changed }), ...(answer.stayWords ?? [])].join(' '), (key) => undoRoute(api, answer.groupId, key), (back) => back.stay)
  const saveRoute = (reason: RouteReason) => {
    const edits = editsOf(route)
    if (!row || ticked.length === 0 || edits.length === 0) return
    void act(row, { name: 'route', body: { bundleIds: ticks, edits, reason }, words: t('route.save'), send: (key) => changeRoute(api, ticked.map((basket) => basket.bundleId), edits, reason, key), done: (answer) => (setRoute(NO_ROUTE_CHANGE), routed(answer)) })
  }
  const routeNormal = () => {
    if (!row || ticked.length === 0) return
    void act(row, { name: 'normal', body: { bundleIds: ticks }, words: t('route.normal'), send: (key) => normalRoute(api, ticked.map((basket) => basket.bundleId), key), done: (answer) => (setRoute(NO_ROUTE_CHANGE), routed(answer)) })
  }

  // ---- hold, let it go on ----
  /** It stands on hold: the questions of the hold go away with the press. */
  const closed = (say: () => void): void => {
    setPane(null)
    say()
  }
  const putOnHold = () => {
    if (!row || !hold.reason) return
    const note = hold.note.trim() || null
    const reasonCode = hold.reason
    if (!hold.whole) {
      if (ticked.length === 0) return
      return void act(row, { name: 'holdBaskets', body: { bundleIds: ticks, reasonCode, note }, words: t('hold.act'), send: (key) => holdBaskets(api, { bundleIds: ticked.map((basket) => basket.bundleId), reasonCode, note }, key), done: () => closed(() => toast(t('said.heldBaskets', { baskets: named(ticked) }), 'success')) })
    }
    const work = row.workOrders.filter((one) => !one.held)
    if (work.length === 0) return
    const versions = Object.fromEntries(work.map((one) => [one.id, one.version]))
    void act(row, {
      name: 'holdWork',
      body: { versions, reasonCode, note },
      words: t('hold.act'),
      send: (key) => holdWork(api, { workOrderIds: work.map((one) => one.id), versions, reasonCode, note }, key),
      done: (answer) => closed(() => undoable(t('said.heldOrder', { order: row.number ?? '' }), (key) => liftHolds(api, answer.holds.map((one) => ({ workOrderId: one.workOrderId, holdId: one.id, version: one.version })), t('hold.takenBack'), key))),
    })
  }
  const letGo = (target: NowRow | null = row) => {
    if (!target) return
    const holds = liftable(target)
    if (holds.length > 0) void act(target, { name: 'lift', body: { holds }, words: t('hold.letGo'), send: (key) => liftHolds(api, holds, t('hold.goesOn'), key), done: () => toast(t('said.letGo', { order: target.number ?? '' }), 'success') })
  }

  // ---- the floor asks ----
  const answer = (call: NowCall, how: 'on-the-way' | 'solve') => {
    if (!row) return
    void act(row, {
      name: how,
      body: { callId: call.id, version: call.version },
      words: t(how === 'solve' ? 'call.solved' : 'call.onMyWay'),
      send: (key) => answerCall(api, call.id, how, call.version, key),
      done: () => (how === 'solve' ? undoable(t('said.solved'), (key) => reopenCall(api, call.id, key)) : toast(t('said.onMyWay'), 'success')),
    })
  }
  const dateHolds = (late: NowLate) => {
    if (row) void act(row, { name: 'kept', body: { id: late.id, version: late.version }, words: t('late.holds'), send: (key) => answerLate(api, late.id, 'KEPT', key), done: () => undoable(t('said.holds'), (key) => answerLate(api, late.id, late.state, key)) })
  }
  const openPromise = async (late: NowLate | null) => {
    if (!row?.orderId) return
    const orderId = row.orderId
    const days = late?.days ?? row.late?.days ?? 1
    setPromise({ orderId, late, version: null, current: null, date: '', reason: promiseReasonFor(late?.reason ?? ''), busy: true, problem: null })
    try {
      const order = await getOrder(api, orderId)
      setPromise((current) => (current?.orderId === orderId ? { ...current, version: order.version, current: order.promiseDate, date: proposedPromise(order.promiseDate, days), busy: false } : current))
    } catch (error) {
      setPromise((current) => (current ? { ...current, busy: false, problem: handRefusalWords(error, th) } : current))
    }
  }
  const savePromise = async () => {
    if (!row || !promise || promise.busy || promise.date === '' || promise.version === null) return
    const { orderId, late, version, date, reason } = promise
    setPromise({ ...promise, busy: true, problem: null })
    try {
      await changePromise(api, orderId, { version, promiseDate: date, reasonCode: reason })
      if (late) await answerLate(api, late.id, 'CHANGED', newIdempotencyKey())
      setPromise(null)
      toast(t('said.promise'), 'success')
      await load(row.key)
    } catch (error) {
      setPromise((current) => (current ? { ...current, busy: false, problem: handRefusalWords(error, th) } : current))
    }
  }

  // ---- one piece first, the customer's answer, the rest ----
  const oneFirst = useOneFirst({ onChanged: () => void load(rowKey) })
  const makeRest = (target: NowRow, withoutYes: boolean) => (target.orderId ? oneFirst.makeRest({ id: target.orderId, number: target.number ?? '' }, withoutYes, target.reason === 'PART_LEFT' ? t('act.START_REST') : undefined) : undefined)
  const firstAnswer = (piece: NowFirst, answer: FirstAnswer, note: string | null, changed?: boolean) => {
    if (!row) return
    const before = { answer: piece.step === 'YES' ? ('SAID_YES' as const) : piece.step === 'CHANGE' ? ('CHANGE' as const) : ('MAKING' as const), note: piece.note }
    const order = row.number ?? ''
    void act(row, {
      name: 'firstAnswer',
      body: { id: piece.id, version: piece.version, answer, note, changed: changed ?? null },
      words: t('first.save'),
      send: (key) => answerFirst(api, piece, answer, note, key, changed),
      done: (said) => undoable(t(answer === 'SAID_YES' ? 'said.firstYes' : answer === 'CHANGE' ? 'said.firstChange' : 'said.firstAgain', { order }), (key) => answerFirst(api, said.piece, before.answer, before.note, key, before.answer === 'SAID_YES' ? piece.other === null : undefined)),
    })
  }

  // ---- ask ----
  const buy = useAskToBuy({ api, prefix, permissions: session.permissions })
  const sendAsk = () => {
    if (!row?.orderId || askText.trim().length < 3) return
    const orderId = row.orderId
    const title = askText.trim()
    void act(row, {
      name: 'askSales',
      body: { orderId, title },
      words: t('ask.send'),
      send: (key) => askSales(api, orderId, { title }, key),
      done: (asked) => {
        setAskText('')
        setPane(null)
        undoable(asked.asked ? t('said.asked', { name: asked.asked }) : t('said.askedNobody'), (key) => takeBackTask(api, asked.task, key))
      },
    })
  }

  const first = (basket: NowBasket) => {
    const on = !basket.first
    if (row) void act(row, { name: 'first', body: { bundleId: basket.bundleId, on }, words: t('basket.first'), send: (key) => markFirst(api, [basket.bundleId], on, key), done: () => undoable(t(on ? 'said.first' : 'said.notFirst', { baskets: named([basket]) }), (key) => markFirst(api, [basket.bundleId], !on, key)) })
  }

  const openPane = (next: Pane | null, words = '') => {
    setPane(next)
    setSaid(null)
    if (next === 'HOLD') setHold({ ...NEW_HOLD, whole: !rights.holdBasket || (row !== null && rights.hold && workOf(row, ticks).whole && ticked.length > 0) })
    if (next === 'ASK') setAskText(words)
  }

  return (
    <>
      <NowView
        model={{ prefix, ordersHref: session.permissions.includes('orders.view') ? `${prefix}/sales/orders` : null, now, departments, problem, show, rows: shown, row, side, ticks, pane, route, hold, askText, busy: busy || settles || oneFirst.busy, said, restStops: oneFirst.stops, rights, siteId: siteId ?? (now ? siteOf(now) : null), canBuy: buy.can.ask, canChat: chat !== null, read: now ? new Date(now.asOf) : new Date(0) }}
        print={row?.orderId && pane === 'PRINT' ? <PrintPart orderId={row.orderId} baskets={ticked} onChanged={() => void load(row.key)} /> : null}
        actions={{
          onRetry: () => void load(),
          onShow: setShow,
          onOpen: (key) => {
            pick(key)
            setOpen(key)
            setSide(true)
          },
          onAct: (target) => {
            const next = actFor(target, rights)
            if ((next === 'LET_GO' || next === 'REST' || next === 'START_REST') && (busy || !takes())) return
            pick(target.key)
            setOpen(target.key)
            setSide(true)
            if (next === 'START' && target.orderId) return setStarting(target.orderId)
            // Its reason stands in the row: one press is enough.
            if (next === 'LET_GO') return letGo(target)
            if ((next === 'REST' || next === 'START_REST') && target.orderId) return makeRest(target, false)
            // Only Sales may answer: the card for them stands written, one press sends it.
            if (next !== 'ASK_SALES') return
            const words = askWords(target, t)
            if (target.key === rowKey) openPane('ASK', words)
            else wanted.current = { pane: 'ASK', words }
          },
          onBack: () => setSide(false),
          onTicks: setTicks,
          onPane: openPane,
          onGive: give,
          onGiveTeam: (team) => void giveTeam(team),
          onTeams: () => (row?.orderId ? teamsWindow.open(row.orderId, row.number) : undefined),
          onMove: move,
          onRoute: setRoute,
          onSaveRoute: saveRoute,
          onNormalRoute: routeNormal,
          onHold: setHold,
          onPutOnHold: putOnHold,
          onLetGo: letGo,
          onAnswer: answer,
          onDateHolds: dateHolds,
          onPromise: (late) => void openPromise(late),
          onStart: () => (row?.orderId ? setStarting(row.orderId) : undefined),
          onOneFirst: () => (row?.orderId ? oneFirst.open(row.orderId) : undefined),
          onAnotherFirst: (piece) => (row?.orderId ? oneFirst.open(row.orderId, piece.id) : undefined),
          onFirstAnswer: firstAnswer,
          onMakeRest: (withoutYes) => (row ? makeRest(row, withoutYes) : undefined),
          onChat: () => (row?.orderId ? chat?.open({ type: 'SalesOrder', id: row.orderId, label: row.number ?? '' }) : undefined),
          onAskText: setAskText,
          onAskSales: sendAsk,
          onBuy: () => buy.open(null),
          onFirst: first,
        }}
      />
      {held ? <DoItAnywayWindow open onClose={() => setHeld(null)} warnings={held.warnings} act={{ words: held.words, run: held.go, busy }} /> : null}
      {starting ? (
        <PrintStartWindow
          open
          companyId={session.company?.id ?? ''}
          orderId={starting}
          onClose={() => {
            setStarting(null)
            void load(rowKey)
          }}
        />
      ) : null}
      {promise ? (
        <PromiseWindow
          model={promise}
          onDate={(date) => setPromise((current) => (current ? { ...current, date } : current))}
          onReason={(reason: PromiseReasonCode) => setPromise((current) => (current ? { ...current, reason } : current))}
          onSave={() => void savePromise()}
          onClose={() => setPromise(null)}
        />
      ) : null}
      <GiveTeamsWindow model={teamsWindow.model} actions={teamsWindow.actions} />
      {buy.element}
      {oneFirst.element}
    </>
  )
}

const isForbidden = (error: unknown): boolean => (error as { kind?: unknown } | null)?.kind === 'forbidden'
