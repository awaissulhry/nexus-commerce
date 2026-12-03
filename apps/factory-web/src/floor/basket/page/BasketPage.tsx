'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { speechLang } from '@nexus/factory-domain/auth/floor/literacy'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { useDepartments } from '../../../lib/department/use-departments'
import { useT } from '../../../lib/i18n/provider'
import { useFloor, useFloorRouter } from '../../FloorApp'
import { recordDeptOf } from '../../me/record'
import { gateOf, gotItHere, markGotIt } from '../../tasks/mywork/order-change-seen'
import { useOrderChangeGate } from '../../tasks/mywork/use-order-change-gate'
import { TASK_ROUTES } from '../../tasks/routes'
import { timingOrKeep } from '../../tasks/scans/api'
import type { TaskProblem } from '../../tasks/shared/task-api'
import { fetchBasket, moveBaskets, reportDone, tickQuality, uploadQualityPhoto, type BasketRead, type QualityStep } from '../api'
import { HELP_READY } from '../help'
import { phoneJobsOf } from '../home/home-kit'
import { BASKET_HOME, basketNameOf, deptOf, dockOf, elsewhereOf, putFlash, qualityOf, startRouteOf, stepBarOf, stepDone, viewOf, type BasketView, type DoneFlash } from '../model'
import { BASKET_NS } from '../parts'
// owr-s5-14 (W-82): the changed design's words without the note's prefix.
import { designWordsOf } from '../for-you'
import { STEPS_READY } from '../steps'
import type { DockAction } from '../dock/BasketDock'
import { qcFirstWords, qcNeedsOf, type QcAction } from '../dock/QcCard'
import { BasketPageView, type BasketPageAction } from './view/BasketPageView'
import { undoStore } from '../undo/store'
import { doneEntryOf } from '../undo/done'
// owr-s5-6 (F2): "Help: take it" on another team's basket.
import { helpTakeBasket, takeNeedsReason, takeReasonReady } from '../help-take'
import { useUndoChanges } from '../undo/use-undo'
// owr-s5-15: the locked basket's ONE-tap "Ask the team leader" (today's raise), and the read again when the team leader answers.
import { useLiveChanges } from '../../../record-panels/live'
import { accessOutcomeOf, accessReadsAgainOn, lockFootOf } from '../access'
import { raiseCall, raisePayload } from '../help/api'
import { raiseOutcome } from '../help/model'
// owr-s5-41: a team leader's take over refused says the floor's words for a leader.
import { problemWordsOf, refusalWordsOf, stayWordsOf, takeOverProblemOf } from '../refusal'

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
 *   I saw the new design     today's order-change gate's own mark (this device only, never sent)
 *   Take it here             fl2's TAKEN_HERE move (online; logged with the warning)
 *   Not good: send back      fl2's BACK move, reason Work again (online)
 *   a quality tick           today's checklist tick (kept on the phone first); a quality photo: the QC photo route (online)
 *   Operation                owr-s5-4 (R6 D8): a production station's tablet opens its Operation screen with this basket's code
 *   Ask the team leader      owr-s5-15 (P/floor.js:53): on a locked basket ONE tap sends the ask "Let me work on this basket" (today's
 *                            POST /production/calls/station with the site's ASK_ACCESS type and the basket, online first, kept on the
 *                            phone with no network); the yellow "Asked" chip stands in its place, and the page reads again when the
 *                            floor's live stream says a call was answered or a give changed (the team leader's Answered gives it)
 * The worker's name never appears; the customer is its CODE.
 */

/** How long the dock's short message stands (P/ui.js toast). */
const SAID_MS = 2600

type Load = { readonly state: 'loading' | 'offline' | 'unavailable' } | { readonly state: 'refused'; readonly words: string } | { readonly state: 'ready'; readonly read: BasketRead; readonly at: number }

/** The step a timing action and a report name: the one it is at. */
const hereOperationOf = (view: BasketView): string | null => view.route.steps.find((step) => step.state === 'HERE')?.operationId ?? view.place.operationId

export function BasketPage({ code }: { readonly code: string }) {
  const store = useFloor()
  const router = useFloorRouter()
  const feedback = useConfirmFeedback()
  const tb = useT(BASKET_NS)
  // owb-fl7: department names in the floor's own language (Urdu names where the server has them).
  const { me, api, online, floorLocale: locale, queue, sessionEnded } = store
  const { frame, onFrame } = store.frame('tile.baskets', { showHome: true })
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [scanned, setScanned] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [steps, setSteps] = useState<readonly QualityStep[]>([])
  const [stepsOpen, setStepsOpen] = useState(false)
  const [askOpen, setAskOpen] = useState(false)
  // owr-s5-15: this page sent the locked basket's ask (until the next read says it).
  const [accessAsked, setAccessAsked] = useState(false)
  // owr-s5-19 step 11 (look row W-21 (2); P/app.js:220 fask): when the locked basket's one-tap ask went — the short floating line.
  const [accessAskedAt, setAccessAskedAt] = useState<number | null>(null)
  // owr-s5-17 (look row W-82 (3)): the design window over this page (the instructions screen as the floor's window).
  const [designOpen, setDesignOpen] = useState(false)
  const [photo, setPhoto] = useState<{ readonly code: string; readonly words: string } | null>(null)
  // owr-s5-ov-c1 (C47): the Help: take it window, open when the take answered that a skill warning needs the worker's reason.
  const [takeAnyway, setTakeAnyway] = useState<{ readonly words: string } | null>(null)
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

  const read = useCallback(
    async (asScan: boolean) => {
      if (!navigator.onLine) return setLoad({ state: 'offline' })
      const answer = await fetchBasket(api, code, asScan)
      if (answer.ok) {
        // owr-s5-24 step 9 (b): every refusal in the floor's own words (../refusal.ts), never the office's English or a card code.
        if (answer.value.refusal) return setLoad({ state: 'refused', words: refusalWordsOf(answer.value.refusal.code, tb) })
        setSteps(answer.value.quality?.steps ?? [])
        // owr-s5-15: the read says whether the ask waits (`access.asked`) from here on.
        setAccessAsked(false)
        return setLoad({ state: 'ready', read: answer.value, at: Date.now() })
      }
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      if (answer.problem.kind === 'notFound') return setLoad({ state: 'refused', words: tb('page.notFound') })
      if (answer.problem.kind === 'refused') return setLoad({ state: 'refused', words: problemWordsOf(answer.problem, tb) })
      setLoad({ state: answer.problem.kind === 'offline' ? 'offline' : 'unavailable' })
    },
    [api, code, sessionEnded, tb],
  )

  // The code a scan handed over (Home's router) says "the basket is in front of me": read once, as a scan.
  useEffect(() => {
    if (taken.current) return
    taken.current = true
    const asScan = store.takeScan() === code
    setScanned(asScan)
    void read(asScan)
  }, [store, code, read])

  // Back online: read what could not be read.
  useEffect(() => {
    if (online && load.state === 'offline') void read(scanned)
  }, [online, load.state, read, scanned])

  // owb-fl6: an Undo went through (the bar at the foot): read again.
  const undoneSeen = useRef(undone)
  useEffect(() => {
    if (undoneSeen.current === undone) return
    undoneSeen.current = undone
    void read(scanned)
  }, [undone, read, scanned])

  const view = load.state === 'ready' ? viewOf(load.read) : null
  const gate = useOrderChangeGate({ api, online, workOrderIds: view ? [view.basket.workOrderId] : [], enabled: view !== null })
  // owr-s5-15: while this person's ask waits on a locked basket, a call answered or a give changed reads the basket again (it opens
  // once the team leader's Answered gave it). A hint only: nothing is replayed; after a break in the stream it reads again.
  const accessWaits = load.state === 'ready' && lockFootOf(load.read, accessAsked) === 'asked'
  useLiveChanges({ onChange: (change) => (accessReadsAgainOn(change.type) ? void read(scanned) : undefined), onReconnect: () => void read(scanned) }, accessWaits && online)
  if (!me) return null

  const leader = me.permissions.includes('floor.lead')
  // owr-s5-4 (R6 D8): a tablet at a production station — its Operation screen (station timing, crews) one tap away in the dock. A phone
  // never has the Operation tile, so never the button.
  const operation = phoneJobsOf(me).includes('operation')
  const note = view ? (gate.notes[view.basket.workOrderId] ?? null) : null
  const pendingNote = gateOf([note], gotIt)
  const quality = view ? qualityOf(view.quality, steps) : null
  const dock = view ? dockOf({ view, scanned, leader, designPending: pendingNote !== null, stepsReady: STEPS_READY, quality }) : ({ kind: 'none' } as const)
  const nextDept = view ? deptOf(view.next.department, locale) : null
  const hereDept = view && view.here.departmentId ? (departments.find((dept) => dept.id === view.here.departmentId) ?? null) : null
  const back = dock.kind === 'working' ? dock.back : null

  // owr-s5-24 step 9 (b) (look W-93: "You reported bundle BN-… already at Op 10 at 21:16."): the dock says a refusal in the floor's words.
  const said = (found: TaskProblem): string => problemWordsOf(found, tb)

  /** One action at a time; a refusal is said in the dock, a session that ended goes to sign-in. */
  const act = async (run: () => Promise<TaskProblem | null>) => {
    if (busy) return
    setBusy(true)
    setProblem(null)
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

  const timing = (route: 'start' | 'resume' | 'pause') =>
    act(async () => {
      const operationId = view ? hereOperationOf(view) : null
      if (!view || !operationId) return { kind: 'unavailable' }
      // owr-s5-26 step 12 (look F6 (3); P/core.js:572 start() logs the department as the line's word): a Start / resume keeps, for My
      // record on this device, the department the page shows the basket at (a pause is "Paused", P: no department)
      const note = route === 'pause' ? undefined : { atDept: recordDeptOf(stepBarOf(view, locale).now?.dept ?? null) }
      // owr-s5-41: a Start on another worker's paused basket is the team leader's take over (the dock offers it only then: can.takeOver).
      const takeOver = route === 'start' && view.work.state === 'PAUSED' && !view.work.mine
      const sent = await timingOrKeep(api, queue, online, route, { code: view.basket.code, workOrderOperationId: operationId }, note)
      if (sent.kept) {
        feedback('success')
        setLoad((now) => (now.state === 'ready' && now.read.work ? { ...now, read: { ...now.read, work: { ...now.read.work, state: route === 'pause' ? 'PAUSED' : 'WORKING', mine: true } } } : now))
        return null
      }
      if (!sent.answer.ok) return takeOver ? takeOverProblemOf(sent.answer.problem, tb) : sent.answer.problem
      feedback('success')
      await read(scanned)
      return null
    })

  const done = () =>
    act(async () => {
      const operationId = view ? hereOperationOf(view) : null
      if (!view || !operationId) return { kind: 'unavailable' }
      // owr-s5-26 step 2 (look F6 (3); P/core.js:577): My record keeps where it goes from → to (as the Undo bar: no next = Ready to ship).
      const fromDept = stepBarOf(view, locale).now?.dept ?? null
      const sent = await reportDone(api, queue, online, { code: view.basket.code, workOrderOperationId: operationId, good: view.basket.quantity }, { fromDept: recordDeptOf(fromDept), toDept: recordDeptOf(nextDept, nextDept === null) })
      let scanId: string | null = null
      let groupId: string | null = null
      let flash: DoneFlash
      if (sent.kept) {
        flash = { code: view.basket.code, to: nextDept, moved: false, saved: true }
      } else if (sent.answer.ok) {
        flash = { code: view.basket.code, to: nextDept, moved: sent.answer.value.moved === true, saved: false }
        scanId = sent.answer.value.scan?.id ?? null
        groupId = sent.answer.value.movedGroupId ?? null
      } else {
        return sent.answer.problem
      }
      feedback('success')
      // owr-s5-10 step 2 (P/core.js:575 done() → remember(b); fsteps.js:113 fundoBar): the Undo bar at the foot of the home offers the
      // Done back — from the step it was at to the next (or Ready to ship). Online: the report the office wrote; kept on the phone: its
      // client id (the sync names the report later). owr-s5-11: a second Done answered online: the move group the answer names.
      const pic = load.state === 'ready' ? { id: view.basket.id, label: view.basket.words.label, picture: load.read.picture, at: load.at } : null
      const entry = doneEntryOf({ scanId, groupId, kept: sent.kept?.clientEventId ?? null }, { code: view.basket.code, from: fromDept, to: nextDept, toReady: nextDept === null, pic })
      // owr-s5-17 (look row W-14 (2); P/app.js:194 done → toast): the Undo bar's short floating line says the Done; the home's own line
      // only for a Done that left nothing on the bar (one line, never two).
      if (entry) undoStore.put(me.worker.id, entry)
      else putFlash(flash)
      goHome()
      return null
    })

  const move = (kind: 'TAKEN_HERE' | 'BACK', toOperationId: string) =>
    act(async () => {
      if (!view) return { kind: 'unavailable' }
      // owb-fl6: where it was and where it goes (the Undo bar's, and owr-s5-26 step 2: My record's "Basket B-… · from → to", P/core.js:584).
      const bar = stepBarOf(view, locale)
      const to = kind === 'BACK' && back ? deptOf(back.department, locale) : hereDept
      // owb-fl-f1c: online first, kept on the phone with no network (floor-sync production.baskets.move), as Done.
      const sent = await moveBaskets(api, queue, online, { bundleIds: [view.basket.id], toOperationId, kind, ...(kind === 'BACK' ? { reason: 'REDO' as const } : {}) }, { code: view.basket.code, fromDept: recordDeptOf(bar.now?.dept ?? null), toDept: recordDeptOf(to) })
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
          setTakeAnyway({ words: '' })
          return null
        }
        return answer.problem
      }
      setTakeAnyway(null)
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

  const onDock = (action: DockAction) => {
    // owr-s5-43 step 1: a basket whose work order is on hold — its acts are held (the DS's held button sends nothing); only Pause goes.
    if (dock.kind === 'onHold' && action !== 'pause') return
    switch (action) {
      case 'start':
        if (!view) return
        // Today's gate stands before every Start (a changed design not marked here opens it); the dock asks first anyway. owr-s5-41
        // (model startRouteOf): Resume for one's own paused work; a Start otherwise — another worker's paused basket is taken over.
        if (!gate.before([view.basket.workOrderId], () => void timing(startRouteOf(view)))) return
        return void timing(startRouteOf(view))
      case 'pause':
        return void timing('pause')
      case 'done':
        if (dock.kind === 'working' && dock.held && view) {
          if (qcSaidTimer.current) clearTimeout(qcSaidTimer.current)
          setQcSaid(qcFirstWords(tb, qcNeedsOf(steps, view.quality)))
          qcSaidTimer.current = setTimeout(() => setQcSaid(null), SAID_MS)
          return
        }
        return void done()
      case 'sawDesign':
        if (!pendingNote) return
        feedback('success')
        return setGotIt(markGotIt(pendingNote.id))
      case 'takeHere':
        return dock.kind === 'takeHere' ? void move('TAKEN_HERE', dock.operationId) : undefined
      case 'changeStep':
        return setStepsOpen(true)
      case 'askLeader':
        return setAskOpen(true)
      case 'operation':
        // The Operation screen takes the basket's code as a scan of its ticket (its card opens at once).
        return view ? store.openWith(TASK_ROUTES.operation, view.basket.code) : undefined
    }
  }

  const onQc = (action: QcAction) => {
    if (!view) return
    const operationId = hereOperationOf(view)
    switch (action.type) {
      case 'tick':
        if (!operationId) return
        void tickQuality(queue, { code: view.basket.code, workOrderOperationId: operationId, stepCode: action.code })
          .then(() => {
            feedback('success')
            setSteps((now) => stepDone(now, action.code))
          })
          .catch(() => {
            feedback('error')
            setProblem(tb('dock.failed'))
          })
        return
      case 'photo': {
        if (!online) return setProblem(tb('qc.photoOffline'))
        const step = steps.find((one) => one.code === action.code)
        return setPhoto({ code: action.code, words: step?.words ?? action.code })
      }
      case 'sendBack':
        return back ? void move('BACK', back.operationId) : undefined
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
      // owr-s5-ov-c1 (C47): the Help: take it window's words, its send (with the reason) and its Back.
      case 'takeAnywayWords':
        return setTakeAnyway({ words: action.words })
      case 'takeAnyway':
        return takeAnyway && takeReasonReady(takeAnyway.words) ? void helpTake(takeAnyway.words) : undefined
      case 'takeAnywayClose':
        setProblem(null)
        return setTakeAnyway(null)
      case 'askAccess':
        return void askAccess()
    }
  }

  const ready = load.state === 'ready'
  return (
    <BasketPageView
      model={{
        // owr-s5-17 (look row W-82 (4)): the frame's title names the basket by its name ("B-0001J1"), as its head.
        frame: { ...frame, title: tb('page.title', { code: basketNameOf(view?.basket.code ?? code) }) },
        state: ready && !view && !load.read.restricted ? 'unavailable' : load.state,
        refusal: load.state === 'refused' ? load.words : null,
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
        dock: { dock, next: nextDept, here: hereDept, now: view ? (stepBarOf(view, locale).now?.dept ?? null) : null, canAsk: HELP_READY, busy, problem, said: qcSaid, operation },
        qc: view && quality && dock.kind === 'working' && view.quality ? { steps, progress: quality, back: back ? { dept: deptOf(back.department, locale), name: back.name } : null, busy } : null,
        stepsOpen,
        askOpen,
        design: designOpen && view && ready && load.read.designPageHref ? { code: view.basket.code } : null,
        photo,
        takeAnyway,
        online,
        accessAsked,
        accessAskedAt,
      }}
      onFrame={onFrame}
      onAction={onAction}
    />
  )
}
