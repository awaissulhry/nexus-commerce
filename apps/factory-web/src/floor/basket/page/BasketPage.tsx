'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { labelReasonWords } from '@nexus/factory-domain/quality/release/basket'
import { speechLang } from '@nexus/factory-domain/auth/floor/literacy'
import { OVERRIDE_REASONS } from '@nexus/factory-domain/production/guards/rules'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { newIdempotencyKey } from '../../../lib/api/client'
import type { Department } from '../../../lib/department/model'
import { useDepartments } from '../../../lib/department/use-departments'
import { useT } from '../../../lib/i18n/provider'
import { useFloor, useFloorRouter } from '../../FloorApp'
import { modeOf } from '../../model'
import { basketOpenFor } from '../../scan/basket-open'
import { readScan } from '../../scan/scan-model'
import { CutFrom, CutStop, useCutFrom } from '../cut-from/CutFrom'
import { recordDeptOf } from '../../me/record'
import { gateOf, gotItHere, markGotIt } from '../../tasks/mywork/order-change-seen'
import { useOrderChangeGate } from '../../tasks/mywork/use-order-change-gate'
import { TASK_ROUTES } from '../../tasks/routes'
import { timingOrKeep } from '../../tasks/scans/api'
import { useWedgeScans } from '../../tasks/scans/wedge'
import { queuedView } from '../../tasks/shared/queued'
import type { TaskProblem } from '../../tasks/shared/task-api'
import { fetchBasket, moveBaskets, passAndRelease, pickDepartment, reportDone, tickNoPhoto, tickQuality, ticksOf, uploadQualityPhoto, type BasketRead, type QualityStep } from '../api'
// owr-a-ns5 (no-stops S5): "No photo possible" — the reason, then the person's own PIN (../no-photo.ts).
import { noPhotoNext, noPhotoOpened, noPhotoOverride, noPhotoPinProblem, noPhotoStepsOf, noPhotoWarnings, type NoPhotoHeld } from '../no-photo'
import { floorStepUp } from '../../tasks/shared/step-up'
import { HELP_READY } from '../help'
// The final check on this page: its points, the press and its PIN, "Not good" with one word.
import { faultOfNote, stepInWords } from '@nexus/factory-domain/quality/final/tiles'
import { followed } from '../../queue/online-first'
import { checkedOnItsPage, marksOf, notReleasedWords, openTiles, signAfter, signOpened, stillWaits, takenOff, ticked, waitingCheckOf, waitsAheadOf, type SignHeld, withoutItsLabel, passesHere } from '../check/model'
import { answerLost, asTheLostOne, askUntilAnswered, nobodySignsNow, type LostSign } from '../check/lost-sign'
import { phoneJobsOf } from '../home/home-kit'
import { BASKET_HOME, basketNameOf, deptOf, dockOf, elsewhereOf, garmentsHere, putFlash, qualityOf, startRouteOf, stepBarOf, stepDone, viewOf, type BasketView, type DoneFlash, mendersOf } from '../model'
import { BASKET_NS } from '../parts'
import { countsOf } from '../counts/model'
import { GoodNow } from '../counts/GoodNow'
import { NotAllGood } from '../counts/NotAllGood'
import { openPieceCallOf, tellPiece, tellWords } from '../counts/tell'
import { ToldLine } from '../help/view/ToldLine'
import { takeStart } from '../start-next'
// owr-s5-14 (W-82): the changed design's words without the note's prefix.
import { designWordsOf } from '../for-you'
import { recordsNothing } from '../../rights-now'
import { STEPS_READY } from '../steps'
import type { DockAction } from '../dock/BasketDock'
import { qcFirstWords, qcNeedsOf, type QcAction } from '../dock/QcCard'
import { WithoutFibresFloor } from '../../without-fibres/WithoutFibresFloor'
import { LabelsOwedFloor } from '../../labels-owed/LabelsOwedFloor'
import { BasketPageView, type BasketPageAction } from './view/BasketPageView'
import { keepBasket, keptBasket, worked } from './kept'
import { readOrder } from './read-order'
import { undoStore } from '../undo/store'
import { doneEntryOf } from '../undo/done'
// owr-s5-6 (F2): "Help: take it" on another team's basket.
import { helpTakeBasket, helpTeamToday, stopHelpingTeam, takeNeedsReason } from '../help-take'
import { useUndoChanges } from '../undo/use-undo'
// owr-s5-15: the locked basket's ONE-tap "Ask the team leader" (today's raise), and the read again when the team leader answers.
import { callIsOpen, releaseWaits, useRenew } from './renew'
import { scanHere } from './scan-here'
import { waitsToGo } from './sent-on'
import { accessOutcomeOf, lockFootOf } from '../access'
import { raiseCall, raisePayload } from '../help/api'
import { pickOutcome, raiseOutcome } from '../help/model'
// owr-s5-41: a team leader's take over refused says the floor's words for a leader.
import { problemWordsOf, refusalWordsOf, stayWordsOf, takeOverProblemOf } from '../refusal'
// owr-s5-ov-c2a (C35): a refused Done or Start a team leader may override — the tablet's pop-up and its model, the phone's camera.
import { zxingCamera } from '../../camera'
import { overrideAfter, overrideOpened, overrideProblemOf, overrideSignOf } from '../../tasks/scans/override'
import type { OverrideModel } from '../../tasks/scans/view/OverrideDialog'
import { HELD_KINDS, heldActOf, sendHeldAct, type HeldAct } from '../override'
import type { DoneWay } from '../undo/done'
// owr-s5-pr2a (C12, C13, C19, C20, C22): BASE's floor "Do it anyway" window over the page — the pass of a hold, a take over, a switch.
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
// owr-a-gh-walk2-floor (S5's walk 2, E32): and a step of another kind of work than the station's — the window, its reason as kindReason.
import { otherKindAnywayOf, passAnywayOf, passedOf, passOpenerOf, sendBasketAnyway, timingAnywayOf, type OtherKindAnyway, type PageAnyway } from '../anyway'
import { kindReasonOf } from '../../tasks/shared/anyway'
// owr-a-gh-walk2-floor (E33): a department picked in the head reads the basket again.
import { helpDoor } from '../../frame/help-door'
import { phoneHead, usePhoneHead, workingPersonOf } from '../../frame/phone-head'
import { watchTopWindow } from '../../frame/calls-over'
import type { Translate } from '../../../lib/i18n/messages'
import { scrollWay } from '../../../lib/less-motion/scroll-way'

/**
 * owb-fl5 steps 2–4 — the basket page's container (`/floor/basket/<code>`). It reads `GET /production/baskets/:code` (with `via=scan`
 * when a scan opened it: the code Home's router handed over), and sends each tap of the dock:
 *   Start · Pause            today's `POST /production/terminal/*` (a paused basket's Start resumes it), online first, kept on the
 *                            phone when the network is gone
 *   Done · Passed · Packed   today's REPORT of the whole basket as good (`POST /production/scans`, online first, kept on the phone);
 *                            `moved` in the answer = a second Done that wrote a forward move ("Moved on to 5 Quality"); then home,
 *                            where owr-s5-10's Undo bar at the foot offers the Done back (the scans' own undo of the report;
 *                            owr-s5-11: a second Done's move, by the group the answer names, is taken back as a move)
 *                            owb-fl-lm6: Passed before the check is complete says what is left, for a moment, and does nothing else
 *                            video PR-4: the basket's ticks kept on the phone reach the office first (reportDone; offline: queued behind)
 *   I saw the new design     today's order-change gate's own mark (this device only, never sent)
 *   Take it here             fl2's TAKEN_HERE move (online; logged with the warning)
 *   Not good: send back      fl2's BACK move, reason Work again (online first); fix round 21 Dec (FR-5, R3 #1): the basket's ticks kept on
 *                            the phone reach the office first, as Passed (moveBaskets `after`; offline: queued behind them)
 *   a quality tick           today's checklist tick (kept on the phone first); a quality photo: the QC photo route (online)
 *   No photo possible        owr-a-ns5 (no-stops S5; ../no-photo.ts): the team leader's (can.noPhoto) tick of a photo step with a reason
 *                            (FloorDoItAnyway), then their own PIN (403 stepUp → POST /floor/step-up → the same tick), online only
 *   Operation                owr-s5-4 (R6 D8): a production station's tablet opens its Operation screen with this basket's code
 *   Ask the team leader      owr-s5-15 (P/floor.js:53): on a locked basket ONE tap sends the ask "Let me work on this basket" (today's
 *                            POST /production/calls/station with the site's ASK_ACCESS type and the basket, online first, kept on the
 *                            phone with no network); the yellow "Asked" chip stands in its place, and the page reads again when the
 *                            floor's live stream says a call was answered or a give changed (the team leader's Answered gives it)
 *   Override (team leader)   owr-s5-ov-c2a (BLOCKS.md C35): a Done or a Start refused by what a team leader may override (../override.ts)
 *                            keeps the act as it was sent (its body, its client id); the dock's ONE button opens the tablet's override
 *                            pop-up; the team leader's reason, badge (or name) and PIN send that act again (online: the office checks
 *                            the PIN, which goes in the request's body and nowhere else); then it ends as the act does — a Start reads
 *                            the basket again, a Done puts its Undo on the home's bar and goes home. A hard stop offers nothing.
 *   Do it anyway…            owr-s5-pr2a (BLOCKS.md C12, C13, C19, C20, C22; ../anyway.ts): a Start or Resume the API stopped with the
 *                            override kit's warnings (another team's basket, running work, another basket of yours runs) opens BASE's
 *                            FloorDoItAnyway; its reason sends the SAME act again (body, client id) with `override`, then the basket reads
 *                            again. "Work on this basket anyway…" / "Run on, first piece pending…" (the read's `passes.may`) opens it for
 *                            the pass of the hold (`POST …/pass`), then the basket reads again: the worker starts it on their own name.
 *                            Online only; the window closes first, then the page moves on (BASE owr-b-66).
 *                            owr-a-gh-walk2-floor (S5's walk 2, E32): a Start or Done of a step that is other work than the station's
 *                            (OTHER_KIND) opens the same window in the floor's words; its reason sends the act again as the API's
 *                            `kindReason` (kept on the scan and its audit row), and the Done of that step on this page carries it too.
 *   a department pick        owr-a-gh-walk2-floor (E33): a department picked in the head (on this page or any) reads the basket again —
 *                            "in another department" and the dock are the server's answer for the department in force.
 * The worker's name never appears; the customer is its CODE.
 */

/**
 * The final check on this page (../check): a tile with points opens them first, the tick carries them; a tick comes off again until the
 * basket is passed. "Passed and release" is ONE act under one client id: the ticks kept on the phone reach the office first, then the
 * press goes (online only, a signature never waits on a phone), the API asks the PIN and the same press goes again. Released: home, with
 * its Undo on the bar. Something missing: the check is kept, and the page says what is missing and who adds it. A second person's
 * "Release" is the same act on a basket that is checked. "Not good" sends the basket back with one word.
 */

/** How long the dock's short message stands (P/ui.js toast). */
const SAID_MS = 2600

type Load = { readonly state: 'loading' | 'offline' | 'unavailable' } | { readonly state: 'refused'; readonly say: (t: Translate) => string } | { readonly state: 'ready'; readonly read: BasketRead; readonly at: number; /** As read before the network went (./kept.ts). */ readonly kept?: boolean }

/** The step a timing action and a report name: the one it is at. */
const hereOperationOf = (view: BasketView): string | null => view.route.steps.find((step) => step.state === 'HERE')?.operationId ?? view.place.operationId

/**
 * Why the baskets of an order go without a garment label, as this person said it for one of them: the next one shows the same words (they
 * can change them), so that ten baskets of one order do not ask ten times. This visit only, never written on the device.
 */
const labelReasons = new Map<string, string>()

export function BasketPage({ code }: { readonly code: string }) {
  const store = useFloor()
  const router = useFloorRouter()
  const feedback = useConfirmFeedback()
  const tc = useT('floor-counts')
  const tb = useT(BASKET_NS)
  // owb-fl7: department names in the floor's own language (Urdu names where the server has them).
  const { me, api, online, floorLocale: locale, queue, sessionEnded, queueSnapshot } = store
  const { frame, onFrame } = store.frame('tile.baskets', { showHome: true })
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [scanned, setScanned] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [stepsRead, setSteps] = useState<readonly QualityStep[]>([])
  // A tile's fixed word in the language of the page now, not of the first read.
  const steps = useMemo(() => stepsRead.map((step) => ({ ...step, words: stepInWords(step, locale) })), [stepsRead, locale])
  const [stepsOpen, setStepsOpen] = useState(false)
  const [askOpen, setAskOpen] = useState(false)
  /** "Not all good": the counts' window. */
  const [countsOpen, setCountsOpen] = useState(false)
  // owr-s5-15: this page sent the locked basket's ask (until the next read says it).
  const [accessAsked, setAccessAsked] = useState(false)
  /** The basket this phone sent on with no network: its Done or its move waits on the phone, and the start page may not open yet. */
  const [sentOn, setSentOn] = useState<string | null>(null)
  // owr-s5-19 step 11 (look row W-21 (2); P/app.js:220 fask): when the locked basket's one-tap ask went — the short floating line.
  const [accessAskedAt, setAccessAskedAt] = useState<number | null>(null)
  // owr-s5-17 (look row W-82 (3)): the design window over this page (the instructions screen as the floor's window).
  const [designOpen, setDesignOpen] = useState(false)
  /** The basket whose label prints without the fibres since a moment ago: the page says when it prints. */
  const [fibresSaid, setFibresSaid] = useState<string | null>(null)
  const [photo, setPhoto] = useState<{ readonly code: string; readonly words: string } | null>(null)
  // owr-s5-ov-c1 (C47): the Help: take it window, open when the take answered that a skill warning needs the worker's reason.
  const [takeAnyway, setTakeAnyway] = useState(false)
  // owr-s5-ov-c2a (C35): the refused act a team leader may override (as it was sent), and the override pop-up over the page.
  const [held, setHeld] = useState<HeldAct | null>(null)
  const [override, setOverride] = useState<OverrideModel | null>(null)
  // owr-s5-pr2a: the act the "Do it anyway" window holds (as it was sent), and its send under way.
  const [anyway, setAnyway] = useState<PageAnyway | null>(null)
  const [anywayBusy, setAnywayBusy] = useState(false)
  // owr-a-gh-walk2-floor (E32): the reason given here for a step of another kind of work (the window's), for that step's Start and Done.
  const kindReason = useRef<{ readonly operationId: string; readonly reason: string } | null>(null)
  // owr-a-ns5: the "No photo possible" the page holds (the step, the tick's body under one client id, the reason, the PIN step).
  const [noPhoto, setNoPhoto] = useState<NoPhotoHeld | null>(null)
  // The final check: the tile whose points stand open, "Not good" (its words, or the photo first), the press and its PIN.
  const [pointsCode, setPointsCode] = useState<string | null>(null)
  const [notGood, setNotGood] = useState<'words' | 'photo' | null>(null)
  const [sign, setSign] = useState<SignHeld | null>(null)
  /** The press whose answer was lost (../check/lost-sign.ts). */
  const lostSign = useRef<LostSign | null>(null)
  const onPage = useRef(true)
  useEffect(() => {
    onPage.current = true
    return () => void (onPage.current = false)
  }, [])
  const [justPassed, setJustPassed] = useState(false)
  const [labelSaid, setLabelSaid] = useState<string | null>(null)
  const [labelOpen, setLabelOpen] = useState(false)
  const [gotIt, setGotIt] = useState<readonly string[]>(() => gotItHere())
  // owb-fl-lm6 row 8: the dock's short message (P's floor toast, 2.6 s).
  const [qcSaid, setQcSaid] = useState<string | null>(null)
  const qcSaidTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (qcSaidTimer.current) clearTimeout(qcSaidTimer.current)
  }, [])
  const taken = useRef(false)
  // owr-s5-39 step 3: the departments in the floor's own language (Urdu: their nameI18n.ur), as its step bar
  const { departments } = useDepartments(api, { locale })
  const undone = useUndoChanges()

  // Fix round 21 Dec (FR-5, R3 F3): only the latest read may write (an older answer that lands late is dropped: ./read-order.ts).
  const reads = useRef(readOrder())
  const latestItems = useRef(queueSnapshot.items)
  latestItems.current = queueSnapshot.items
  const read = useCallback(
    async (asScan: boolean, quiet = false) => {
      const turn = reads.current.begin(quiet)
      const person = me?.worker.id ?? null
      const noNetwork = () => {
        const was = keptBasket(person, code, latestItems.current)
        if (!was) return setLoad({ state: 'offline' })
        setSteps(was.read.quality?.steps ?? [])
        setLoad({ state: 'ready', read: was.read, at: was.at, kept: true })
      }
      if (!navigator.onLine) return quiet ? undefined : noNetwork()
      const answer = await fetchBasket(api, code, asScan)
      if (quiet && !answer.ok && (answer.problem.kind === 'offline' || answer.problem.kind === 'unavailable' || answer.problem.kind === 'rateLimited')) return
      if (!turn.latest()) return
      if (answer.ok) {
        // owr-s5-24 step 9 (b): every refusal in the floor's own words (../refusal.ts), never the office's English or a card code.
        // owr-a-gh-floor-words-2 (the Urdu walk W6): the words are said when drawn, in the language then — never fixed at the first read,
        // which can answer before the person's language is known (an Urdu worker read the Italian "Nessun cesto…").
        const refusal = answer.value.refusal
        if (refusal) return setLoad({ state: 'refused', say: (t) => refusalWordsOf(refusal.code, t) })
        setSteps(answer.value.quality?.steps ?? [])
        if (person) keepBasket(person, code, answer.value, Date.now())
        // owr-s5-15: the read says whether the ask waits (`access.asked`) from here on.
        setAccessAsked(false)
        return setLoad({ state: 'ready', read: answer.value, at: Date.now() })
      }
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      const problem = answer.problem
      if (problem.kind === 'notFound') return setLoad({ state: 'refused', say: (t) => t('page.notFound') })
      if (problem.kind === 'refused') return setLoad({ state: 'refused', say: (t) => problemWordsOf(problem, t) })
      if (answer.problem.kind === 'offline') return noNetwork()
      setLoad({ state: 'unavailable' })
    },
    [api, code, me?.worker.id, sessionEnded],
  )

  // The code a scan handed over (Home's router) says "the basket is in front of me": read once, as a scan.
  useEffect(() => {
    if (taken.current) return
    taken.current = true
    const asScan = store.takeScan() === code
    setScanned(asScan)
    void read(asScan)
  }, [store, code, read])

  // Back online: read what could not be read, and what stands here as it was before; what waits on the phone goes first, or the office would answer without it.
  const stale = load.state === 'offline' || (load.state === 'ready' && load.kept === true)
  useEffect(() => {
    if (!online || !stale) return
    let here = true
    void followed(queue, () => true)
      .catch(() => false)
      .then(() => (here ? read(scanned, load.state === 'ready') : undefined))
    return () => {
      here = false
    }
  }, [online, stale, read, scanned, queue])

  // owb-fl6: an Undo went through (the bar at the foot): read again.
  const undoneSeen = useRef(undone)
  useEffect(() => {
    if (undoneSeen.current === undone) return
    undoneSeen.current = undone
    setSentOn(null)
    void read(scanned)
  }, [undone, read, scanned])

  // owr-a-gh-walk2-floor (S5's walk 2, E33: after "Reparto: Controllo qualità" the page still said "This basket is in another department"
  // until a reload): a department picked in the head — this page's pill or any page's — is where the basket stands for this device now
  // (the read's `here`, the dock): the basket is read again on each pick, as the basket home reads its lists (frame/phone-head `picks`).
  const head = usePhoneHead(workingPersonOf(me))
  const picksSeen = useRef(head.picks)
  useEffect(() => {
    if (picksSeen.current === head.picks) return
    picksSeen.current = head.picks
    void read(scanned)
  }, [head.picks, read, scanned])

  const view = load.state === 'ready' ? viewOf(load.read) : null
  const gate = useOrderChangeGate({ api, online, workOrderIds: view ? [view.basket.workOrderId] : [], enabled: view !== null })
  // The page renews itself (./renew.ts): a call answered, an answer, a give (a locked basket opens: owr-s5-15), when the phone wakes, every 30 s
  // while a call is open; another design of its work too (its picture, "New design": the floor never works from an old one). Quiet: a read that fails leaves the page as it is; ticks kept on the phone go first, so none is drawn away.
  const renew = async () => {
    if (!navigator.onLine || !(await followed(queue, ticksOf(code)).catch(() => false))) return
    await read(scanned, true)
  }
  const handsFull = busy || anywayBusy || labelOpen || countsOpen || [sign, override, anyway, noPhoto, takeAnyway || null, photo, notGood, pointsCode].some((open) => open !== null)
  useRenew({
    enabled: Boolean(me) && online && load.state !== 'loading',
    basket: view ? { id: view.basket.id, workOrderId: view.basket.workOrderId } : null,
    waits: load.state === 'ready' && (callIsOpen(load.read.flags) || lockFootOf(load.read, accessAsked) === 'asked' || releaseWaits(load.read.check)),
    held: handsFull,
    read: () => void renew(),
  })
  // A scanner at the station: this basket again reads it again, another one opens its page, and what is no basket is looked up as on Home.
  useWedgeScans(
    (raw) => {
      if (!me) return
      void basketOpenFor(api, me.device.mode, readScan(raw, me.scanTag), modeOf(me.device.station, me.device.mode)).then((found) => {
        const next = scanHere(found, code)
        if (next.kind === 'lookUp') return store.openScan(raw)
        if (next.kind === 'open') return store.openWith(next.page, next.code)
        setScanned(true)
        return void read(true)
      })
    },
    Boolean(me) && me?.notice.blocksScans === false && load.state !== 'loading' && !handsFull && !stepsOpen && !askOpen && !designOpen,
  )
  // The network is back: what waited on the phone goes first, then the start page that the same press asked for. An open window (the red Help, a call, a
  // question) is never taken away from under a hand: the page waits until none is open.
  const goHomeNow = useRef<() => void>(() => undefined)
  useEffect(() => {
    if (!online || sentOn === null) return
    let here = true
    let still: (() => void) | null = null
    void followed(queue, () => true)
      .catch(() => false)
      .then(() => {
        if (!here) return
        still = watchTopWindow(document, (top) => {
          if (top !== null || !here) return
          here = false
          goHomeNow.current()
        })
      })
    return () => {
      here = false
      still?.()
    }
  }, [online, sentOn, queue])
  // Who comes back to a basket whose Done still waits on this phone reads that; once the office has it, the page reads what became of it.
  const waits = view !== null && waitsToGo(queueSnapshot.items, { id: view.basket.id, code: view.basket.code, operationId: hereOperationOf(view) })
  const waited = useRef(waits)
  useEffect(() => {
    if (waited.current === waits) return
    waited.current = waits
    if (!waits && sentOn === null) void read(scanned, true)
  }, [waits, sentOn, read, scanned])
  // The red Help of the head opens "What is wrong?" with this basket known; with no basket open (locked, not found) the page Help opens.
  const helpHere = HELP_READY && view !== null
  useEffect(() => (helpHere ? helpDoor.stand(() => setAskOpen(true), { above: true }) : undefined), [helpHere])
  // "Start" pressed on the home's first card: this page starts it once, by its own Start (../start-next.ts).
  const startNow = useRef<(() => void) | null>(null)
  const readyCode = view?.basket.code ?? null
  useEffect(() => {
    if (readyCode !== null && takeStart(readyCode)) startNow.current?.()
  }, [readyCode])
  // Before the first cut: what it is cut from, where that lies, and what of it must not be cut.
  const cutFrom = useCutFrom(api, view !== null && !elsewhereOf(view) && stepBarOf(view, locale).now?.dept?.no === 2 ? view.basket.id : null, load.state === 'ready' ? load.at : 0)
  if (!me) return null

  const leader = me.permissions.includes('floor.lead')
  // owr-s5-4 (R6 D8): a tablet at a production station — its Operation screen (station timing, crews) one tap away in the dock. A phone
  // never has the Operation tile, so never the button.
  const operation = phoneJobsOf(me).includes('operation')
  const note = view ? (gate.notes[view.basket.workOrderId] ?? null) : null
  const pendingNote = gateOf([note], gotIt)
  const labelKey = view ? `${me.worker.id}:${view.basket.workOrderId}` : ''
  const labelReason = view ? (labelSaid ?? labelReasons.get(labelKey) ?? null) : null
  const tiles = view ? withoutItsLabel(steps, view.check, labelReason) : steps
  const quality = view ? qualityOf(view.quality, tiles) : null
  const dock = view && (waits || sentOn === view.basket.id) ? ({ kind: 'kept', name: basketNameOf(view.basket.code) } as const) : view ? dockOf({ view, scanned, leader, all: head.allDepartments && leader, designPending: pendingNote !== null, stepsReady: STEPS_READY, quality, labelReason }) : ({ kind: 'none' } as const)
  const nextDept = view ? deptOf(view.next.department, locale) : null
  const hereDept = view && view.here.departmentId ? (departments.find((dept) => dept.id === view.here.departmentId) ?? null) : null
  const back = dock.kind === 'working' ? dock.back : null
  const menders = back && view ? mendersOf(view, locale) : []

  // owr-s5-24 step 9 (b) (look W-93: "You reported bundle BN-… already at Op 10 at 21:16."): the dock says a refusal in the floor's words.
  const said = (found: TaskProblem): string => problemWordsOf(found, tb)

  /** One action at a time; a refusal is said in the dock, a session that ended goes to sign-in. */
  const act = async (run: () => Promise<TaskProblem | null>) => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    setHeld(null)
    try {
      const found = await run()
      if (found?.kind === 'signedOut') return void sessionEnded()
      if (found) {
        feedback('error')
        setProblem(said(found))
      }
    } catch {
      feedback('error')
      setProblem(tb('dock.failed'))
    } finally {
      setBusy(false)
    }
  }

  const goHome = () => router.replace(BASKET_HOME)
  goHomeNow.current = goHome

  /** owr-a-gh-walk2-floor (E32): the reason kept for this step goes with its Start and its Done (the API's kindReason); none else. */
  const kindReasonFor = (operationId: string, act: 'start' | 'resume' | 'pause' | 'report'): { readonly kindReason?: string } =>
    (act === 'start' || act === 'report') && kindReason.current?.operationId === operationId ? { kindReason: kindReason.current.reason } : {}

  /** `then`: what the same press does once the work runs (the first point at Quality); not when the Start was refused, or asks first. */
  const timing = (route: 'start' | 'resume' | 'pause', then?: () => void) =>
    act(async () => {
      const operationId = view ? hereOperationOf(view) : null
      if (!view || !operationId) return { kind: 'unavailable' }
      // owr-s5-26 step 12 (look F6 (3); P/core.js:572 start() logs the department as the line's word): a Start / resume keeps, for My
      // record on this device, the department the page shows the basket at (a pause is "Paused", P: no department)
      const note = route === 'pause' ? undefined : { atDept: recordDeptOf(stepBarOf(view, locale).now?.dept ?? null) }
      // owr-s5-41: a Start on another worker's paused basket is the team leader's take over (the dock offers it only then: can.takeOver).
      const takeOver = route === 'start' && view.work.state === 'PAUSED' && !view.work.mine
      // owr-s5-ov-c2a (C35): the body and the client id made here — a Start held by a skill keeps them for the team leader's override.
      const body = { code: view.basket.code, workOrderOperationId: operationId, ...kindReasonFor(operationId, route) }
      const clientScanId = newIdempotencyKey()
      const sent = await timingOrKeep(api, queue, online, route, body, note, clientScanId)
      if (sent.kept) {
        feedback('success')
        setLoad((now) => (now.state === 'ready' && now.read.work ? { ...now, read: worked(now.read, route === 'pause' ? 'PAUSED' : 'WORKING') } : now))
        then?.()
        return null
      }
      if (!sent.answer.ok && route === 'start') setHeld(heldActOf('start', { clientScanId, body, note }, sent.answer.problem))
      // owr-a-gh-walk2-floor (E32): a step of another kind of work than the station's — the window; its reason sends the Start again.
      const kindAct = !sent.answer.ok && route === 'start' ? otherKindAnywayOf(sent.answer.problem, 'start', tb) : null
      if (kindAct) {
        feedback('warning')
        setAnyway(kindAct)
        return null
      }
      // owr-s5-pr2a (C20, C22): the kit's warnings in the floor's words open the window over the page (the same act kept: body, client id).
      const anywayAct = !sent.answer.ok ? timingAnywayOf(sent.answer.problem, { route, body, clientScanId, note }, tb) : null
      if (anywayAct) {
        feedback('warning')
        setAnyway(anywayAct)
        return null
      }
      if (!sent.answer.ok) return takeOver ? takeOverProblemOf(sent.answer.problem, tb) : sent.answer.problem
      feedback('success')
      await read(scanned)
      then?.()
      return null
    })

  /** What the Undo bar names of a Done (where it was → the next, or Ready to ship; the basket's picture) — a Done, or one signed. */
  const doneWayOf = (view: BasketView, fromDept: Department | null): DoneWay => ({
    bundleId: view.basket.id,
    code: view.basket.code,
    from: fromDept,
    to: nextDept,
    toReady: nextDept === null,
    ...(view.basket.repair ? { repair: true } : {}),
    pic: load.state === 'ready' ? { id: view.basket.id, label: view.basket.words.label, picture: load.read.picture, at: load.at } : null,
  })

  /** When the team leader was told here that nothing is good. */
  const [toldAt, setToldAt] = useState<number | null>(null)
  /** The call that is only kept on this phone: said as such until the office has it. */
  const [untold, setUntold] = useState<string | null>(null)
  /** "Is it good now?" while the call that said "a piece is bad" is open; the call it was answered for, so it is asked once. */
  const [askGoodNow, setAskGoodNow] = useState(false)
  const [goodNow, setGoodNow] = useState<string | null>(null)
  const openPieceCall = openPieceCallOf(view?.flags?.problem ?? null, untold)
  /** Done: every garment here is good; or with the counts of "Not all good". */
  const done = (counts?: ReturnType<typeof countsOf>) => {
    // Something was said to be wrong with this basket and that call is still open: asked once, then the Done goes as always.
    if (counts === undefined && openPieceCall !== null && goodNow !== openPieceCall) return setAskGoodNow(true)
    setAskGoodNow(false)
    return sendDone(counts)
  }
  const sendDone = (counts?: ReturnType<typeof countsOf>) =>
    act(async () => {
      const operationId = view ? hereOperationOf(view) : null
      if (!view || !operationId) return { kind: 'unavailable' }
      // owr-s5-26 step 2 (look F6 (3); P/core.js:577): My record keeps where it goes from → to (as the Undo bar: no next = Ready to ship).
      const fromDept = stepBarOf(view, locale).now?.dept ?? null
      // owr-s5-ov-c2a (C35): the body and the client id made here — a Done held by a check keeps them for the team leader's override.
      const body = { code: view.basket.code, workOrderOperationId: operationId, ...(counts ?? { good: garmentsHere(view.basket) }), ...kindReasonFor(operationId, 'report') }
      const note = { fromDept: recordDeptOf(fromDept), toDept: recordDeptOf(nextDept, nextDept === null) }
      const clientScanId = newIdempotencyKey()
      const sent = await reportDone(api, queue, online, body, note, clientScanId)
      let scanId: string | null = null
      let groupId: string | null = null
      let flash: DoneFlash
      if (sent.kept) {
        flash = { code: view.basket.code, to: nextDept, moved: false, saved: true }
      } else if (sent.answer.ok && sent.answer.value.countAsked === true) {
        // It came back and something is bad: the new count waits for the team leader's yes, the basket stays (its page says so), and the
        // office called them to it with the same send.
        feedback('success')
        setCountsOpen(false)
        await read(scanned)
        return null
      } else if (sent.answer.ok) {
        flash = { code: view.basket.code, to: nextDept, moved: sent.answer.value.moved === true, saved: false }
        scanId = sent.answer.value.scan?.id ?? null
        groupId = sent.answer.value.movedGroupId ?? null
      } else {
        // owr-a-gh-walk2-floor (E32): a step of another kind of work than the station's — the window; its reason sends the Done again.
        const kindAct = otherKindAnywayOf(sent.answer.problem, 'done', tb)
        if (kindAct) {
          feedback('warning')
          setCountsOpen(false)
          setAnyway(kindAct)
          return null
        }
        const heldAct = heldActOf('report', { clientScanId, body, note }, sent.answer.problem)
        setHeld(heldAct)
        // What the team leader may override stands in the dock, under the counts' window.
        if (heldAct) setCountsOpen(false)
        return sent.answer.problem
      }
      feedback('success')
      // owr-s5-10 step 2 (P/core.js:575 done() → remember(b); fsteps.js:113 fundoBar): the Undo bar at the foot of the home offers the
      // Done back — from the step it was at to the next (or Ready to ship). Online: the report the office wrote; kept on the phone: its
      // client id (the sync names the report later). owr-s5-11: a second Done answered online: the move group the answer names.
      const entry = doneEntryOf({ scanId, groupId, kept: sent.kept?.clientEventId ?? null }, doneWayOf(view, fromDept))
      // owr-s5-17 (look row W-14 (2); P/app.js:194 done → toast): the Undo bar's short floating line says the Done; the home's own line
      // only for a Done that left nothing on the bar (one line, never two).
      if (entry) undoStore.put(me.worker.id, entry)
      else putFlash(flash)
      if (sent.kept) setSentOn(view.basket.id)
      goHome()
      return null
    })

  /** Nothing in it is good: the basket stays, the team leader is told what is wrong; its red card says who comes. */
  const tellNone = (told: { readonly inEnglish: string; readonly asTapped: string }) =>
    act(async () => {
      if (!view) return { kind: 'unavailable' }
      setUntold(null)
      const outcome = await tellPiece({ api, queue, online, deviceId: store.device?.device.id ?? null, read: view, note: tellWords(told.inEnglish, told.asTapped) })
      if (outcome.kind === 'problem') return outcome.problem
      if (outcome.kind === 'noCall') {
        feedback('error')
        setProblem(tc('one.noCall'))
        return null
      }
      setCountsOpen(false)
      if (outcome.kind === 'told') {
        feedback('success')
        setToldAt(Date.now())
      } else {
        // Nobody knows of it yet (or not of this reason): never "told", and what the person does now.
        feedback('warning')
        setProblem(tc(outcome.kind === 'saved' ? 'one.saved' : 'one.notAdded'))
        if (outcome.kind === 'saved') setUntold(outcome.clientEventId)
      }
      await read(scanned)
      return null
    })
  // The kept call reached the office: now they are told, and the page says so.
  const untoldTicks = untold ? queuedView(queueSnapshot, untold)?.ticks : undefined
  useEffect(() => {
    if (untold === null || untoldTicks !== 'recorded') return
    setUntold(null)
    setProblem(null)
    setToldAt(Date.now())
    void read(scanned)
  }, [untold, untoldTicks]) // the tick alone says it

  // ---- owr-s5-ov-c2a (C35): the team leader's override of the held Done or Start (online: the office checks the PIN) ------------
  const openOverride = () => {
    if (!view || !held) return
    const now = stepBarOf(view, locale).now
    // The basket's name, its step in words (never an Op number on the phone), the good of a Done; what holds it in the floor's words; the
    // reason tiles of the guards (the tablet's); who signs: a badge by the camera, or a name — never this phone's own person (four eyes).
    const subject = { code: basketNameOf(view.basket.code), ...(now ? { step: now.dept?.name ?? now.name } : {}), ...(held.target === 'report' ? { good: typeof held.body.good === 'number' ? held.body.good : garmentsHere(view.basket) } : {}) }
    const lines = held.codes.map((code) => ({ code, message: refusalWordsOf(code, tb) }))
    const people = (store.device?.roster ?? []).filter((person) => person.id !== me.worker.id).map((person) => ({ id: person.id, name: person.displayName }))
    setOverride(overrideOpened({ subject, lines, reasons: OVERRIDE_REASONS, people, online }))
  }

  /** The PIN signs the held act: it goes into the request's body (sendHeldAct) and nowhere else — never this page's state. */
  const signOverride = async (pin: string) => {
    const sign = override && !override.busy ? overrideSignOf(override, pin) : null
    if (!override || !sign || !held || !view) return
    setOverride({ ...override, busy: true, problem: null })
    const fromDept = stepBarOf(view, locale).now?.dept ?? null
    const answer = await sendHeldAct(api, held, sign)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') {
        setOverride(null)
        return void sessionEnded()
      }
      feedback('error')
      const wrong = overrideProblemOf(answer.problem)
      if (wrong) return setOverride((now) => (now ? { ...now, busy: false, problem: wrong } : now))
      // Another rule still says no: the pop-up closes, the dock says why in the floor's words.
      setOverride(null)
      setHeld(null)
      return setProblem(said(answer.problem))
    }
    setOverride(null)
    setHeld(null)
    setProblem(null)
    feedback('success')
    queue.remember?.(HELD_KINDS[held.target], held.body, held.clientScanId, held.note)
    // It ends as the act does: a Start reads the basket again (worked on here); a Done puts its Undo on the home's bar and goes home.
    if (held.target === 'start' || answer.value.countAsked) return void read(scanned)
    const entry = doneEntryOf({ scanId: answer.value.scanId, groupId: answer.value.groupId, kept: null }, doneWayOf(view, fromDept))
    if (entry) undoStore.put(me.worker.id, entry)
    goHome()
  }

  // ---- owr-a-ns5 (no-stops S5; BLOCKS C33): "No photo possible" — the tick with the reason, then the PIN, online only -----------------
  const sendNoPhoto = async (held: NoPhotoHeld, override: OverrideInput) => {
    setNoPhoto({ ...held, override, busy: true, pinProblem: null })
    const next = noPhotoNext(await tickNoPhoto(api, held.body, override))
    // The API asks the person's own PIN: the PIN step takes the window's place (asked again after a PIN: it did not hold).
    if (next.kind === 'stepUp') return setNoPhoto({ ...held, override, stage: 'stepUp', busy: false, pinProblem: held.stage === 'stepUp' ? 'unavailable' : null })
    setNoPhoto(null)
    if (next.kind === 'done') {
      feedback('success')
      setSteps((now) => stepDone(now, held.step.code))
      return void read(scanned)
    }
    if (next.problem.kind === 'signedOut') return void sessionEnded()
    feedback('error')
    setProblem(said(next.problem))
    void read(scanned)
  }

  const signNoPhoto = (override: OverrideInput) => {
    const held = noPhoto
    if (!held || held.busy) return
    if (!online) {
      setNoPhoto(null)
      feedback('error')
      return setProblem(tb('dock.needsNetwork'))
    }
    void sendNoPhoto(held, noPhotoOverride(override))
  }

  const pinNoPhoto = async (pin: string) => {
    const held = noPhoto
    if (!held || held.busy || !held.override) return
    setNoPhoto({ ...held, busy: true, pinProblem: null })
    const problem = noPhotoPinProblem(await floorStepUp(api, pin))
    if (problem === 'signedOut') return void sessionEnded()
    if (problem) return setNoPhoto({ ...held, busy: false, pinProblem: problem })
    await sendNoPhoto(held, held.override)
  }

  /**
   * owr-a-gh-walk2-floor (E32): the window's reason is kept for the step, then the act goes again with it as a NEW act (the refused one
   * wrote nothing): the Start or the Done as the dock sends it, online first, kept on the phone with no network (the queue takes kindReason).
   */
  const sendOtherKind = async (held: OtherKindAnyway, override: OverrideInput) => {
    setAnyway(null)
    const operationId = view ? hereOperationOf(view) : null
    if (!operationId) return
    kindReason.current = { operationId, reason: kindReasonOf(override.reason) }
    await (held.act === 'start' ? timing('start') : done())
  }

  // ---- owr-s5-pr2a (C12, C13, C19, C20, C22): the "Do it anyway" window's act, sent again with the reason (online only) ---------
  const sendAnyway = async (override: OverrideInput) => {
    const held = anyway
    if (!held || anywayBusy) return
    if (held.kind === 'otherKind') return void sendOtherKind(held, override)
    if (!online) {
      setAnyway(null)
      feedback('error')
      return setProblem(tb('dock.needsNetwork'))
    }
    setAnywayBusy(true)
    const answer = await sendBasketAnyway(api, held, override)
    setAnywayBusy(false)
    // BASE owr-b-66: the window closes first, then the page moves on.
    setAnyway(null)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      // owr-s5-41: a take over refused says the floor's words for a team leader.
      setProblem(said(held.kind === 'timing' && held.act !== 'start' ? takeOverProblemOf(answer.problem, tb) : answer.problem))
      return void read(scanned)
    }
    setProblem(null)
    feedback('success')
    // An act that went at once stays in My record on this device (the pass is no act of the worker's: nothing kept).
    if (held.kind === 'timing') queue.remember?.(held.route === 'start' ? 'production.scan.start' : 'production.scan.resume', held.body, held.clientScanId, held.note)
    await read(scanned)
  }

  /** All departments: the person goes to the basket's own department (help calls and the record of the work name it), and All stays picked. */
  const workThere = () =>
    act(async () => {
      const there = view ? (stepBarOf(view, locale).now?.dept?.id ?? null) : null
      if (!there) return { kind: 'unavailable' }
      if (!online) return { kind: 'offline' }
      const answer = await pickDepartment(api, there)
      if (!answer.ok) return answer.problem
      phoneHead.noteDepartment(me.worker.id, answer.value.department, true)
      // Several stations, and the team's line cannot tell: the window asks which one.
      if (pickOutcome(answer.value).kind === 'choose') phoneHead.openPick()
      else {
        phoneHead.noteAll(me.worker.id, true)
        feedback('success')
      }
      return null
    })
  const move = (kind: 'TAKEN_HERE' | 'BACK', toOperationId: string, faultNote?: string, toDept?: Department) =>
    act(async () => {
      if (!view) return { kind: 'unavailable' }
      // owb-fl6: where it was and where it goes (the Undo bar's, and owr-s5-26 step 2: My record's "Basket B-… · from → to", P/core.js:584).
      const bar = stepBarOf(view, locale)
      const to = kind === 'BACK' ? (toDept ?? (back ? deptOf(back.department, locale) : null)) : hereDept
      // owb-fl-f1c: online first, kept on the phone with no network (floor-sync production.baskets.move), as Done.
      // Fix round 21 Dec (FR-5, R3 #1): "Not good: send back" follows the basket's quality ticks kept on the phone, as Passed does — online
      // they are answered first; not answered (no network) → the move is kept behind them. Take it here follows nothing (as before).
      const after = kind === 'BACK' ? ticksOf(view.basket.code) : undefined
      const sent = await moveBaskets(api, queue, online, { bundleIds: [view.basket.id], toOperationId, kind, ...(kind === 'BACK' ? { reason: 'REDO' as const, ...(faultNote ? { note: faultNote } : {}) } : {}) }, { code: view.basket.code, fromDept: recordDeptOf(bar.now?.dept ?? null), toDept: recordDeptOf(to) }, after)
      setNotGood(null)
      let groupId: string | null = null
      if (!sent.kept) {
        if (!sent.answer.ok) return sent.answer.problem
        // owr-s5-24 step 9 (b): why it stays, in the floor's words (the answer's words name the card code)
        if (sent.answer.value.moved === 0) return { kind: 'refused', code: 'STAY', message: stayWordsOf(sent.answer.value.stayWords[0], tb), fix: null }
        groupId = sent.answer.value.groupId
      }
      feedback('success')
      // owb-fl6: the Undo bar offers it back (from where it was to where it went); a kept move by its client id (its group comes later).
      const pic = load.state === 'ready' ? { id: view.basket.id, label: view.basket.words.label, picture: load.read.picture, at: load.at } : null
      undoStore.put(me.worker.id, { kind: 'move', groupIds: groupId ? [groupId] : [], ...(sent.kept ? { kept: [sent.kept.clientEventId] } : {}), code: view.basket.code, count: 1, from: bar.now?.dept ?? null, to, toReady: false, pic })
      // owr-s5-17 (look row W-92 (2)): the Undo bar's short floating line says the move (kept on the phone: so); no second line.
      if (sent.kept || (kind === 'BACK' && back)) {
        if (sent.kept) setSentOn(view.basket.id)
        goHome()
        return null
      }
      await read(scanned)
      return null
    })

  // owr-s5-6 (F2; R44 (a)): another team's basket, ONE take (online); then the basket reads again and opens (given by name).
  // owr-s5-ov-c1 (BLOCKS.md C47): a skill WARNING is no refusal — the take's answer opens the Help: take it window, which asks why and
  // sends the take again with the reason (as Give to…); a hold or an authorisation stays a refusal in the floor's words.
  const helpTake = (reason?: string) =>
    act(async () => {
      const bundleId = load.state === 'ready' ? (load.read.basket?.id ?? null) : null
      if (!bundleId) return { kind: 'unavailable' }
      if (!online) return { kind: 'offline' }
      const answer = await helpTakeBasket(api, bundleId, reason)
      if (!answer.ok) {
        if (takeNeedsReason(answer.problem) && reason === undefined) {
          setTakeAnyway(true)
          return null
        }
        return answer.problem
      }
      setTakeAnyway(false)
      feedback('success')
      await read(scanned)
      return null
    })

  // "Help this team today" and its way back: the basket reads again, open or shut.
  const helpTeam = (on: boolean) =>
    act(async () => {
      const bundleId = load.state === 'ready' ? (load.read.basket?.id ?? null) : null
      if (!bundleId) return { kind: 'unavailable' }
      if (!online) return { kind: 'offline' }
      const answer = await (on ? helpTeamToday(api, bundleId) : stopHelpingTeam(api))
      if (!answer.ok) return answer.problem
      feedback('success')
      await read(scanned)
      return null
    })

  // owr-s5-15 (P/floor.js:53): ONE tap sends the locked basket's ask (no window, no pick, no words); the chip stands in its place.
  const askAccess = () =>
    act(async () => {
      const current = load.state === 'ready' ? load.read : null
      const typeId = current?.access?.typeId ?? null
      if (!current?.basket || !typeId) return { kind: 'unavailable' }
      const sent = await raiseCall(api, queue, online, raisePayload(typeId, { basket: current.basket }))
      const outcome = accessOutcomeOf(raiseOutcome(sent), tb('lock.pickDepartment'))
      if (outcome.problem) return outcome.problem
      feedback('success')
      setAccessAsked(true)
      setAccessAskedAt(Date.now())
      return null
    })

  // ---- the final check: "Passed and release", a second person's "Release" ---------------------------------------------------------------
  /** "Passed" with a point still open: the page goes to that point and says why nothing was signed. */
  const showOpenPoint = () => {
    sayShort(tb('check.lookFirst'))
    const open = document.querySelector<HTMLElement>('.fw-bk-qc-tile:not([data-done])')
    open?.scrollIntoView({ block: 'center', behavior: scrollWay() })
    open?.focus({ preventScroll: true })
  }
  const sayShort = (words: string) => {
    if (qcSaidTimer.current) clearTimeout(qcSaidTimer.current)
    setQcSaid(words)
    qcSaidTimer.current = setTimeout(() => setQcSaid(null), SAID_MS)
  }

  /** One try of the press, always the same body. The PIN asked: its step; anything else ends the press here. */
  const sendSign = async (held: SignHeld) => {
    if (!view) return
    setSign({ ...held, busy: true, pinProblem: null })
    setProblem(null)
    // The check is made of this person's ticks: those still on the phone reach the office first (the queue sends them in order).
    const reached = navigator.onLine && (await followed(queue, ticksOf(view.basket.code)).catch(() => false))
    const answer = reached ? await askUntilAnswered(() => passAndRelease(api, view.basket.id, held.body), () => onPage.current) : null
    lostSign.current = answer && answerLost(answer) ? { bundleId: view.basket.id, held } : null
    if (!answer || (!answer.ok && answer.problem.kind === 'offline')) {
      setSign(null)
      feedback('error')
      return setProblem(tb('check.needsNetwork'))
    }
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      const next = signAfter(held, answer.problem)
      setSign(next)
      // The PIN is asked: what they sign is read again now (a paper added, or missing, since the page was opened).
      if (next) return void read(scanned)
      feedback('error')
      setProblem(said(answer.problem))
      return void read(scanned)
    }
    setSign(null)
    feedback('success')
    const { release, labels } = answer.value
    if (release) {
      const pic = load.state === 'ready' ? { id: view.basket.id, label: view.basket.words.label, picture: load.read.picture, at: load.at } : null
      undoStore.put(me.worker.id, { kind: 'release', releaseId: release.id, bundleId: view.basket.id, code: view.basket.code, ...(labels.problem ? { labelProblem: true } : {}), pic })
      // Who went on to another page meanwhile stays there; the undo is at its foot.
      return onPage.current ? goHome() : undefined
    }
    // Checked and signed; its release waits: the page says so first, and what for.
    setJustPassed(true)
    await read(scanned)
  }

  // The page reads that nobody signs this basket here any more: what became of the lost press is asked once.
  const askLost = useRef<() => void>(() => undefined)
  askLost.current = () => {
    const lost = lostSign.current
    if (!view || !lost || sign || !online || !nobodySignsNow(lost, view.basket.id, view.check)) return
    lostSign.current = null
    void sendSign(lost.held)
  }
  useEffect(() => askLost.current(), [load, online, sign])

  const openSign = (act: SignHeld['act'], reason: string | null = labelReason) => {
    if (!view || sign) return
    if (!online) return setProblem(tb('check.needsNetwork'))
    const held = asTheLostOne(lostSign.current, view.basket.id, signOpened({ act, clientEventId: newIdempotencyKey(), operationId: hereOperationOf(view), check: view.check ?? null, labelReason: reason }))
    setProblem(null)
    if (held.stage === 'statement') return setSign(held)
    void sendSign(held)
  }

  const pinSign = async (pin: string) => {
    if (!sign || sign.busy) return
    setSign({ ...sign, busy: true, pinProblem: null })
    const problem = noPhotoPinProblem(await floorStepUp(api, pin))
    if (problem === 'signedOut') return void sessionEnded()
    if (problem) return setSign({ ...sign, busy: false, pinProblem: problem })
    await sendSign(sign)
  }

  /** A tick, with the points that stood on the screen, or taken off again: kept on the phone first, as every tick. */
  const tickStep = (stepCode: string, given: { readonly points?: readonly string[]; readonly notOnIt?: readonly string[]; readonly off?: true } = {}) => {
    const operationId = view ? hereOperationOf(view) : null
    if (!view || !operationId) return
    void tickQuality(queue, { code: view.basket.code, workOrderOperationId: operationId, stepCode, ...(given.points ? { points: given.points } : {}), ...(given.off ? { outcome: 'TAKEN_OFF' as const } : {}) })
      .then(() => {
        feedback('success')
        setSteps((now) => (given.off ? takenOff(now, stepCode) : ticked(now, stepCode, given.notOnIt)))
        setPointsCode(null)
      })
      .catch(() => {
        feedback('error')
        setProblem(tb('dock.failed'))
      })
  }

  const start = (then?: () => void) => {
    if (!view) return
    // Today's gate stands before every Start (a changed design not marked here opens it); the dock asks first anyway. owr-s5-41
    // (model startRouteOf): Resume for one's own paused work; a Start otherwise — another worker's paused basket is taken over.
    const go = () => void timing(startRouteOf(view), then)
    if (gate.before([view.basket.workOrderId], go)) go()
  }

  /** The first point of the check starts the work: nobody looks at a garment without working on it, so nobody presses Start for it. */
  const onceWorking = (go: () => void) => (dock.kind === 'start' ? start(go) : go())

  const onDock = (action: DockAction) => {
    // owr-s5-pr2a (C12, C13, C19): the pass of the hold, for who may pass it (a held dock draws it too).
    if (action === 'pass') return openPass()
    // owr-s5-43 step 1: a basket whose work order is on hold — its acts are held (the DS's held button sends nothing); only Pause goes.
    if (dock.kind === 'onHold' && action !== 'pause') return
    switch (action) {
      case 'start':
        return start()
      case 'pause':
        return void timing('pause')
      case 'notAllGood':
        return setCountsOpen(true)
      case 'done':
        if (dock.kind === 'working' && dock.held && view) {
          showOpenPoint()
          return sayShort(qcFirstWords(tb, qcNeedsOf(steps, view.quality)))
        }
        return void done()
      case 'sawDesign':
        if (!pendingNote) return
        feedback('success')
        return setGotIt(markGotIt(pendingNote.id))
      case 'takeHere':
        return dock.kind === 'takeHere' ? void move('TAKEN_HERE', dock.operationId) : undefined
      case 'workThere':
        return void workThere()
      case 'changeStep':
        return setStepsOpen(true)
      case 'askLeader':
        return setAskOpen(true)
      case 'operation':
        // The Operation screen takes the basket's code as a scan of its ticket (its card opens at once).
        return view ? store.openWith(TASK_ROUTES.operation, view.basket.code) : undefined
      case 'inspect':
        // The inspection of this basket: its code opens the one that looks at it, or starts one for it alone.
        return view ? store.openWith(TASK_ROUTES.final, view.basket.code) : undefined
      case 'override':
        return openOverride()
      case 'release':
        return openSign('pass')
      case 'notGood':
        return setNotGood('words')
      case 'nextBasket':
        return goHome()
    }
  }

  // owr-s5-pr2a (C12, C13, C19): the window for the pass of the hold (one client id for the act and its try again).
  const openPass = () => {
    if (!view) return
    if (!online) return setProblem(tb('dock.needsNetwork'))
    const pass = passAnywayOf(view, newIdempotencyKey(), tb)
    if (!pass) return
    setProblem(null)
    setAnyway(pass)
  }

  const onQc = (action: QcAction) => {
    if (!view) return
    const operationId = hereOperationOf(view)
    switch (action.type) {
      case 'tick':
        return onceWorking(() => tickStep(action.code, action.marks ? { points: action.marks, notOnIt: action.notOnIt ?? [] } : {}))
      case 'allGood':
        return onceWorking(() => openTiles(tiles).forEach((step) => tickStep(step.code, { points: marksOf(step, []), notOnIt: [] })))
      case 'takeOff':
        return tickStep(action.code, { off: true })
      case 'points':
        return setPointsCode(action.code)
      case 'openPage':
        return store.openWith(TASK_ROUTES.final, view.basket.workOrderNumber)
      case 'photo': {
        if (!online) return setProblem(tb('qc.photoOffline'))
        const step = steps.find((one) => one.code === action.code)
        return onceWorking(() => setPhoto({ code: action.code, words: step?.words ?? action.code }))
      }
      // "Not good" asks what is wrong first: one tap on a word sends it back.
      case 'sendBack':
        return back ? setNotGood('words') : undefined
      // owr-a-ns5 (no-stops S5): the team leader's "No photo possible: ‹step›…" — ONE client id for the tick, its reason and its PIN.
      case 'noPhoto': {
        if (!online) return setProblem(tb('dock.needsNetwork'))
        const step = noPhotoStepsOf(steps, view.can, online).find((one) => one.code === action.code)
        if (!step || !operationId) return
        setProblem(null)
        return setNoPhoto(noPhotoOpened(step, { code: view.basket.code, workOrderOperationId: operationId }, newIdempotencyKey()))
      }
    }
  }

  const onAction = (action: BasketPageAction) => {
    switch (action.type) {
      case 'dock':
        return onDock(action.action)
      case 'qc':
        return onQc(action.action)
      case 'retry':
        setLoad({ state: 'loading' })
        return void read(scanned)
      // owr-s5-17 (look row W-82 (3); P/fplus.js:117, P/floor.js:62 `modal sheet|…`): "See the design" and "Design page" open the
      // design as a window over this page — the instructions screen for this basket at the step it is at — never another page.
      case 'designPage':
        return load.state === 'ready' && load.read.designPageHref ? setDesignOpen(true) : undefined
      case 'closeDesign':
        return setDesignOpen(false)
      case 'closeSteps':
        return setStepsOpen(false)
      case 'closeAsk':
        return setAskOpen(false)
      case 'photoCancel':
        return setPhoto(null)
      case 'photoTaken': {
        const shot = photo
        if (!view || !shot) return
        return void act(async () => {
          const operationId = hereOperationOf(view)
          if (!operationId) return { kind: 'unavailable' }
          const sent = await uploadQualityPhoto(api, view.basket.id, shot.code, operationId, action.photo)
          if (!sent.ok) return sent.problem.kind === 'offline' ? { kind: 'refused', code: 'PHOTO', message: tb('qc.photoOffline'), fix: null } : { kind: 'refused', code: 'PHOTO', message: tb('qc.photoFailed'), fix: null }
          setSteps((now) => stepDone(now, shot.code))
          setPhoto(null)
          return null
        })
      }
      case 'changed':
        setStepsOpen(false)
        setAskOpen(false)
        return void read(scanned)
      case 'helpTake':
        return void helpTake()
      case 'pickDepartment':
        return phoneHead.openPick()
      case 'helpTeam':
        return void helpTeam(action.on)
      // owr-s5-ov-c1 (C47): the Help: take it window's words, its send (with the reason) and its Back.
      case 'takeAnyway':
        return void helpTake(action.reason)
      case 'takeAnywayClose':
        setProblem(null)
        return setTakeAnyway(false)
      case 'askAccess':
        return void askAccess()
      // owr-s5-pr2a: the "Do it anyway" window — its act with the reason; Cancel sends nothing.
      case 'anyway':
        return void sendAnyway(action.override)
      case 'anywayClose':
        return anywayBusy ? undefined : setAnyway(null)
      // owr-a-ns5: "No photo possible" — Sign (the reason), the PIN, Cancel (nothing sent; not while a send is under way).
      case 'noPhotoSign':
        return signNoPhoto(action.override)
      case 'noPhotoPin':
        return void pinNoPhoto(action.pin)
      case 'noPhotoClose':
        return noPhoto?.busy ? undefined : setNoPhoto(null)
      // The final check: a tile's points, "Not good" and its photo, the signature, a second person's Release.
      case 'pointsTick':
        return onceWorking(() => tickStep(action.code, { points: action.marks, notOnIt: action.notOnIt }))
      case 'pointsOff':
        return tickStep(action.code, { off: true })
      case 'pointsClose':
        return setPointsCode(null)
      case 'notGood':
        return void move('BACK', action.to.operationId, action.note, action.to.dept)
      case 'notGoodPhoto':
        return setNotGood('photo')
      case 'notGoodPhotoClose':
        return setNotGood('words')
      case 'notGoodClose':
        return setNotGood(null)
      case 'labelOpen':
        return setLabelOpen(true)
      case 'labelClose':
        return setLabelOpen(false)
      case 'labelReason':
        if (!view) return
        labelReasons.set(labelKey, action.reason)
        setLabelSaid(action.reason)
        setLabelOpen(false)
        // A basket that is checked already waited for this alone: its reason, then the PIN.
        return view.check?.standing?.mayRelease && waitingCheckOf(view.check) ? openSign('release', action.reason) : undefined
      case 'signStatement':
        return sign ? void sendSign({ ...sign, stage: 'sending', body: { ...sign.body, notMakerStatement: true } }) : undefined
      case 'signPin':
        return void pinSign(action.pin)
      case 'signClose':
        return sign?.busy ? undefined : setSign(null)
      case 'releaseChecked':
        return openSign('release')
      // owr-s5-ov-c2a (C35): the override pop-up — Cancel closes it (the refusal and its button stay), the PIN signs, the rest are its steps.
      case 'override':
        if (action.action.type === 'overrideClose') return setOverride(null)
        if (action.action.type === 'overrideSign') return void signOverride(action.action.pin)
        return setOverride((now) => (now ? overrideAfter(now, action.action) : now))
    }
  }

  startNow.current = dock.kind === 'start' ? () => onDock('start') : null

  const ready = load.state === 'ready'
  return (
    <>
    <BasketPageView
      model={{
        // owr-s5-17 (look row W-82 (4)): the frame's title names the basket by its name ("B-0001J1"), as its head.
        frame: { ...frame, title: tb('page.title', { code: basketNameOf(view?.basket.code ?? code) }) },
        state: ready && !view && !load.read.restricted ? 'unavailable' : load.state,
        refusal: load.state === 'refused' ? load.say(tb) : null,
        read: ready ? load.read : null,
        view,
        bar: view ? stepBarOf(view, locale) : null,
        readAt: ready ? load.at : 0,
        speechLang: me.speech?.lang ?? speechLang(locale),
        scanned,
        leader,
        stepsReady: STEPS_READY,
        helpReady: HELP_READY,
        // owr-s5-14 (look/S5.md W-82): the note's words without its "The design changed:" prefix (the yellow note's title says it).
        designWords: designWordsOf(view?.changedDesign?.words ?? note?.text ?? null),
        designPending: pendingNote !== null,
        elsewhere: view ? elsewhereOf(view) : false,
        dock: { dock, again: view?.work.state === 'PAUSED' && view.work.mine, next: nextDept, here: hereDept, now: view ? (stepBarOf(view, locale).now?.dept ?? null) : null, canAsk: HELP_READY, beware: <CutStop materials={cutFrom} locale={locale} />, inspects: me.permissions.includes('quality.inspections.view'), busy: busy || sign?.busy === true, problem: problem ?? (recordsNothing(me) ? tb('refused.DEVICE_NO_STATION') : null), said: qcSaid, operation, pass: view ? passOpenerOf(view, online) : null, override: held !== null },
        qc: view && quality && (dock.kind === 'working' || (dock.kind === 'start' && view.quality?.atQuality === true && passesHere(view.check))) && view.quality ? { steps: tiles, progress: quality, tiles: steps.some((step) => step.ticked !== undefined), packing: view.quality.atQuality === false && steps.some((step) => (step.points ?? []).length > 0), asksPin: view.check?.rights?.statementNeeded === true || view.check?.standing != null, onItsPage: checkedOnItsPage(view.check) ? { opens: me.permissions.includes('quality.inspections.view') } : null, back: back && dock.kind === 'working' && dock.notGood !== true ? { dept: deptOf(back.department, locale), name: back.name } : null, busy, noPhoto: noPhotoStepsOf(steps, view.can, online) } : null,
        // Released: its labels were printed with that press, and somebody looks at them once they are sewn in.
        labels: view && ready && load.read.check?.standing?.release ? <LabelsOwedFloor api={api} on={{ bundleId: view.basket.id }} language={locale} version={load.at} /> : null,
        cutFrom: <CutFrom materials={cutFrom} locale={locale} />,
        fibresAct: view && me.permissions.includes('print.labels') ? <WithoutFibresFloor api={api} workOrderId={view.basket.workOrderId} language={locale} onSaid={() => (setFibresSaid(view.basket.id), void read(false, true))} /> : null,
        fibresSaid: view !== null && fibresSaid === view.basket.id && !view.check?.standing?.release,
        stepsOpen,
        askOpen,
        design: designOpen && view && ready && load.read.designPageHref ? { code: view.basket.code } : null,
        photo,
        takeAnyway,
        // owr-s5-ov-c2a: the network as it is now (the pop-up says the override needs it)
        override: override ? { ...override, offline: !online } : null,
        // owr-s5-pr2a: the "Do it anyway" window (its lines and button in the floor's words) and the passes given here.
        anyway: anyway ? { warnings: anyway.warnings, act: anyway.act, busy: anywayBusy } : null,
        // owr-a-ns5: "No photo possible" — the reason window, then the PIN step in its place.
        noPhoto: noPhoto ? { stage: noPhoto.stage, step: noPhoto.step.words, code: noPhoto.body.code, warnings: noPhotoWarnings(noPhoto.step, tb), busy: noPhoto.busy, pinProblem: noPhoto.pinProblem } : null,
        passed: view ? passedOf(view, locale) : [],
        online,
        accessAsked,
        accessAskedAt,
        points: steps.find((step) => step.code === pointsCode) ?? null,
        notGood: notGood === 'words' && back && view && menders.length > 0 ? { code: basketNameOf(view.basket.code), menders, busy, language: locale } : null,
        notGoodPhoto: notGood === 'photo',
        sign: sign && view ? { act: sign.act, stage: sign.stage, busy: sign.busy, pinProblem: sign.pinProblem, code: basketNameOf(view.basket.code), size: view.basket.words.size, pieces: tb('facts.pieces', { count: view.check?.standing?.garments ?? view.check?.rights?.garments ?? view.basket.quantity }), name: me.worker.displayName, secondName: view.check?.rights?.secondName ?? false, missing: notReleasedWords(tb, stillWaits(waitsAheadOf(view.check), sign.body.override?.reason), locale), without: sign.body.override ? labelReasonWords(sign.body.override.reason, locale) : null } : null,
        justPassed,
        label: { reason: labelReason, open: labelOpen, language: locale },
        inspection: view?.inspection ?? null,
        countWaits: view?.countWaits ?? null,
        countRefused: view?.countRefused === true,
        sentBack: view?.sentBack ? { words: view.sentBack.note === null ? null : faultOfNote(view.sentBack.note, locale) } : null,
      }}
      onFrame={onFrame}
      onAction={onAction}
      camera={zxingCamera}
    />
    {view ? (
      <NotAllGood
        open={countsOpen}
        code={view.basket.code}
        size={view.basket.words.size}
        toMeasure={Boolean(view.basket.toMeasure)}
        cameBack={Boolean(view.sentBack)}
        garments={garmentsHere(view.basket)}
        next={nextDept}
        busy={busy}
        problem={countsOpen ? problem : null}
        onClose={() => setCountsOpen(false)}
        onSend={(counts) => void done(counts)}
        onTell={(told) => void tellNone(told)}
      />
    ) : null}
    {askGoodNow && view ? (
      <GoodNow code={basketNameOf(view.basket.code)} busy={busy} onNo={() => setAskGoodNow(false)} onYes={() => (setGoodNow(openPieceCall), setAskGoodNow(false), void sendDone())} />
    ) : null}
    <ToldLine at={toldAt} leader={me.permissions.includes('floor.lead')} />
    </>
  )
}
