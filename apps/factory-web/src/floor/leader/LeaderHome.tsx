'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { useFloor, useFloorRouter } from '../FloorApp'
import { queuedView } from '../tasks/shared/queued'
import type { TickState } from '../tasks/shared/view/TaskParts'
import { fetchTeam, type BasketTeam, type ForYouItem } from '../basket/api'
import { BasketHome } from '../basket/home/BasketHome'
import { onBasketDevice, useDepartmentPick, useSeen } from '../basket/home/home-kit'
import { basketPath } from '../basket/model'
import { BASKET_NS } from '../basket/parts'
import { problemWordsOf, refusalWordsOf } from '../basket/refusal'
import type { TaskProblem } from '../tasks/shared/task-api'
import { StepsWindowOf, type StepsTarget } from '../basket/steps/StepsWindow'
// owr-s5-14 (W-83, W-19): For you's buttons send today's call steps through the phone's queue, as the basket's own cards.
import { usePendingAnswer } from '../basket/help/ProblemCard'
import { answersCalls } from '../basket/help/model'
import { useUndoChanges } from '../basket/undo/use-undo'
import { gotItHere } from '../tasks/mywork/order-change-seen'
import { useT } from '../../lib/i18n/provider'
import { useLiveChanges } from '../../record-panels/live'
import { leaderReadsAgainOn } from '../basket/home/live'
import { readFloorChain, readPhoneChain, type FloorChain } from '../chains/api'
import { homeChainOf } from '../chains/model'
import { headDepartmentOf, phoneHead, usePhoneHead } from '../frame/phone-head'
import { handPeopleOf } from '../../lib/team-hand/model'
import { useFreeBaskets } from './free-baskets'
import { useCountsWait } from './day/counts-wait'
import { CountsWaitLines } from './day/view/CountsWaitLines'
import { GiveWindow, type GiveFrom } from './GiveWindow'
import { PersonWindow } from './person/PersonWindow'
import { namesNoWorkers } from './give'
import { keepTeam, keptTeamOf } from './kept'
import { asksOf, basketsOf, groupLate, groupsOf, groupTitleOf, handoverSeenItemOf, handoverSeenOf, holdersOf, leaderForYouOf, loadOf, namedPeopleOf, numbersOf, rowLookOf, teamOrderCountOf, type TeamFilter, MISSING_ID } from './model'
import { nameOfRow, teamToName, type ToName } from './day/to-name'
import { bringIntoView } from '../frame/into-view'
import { LeaderHomeView, type LeaderGroup, type LeaderHomeAction, type LeaderPerson } from './view/LeaderHomeView'
import { askTeamOffice, isAskOpen, nextMissing, setTeamMissing, teamCardOf, type TeamAskKind } from './team-card'
import { TeamAskWindowView } from './view/TeamAskWindowView'
// owr-s5-6 (F3): the handover WINDOW (6 topics, Voice, words) in place of the old Line view page; the note's Voice plays here.
import { HandoverWindow } from './HandoverWindow'
import { HAND_NS, handoverVoiceUrl, seeHandoverNote } from './handover'
import { DAY_NS, handFactsOf } from './day/model'
import { undoStore } from '../basket/undo/store'
import { forYouWordsOf } from '../basket/for-you'
import { HELP2_NAMESPACE } from '../basket/help/words'
import { useLeaderDay } from './day/use-leader-day'

/**
 * owb-fl6 step 3 — the team leader's home (a phone's Home for a person with floor.lead; owr-s5-4: a production station's tablet's Home too): it reads
 * `GET /production/baskets/team` (server B's fl4; again when the network comes back, after a change, after an Undo) and opens the Steps
 * window of one basket (its step button) or of an order (Change all), and Give to… from a person (Who has what). The department pick
 * stays in the top bar (help calls need its station). owb-fl-lm3a (look match, P/fsteps.js leaderHome): no scan box and no pin on a row
 * here (the phone's Scan is in the bottom bar; Do this first is on the basket's page), no old tablet links; the Team part opens the
 * chain and the handover note (the line view's note).
 * owb-fl-lm4 (P/teams.js leaderTeamCard, teamShort, teamAsk): the team card's writes — − / + on People missing today (the number it
 * shows, sent online first and kept on the phone with no network; one tap at a time) and Ask the office for help (the window of three
 * asks; one tap sends it and closes it). The ticks follow a tap kept on this phone; the team is read again once the office has it.
 * owb-fl-lm7: "✓ Seen" on a handover note marks it on this device only (For you hides it; the Team part shows the chip); a row's step
 * and Change all tell the Steps window how many baskets of the team the order has (the route window's "All baskets of the order (n)").
 * A PHONE has no line of its own: the Team part's chain is the site's first chain with a step in the phone's department.
 * owr-s5-6 (F3; P/fplus.js handCard, fhand): "Handover note" opens the handover WINDOW here (it opened the old Line view page): the note goes
 * to the team's line (one note per line and shift), so the button stands for a leader with production.dispatch.handover whose team has a
 * line. Saved, the Team part says "Saved. The next leader sees it first." a short while and reads the team again. The note's Voice chip
 * plays its voice (a short address read when tapped). Nobody's listening is stored.
 * owr-s5-14 (look/S5.md W-83, W-19; P/fplus.js fCallCards, P/fsteps.js fAskCards): For you's waiting problems and asks carry their
 * buttons for a leader who answers calls (production.calls.answer) — On my way · Solved, I take it · Answered — sent as the basket's own
 * cards send them (the queue's `andon.call.answer`, ProblemCard.tsx usePendingAnswer: one path); the team is read again after.
 * S5 N25 N27 (owner round 2026-12-17): a person of Who has what opens the person window (./person: give, take back, Start for, Done for);
 * "Give the order…" of an order opens Give to… for all its baskets. With no network the last team read on this visit stays (./kept) and
 * says when it was read: Start for and Done for work on it (the phone keeps them), giving waits.
 */

/** What this phone holds of the team card's last tap. */
type TeamTap = { readonly missing: number | null; readonly askKept: boolean; readonly busy: boolean; readonly ticks: TickState | null; readonly clientEventId: string | null; readonly said: string | null }
const NO_TAP: TeamTap = { missing: null, askKept: false, busy: false, ticks: null, clientEventId: null, said: null }

type Load = { readonly state: 'loading' | 'offline' | 'unavailable' } | { readonly state: 'ready'; readonly team: BasketTeam; readonly at: number; readonly kept?: boolean }

export function LeaderHome() {
  const store = useFloor()
  const router = useFloorRouter()
  const tb = useT(BASKET_NS)
  const { me, api, online, sessionEnded, queue, queueSnapshot } = store
  const feedback = useConfirmFeedback()
  // owr-s5-4 (R6 D8): a tablet at a production station draws this home as the phone does (the head, the tab row, its chain by department).
  const phone = onBasketDevice(me)
  const { frame, onFrame } = store.frame('tile.baskets', { showHome: !phone })
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [part, setPart] = useState<'baskets' | 'team'>('baskets')
  const [filter, setFilter] = useState<TeamFilter | null>(null)
  const [steps, setSteps] = useState<StepsTarget | null>(null)
  // S5 N25: the person whose window is open; S5 N27: the order to give.
  const [personKey, setPersonKey] = useState<string | null>(null)
  const [giveFrom, setGiveFrom] = useState<GiveFrom | null>(null)
  const [naming, setNaming] = useState<ToName | null>(null)
  const [tap, setTap] = useState<TeamTap>(NO_TAP)
  const [ask, setAsk] = useState<{ readonly open: boolean; readonly said: string | null }>({ open: false, said: null })
  // owr-s5-6 (F3): the handover window, the short line after a save (or a voice that did not play), the voice playing now.
  const [handOpen, setHandOpen] = useState(false)
  const [handSaid, setHandSaid] = useState<{ readonly words: string; readonly tone: 'success' | 'danger' } | null>(null)
  const playing = useRef<HTMLAudioElement | null>(null)
  const th = useT(HAND_NS)
  const thelp = useT(HELP2_NAMESPACE)
  const td = useT(DAY_NS)
  const [allOpen, setAllOpen] = useState(false)
  /** The head's picks when every basket was opened (frame/phone-head: it moves with each pick). */
  const [wholeTeam, setWholeTeam] = useState<number | null>(null)
  const person = me?.worker.id ?? null
  const { seen, mark } = useSeen(person)
  const undone = useUndoChanges()
  const head = usePhoneHead(person)
  const [chainRead, setChainRead] = useState<FloorChain | null>(null)
  const phoneDepartment = phone && !me?.line ? (head.look?.id ?? null) : null
  const lineId = me?.line?.id ?? null

  // owb-fl-lm7: a phone with no line — the site's chain with a step in its department (its name on the Team part). owb-fl-lm8 (look
  // row 31): the chain is read whole (a line tablet's line too), so its card shows the picture, the customer's code and the step.
  useEffect(() => {
    if (!online || (!lineId && !phone)) return
    let live = true
    if (lineId) {
      void readFloorChain(api, lineId).then((answer) => {
        if (live && answer.ok) setChainRead(answer.value)
      })
    } else {
      void readPhoneChain(api, phoneDepartment).then((answer) => {
        if (live && answer.ok) setChainRead(answer.value?.chain ?? null)
      })
    }
    return () => {
      live = false
    }
  }, [api, phone, lineId, online, phoneDepartment])

  const read = useCallback(async () => {
    // S5 N25: with no network the last team read on this visit stays (its words say when it was read).
    const last = (): Load => {
      const kept = keptTeamOf(person)
      return kept ? { state: 'ready', team: kept.team, at: kept.at, kept: true } : { state: 'offline' }
    }
    if (!navigator.onLine) return setLoad(last())
    const answer = await fetchTeam(api)
    if (answer.ok) {
      const at = Date.now()
      if (person) keepTeam(person, answer.value, at)
      return setLoad({ state: 'ready', team: answer.value, at })
    }
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    setLoad(answer.problem.kind === 'offline' ? last() : { state: 'unavailable' })
  }, [api, sessionEnded, person])

  // S5 N25: and when work kept on this phone went to the office (a Start for, a Done for with no network).
  // N27: and after a department pick in the phone's head (the For you lines of a changed design follow the session's department).
  useEffect(() => {
    if (!person) return
    void read()
  }, [read, person, online, undone, head.picks, queueSnapshot.lastSentAt])

  // owr-s5-ov-c4-web (BLOCKS.md C41): the team leader is told — quality sent a basket back, Do this first, Will be late: the lists read again.
  // owr-a-gh2 (A2): and a call raised, answered or changed, a give changed — For you holds the team's open calls.
  useLiveChanges({ onChange: (change) => (leaderReadsAgainOn(change.type) ? void read() : undefined), onReconnect: () => void read() }, Boolean(person) && online)

  // owb-fl-lm4: a tap kept on this phone — its ticks follow the queue; once the office has it the team is read again (and the
  // number it showed is the read's); refused, it says why and the card shows the read again.
  useEffect(() => {
    if (!tap.clientEventId) return
    const view = queuedView(queueSnapshot, tap.clientEventId)
    if (!view || view.ticks === tap.ticks) return
    if (view.ticks === 'recorded') {
      setTap((current) => ({ ...current, ticks: 'recorded', clientEventId: null }))
      void read().then(() => setTap((current) => (current.clientEventId === null ? { ...current, missing: null, askKept: false } : current)))
      return
    }
    if (view.ticks === 'refused') {
      // Asked already (another phone): the office has it — read again, the card says so.
      if (view.refusal?.code === 'ASK_OPEN') {
        setTap(NO_TAP)
        return void read()
      }
      // owr-s5-24 step 9 (b): the office's refusal in the floor's own words (basket/refusal.ts)
      return setTap({ ...NO_TAP, ticks: 'refused', said: view.refusal ? refusalWordsOf(view.refusal.code, tb) : tb('dock.failed') })
    }
    setTap((current) => ({ ...current, ticks: view.ticks }))
  }, [queueSnapshot, tap.clientEventId, tap.ticks, read, tb])

  // Two ticks stand a short while, then the card is quiet again.
  useEffect(() => {
    if (tap.ticks !== 'recorded') return
    const timer = window.setTimeout(() => setTap((current) => (current.ticks === 'recorded' ? { ...current, ticks: null } : current)), 4_000)
    return () => window.clearTimeout(timer)
  }, [tap.ticks])

  // owr-s5-6 (F3): the short line after a save stands a moment (P toast: 2.6 s); a voice stops when the home goes.
  useEffect(() => {
    if (!handSaid) return
    const timer = window.setTimeout(() => setHandSaid(null), 2_600)
    return () => window.clearTimeout(timer)
  }, [handSaid])
  useEffect(() => () => playing.current?.pause(), [])

  // The team read names no department: the pick shows the one this phone stands in once it is chosen here (null until then).
  const pick = useDepartmentPick(null, () => void read())
  const team = load.state === 'ready' ? load.team : null
  const leads = team ? team.team != null : null
  useEffect(() => {
    if (leads !== null && person) phoneHead.noteLeads(person, leads)
  }, [leads, person])
  // Whoever left with baskets on their name: said here, as a leader need not have an office login with a bell.
  const freeBaskets = useFreeBaskets(api, online, load.state === 'ready' && !load.kept ? load.at : null)
  const countsWait = useCountsWait(api, online, load.state === 'ready' && !load.kept ? load.at : null)
  // owr-s5-14: On my way · Solved, I take it · Answered on a For you line — the queue's `andon.call.answer`; the team is read again once
  // the office recorded it (or refused it). Fix round 21 Dec (FR-5, R3 #3): the answer stays on its line until a NEWER team read arrived.
  const { pending, answer } = usePendingAnswer(read, team)
  // N27 (the Owner, 2026-12-17): the Baskets part shows the department picked in the phone's head (its list, its four numbers, its count,
  // its empty sentence), at once and with no second read; All departments (or none picked) shows every basket of the team. The Team part
  // and For you stay the whole team: an ask or a problem never hides behind a pick.
  // Opened from the day ("All baskets (14)"): the whole team, as its number says, until a department is picked again in the head.
  const dayOpen = Boolean(team?.day) && (!allOpen || wholeTeam === head.picks)
  const department = dayOpen || head.allDepartments || !head.look ? null : head.look.id
  const groups = useMemo(() => (team ? groupsOf(team, filter, department) : []), [team, filter, department])
  const theDay = useLeaderDay({ team, readAt: load.state === 'ready' ? load.at : 0, seen, mark, onChanged: () => void read(), onGive: setGiveFrom })
  if (!me) return null

  const locale = store.floorLocale
  const holders = team ? holdersOf(team) : new Map<string, string>()
  const looks: LeaderGroup[] = groups.map((group) => ({ group, late: groupLate(group), rows: group.rows.map((row) => ({ ...rowLookOf(row, locale, holders.get(row.bundleId) ?? null), joined: true })) }))
  const people: LeaderPerson[] = team ? handPeopleOf(team, me.worker.id) : []
  // owr-s5-6 (F3): the note goes to the team's line, written with today's right for handover notes.
  const handLine = team?.team?.lineId ?? null
  // A team that has no line hands over too (a server that sends the handovers knows how).
  const canHandover = (handLine !== null || (team?.team != null && team.handovers !== undefined)) && me.permissions.includes('production.dispatch.handover')

  // owr-s5-6 (F3): the note's Voice chip plays its voice (online; a second tap stops it).
  const playVoice = async (noteId?: string | null) => {
    const note = team?.handovers?.notes.find((one) => one.id === noteId) ?? team?.handover
    if (!note?.id || !note.voice) return
    if (playing.current && !playing.current.paused) return void playing.current.pause()
    const answer = await handoverVoiceUrl(api, note.id, note.voice.fileId)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      return setHandSaid({ words: th('playFailed'), tone: 'danger' })
    }
    const audio = new Audio(answer.value)
    playing.current = audio
    void audio.play().catch(() => setHandSaid({ words: th('playFailed'), tone: 'danger' }))
  }
  const wordsOfCall = (item: ForYouItem) => forYouWordsOf(item, thelp)
  const teamCard = team?.team ? teamCardOf(team, tap) : null

  /** A refusal or a failure of a team card tap, in the floor's own words (owr-s5-24 step 9 (b): never the office's English). */
  const wordsOf = (problem: TaskProblem): string => problemWordsOf(problem, tb)

  // owb-fl-lm4: − / + — the number shown, one tap at a time (the last tap stands).
  const stepMissing = async (step: -1 | 1) => {
    if (!teamCard || tap.busy) return
    const next = nextMissing(teamCard.missing, step)
    if (next === null) return
    setTap((current) => ({ ...current, missing: next, busy: true, said: null, ticks: null, clientEventId: null }))
    const sent = await setTeamMissing(api, queue, online, next).catch(() => null)
    if (!sent) {
      feedback('error')
      return setTap((current) => ({ ...current, missing: null, busy: false, said: tb('dock.failed') }))
    }
    if (sent.kept) {
      const { clientEventId } = sent.kept
      feedback('success')
      return setTap((current) => ({ ...current, busy: false, ticks: 'saved', clientEventId }))
    }
    const answer = sent.answer
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      const said = wordsOf(answer.problem)
      return setTap((current) => ({ ...current, missing: null, busy: false, said }))
    }
    feedback('success')
    setTap((current) => ({ ...current, busy: false, ticks: 'recorded' }))
    await read()
    setTap((current) => (current.busy ? current : { ...current, missing: null }))
  }

  // owb-fl-lm4: one of the three asks — one tap sends it and closes the window.
  const sendAsk = async (kind: TeamAskKind) => {
    if (tap.busy) return
    setTap((current) => ({ ...current, busy: true, said: null, ticks: null, clientEventId: null }))
    setAsk({ open: true, said: null })
    const sent = await askTeamOffice(api, queue, online, kind).catch(() => null)
    if (!sent) {
      feedback('error')
      setTap((current) => ({ ...current, busy: false }))
      return setAsk({ open: true, said: tb('dock.failed') })
    }
    if (sent.kept) {
      const { clientEventId } = sent.kept
      feedback('success')
      setAsk({ open: false, said: null })
      return setTap((current) => ({ ...current, busy: false, askKept: true, ticks: 'saved', clientEventId }))
    }
    const answer = sent.answer
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      setTap((current) => ({ ...current, busy: false }))
      // Asked already (another tap, another phone): the office has it — the card says so.
      if (isAskOpen(answer.problem)) {
        feedback('success')
        setAsk({ open: false, said: null })
        return void read()
      }
      feedback('error')
      return setAsk({ open: true, said: wordsOf(answer.problem) })
    }
    feedback('success')
    setAsk({ open: false, said: null })
    setTap((current) => ({ ...current, busy: false, ticks: 'recorded' }))
    void read()
  }

  const onAction = (action: LeaderHomeAction) => {
    if (theDay.act(action)) return
    switch (action.type) {
      case 'allBaskets':
        setFilter(null)
        setWholeTeam(head.picks)
        return setAllOpen(true)
      case 'myDay':
        setFilter(null)
        return setAllOpen(false)
      case 'openBasket':
        return router.push(basketPath(action.code))
      case 'dayHandover':
        return canHandover ? setHandOpen(true) : undefined
      case 'share':
      case 'shareAway':
      case 'dropRefused':
      case 'answerSeen':
      case 'first':
      case 'tellLate':
      case 'giveBasket':
      case 'givePerson':
        return undefined // the day's own acts (day/use-leader-day.tsx)
      case 'part':
        return setPart(action.part)
      case 'nameCheck':
        return setNaming(team?.day?.toName.find((row) => row.bundleId === action.bundleId) ?? null)
      case 'missingOpen':
        setPart('team')
        // The keyboard goes along; what is read aloud is the line with the number and its − and +.
        return bringIntoView(MISSING_ID, true)
      case 'filter':
        return setFilter(action.filter)
      case 'open':
        if (action.item) mark(action.item)
        return router.push(basketPath(action.code))
      case 'step':
        return setSteps({ kind: 'code', code: action.code, orderBaskets: team ? teamOrderCountOf(team, { code: action.code }) : null })
      case 'changeAll': {
        const group = groups.find((one) => one.key === action.key)
        // owr-s5-17 (look row W-94 (4)): the window's head shows the order's picture and name, as the group's head reads them.
        return group ? setSteps({ kind: 'order', salesOrderId: group.order.salesOrderId, label: group.order.customerCode, number: group.order.number ?? null, subject: group.order.subject ?? null, picture: group.order.picture, codes: group.order.baskets.map((row) => row.code) }) : undefined
      }
      case 'seen':
        mark(action.item)
        // Its writer learns that it was read (never by whom); with no network it goes later.
        if (action.item.kind === 'HANDOVER' && action.item.noteId && team?.handovers) void seeHandoverNote(api, queue, online, action.item.noteId, action.item.noteVersion).catch(() => undefined)
        return
      case 'handoverSeen': {
        const item = team ? handoverSeenItemOf(team) : null
        return item ? mark(item) : undefined
      }
      case 'giveOrder': {
        const order = groups.find((one) => one.key === action.key)?.order
        return order?.salesOrderId ? setGiveFrom({ kind: 'order', salesOrderId: order.salesOrderId, label: groupTitleOf(order) || order.customerCode }) : undefined
      }
      case 'person':
        return setPersonKey(action.key)
      case 'chain':
        return router.push('/floor/chains')
      case 'handover':
        return canHandover ? setHandOpen(true) : undefined
      case 'playVoice':
        return void playVoice(action.noteId)
      case 'retry':
        setLoad({ state: 'loading' })
        return void read()
      case 'missing':
        return void stepMissing(action.step)
      case 'askOpen':
        return setAsk({ open: true, said: null })
      case 'answer':
        return action.item.call && answersCalls(me.permissions) ? void answer(action.item.call.callId, action.step) : undefined
      default:
        return pick.act(action)
    }
  }

  // They lead no team (yet): the baskets of their department, as anybody who works there. Where one person does it all, that is everybody.
  // A new count of a basket still waits for their yes: it is theirs to answer with or without a team.
  if (leads === false) return <BasketHome waiting={<CountsWaitLines rows={countsWait} onOpen={(code) => router.push(basketPath(code))} />} />

  return (
    <>
      <LeaderHomeView
        model={{
          frame,
          pick: pick.model,
          part,
          state: load.state,
          team,
          numbers: team ? numbersOf(team, department) : null,
          filter,
          // owr-s5-19 step 12 (W-82 (1)): a changed design got on this device leaves For you.
          // A call that stands first on the page (floor/calls) is not said again here.
          forYou: team ? leaderForYouOf(team, seen, gotItHere()).filter((item) => !item.call || !store.calledIds.has(item.call.callId)) : [],
          freeBaskets,
          countsWait,
          groups: looks,
          total: team ? basketsOf(team, department) : 0,
          // N27: the department picked (its name in the empty sentence); null: All departments.
          department: department ? (headDepartmentOf(head, locale)?.name ?? null) : null,
          readAt: load.state === 'ready' ? load.at : 0,
          people,
          noNames: team ? namesNoWorkers(team) : false,
          load: team ? { ...loadOf(team), people: namedPeopleOf(team) } : { orders: 0, baskets: 0 },
          keptAt: load.state === 'ready' && load.kept ? load.at : null,
          more: team?.more ?? false,
          asks: team ? asksOf(team) : 0,
          chain: chainRead?.line.name ?? me.line?.name ?? null,
          chainCard: chainRead ? homeChainOf(chainRead, head.look?.id ?? null) : null,
          canHandover,
          handoverSaid: handSaid,
          voiceHeld: online ? null : tb('dock.needsNetwork'),
          handoverSeen: team ? handoverSeenOf(team, seen) : false,
          locale,
          teamCard,
          answers: answersCalls(me.permissions),
          pending: pending ? { callId: pending.callId, ticks: pending.ticks } : null,
          dayPart: theDay.model(canHandover),
          allOpen,
        }}
        onFrame={onFrame}
        onAction={onAction}
      />
      {steps ? <StepsWindowOf open onClose={() => setSteps(null)} target={steps} leader onChanged={() => void read()} /> : null}
      {personKey && team && load.state === 'ready' ? <PersonWindow key={personKey} personKey={personKey} team={team} readAt={load.at} onClose={() => setPersonKey(null)} onChanged={() => void read()} onPassOn={theDay.passOn(personKey, () => setPersonKey(null))} /> : null}
      {theDay.windows}
      {naming && team ? <GiveWindow open naming={{ operationId: naming.operationId, title: td(naming.kind === 'PACK' ? 'toName.window_pack' : 'toName.window', { code: nameOfRow(naming) }), question: td(naming.kind === 'PACK' ? 'toName.who_pack' : 'toName.who'), called: naming.uncut ? naming.code : undefined }} onClose={() => setNaming(null)} from={{ kind: 'basket', bundleId: naming.bundleId, code: naming.code }} team={teamToName(team, naming)} onChanged={() => void read()} /> : null}
      {giveFrom ? <GiveWindow open onClose={() => setGiveFrom(null)} from={giveFrom} team={team} onChanged={() => void read()} /> : null}
      {canHandover ? (
        <HandoverWindow
          open={handOpen}
          lineId={handLine}
          facts={team?.day ? handFactsOf(team, load.state === 'ready' ? load.at : 0, wordsOfCall) : null}
          saved={team?.handovers?.mine ?? null}
          onClose={() => setHandOpen(false)}
          onSaved={(words, note) => {
            setHandOpen(false)
            // The bar at the foot says it, with its Undo. A note that stood already was changed: an Undo would take all of it back, so only the line says it.
            if (note && team?.day && !team.handovers?.mine) undoStore.put(me.worker.id, { kind: 'told', what: 'handover', code: null, toldId: 'noteId' in note ? note.noteId : null, ...('kept' in note ? { kept: note.kept } : {}) })
            else setHandSaid({ words, tone: 'success' })
            void read()
          }}
        />
      ) : null}
      {teamCard ? (
        <TeamAskWindowView
          model={{ open: ask.open, busy: tap.busy, said: ask.said }}
          onAction={(action) => (action.type === 'close' ? (tap.busy ? undefined : setAsk({ open: false, said: null })) : void sendAsk(action.kind))}
        />
      ) : null}
    </>
  )
}
