'use client'

import { keepCheckPin } from './basket/check/check-pin'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { floorTimeZone, setFloorTimeZone } from './format'
import { usePathname, useRouter } from 'next/navigation'
import { PrefetchKind } from 'next/dist/client/components/router-reducer/router-reducer-types'
import { CircleAlert, RotateCcw, Smartphone } from 'lucide-react'
import { FloorActionBar, useIdleSignOut } from '@nexus/ui/floor'
import type { ApiClient } from '../lib/api/client'
import { browserApi } from '../lib/api/browser'
import { readCookie, writeCookie } from '../lib/cookies'
import { LOCALE_COOKIE, baseLocaleOf, dirOf, isFloorLocale, type FloorLocale, type Locale } from '../lib/i18n/locales'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import { floorDeviceOf, type FloorDeviceWord } from '../lib/floor-offline/FloorOfflineLine'
import { wordsForDevice } from './frame/device-words'
import { useListsHere, WordListsLater } from '../lib/i18n/lists'
import { sayNewVersion } from '#word-lists'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider, useT } from '../lib/i18n/provider'
import { endCrew, fetchFloorState, leaveCrew, payOwedSignOut, pingSession, setStaySignedIn, signIn, signOut as apiSignOut, type CrewView, type DeviceInfo, type FloorMe, type FloorProblem } from './api'
import { FloorFrameView, type FrameAction, type FrameModel } from './frame/view/FloorFrameView'
import { FloorState } from './frame/view/FloorState'
import { floorLocale, floorLocalesOf, IDLE_WARN_MS, idleWarnAfterMs, mayBeAtWarehouse, modeOf, ownPersonOf, signedOutLocale } from './model'
import { forgetSessionLocales, keepSessionLocale, readSessionLocale, sessionKeyOf, sessionLocaleMemory } from './session-locale'
import { FLOOR_PAGES, FloorMoves, PREFETCH_EVERY_MS, serverAnswers } from './moves'
import { numberKindsOf } from './queue/actions'
import { FloorQueue, type QueueSnapshot } from './queue/queue'
import { browserStorage } from './queue/storage'
import { DeviceReporter, readBattery, readNetwork, sendDeviceState } from './queue/report'
import { AppUpdater, mayTakeByHand, queuedCount, updateStep, VERSION_CHECK_MS, type UpdateSnapshot, type UpdateStep } from './queue/update'
import { shellQueueOf, type ShellQueue } from './shell/banner'
import { followCall } from './tasks/help/follow'
import { hurtsWaiting, pressHurt } from './tasks/help/hurt'
import { queuedCalls } from './tasks/help/model'
import { keptSender } from './tasks/clock/api'
import { tabletKeeper } from './tasks/sds/keep'
import { refreshKept } from './tasks/sds/refresh'
import { warmPdfReader } from './tasks/sds/warm-pdf'
import { browserKeptStorage, KeptClocks, type KeptSnapshot } from './tasks/clock/kept'
import type { SignedOutWhy } from './sign-in/view/SignInView'
import { askedPage, leaveSignIn, noticeOnLoad, stillAsked, type AskedPage } from './gate' // W1-BGF; owr-s5-n2: the due notice on a page load
import { useWhenGone } from './queue/when-gone'
import { pressStorage, WaitingPresses } from './warehouse/waiting-press' // a press of the warehouse that nobody answered yet
import { apiAnswers, ServerWatch, watchServer } from './server-watch' // does the server answer, whatever the browser says of the network
// owb-fl6: the Undo bar of every floor page (design § 5zg): this person's last move or give, undone here.
import { undoMove } from './basket/api'
import { basketPath } from './basket/model'
import { hurtStands, type HurtHereAsked } from './calls/hurt-here'
import { useDeviceHurt } from './calls/use-device-hurt'
import { isHurt, NOBODY } from './queue/model'
import { useCallsForMe } from './calls/use-calls' // somebody calls the person signed in here
import { keepSiteNumber, siteNumberOf } from './frame/site-number'
import { HOLDS, NUMBER, SPEAKS } from './problem/here'
import { AlarmKeeper } from './alarm/AlarmKeeper' // their own phone rings for a call, also when it sleeps
import { useAlarmAsk } from './alarm/use-ask' // who answers no call is asked once, on Home
import { useAloneNotice } from './alarm/use-alone' // a touched notice while nobody is signed in
import { numberHere } from './tasks/help/kept'
import { useNoNetworkPage } from './no-network/use-no-network-page'
import { NumberLine } from './calls/view/NumberLine'
import { keepLanguage, languagesKept, phoneStore } from './languages-kept'
import { FLOOR_NAMESPACES, FLOOR_PACK, FLOOR_SHARED_LISTS, STARTING_LISTS, TASK_ROUTES, TO_THE_OFFICE_LISTS } from './tasks/routes'
import { queuedView } from './tasks/shared/queued'
import { undoGroupsOf, undoStore } from './basket/undo/store'
import { forPersonSaid, runGiveUndo, runKeptShareUndo, runStartForUndo, runToldUndo, runTakeBackUndo } from './basket/undo/hand' // S5 N25: the leader's hand acts
// owr-s5-10 step 2: a worker's Done on the same bar.
import { runReleaseUndo } from './basket/undo/release'
import { runDoneUndo } from './basket/undo/done'
import { usedStore } from './basket/used/store'
import type { UsedAct } from './basket/used/view/UsedCard'
// owb-fl-lm1: the phone's floor frame (look match): its bar, its Back, and the head's host (department + team, the department window).
import { backPathOf, phoneFrameOn, phoneNavOf, phonePageOf, PHONE_PATHS, undoShownOn, usedShownOn, type PhonePage } from './frame/phone-nav'
import { PhoneHeadHost } from './frame/PhoneHeadHost'
import { helpDoor } from './frame/help-door'
import { WindowHelp } from './frame/view/WindowHelp'
import { WindowHelpContext, type WindowHelpProps } from '../lib/window-shell/window-help'
import { guardSamePlace } from './frame/same-place'
import { EmergencyNumber } from './frame/view/EmergencyLine'
import { LeaveAsk } from './frame/LeaveAsk'
import { LeavePageView } from './frame/view/LeavePageView'
import { LeavePage } from './leave-page'
import { loadsItself } from './own-load'
import { readReport, sendWithoutName, uploadPhoto } from './tasks/incident/api'
import { uploadPhoto as uploadReturnPhoto } from './tasks/returns-in/api'
import { notSentOf } from './tasks/returns-in/model'
import { leavesPhotos, photosKeepVersion, photosOf, returnsWaiting, WaitingPhotos, type WaitingPhotosSnapshot } from './tasks/returns-in/waiting-photos'
import { keepsVersion, leftBehind, lostByLoading, unsentLine, UnsentReports, type UnsentSnapshot } from './tasks/incident/unsent'
import { CorrectHost } from './basket/counts/CorrectHost'
import { correctDoor } from './basket/counts/correct-door'
import { forgetAllDepartments } from './frame/all-departments'
import { forgetIncidentStart } from './tasks/incident/starts'
import { workingPersonOf } from './frame/phone-head'
// owr-s5-3: the floor chat's host (the site's gate, the list, the device's unread) and the Chat tab's number.
import { FloorChatHost } from './chat/FloorChatHost'
import { crewAddHeld } from './sign-in/crew-anyway' // owr-s5-ov-c3b-web (C23)
import { useFloorChatTab } from './chat/store'
// Fix round 21 Dec (FR-8): the screen's touches reach the server's idle end; a 401 for idle says the idle words.
import { forgetLabels } from '../lib/garment-labels-pdf'
import { sayTakenBack } from '../lib/router-guard/navigation'
import { pageTurns } from '../lib/router-guard/turn'
import { useRightsNow } from './rights-now'
import { listenForTouches, SessionHeartbeat, watchSignedOut } from './session-heartbeat'
import { PinGate, withPinGate } from './own-phone/pin-gate'
import { PinAskHost } from './own-phone/PinAskHost'

/**
 * The floor app (SCR-020 … 025): one client root under `/floor` that knows the device and the signed-in operator,
 * speaks their language, keeps the frame's pop-ups and the idle sign-out, and sends each screen where it belongs:
 *
 *   no device token            → /floor/enrol      (SCR-020)
 *   enrolled, nobody signed in → /floor/sign-in    (SCR-021)
 *   a PIN to choose            → /floor/sign-in    (the new-PIN step)
 *   just signed in             → /floor/notice     when the worker notice is due (SCR-025), then what must come first on
 *                                                  sign-in's welcome cards (B-W2b-67: the handover note, Continue bundle), else /floor (SCR-022)
 * B-W2b-67: `/floor/clock` stays open with nobody signed in (a kiosk: a badge clocks, SCR-170); a crew's Add a person and a
 * chip open sign-in on a signed-in tablet (`crewStep`).
 * `/floor/enrol` stays open on an enrolled tablet (it asks "Replace?" first). A 401 from any call means the session
 * ended (idle, shift end, the office revoked it): the app reads the device again and shows sign-in with the reason
 * (FR-8, F4: the 401's own reason — `session/IDLE` says the idle words).
 * FR-8 (R3 #10): while someone is signed in, touches send GET /floor/me at most every half idle step, and "I am here" sends
 * it at once (session-heartbeat.ts), so the server's idle end never comes before the screen's; a screen that slept through
 * its own sign-out signs out as it wakes, before any other request.
 *
 * The offline queue (B-W0-30, queue/queue.ts) lives here too, for every screen: actions saved on the tablet first and
 * sent in order when the network is there (back online, back in view, after each action, on a timer), the banner's
 * counts (shell/banner.ts), and the tablet's label numbers topped up with each send.
 *
 * Safe app updates (B-W2a-42, PLT-241; queue/update.ts): the app knows the version its page runs, asks the server for
 * its current one, and takes a newer one only with the queue empty, the network there and a screen at rest. The tablet
 * tells the office its app version, battery and queue count (queue/report.ts; Admin › Devices).
 */

export interface FloorStore {
  api: ApiClient
  device: DeviceInfo | null
  me: FloorMe | null
  /** The words' base language (Urdu reads Urdu over English: its base is English, for plurals, numbers and dates). */
  locale: Locale
  /** owb-fl7: the floor's own language (Urdu where the site offers it): direction, names, voices. */
  floorLocale: FloorLocale
  online: boolean
  /** Re-read the device and the operator (after a 401, an enrolment, a sign-in). */
  reload: () => Promise<void>
  setDevice: (device: DeviceInfo) => void
  /** The set-up traded its code: its last steps stay in the language they began in, then the screens speak the one of this device's site. */
  speakFor: (device: DeviceInfo) => void
  /** The language of the screens while nobody is signed in: the one pressed here, the one this browser was used in, else the site's. */
  signedOutIn: FloorLocale
  setMe: (me: FloorMe | null, why?: SignedOutWhy) => void
  signOut: (why: Exclude<SignedOutWhy, null>) => Promise<void>
  /** The person's switch on their own phone: stay signed in until the shift ends. False: not changed (the screen says so). */
  setStaySignedIn: (on: boolean) => Promise<boolean>
  /** Why the last operator left (the sign-in screen says it once). */
  signedOut: SignedOutWhy
  /** A code scanned on Home (or on Scan anything), for the screen it opens to take. */
  takeScan: () => string | null
  openScan: (code: string) => void
  /** Opens a floor task's page with a scanned code for it to take (Home's scan router). */
  openWith: (path: string, code: string | null) => void
  /**
   * A badge scanned while someone is signed in: switch person — at once where a badge alone signs in, else the sign-in
   * screen asks the next person's PIN. A refusal comes back (the person on the tablet stays).
   */
  switchTo: (badgeCode: string) => Promise<FloorProblem | null>
  /** The session ended on the server (a 401 on a call): read the device again; sign-in says why. */
  sessionEnded: () => Promise<void>
  /** The sign-in found that this phone does not ring, and that its person, who answers no call, was never asked (alarm/use-ask.tsx). */
  askAlarm: () => void
  /** The badge of a switch waiting for its PIN (the sign-in screen asks it). */
  pendingSwitch: string | null
  /** The switch is dropped: the person on the tablet stays (Home). */
  cancelSwitch: () => void
  /** The switch is done: Home says who left and who is on; the gate sends the new person on. */
  completeSwitch: (from: string, to: string) => void
  /** Right after a switch: who left, who is on (Home says it once). */
  switched: { from: string; to: string } | null
  /** The browser's install prompt, kept from the page load (set-up's "Install as an app"). */
  installPrompt: InstallPrompt | null
  /** The frame of a screen: its model and its actions (`queue`: the queue's own screen, no "Open queue"). */
  frame: (titleKey: string, options?: { showHome?: boolean; queue?: boolean; crew?: boolean }) => { frame: FrameModel; onFrame: (action: FrameAction) => void }
  /** The calls that stand first on every page of this person now, by id: no list of a page says them again. */
  calledIds: ReadonlySet<string>
  /** B-W2b-67: a crew's next step on the sign-in screen: add a person, or a member takes the tablet. */
  crewStep: CrewStep | null
  openCrew: (step: CrewStep) => void
  /** Back to the tablet as it was. */
  closeCrew: () => void
  /** The step is done (`joined`: a new person, who sees the welcome cards); the gate sends them on. */
  crewDone: (joined: boolean) => void
  /** Who stays signed in after the active member left (the sign-in screen's strip); null: nobody. */
  crewLeft: CrewView | null
  /** B-W2b-67: someone just signed in: sign-in's welcome cards come before Home. */
  arriving: boolean
  arrive: () => void
  /** The welcome cards are done: Home, or the job they open (a code for it to take, as `openWith`). */
  arrived: (next?: { path: string; code: string | null }) => void
  /** B-W2b-67: badges scanned on the clock while offline, sealed until sent (tasks/clock/kept.ts). */
  kept: KeptClocks
  /** The presses of the warehouse that nobody answered yet (warehouse/waiting-press.ts). */
  presses: WaitingPresses
  /** The reports the office has not got whole (tasks/incident/unsent.ts). */
  unsent: UnsentReports
  unsentNow: UnsentSnapshot
  /** The photos of returns that the office has not got yet (tasks/returns-in/waiting-photos.ts). */
  returnPhotos: WaitingPhotos
  returnPhotosNow: WaitingPhotosSnapshot
  keptSnapshot: KeptSnapshot
  /** B-W2b-70: where this tablet opens for this person: Home, or the Line view on a LINE tablet of a team leader. */
  landing: string
  /** B-W2b-F6: every floor move goes through it (moves.ts): with the network gone it never ends on the browser's error page. */
  router: Pick<FloorMoves, 'push' | 'replace'>
  /** Holds a page whole while there is a network, so a move to it opens where there is none (moves.ts holds the fixed ones). No move. */
  holdPage: (path: string) => void
  /** The offline queue: actions saved here first, sent in order (queue/queue.ts). */
  queue: FloorQueue
  queueSnapshot: QueueSnapshot
  /** The person's counts and the tablet's label numbers, as the shell shows them. */
  shellQueue: ShellQueue
  /** The version this page runs, the server's latest, and what an update waits for (B-W2a-42). */
  appUpdate: UpdateSnapshot & { step: UpdateStep }
}

/** A crew's step: the next person joins, or a member takes the tablet (tap on their chip, then badge or PIN). */
export type CrewStep = { readonly kind: 'join' } | { readonly kind: 'switch'; readonly workerId: string; readonly name: string }

/** Chrome's `beforeinstallprompt` event (not in the DOM types). */
export interface InstallPrompt extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const NO_PERMISSIONS: readonly string[] = []
const FloorContext = createContext<FloorStore | null>(null)

export function useFloor(): FloorStore {
  const store = useContext(FloorContext)
  if (!store) throw new Error('useFloor() outside the floor app')
  return store
}

/** The router of every floor screen. */
export function useFloorRouter(): FloorStore['router'] {
  return useFloor().router
}

const subscribeOnline = (notify: () => void) => {
  window.addEventListener('online', notify)
  window.addEventListener('offline', notify)
  return () => {
    window.removeEventListener('online', notify)
    window.removeEventListener('offline', notify)
  }
}
const useOnline = () =>
  useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  )

type Load = { status: 'loading' } | { status: 'ready'; device: DeviceInfo | null; me: FloorMe | null } | { status: 'unavailable' }

const ENROL = '/floor/enrol'
const SIGN_IN = '/floor/sign-in'
const NOTICE = '/floor/notice'
const HOME = '/floor'
const SYNC = '/floor/sync'
/** B-W2b-67: Clock in & out (SCR-170), open with nobody signed in. */
const CLOCK = '/floor/clock'
/** B-W2b-68: My day (SCR-171), the operator's menu on a home with no tile for it. */
const MY_DAY = '/floor/myday'
/** B-W2b-70: Call for help (SCR-172), the frame's Help button; the Line view (SCR-168), where a LINE tablet lands. */
const HELP = '/floor/help'
/** Pages that are about help themselves: their windows have no second Help. */
const ABOUT_HELP = new Set([HELP, '/floor/incident'])
/** The pages that say themselves where the call for a person hurt stands. */
const SAYS_UNSENT: ReadonlySet<string> = new Set([TASK_ROUTES.help, TASK_ROUTES.incident])
const LINE_VIEW = '/floor/lineview'
/** B-W2b-66: a DISPLAY device's page (SCR-173). */
const DISPLAY = '/floor/display'
/** While the app is open, the queue tries to send this often (it sends at once when the network comes back). */
const QUEUE_TIMER_MS = 20_000
const UNAVAILABLE_RETRY_MS = 15_000
const PRESS_AGAIN_MS = 5_000
const SIGN_OUT_AGAIN_MS = 10_000

const NO_IDS: readonly string[] = []
/** Is this the page of that address? By the page that is drawn: in the moment of a move the address is still the old one. */
const isHere = (path: string, pathname: string): boolean => path.split('?')[0] === pathname && (typeof window === 'undefined' || window.location.pathname !== pathname || `${pathname}${window.location.search}` === path)

const EVERY_FLOOR_LIST: readonly string[] = [...FLOOR_NAMESPACES, ...FLOOR_SHARED_LISTS]

/** PLT-242: the browser keeps the tablet's data (persist), and the room left (estimate); unknown where it cannot say. */
async function storageState(): Promise<{ persisted: boolean | null; freeMb: number | null }> {
  try {
    const storage = navigator.storage
    if (!storage) return { persisted: null, freeMb: null }
    const persisted = (await storage.persisted?.()) || ((await storage.persist?.()) ?? null)
    const estimate = await storage.estimate?.()
    const freeMb = estimate?.quota !== undefined && estimate.usage !== undefined ? Math.floor((estimate.quota - estimate.usage) / 1_048_576) : null
    return { persisted: persisted ?? null, freeMb }
  } catch {
    return { persisted: null, freeMb: null }
  }
}

export function FloorApp({ appVersion, usedIn = null, urduFont, children }: { appVersion: string; /** The language this browser was used in last (its cookie, read by the server): the first page brings the words of that one. */ usedIn?: FloorLocale | null; /** owb-fl7: the Urdu font's family (next/font, the floor layout). */ urduFont?: string; children: ReactNode }) {
  // Fix round 21 Dec (FR-8, F4): why the server last ended the session (the last 401's own reason), for the sign-in screen's words.
  const lastEnd = useRef<'idle' | 'ended' | null>(null)
  // An own phone stays signed in for a whole shift: "do it anyway" asks its person's PIN, one window for every screen (own-phone/pin-gate).
  const pinGate = useMemo(() => new PinGate(), [])
  const server = useMemo(() => new ServerWatch(apiAnswers), [])
  const api = useMemo(
    () =>
      withPinGate(
        watchSignedOut(watchServer(browserApi({ handedOn: true }), server), (why) => {
          lastEnd.current = why
        }),
        pinGate,
      ),
    [pinGate, server],
  )
  const nextRouter = useRouter()
  /** The pages this device holds whole: they open with no network (moves.ts). */
  const holds = useRef(new Set<string>())
  const holdPage = useCallback(
    (path: string) => {
      holds.current.add(path)
      nextRouter.prefetch(path, { kind: PrefetchKind.FULL })
    },
    [nextRouter],
  )
  const [moveHeld, setMoveHeld] = useState(false)
  /** Help, or the report of an accident, is not on this device and there is no network: the red button and the number stand on this page, until the person goes on. */
  const [hurtHere, setHurtHere] = useState<HurtHereAsked | null>(null)
  const ownNow = useRef<readonly string[]>([])
  const justPressed = useRef(false)
  /** Signing out would leave a report behind: the question (leave-page.ts). */
  const leavePage = useMemo(() => new LeavePage(), [])
  const leaving = useSyncExternalStore(leavePage.subscribe, leavePage.getSnapshot, () => null)
  const router = useMemo(
    () =>
      new FloorMoves({
        push: (path) => nextRouter.push(path),
        replace: (path) => nextRouter.replace(path),
        at: () => `${window.location.pathname}${window.location.search}`,
        reachable: serverAnswers,
        away: () => !navigator.onLine || server.isAway(),
        holds: (path) => holds.current.has(path.split('?')[0]!),
        held: (held, to) => {
          setMoveHeld(held)
          if (held) sayTakenBack()
          if (!held || !ABOUT_HELP.has((to ?? '').split('?')[0]!)) return
          const known = justPressed.current ? [] : ownNow.current
          justPressed.current = false
          setHurtHere((now) => ({ failed: now?.failed ?? false, known }))
        },
      }),
    [nextRouter, server],
  )
  const pathname = usePathname()
  // A page that was open stays on this device for a day (each page.tsx unstable_dynamicStaleTime).
  useEffect(() => void holds.current.add(pathname), [pathname])
  useEffect(() => {
    justPressed.current = false
    setHurtHere(null)
  }, [pathname])
  // No network, or the server away: for every page the same (server-watch.ts).
  const serverAway = useSyncExternalStore(server.subscribe, server.isAway, () => false)
  const online = useOnline() && !serverAway
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  // The language this browser was used in (the cookie), the phone's own, and the one chosen on this screen while nobody is signed in.
  const [used, setUsed] = useState<FloorLocale | null>(usedIn)
  const [phoneSpeaks, setPhoneSpeaks] = useState<readonly string[]>([])
  const [chosen, setChosen] = useState<FloorLocale | null>(null)
  // A phone or tablet just set up: its screens speak the site's language at once, before the app reads the device again.
  const [justSetUp, setJustSetUp] = useState<DeviceInfo | null>(null)
  // Who sets it up reads its steps to the end in the language they began in; after them the screens speak the site's.
  const [setUpIn, setSetUpIn] = useState<FloorLocale | null>(null)
  const [sessionLocale, setSessionLocale] = useState<FloorLocale | null>(null)
  // owr-s5-f4 (look18 N6): the session's language is kept in the tab for THIS session (./session-locale), so a reload keeps it.
  const sessionMemory = useMemo(() => sessionLocaleMemory(), [])
  const [signedOut, setSignedOut] = useState<SignedOutWhy>(null)
  const [ui, setUi] = useState<{ menu: boolean; help: boolean; language: boolean }>({ menu: false, help: false, language: false })
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null)
  const [switched, setSwitched] = useState<{ from: string; to: string } | null>(null)
  const [installPrompt, setInstallPrompt] = useState<InstallPrompt | null>(null)
  const [crewStep, setCrewStep] = useState<CrewStep | null>(null)
  const [crewLeft, setCrewLeft] = useState<CrewView | null>(null)
  const [arriving, setArriving] = useState(false)
  const scan = useRef<string | null>(null)
  // B-W2b-67: where the welcome cards end: the job they opened, else (null) the person's landing.
  const arrivalTo = useRef<string | null>(null)
  // owr-s5-n2: the gate's look at a signed-in person on this page load is still to settle (gate.ts noticeOnLoad); once per load.
  const loadLook = useRef(true)
  // The page of the accident, asked for by a touched notice while its person was signed out (gate.ts askedPage).
  const accident = useRef<AskedPage | null>(null)
  // Until the PIN is typed, the number stands over the keys: the notice that said it is gone with the touch.
  const [afterTouch, setAfterTouch] = useState(false)
  const queue = useMemo(() => new FloorQueue(browserStorage(), api), [api])
  const queueSnapshot = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot)
  const kept = useMemo(() => new KeptClocks(browserKeptStorage(), keptSender(api)), [api])
  const keptSnapshot = useSyncExternalStore(kept.subscribe, kept.getSnapshot, kept.getSnapshot)
  const presses = useMemo(() => new WaitingPresses(pressStorage()), [])
  const pressesNow = useSyncExternalStore(presses.subscribe, presses.getSnapshot, presses.getSnapshot)
  const unsent = useMemo(
    () =>
      new UnsentReports({
        send: (body, key, still) => sendWithoutName(api, body, key, still),
        read: (incidentId) => readReport(api, incidentId),
        photo: (incidentId, blob, name, way, still) => uploadPhoto(api, incidentId, blob, name, way, still),
        signedOut: () => void endedNow.current(),
      }),
    [api],
  )
  const unsentNow = useSyncExternalStore(unsent.subscribe, unsent.getSnapshot, unsent.getSnapshot)
  const returnPhotos = useMemo(
    () =>
      new WaitingPhotos(async (photo, still) => {
        const answer = await uploadReturnPhoto(api, photo.returnId, photo.target, photo.blob, photo.name, photo.way, still)
        if (answer.ok) return null
        if (answer.problem.kind === 'signedOut' && still()) void endedNow.current()
        return notSentOf(answer.problem)
      }),
    [api],
  )
  const returnPhotosNow = useSyncExternalStore(returnPhotos.subscribe, returnPhotos.getSnapshot, returnPhotos.getSnapshot)

  const updater = useMemo(() => new AppUpdater(appVersion), [appVersion])
  const updateSnapshot = useSyncExternalStore(updater.subscribe, updater.getSnapshot, updater.getSnapshot)
  const reporter = useMemo(() => new DeviceReporter((state) => sendDeviceState(api, state)), [api])

  const device = load.status === 'ready' ? load.device : null
  const me = load.status === 'ready' ? load.me : null
  // Another person at this tablet, or nobody: the labels that the one before printed are not offered to them.
  useEffect(() => forgetLabels, [me?.worker.id])
  const sessionKey = me ? sessionKeyOf(me) : null
  // owr-s5-f4 (look18 N6; floor.json languageDialog.signedIn "until you sign out"): after a reload (or a crew switch) the language this
  // session chose comes back; another session (another person, a new sign-in) reads none; nobody signed in: nothing stays.
  useEffect(() => {
    if (load.status !== 'ready') return
    if (sessionKey === null) return forgetSessionLocales(sessionMemory)
    setSessionLocale(readSessionLocale(sessionMemory, sessionKey))
  }, [load.status, sessionKey, sessionMemory])
  const undo = useSyncExternalStore(undoStore.subscribe, undoStore.getSnapshot, undoStore.getSnapshot)
  const undoPerson = me?.worker.id ?? null
  // owb-fl6: another person on the device sees nothing of the one before.
  useEffect(() => undoStore.forget(undoPerson), [undoPerson])
  // "All used?" after the Done of a basket that was cut; a Done that was taken back asks nothing any more.
  const usedAsk = useSyncExternalStore(usedStore.subscribe, usedStore.getSnapshot, usedStore.getSnapshot)
  useEffect(() => usedStore.forget(undoPerson), [undoPerson])
  const justDone = undo.entry?.kind === 'done' && undo.entry.personId === undoPerson ? undo.entry : null
  const justDoneId = justDone?.id ?? null
  const justDoneRef = useRef(justDone)
  justDoneRef.current = justDone
  useEffect(() => {
    if (justDoneId !== null && undoPerson !== null && justDoneRef.current) void usedStore.ask(api, undoPerson, justDoneRef.current)
  }, [api, justDoneId, undoPerson])
  const takenBack = undo.changes
  useEffect(() => usedStore.unasked(), [takenBack])
  // Whose PIN signs a quality check now, and until when: gone with the person (basket/check/check-pin).
  useEffect(() => keepCheckPin(me ? { name: me.worker.displayName, until: me.session.checkUntil ?? null } : null), [me])
  // A share-out, or something told, that waited here has its answer: the bar never goes on saying that it waits.
  const keptShare = undo.entry?.kind === 'give' || undo.entry?.kind === 'told' ? (undo.entry.kept?.clientEventId ?? null) : null
  const keptAnswer = keptShare === null ? undefined : queueSnapshot.items.find((item) => item.clientEventId === keptShare)
  useEffect(() => {
    if (keptShare === null || !keptAnswer) return
    if (keptAnswer.state === 'recorded' && keptAnswer.result) undoStore.settle(keptShare, keptAnswer.result.id)
    if (keptAnswer.state === 'refused' && keptAnswer.refusal?.final) undoStore.settle(keptShare, null)
  }, [keptShare, keptAnswer])
  const undoIds = undo.entry?.kind === 'move' ? (undo.entry.kept ?? NO_IDS) : undo.entry?.kind === 'done' || undo.entry?.kind === 'startFor' ? (undo.entry.kept ? [undo.entry.kept] : NO_IDS) : NO_IDS
  useWhenGone(queueSnapshot.items, undoIds, undoStore.went)
  // owb-fl-lm1: the phone's frame on this page, and the bar page last opened (a basket page marks it; Back goes there).
  // owr-s5-4 (R6 D8): a tablet at a production station takes it on the basket pages too (its station's mode says which station).
  const phoneOn = phoneFrameOn({ mode: me?.device.mode, stationMode: me ? modeOf(me.device.station, me.device.mode) : null, signedIn: me !== null, pinMustChange: Boolean(me?.pinMustChange), permissions: me?.permissions ?? [], path: pathname })
  const lastPage = useRef<PhonePage | null>(null)
  const chatTab = useFloorChatTab() // owr-s5-3: null while the site's floor chat is not ON (no tab)
  useEffect(() => {
    const page = phonePageOf(pathname)
    if (page) lastPage.current = page
  }, [pathname])
  const numberKinds = useMemo(() => numberKindsOf(me?.permissions ?? []), [me?.permissions])
  // owr-a-gh7 (glitch hunt A3): the site's clock for every floor time (format.ts), set before the screens draw.
  setFloorTimeZone(me?.site.timeZone ?? device?.site.timeZone)
  const shellQueue = shellQueueOf(queueSnapshot, { workerId: me?.worker.id ?? null, numberKinds }, { now: new Date(), timeZone: floorTimeZone() })

  const reload = useCallback(async () => {
    // B-W2b-F56: the operator is asked only when the device says someone is signed in on it (no 401 logged before a sign-in).
    const answer = await fetchFloorState(api)
    if (!answer.ok) return setLoad({ status: 'unavailable' })
    setLoad({ status: 'ready', device: answer.value.device, me: answer.value.me })
  }, [api])

  useEffect(() => {
    setUsed(((value) => (isFloorLocale(value) ? value : null))(readCookie(LOCALE_COOKIE)))
    setPhoneSpeaks(navigator.languages ?? [])
    void reload()
    const keep = (event: Event) => {
      event.preventDefault()
      setInstallPrompt(event as InstallPrompt)
    }
    window.addEventListener('beforeinstallprompt', keep)
    return () => window.removeEventListener('beforeinstallprompt', keep)
  }, [reload])

  // A sign-out that the server did not hear is said again as soon as it can be, so that nobody waits for it (owed-sign-out.ts).
  const nobody = load.status === 'ready' && load.me === null
  useEffect(() => {
    if (!online || !nobody) return
    const say = () => void payOwedSignOut(api)
    say()
    const timer = window.setInterval(say, SIGN_OUT_AGAIN_MS)
    return () => window.clearInterval(timer)
  }, [api, online, nobody])

  // The queue: read what the tablet kept, then send when the network or the screen comes back, and on a timer.
  useEffect(() => {
    void queue.start().then(() => queue.setOnline(navigator.onLine))
    // B-W2b-67: badges kept at a kiosk go with the same beats (a kiosk has nobody signed in, so the queue itself waits).
    void kept.start().then(() => (navigator.onLine ? kept.flush() : undefined))
    const online = () => {
      queue.setOnline(navigator.onLine)
      if (navigator.onLine) void kept.flush()
    }
    const visible = () => {
      if (document.visibilityState !== 'visible') return
      void queue.sync()
      if (navigator.onLine) void kept.flush()
    }
    window.addEventListener('online', online)
    window.addEventListener('offline', online)
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('focus', visible)
    const timer = window.setInterval(() => {
      void queue.sync()
      if (navigator.onLine) void kept.flush()
    }, QUEUE_TIMER_MS)
    // PLT-242: ask the browser to keep the tablet's data, and see how much room is left.
    void storageState().then((state) => queue.setStorage(state))
    // The test seam of the live check (never in a deployed build): the real queue, driven like a screen drives it. `next dev`
    // has it, and so does the browser golden flow's own build (fx-8: FACTORY_WEB_BROWSER_FLOW_BUILD, next.config.ts).
    if (process.env.NODE_ENV !== 'production' || process.env.FACTORY_WEB_BROWSER_FLOW_BUILD === '1') (window as unknown as { __nexusFloorQueue?: FloorQueue }).__nexusFloorQueue = queue
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('offline', online)
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('focus', visible)
      window.clearInterval(timer)
    }
  }, [queue, kept])
  // What the warehouse pressed and nobody answered goes again while its person is signed in, whatever page is open.
  const pressesOf = me && !me.pinMustChange ? me.worker.id : null
  const pressWaits = pressesNow.waiting.some((press) => press.person === pressesOf && press.refused === undefined)
  useEffect(() => {
    if (!online || !pressWaits) return
    presses.beat(pressesOf)
    const timer = window.setInterval(() => presses.beat(pressesOf), PRESS_AGAIN_MS)
    return () => window.clearInterval(timer)
  }, [presses, pressesOf, pressWaits, online])

  // A report of an accident goes on by itself too, while its person is signed in (tasks/incident/unsent.ts).
  useEffect(() => unsent.setContext(pressesOf, online), [unsent, pressesOf, online])
  useEffect(() => returnPhotos.setContext(pressesOf, online), [returnPhotos, pressesOf, online])
  useEffect(() => unsent.queueSays(queueSnapshot), [unsent, queueSnapshot])
  const personHere = me?.worker.id ?? null
  const leaves = leftBehind(unsentNow, personHere) ?? (leavesPhotos(returnPhotosNow, personHere) ? ('returnPhoto' as const) : null)
  useEffect(() => {
    leavePage.holds(leaves)
    return () => leavePage.holds(null)
  }, [leavePage, leaves, personHere])
  // The browser's own question, before the app is loaded anew or closed: nothing of these is written on the device.
  const lostByLoad = lostByLoading(unsentNow).length + returnsWaiting(returnPhotosNow) > 0
  useEffect(() => {
    if (!lostByLoad) return
    const ask = (event: BeforeUnloadEvent) => (loadsItself() ? undefined : event.preventDefault())
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [lostByLoad])
  useEffect(() => {
    document.documentElement.dataset[HOLDS] = String(leaves !== null)
    // The app itself is gone, and the report with it: a broken page waits for nothing.
    return () => void delete document.documentElement.dataset[HOLDS]
  }, [leaves])

  // The server is back: what waits goes at once, not with the next beat.
  const wasAway = useRef(false)
  useEffect(() => {
    if (wasAway.current && !serverAway && navigator.onLine) {
      void queue.sync()
      void kept.flush()
    }
    wasAway.current = serverAway
  }, [serverAway, queue, kept])
  useEffect(() => {
    queue.setContext({ deviceId: device?.device.id ?? null, workerId: me && !me.pinMustChange ? me.worker.id : null, numberKinds })
  }, [queue, device?.device.id, me, numberKinds])

  // Safe app updates (B-W2a-42): ask for the server's version at start, on a timer, back in view and after each send;
  // take a newer one only when updateStep says nothing can be lost.
  // A press survives the reload of an update; only one that is on its way for the person at the screen is worth waiting for.
  const queued = queuedCount(queueSnapshot.items) + keptSnapshot.waiting + pressesNow.waiting.filter((press) => press.person === pressesOf && press.refused === undefined && !press.needsPage).length
  // A new version waits for a report without a name too. What the device tells the office, and what its own page says of the update, does not count it: a number
  // that falls in the second the report arrives names the device, and on an own phone its person.
  const versionNow = { running: appVersion, latest: updateSnapshot.latest, sending: queueSnapshot.sending, online, path: pathname, triedFor: updateSnapshot.triedFor }
  const held = queued + keepsVersion(unsentNow) + photosKeepVersion(returnPhotosNow)
  const saidStep = updateStep({ ...versionNow, queued })
  const step = updateStep({ ...versionNow, queued: held })
  useEffect(() => {
    void updater.check()
    const timer = window.setInterval(() => void updater.check(), VERSION_CHECK_MS)
    const visible = () => {
      if (document.visibilityState === 'visible') void updater.check()
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [updater])
  useEffect(() => {
    if (queueSnapshot.lastSentAt) void updater.check()
  }, [updater, queueSnapshot.lastSentAt])
  useEffect(() => {
    if (step === 'apply') updater.apply()
  }, [updater, step])
  // The reload brought the old version once more: a person at a screen at rest is told, and presses when they like.
  const tellVersion = mayTakeByHand({ ...versionNow, queued: held })
  useEffect(() => sayNewVersion(tellVersion), [tellVersion])

  // The tablet's own state for the office (B-W2a-42): at start, when the queue empties or fills, and every few minutes.
  const queuedNow = useRef(queued)
  queuedNow.current = queued
  const deviceId = device?.device.id ?? null
  const queueEmpty = queued === 0
  useEffect(() => {
    if (!deviceId) return
    const tick = async () => {
      const battery = await readBattery()
      await reporter.report({ appVersion, batteryPercent: battery.percent, batteryCharging: battery.charging, queuedActions: queuedNow.current, network: readNetwork() })
    }
    void tick()
    const timer = window.setInterval(() => void tick(), 60_000)
    return () => window.clearInterval(timer)
  }, [reporter, deviceId, appVersion, queueEmpty])

  const setDevice = useCallback((next: DeviceInfo) => setLoad((current) => ({ status: 'ready', device: next, me: current.status === 'ready' ? current.me : null })), [])
  const setMe = useCallback((next: FloorMe | null, why: SignedOutWhy = null) => {
    setLoad((current) => (current.status === 'ready' ? { ...current, me: next } : current))
    if (next === null) {
      setSignedOut(why)
      setSessionLocale(null)
      forgetSessionLocales(sessionMemory) // owr-s5-f4 (N6): never kept after sign-out
      forgetAllDepartments() // N27: a leader's All departments, never kept after sign-out
      forgetIncidentStart() // the names of the people of the site
      setSwitched(null)
      setArriving(false)
      setCrewStep(null)
    } else {
      setSignedOut(null)
      setCrewLeft(null)
      lastEnd.current = null // FR-8: a reason of a session before this one never speaks for this one
    }
    setUi({ menu: false, help: false, language: false })
  }, [sessionMemory])

  const signOut = useCallback(
    async (why: Exclude<SignedOutWhy, null>) => {
      // B-W2b-67: on a crew only the active one leaves; the others stay signed in, and the sign-in screen shows them.
      // FR-24 (review B2 of FR-8b): both give up after a few seconds (api.ts SIGN_OUT_GIVE_UP_MS), so a lapsed screen, which stops
      // every tap until this returns, is never left dead by an API that hangs: it signs out all the same.
      const left = me?.crew ? await leaveCrew(api) : (await apiSignOut(api), null)
      setMe(null, why)
      setCrewLeft(left?.ok ? left.value : null)
      setPendingSwitch(null)
      router.replace(SIGN_IN)
    },
    [api, me?.crew, router, setMe],
  )

  const endTheCrew = useCallback(async () => {
    await endCrew(api)
    setMe(null, 'self')
    setPendingSwitch(null)
    router.replace(SIGN_IN)
  }, [api, router, setMe])

  const switchTo = useCallback(
    async (badgeCode: string): Promise<FloorProblem | null> => {
      if (!device || !me) return null
      if (!device.signIn.badgeOnly) {
        setPendingSwitch(badgeCode)
        router.push(SIGN_IN)
        return null
      }
      const answer = await signIn(api, { badgeCode }, 'switch')
      if (!answer.ok) return answer.problem
      const from = me.worker.displayName
      setMe(answer.value)
      // B-W2b-67: on a crew nobody signed out: the strip shows who is on now.
      if (answer.value.crew) {
        router.replace(answer.value.notice.due ? NOTICE : HOME)
        return null
      }
      setSwitched({ from, to: answer.value.worker.displayName })
      arrivalTo.current = null
      setArriving(true)
      router.replace(answer.value.notice.due ? NOTICE : SIGN_IN)
      return null
    },
    [api, device, me, router, setMe],
  )

  // FR-8 (review N5): whether someone is signed in on this screen now (sessionEnded's own check, without a new callback each time).
  const signedInNow = useRef(false)
  signedInNow.current = me !== null
  const sessionEnded = useCallback(async () => {
    // FR-8 (F4, N5): the last 401 that ended it says why (kept until the next sign-in) — idle time gets the idle words, anything
    // else "shift end, or the office". Already signed out (a second call, a late page's 401): nothing changes, not even the words.
    if (!signedInNow.current) return
    signedInNow.current = false
    setMe(null, lastEnd.current ?? 'ended')
    setPendingSwitch(null)
    await reload()
  }, [reload, setMe])

  // "Done" pressed twice never meets the "Undo" that stands there now.
  useEffect(() => guardSamePlace(), [])
  // B-W2b-F6: the pages a worker moves between, held whole while online (moves.ts): from the start, as a kiosk's clock opens with
  // nobody signed in. A line board has no moves.
  const holdsPages = device !== null && device.rules?.landing !== 'LINE_BOARD'
  useEffect(() => {
    if (!online || !holdsPages) return
    let gone = false
    const hold = () => {
      // For a person who is hurt, whatever happens to the network: these two at once and alone. Next brings the outline of every page that was asked for
      // before the whole of one, and the one asked last first, so in the same breath as the others they came late.
      for (const path of ABOUT_HELP) holdPage(path)
      void pageTurns()
        .comes()
        .then(() => {
          if (!gone) for (const path of FLOOR_PAGES) if (!ABOUT_HELP.has(path)) holdPage(path)
        })
    }
    hold()
    const timer = window.setInterval(hold, PREFETCH_EVERY_MS)
    return () => {
      gone = true
      window.clearInterval(timer)
    }
  }, [holdPage, online, holdsPages])
  // B-W2b-143: the safety data sheets the cabinet QR opens are kept on the tablet while online with someone signed in (the API
  // asks floor.work), on the same beat, so a tablet that never opened the cabinet page still reads them with the network gone.
  const keepsSheets = holdsPages && me !== null && me.permissions.includes('floor.work')
  useEffect(() => {
    if (!online || !keepsSheets) return
    // pdf.js too, once the pack holds a sheet: a sheet the tablet keeps then opens offline even when the cabinet page never opened online.
    const keep = () => void refreshKept(api, tabletKeeper()).then((kept) => (kept.pack.chemicals.some((chemical) => chemical.current.length > 0) ? warmPdfReader() : undefined)).catch(() => undefined)
    keep()
    const timer = window.setInterval(keep, PREFETCH_EVERY_MS)
    return () => window.clearInterval(timer)
  }, [api, online, keepsSheets])
  useEffect(() => router.arrived(), [router, pathname])

  // The screen's language: the operator's (or the one they chose for this session), else the one picked here, else the site's main one.
  // owb-fl7 (pick J): Urdu only where the site's floor languages list it; its words are Urdu over English (`locale` = the base).
  const known = device ?? justSetUp
  const siteLocales = me?.site.floorLocales ?? known?.site.floorLocales ?? null
  const starting = load.status === 'loading' && !me
  const settingUp = !me && pathname === ENROL ? (chosen ?? setUpIn) : null
  // What it speaks to whoever comes next: said in the set-up before it changes.
  const signedOutIn = signedOutLocale({ chosen, own: load.status === 'ready' ? ownPersonOf(device)?.locale : justSetUp ? ownPersonOf(justSetUp)?.locale : used, used, phone: phoneSpeaks, tenant: known?.defaultLocale, site: known ? (siteLocales ?? []) : null })
  const asked = settingUp ?? (starting && used ? used : me ? (sessionLocale ?? floorLocale({ person: me.worker.locale, tenant: known?.defaultLocale, site: siteLocales })) : signedOutIn)
  // Its words come once, before the floor starts, and stay for the time without a network. Another language (somebody else signs in, the picker): the
  // screen keeps the one it has until the new words are here.
  const lists = starting && !used ? STARTING_LISTS : FLOOR_NAMESPACES // a phone nobody used yet: its language is known in a moment
  const here = useListsHere(asked, lists === FLOOR_NAMESPACES ? FLOOR_PACK : lists, lists === FLOOR_NAMESPACES ? { pack: 'floor' } : {})
  const said = useRef<{ readonly language: FloorLocale; readonly lists: readonly string[] }>({ language: asked, lists })
  if (here) said.current = { language: asked, lists }
  const { language: spoken, lists: spokenLists } = said.current
  const started = useRef(false)
  const starts = load.status === 'ready' && (here || started.current)
  if (starts) started.current = true
  // The words of the people before stay on the phone too (languages-kept.ts), brought when it is quiet.
  const [heldFor, setHeldFor] = useState<readonly FloorLocale[]>([])
  const own = me ? asked : null
  useEffect(() => setHeldFor(own ? keepLanguage(phoneStore(), own) : languagesKept(phoneStore())), [own])
  const others = heldFor.filter((language) => language !== spoken)
  const locale = baseLocaleOf(spoken)
  // "This phone" on a phone: from the device's own mode and kind; before it is known (the enrolment), a phone's narrow screen says it.
  const [narrow, setNarrow] = useState(false)
  useEffect(() => setNarrow(window.matchMedia('(max-width: 599px)').matches), [])
  const word = floorDeviceOf({ mode: me?.device.mode ?? device?.device.mode ?? null, kind: device?.device.kind ?? null })
  const inHand: FloorDeviceWord = device === null && narrow ? 'phone' : word
  const messages = useMemo(() => wordsForDevice(messagesFor(spoken, spokenLists), spoken, inHand), [spoken, spokenLists, inHand])
  useEffect(() => {
    const html = document.documentElement
    html.lang = spoken
    html.dataset[SPEAKS] = spoken
    // owb-fl7: Urdu reads right to left — the floor's root only (this app; the office never sets it). Pop-ups portalled to <body>
    // follow, as they follow the density. The Urdu font is applied by `:lang(ur)` (floor.css).
    html.dir = dirOf(spoken)
    if (urduFont) html.style.setProperty('--fw-font-urdu', urduFont)
    // Pop-ups portalled to <body> follow the floor's density (DS densityAttrs).
    html.setAttribute('data-density', 'floor')
    return () => {
      html.removeAttribute('data-density')
      html.removeAttribute('dir')
    }
  }, [spoken, urduFont])

  // Where each state belongs.
  useEffect(() => {
    if (load.status !== 'ready') return
    if (!device) {
      if (pathname !== ENROL) router.replace(ENROL)
      return
    }
    // B-W2b-66 (design floor.display): a line board signs nobody in; it opens the board, also by itself after a power cut.
    if (device.rules?.landing === 'LINE_BOARD') {
      if (pathname !== DISPLAY && pathname !== ENROL) router.replace(DISPLAY)
      return
    }
    // owr-a-gh-floor-pages (S2's visual review V15-P09): any other device that lands on the line board's page ("This device is not a
    // board", no way out) goes Home, or to sign-in.
    if (pathname === DISPLAY) {
      router.replace(me ? HOME : SIGN_IN)
      return
    }
    if (!me) {
      const touched = accident.current === null ? askedPage({ firstLook: loadLook.current, ownPhone: device.device.mode === 'PHONE', pathname, incident: TASK_ROUTES.incident }, Date.now()) : null
      if (touched) {
        accident.current = touched
        setAfterTouch(true)
      }
      if (pathname !== SIGN_IN && pathname !== ENROL && pathname !== CLOCK) router.replace(SIGN_IN)
      return
    }
    setAfterTouch(false)
    if (me.pinMustChange) {
      if (pathname !== SIGN_IN) router.replace(SIGN_IN)
      return
    }
    // owr-s5-n2 (look17b): a page load (a reload, a typed address) with a due worker notice opens the notice, from any floor page but the
    // notice and sign-in — once per load (gate.ts noticeOnLoad), so Home unread is never sent back to it.
    if (loadLook.current) {
      const look = noticeOnLoad({ noticeDue: me.notice.due, pathname, moveHeld, notice: NOTICE, signIn: SIGN_IN })
      if (look.settled) loadLook.current = false
      if (look.to) {
        router.replace(look.to)
        return
      }
    }
    if (pathname === SIGN_IN) {
      // W1-BGF: the decision in floor/gate.ts; `moveHeld` in the deps: a move taken back is tried again when its words go.
      const next = leaveSignIn({
        noticeDue: me.notice.due,
        arriving,
        pendingSwitch: !!pendingSwitch,
        crewStep: !!crewStep,
        moveHeld,
        arrivalTo: arrivalTo.current ?? stillAsked(accident.current, Date.now()),
        landing: device.rules?.landing === 'LINE_VIEW' && me.permissions.includes('floor.lead') ? LINE_VIEW : HOME,
        notice: NOTICE,
      })
      if (next) router.replace(next)
      if (next !== null && next === accident.current?.path) accident.current = null
    }
  }, [load.status, device, me, pathname, pendingSwitch, crewStep, arriving, moveHeld, router])

  // B-W2b-66: nobody presses Try again on a wall screen: while the server does not answer, the app keeps asking.
  useEffect(() => {
    if (load.status !== 'unavailable') return
    const timer = window.setTimeout(() => void reload(), UNAVAILABLE_RETRY_MS)
    return () => window.clearTimeout(timer)
  }, [load, reload])

  // FR-8 (review N3): the site's idle minutes as the server last said them for this session (the office may change them while
  // someone works); until then the sign-in's. FR-8b (R3): the heartbeat reports only fewer minutes; a raise counts from the next
  // sign-in, so the screen never holds longer than the server.
  const [minutesSaid, setMinutesSaid] = useState<{ key: string; minutes: number } | null>(null)
  const idleMinutes = me ? (minutesSaid !== null && minutesSaid.key === sessionKey ? minutesSaid.minutes : me.session.idleMinutes) : null
  // FR-8 (review S2): one idle sign-out per session, whoever sees it first: the screen's countdown, or a screen that slept through it.
  const idleOutOf = useRef<string | null>(null)
  const idleOut = useCallback(() => {
    if (sessionKey === null || idleOutOf.current === sessionKey) return
    idleOutOf.current = sessionKey
    void signOut('idle')
  }, [sessionKey, signOut])
  const idle = useIdleSignOut({
    idleMs: idleWarnAfterMs(idleMinutes ?? 10),
    warnMs: IDLE_WARN_MS,
    enabled: me !== null,
    onSignOut: idleOut,
  })

  // Fix round 21 Dec (FR-8, R3 #10): the idle heartbeat (session-heartbeat.ts). Touches while the warning shows do not count (as
  // for the screen's own timer); "I am here" asks at once (the frame's `stay`). Offline: nothing is sent, nothing queued. A screen
  // that slept through its own sign-out signs out when it wakes or is touched, before anything else hears that event (S2), and
  // the tap's click goes nowhere (FR-8b, R2); a wall clock set forward while the page was in view signs nobody out (R1).
  const warningNow = useRef(false)
  warningNow.current = idle.warning
  const endedNow = useRef(sessionEnded)
  endedNow.current = sessionEnded
  const lapseNow = useRef(idleOut)
  lapseNow.current = idleOut
  const minutesNow = useRef<(minutes: number) => void>(() => undefined)
  minutesNow.current = (minutes: number) => setMinutesSaid(sessionKey === null ? null : { key: sessionKey, minutes })
  // The office chose this person's job, or another one, while they stand here: the screen follows.
  // Only what is known of them changes: a window that stands open (Help) stays under the finger.
  const newsOfMe = useCallback((next: FloorMe) => setLoad((current) => (current.status === 'ready' && current.me?.worker.id === next.worker.id ? { ...current, me: next } : current)), [])
  const rightsHeard = useRightsNow({ me, api, online, take: newsOfMe, ended: () => void endedNow.current() })
  const heartbeat = useMemo(
    () =>
      new SessionHeartbeat({
        ping: (timeoutMs) => pingSession(api, timeoutMs, rightsHeard),
        online: () => navigator.onLine,
        ended: () => void endedNow.current(),
        lapsed: () => lapseNow.current(),
        minutes: (minutes) => minutesNow.current(minutes),
      }),
    [api, rightsHeard],
  )
  useEffect(() => {
    if (idleMinutes === null) return
    heartbeat.start(idleMinutes)
    const stopListening = listenForTouches(heartbeat, { target: window, warning: () => warningNow.current, hidden: () => document.visibilityState === 'hidden' })
    return () => {
      stopListening()
      heartbeat.stop()
    }
  }, [heartbeat, idleMinutes, sessionKey])

  // Somebody calls the person signed in here: on every page, by itself.
  const callsForMe = useCallsForMe({ api, queue, snapshot: queueSnapshot, person: workingPersonOf(me), permissions: me?.permissions ?? NO_PERMISSIONS, online, sessionEnded })
  // A call for a person hurt that waits on the device, of this person or pressed while nobody was signed in: every page says that nobody
  // knows of it yet.
  const hurtWaits = useMemo(() => {
    const waits = me ? queueSnapshot.items.filter((item) => isHurt(item) && item.state === 'waiting' && (item.workerId === me.worker.id || item.workerId === NOBODY)) : []
    return waits.length === 0 ? null : { ticks: queuedView(queueSnapshot, waits[0]!.clientEventId)?.ticks ?? ('saved' as const), count: waits.length, pressedAt: waits.at(-1)!.occurredAt }
  }, [me, queueSnapshot])
  ownNow.current = callsForMe.own.map((call) => call.id)
  const redHere = me !== null && !ABOUT_HELP.has(pathname) && hurtStands({ asked: hurtHere, moveHeld, online, waits: hurtWaits !== null, own: callsForMe.own })
  // Nobody is signed in, or a new person must choose their PIN first and may do nothing else yet: the device calls by itself.
  const alone = device !== null && (me === null || me.pinMustChange)
  const deviceHurt = useDeviceHurt({ api, queue, snapshot: queueSnapshot, active: alone, online })
  // The number to call for a person hurt: of this device's own site, before the sign-in too, and kept for a start with no network.
  // The sign-in brings the number (kept on the device); a page that asked the office since knows the newest (tasks/help/kept.ts).
  const signInNumber = siteNumberOf(me, device)
  const siteNumber = numberHere(me?.device.id ?? device?.device.id ?? null, signInNumber)
  const deviceKey = me?.device.id ?? device?.device.id ?? null
  useEffect(() => keepSiteNumber(deviceKey, signInNumber), [deviceKey, signInNumber])
  useEffect(() => void (document.documentElement.dataset[NUMBER] = siteNumber), [siteNumber])
  // A real reload, or a start, while no server answers: one small page says the number, instead of the browser's own.
  const reportsWait = queuedCount(queueSnapshot.items.filter((item) => !isHurt(item))) + keptSnapshot.waiting + pressesNow.waiting.length > 0
  // Nobody is signed in, and something that somebody did still waits here: only they can send it, so the page of the PIN says so.
  const leftHere = me ? 0 : queueSnapshot.items.filter((item) => item.state === 'waiting' && item.refusal === null).length + pressesNow.waiting.filter((press) => press.refused === undefined).length + returnsWaiting(returnPhotosNow) + (device?.device.mode === 'PHONE' ? lostByLoading(unsentNow).length : 0)
  useNoNetworkPage({ ready: starts && deviceKey !== null, online, waits: reportsWait, locale: spoken, number: siteNumber, messages })
  const aloneNotice = useAloneNotice({ api, active: alone, online })
  // Who answers no call, once after a sign-in: may this phone ring when they called for help and nobody comes. Only on a Home where nothing about a call stands.
  const alarmAsk = useAlarmAsk({ api, sessionEnded }, me !== null && pathname === HOME && online && !arriving && !me.notice.due && !redHere && hurtWaits === null && callsForMe.calls.length + callsForMe.own.length === 0 && callsForMe.ownClosed === null)
  const { shown: asksAlarm, yes: alarmYes, later: alarmLater } = alarmAsk
  const calledIds = useMemo<ReadonlySet<string>>(() => new Set(callsForMe.calls.map((call) => call.id)), [callsForMe.calls])
  const frame = useCallback(
    (titleKey: string, options: { showHome?: boolean; queue?: boolean; crew?: boolean } = {}) => {
      const station = device ? { name: device.device.station?.name ?? null, site: device.site.name } : null
      const model: FrameModel = {
        // owb-fl7: the picker offers the site's floor languages, the one spoken pressed.
        locale: spoken,
        locales: floorLocalesOf(siteLocales),
        operator: me ? { name: me.worker.displayName } : null,
        station,
        titleKey,
        online,
        // owr-a-gh5 (A10): the queue's last send got no answer while the browser says online (the office out of reach).
        unreachable: online && queueSnapshot.problem === 'unavailable',
        // Of Help it never says "later": the number and the red button stand here instead.
        moveHeld: moveHeld && hurtHere === null,
        asksAlarm,
        numberFirst: !me && afterTouch ? { number: deviceHurt.state?.emergency ?? siteNumber } : null,
        hurtHere: redHere ? { number: siteNumber, waits: hurtWaits, failed: hurtHere?.failed ?? false } : null,
        pending: shellQueue.pending,
        // fix round 21 Dec (FR-4, R3 #11): the no-network line's "this phone" / "this tablet" from the device's own mode and kind.
        device: word,
        refused: shellQueue.refused,
        lastSentAt: shellQueue.lastSentAt,
        queueButton: !options.queue,
        showSynced: Boolean(options.queue),
        showHome: Boolean(me && options.showHome),
        showLanguage: !me,
        menuOpen: ui.menu,
        helpOpen: ui.help,
        languageOpen: ui.language,
        // B-W2b-67: the crew strip on Home, the clock and sign-in (a job's screen keeps its height); the menu's own lines.
        crew: (options.crew ?? !options.showHome) ? (me?.crew ?? crewLeft) : null,
        // owr-s5-ov-c3b-web (C23): a team leader's Add a person never waits on a full crew (the window asks the reason).
        crewLead: Boolean(me?.permissions.includes('floor.lead')),
        menu: me ? { clock: me.permissions.includes('floor.work'), myday: me.permissions.includes('floor.work'), addPerson: Boolean(me.rules?.crew), crew: Boolean(me.crew), full: crewAddHeld(me.crew, me.permissions.includes('floor.lead')) } : undefined,
        idle: me ? { warning: idle.warning, secondsLeft: idle.secondsLeft, leaves } : undefined,
        // owb-fl-lm1 (row 24, P/fsteps.js fundoBar): not on Me, Scan and Chains; the frame places it at the foot, above the dock and the bar.
        // owr-s5-17 (look rows W-92 (2), W-14 (2)): `at` — when the change was put: the bar's short floating line stands a moment after it.
        undo: me && undoShownOn(pathname) && ((undo.entry && undo.entry.personId === me.worker.id) || undo.said) ? { entry: undo.entry, busy: undo.busy, said: undo.said, at: undo.entry?.at ?? null, asks: undo.asks } : null,
        used: me && usedShownOn(pathname, device?.device.mode === 'PHONE') && usedAsk?.personId === me.worker.id ? usedAsk : null,
        usedInPage: device?.device.mode === 'PHONE',
        leftHere: leftHere > 0 ? { count: leftHere, own: device?.device.mode === 'PHONE', opens: pressesNow.waiting.some((press) => press.refused === undefined && press.needsPage) } : null,
        presses: me ? { waiting: pressesNow.waiting.filter((press) => press.person === me.worker.id && !press.onItsWay && !isHere(press.path, pathname)), arrived: pressesNow.arrived?.person === me.worker.id ? pressesNow.arrived : null } : null,
        helpFirst: ABOUT_HELP.has(pathname),
        returnPhotos: me && !isHere(TASK_ROUTES.returnsin, pathname) ? photosOf(returnPhotosNow, me.worker.id) : null,
        unsent: me ? { line: unsentLine(unsentNow, personHere), arrived: unsentNow.arrived?.person === me.worker.id ? unsentNow.arrived.number : null, opens: true } : null,
        aloneNotice: aloneNotice ? { notice: aloneNotice, number: deviceHurt.state?.emergency ?? siteNumber } : null,
        deviceHurt: alone ? { hurt: deviceHurt, number: deviceHurt.state?.emergency ?? siteNumber } : null,
        calls: { list: callsForMe.calls, own: callsForMe.own, ownClosed: SAYS_UNSENT.has(pathname) ? null : callsForMe.ownClosed, sent: callsForMe.sent, cards: callsForMe.cards, number: siteNumber, unsent: SAYS_UNSENT.has(pathname) || redHere ? null : (hurtWaits?.ticks ?? null), onceMore: callsForMe.onceMore, opened: callsForMe.opened, closeOpened: callsForMe.closeOpened },
        phone: me && phoneOn ? { nav: phoneNavOf({ leader: me.permissions.includes('floor.lead'), onChain: Boolean(me.line?.id ?? device?.line?.id), path: pathname, from: lastPage.current, chat: chatTab }), person: me.worker.id } : null,
      }
      const onFrame = (action: FrameAction) => {
        switch (action.type) {
          case 'home':
            return router.push(HOME)
          case 'menu':
            return setUi((current) => ({ ...current, menu: action.open }))
          case 'help':
            // B-W2b-70 (design floor.help: two taps from any screen): signed in, Help is Call for help; before a sign-in, the words.
            // The open page may answer it (a basket opens the same window with the basket known: frame/help-door.ts).
            if (me && action.open) return helpDoor.open() ? undefined : router.push(HELP)
            return setUi((current) => ({ ...current, help: action.open }))
          case 'hurt-here':
            return void pressHurt({ api, queue, waiting: hurtsWaiting(queuedCalls(queueSnapshot.items), me?.worker.id ?? null, null)[0] ?? null, another: action.another }).then((pressed) => {
              setHurtHere({ failed: pressed.kind === 'failed', known: [] })
              justPressed.current = pressed.kind !== 'failed'
              // The page of the call, when this device has it after all; else the words and the button stay here.
              if (pressed.kind !== 'failed') router.push(TASK_ROUTES.incident)
            })
          case 'language':
            return setUi((current) => ({ ...current, language: action.open }))
          case 'locale':
            if (me) {
              keepSessionLocale(sessionMemory, sessionKeyOf(me), action.locale) // owr-s5-f4 (N6)
              return setSessionLocale(action.locale)
            }
            writeCookie(LOCALE_COOKIE, action.locale)
            return setChosen(action.locale)
          case 'sign-out':
            // The warning before the idle sign-out says it already.
            if (!idle.warning && leavePage.asks(() => void signOut('self'))) return setUi((current) => ({ ...current, menu: false }))
            return void signOut('self')
          case 'clock':
            setUi((current) => ({ ...current, menu: false }))
            return router.push(CLOCK)
          case 'myday':
            setUi((current) => ({ ...current, menu: false }))
            return router.push(MY_DAY)
          case 'crew-add':
            setUi((current) => ({ ...current, menu: false }))
            setCrewStep({ kind: 'join' })
            return router.push(SIGN_IN)
          case 'crew-chip':
            setCrewStep({ kind: 'switch', workerId: action.workerId, name: action.name })
            return router.push(SIGN_IN)
          case 'crew-end':
            if (leavePage.asks(() => void endTheCrew())) return setUi((current) => ({ ...current, menu: false }))
            return void endTheCrew()
          case 'stay':
            // FR-8: "I am here" reaches the server (or says at once that it already ended); too late (S2: the screen slept
            // through its own sign-out), it signs out instead and asks nothing.
            if (heartbeat.lapsed()) return
            idle.stay()
            return heartbeat.stay()
          case 'queue':
            return router.push(SYNC)
          case 'undo':
            return void runUndo(api, queue, online)
          case 'undo-close':
            return undoStore.close()
          case 'used':
            return actOnUsed(api, action.act)
          case 'undo-correct':
            return correctDoor.open({ scanId: action.scanId })
          // Video build PR-12: "Do it anyway" of the Undo's held give back — its reason goes with the same Undo, sent again; Cancel leaves it.
          case 'undo-anyway':
            undoStore.pass(action.override)
            return void runUndo(api, queue, online)
          case 'undo-anyway-close':
            return undoStore.leaveAsk()
          case 'call':
            return callsForMe.press(action.callId, action.word)
          case 'alarm-ask':
            return action.yes ? alarmYes() : alarmLater()
          case 'call-drawn':
            return callsForMe.drawn(action.callId)
          case 'call-basket':
            return router.push(basketPath(action.code))
          case 'call-own':
            followCall(action.callId)
            return router.push(HELP)
          case 'open-press':
            return router.push(action.path)
          case 'open-unsent':
            unsent.ask(action.id)
            return router.push(TASK_ROUTES.incident)
          case 'nav':
            return router.push(PHONE_PATHS[action.page])
          case 'back':
            return router.push(backPathOf(lastPage.current))
        }
      }
      return { frame: model, onFrame }
    },
    [device, me, known, siteNumber, leftHere, pressesNow, unsent, unsentNow, returnPhotosNow, leaves, leavePage, afterTouch, asksAlarm, alarmYes, alarmLater, online, queue, queueSnapshot.problem, callsForMe, hurtWaits, hurtHere, redHere, api, alone, aloneNotice, deviceHurt, moveHeld, ui, idle, heartbeat, router, signOut, endTheCrew, crewLeft, shellQueue.pending, shellQueue.refused, shellQueue.lastSentAt, undo, usedAsk, spoken, siteLocales, phoneOn, pathname, chatTab, sessionMemory],
  )

  const store: FloorStore = {
    api,
    device,
    me,
    locale,
    floorLocale: spoken,
    online,
    reload,
    setDevice,
    signedOutIn,
    speakFor: (device) => {
      setSetUpIn(said.current.language)
      setJustSetUp(device)
    },
    setMe,
    signOut,
    setStaySignedIn: async (on) => {
      const answer = await setStaySignedIn(api, on)
      if (answer === 'signedOut') await sessionEnded()
      if (answer !== 'done') return false
      // The minutes the heartbeat said belong to the switch as it was.
      setMinutesSaid(null)
      await reload()
      return true
    },
    signedOut,
    takeScan: () => {
      const code = scan.current
      scan.current = null
      return code
    },
    openScan: (code) => {
      scan.current = code
      router.push('/floor/scan')
    },
    openWith: (path, code) => {
      scan.current = code
      router.push(path)
    },
    switchTo,
    sessionEnded,
    askAlarm: alarmAsk.ask,
    pendingSwitch,
    cancelSwitch: () => {
      setPendingSwitch(null)
      router.replace(HOME)
    },
    completeSwitch: (from, to) => {
      setPendingSwitch(null)
      setSwitched({ from, to })
    },
    switched,
    installPrompt,
    frame,
    calledIds,
    crewStep,
    openCrew: (step) => {
      setCrewStep(step)
      router.push(SIGN_IN)
    },
    closeCrew: () => {
      setCrewStep(null)
      router.replace(me ? HOME : SIGN_IN)
    },
    crewDone: (joined) => {
      setCrewStep(null)
      arrivalTo.current = null
      setArriving(joined)
    },
    crewLeft,
    arriving,
    arrive: () => {
      arrivalTo.current = null
      setArriving(true)
    },
    arrived: (next) => {
      arrivalTo.current = next?.path ?? null
      scan.current = next?.code ?? null
      setArriving(false)
    },
    kept,
    keptSnapshot,
    presses,
    unsent,
    unsentNow,
    returnPhotos,
    returnPhotosNow,
    landing: device?.rules?.landing === 'LINE_VIEW' && me?.permissions.includes('floor.lead') ? LINE_VIEW : HOME,
    router,
    holdPage,
    queue,
    queueSnapshot,
    shellQueue,
    appUpdate: { ...updateSnapshot, step: saidStep },
  }

  // The red Help in the head of every window: a window covers the page's own.
  const goHelp = useRef<(close: () => void) => void>(() => undefined)
  goHelp.current = (close) => {
    if (helpDoor.fromWindow(close)) return
    if (me) router.push(HELP)
    else setUi((current) => ({ ...current, help: true }))
  }
  const [WindowHelpHere] = useState(() => ({ close }: WindowHelpProps) => <WindowHelp onPress={() => goHelp.current(close)} />)

  return (
    <I18nProvider locale={locale} messages={messages}>
      <FloorWordsProvider locale={spoken}>
        <FloorContext.Provider value={store}>
          <WordListsLater languages={[spoken]} lists={FLOOR_SHARED_LISTS} />
          {others.length > 0 ? <WordListsLater languages={others} lists={EVERY_FLOOR_LIST} /> : null}
          <WordListsLater languages={[baseLocaleOf(isFloorLocale(known?.defaultLocale) ? known.defaultLocale : 'en')]} lists={TO_THE_OFFICE_LISTS} />
          <WindowHelpContext.Provider value={ABOUT_HELP.has(pathname) ? null : WindowHelpHere}>
            <EmergencyNumber number={siteNumber}>
              {starts ? children : <Starting status={load.status === 'ready' ? 'loading' : load.status} onRetry={() => void reload()} frame={frame('start.title')} />}
              <AlarmKeeper />
              {alarmAsk.window}
              <PhoneHeadHost api={api} person={workingPersonOf(me)} on={phoneOn} online={online} locale={spoken} sessionEnded={sessionEnded} warehouse={mayBeAtWarehouse(me)} leader={Boolean(me?.permissions.includes('floor.lead'))} sessionKey={sessionKey} />
              <LeaveAsk />
              <LeavePageView lost={leaving?.lost ?? null} onStay={leavePage.stay} onLeave={leavePage.leave} />
              <PinAskHost gate={pinGate} api={api} sessionEnded={sessionEnded} />
              {me?.permissions.includes('production.scan') ? <CorrectHost /> : null}
              <FloorChatHost api={api} person={me?.worker.id ?? null} on={Boolean(me?.permissions.includes('floor.work'))} online={online} navigate={router.push} sessionEnded={sessionEnded} />
            </EmergencyNumber>
          </WindowHelpContext.Provider>
        </FloorContext.Provider>
      </FloorWordsProvider>
    </I18nProvider>
  )
}

/** The card "All used?": what its presses do. */
function actOnUsed(api: ApiClient, act: UsedAct): void {
  switch (act.type) {
    case 'yes':
      return void usedStore.say(api, null)
    case 'numbers':
      return void usedStore.say(api, act.numbers, act.sure)
    case 'open':
      return usedStore.open()
    case 'back':
      return usedStore.back()
    case 'undo':
      return void usedStore.undo(api)
    case 'close':
      return usedStore.close()
  }
}

/**
 * owb-fl6: Undo of this person's last change. A move: each of its groups (`POST /production/baskets/moves/:groupId/undo`; the server
 * takes back only what nobody moved since). S5 N25: a give (one basket or a whole order), a take back and a Start for a person: their own
 * Undo (./basket/undo/hand.ts). The bar then goes, or says why it stays.
 * owb-fl-f1c: the Undo of a move is online first, kept on the phone with no network (floor-sync `production.baskets.moveUndo`); a move
 * kept on the phone is taken back once the sync recorded it (its group comes with the answer); before that the bar says it waits.
 * owr-s5-10 step 2: a Done, the scans' own undo of its report (./basket/undo/done.ts), the same way online and kept.
 * Video build PR-12: a give back held by warnings (the person lacks the skill …) asks "Do it anyway" on the bar (the store's `ask`).
 */
async function runUndo(api: ApiClient, queue: FloorQueue, online: boolean): Promise<void> {
  const { entry, busy } = undoStore.getSnapshot()
  if (!entry || busy) return
  undoStore.start()
  if (entry.kind === 'done') {
    const result = await runDoneUndo(api, queue, online, entry).catch(() => 'failed' as const)
    return undoStore.finish(entry.forPerson ? forPersonSaid(result) : result)
  }
  if (entry.kind === 'move') {
    let groups = undoGroupsOf(entry, queue.getSnapshot().items)
    if (groups.waiting > 0 && online) {
      await queue.sync().catch(() => undefined)
      groups = undoGroupsOf(entry, queue.getSnapshot().items)
    }
    if (groups.waiting > 0) return undoStore.finish('waiting')
    let undone = 0
    let kept = 0
    let failed = groups.groupIds.length === 0
    for (const groupId of groups.groupIds) {
      const sent = await undoMove(api, queue, online, groupId).catch(() => null)
      if (!sent) failed = true
      else if (sent.kept) kept++
      else if (sent.answer.ok) undone += sent.answer.value.undone
      else failed = true
    }
    return undoStore.finish(undone > 0 ? 'undone' : kept > 0 ? 'kept' : failed ? 'failed' : 'moved')
  }
  if (entry.kind === 'told') return undoStore.finish(await runToldUndo(api, queue, online, entry).catch(() => 'failed' as const))
  if (entry.kind === 'release') return undoStore.finish(await runReleaseUndo(api, online, entry).catch(() => 'failed' as const))
  const hand = entry.kind === 'give' ? (entry.kept ? runKeptShareUndo(api, queue, online, entry) : runGiveUndo(api, entry)) : entry.kind === 'takeBack' ? runTakeBackUndo(api, entry) : runStartForUndo(api, queue, online, entry)
  const result = await hand.catch(() => 'failed' as const)
  if (typeof result === 'object' && result.kind === 'asks') return undoStore.ask(result)
  undoStore.finish(result)
}

/** Before the device is known: opening, or the server does not answer (with Try again). */
function Starting({ status, onRetry, frame }: { status: 'loading' | 'unavailable'; onRetry: () => void; frame: ReturnType<FloorStore['frame']> }) {
  const t = useT('floor')
  return (
    <FloorFrameView
      frame={frame.frame}
      onFrame={frame.onFrame}
      actions={status === 'unavailable' ? <FloorActionBar actions={[{ label: t('start.retry'), icon: <RotateCcw />, onPress: onRetry }]} /> : undefined}
    >
      {status === 'loading' ? (
        <FloorState tone="info" icon={<Smartphone />} title={t('start.loading')} busy />
      ) : (
        <>
          <FloorState tone="warning" icon={<CircleAlert />} title={t('start.unavailable.title')} text={t('start.unavailable.body')} alert />
          {/* Nothing goes out from here: a person hurt has the number at least. */}
          <NumberLine number={numberHere(null)} />
        </>
      )}
    </FloorFrameView>
  )
}
