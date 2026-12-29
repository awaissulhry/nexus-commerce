import { departmentOfAnswer, type Department } from '../../lib/department/model'
import { baseLocaleOf, floorLocaleOf } from '../../lib/i18n/locales'
import type { RowPicture } from '../../lib/record-picture/model'
import type { BasketHome, BasketPicture, BasketRead, BasketRow, BasketStep, DepartmentLook, ForYouItem, QualityStep, ReleasedToday, StepState } from './api'
import { passesHere, releasesToo, toCheckOf, waitingCheckOf } from './check/model'
import { unseenForYou } from './home/seen'

/**
 * owb-fl5 (design § 4.3–4.5, § 5zf B, § 5zg A–C; P/floor.js floorHome, floorBasket; P/fplus.js floorDock, qcCard; P/fsteps.js stepBar) —
 * the basket on a phone without a screen: where the pages live, the home's lists, the step bar, the quality check's count and the
 * dock's ONE next action. Pure, so the tests hold every rule.
 */

// ---- where the pages live -----------------------------------------------------------------------------------------------------

/** The basket page of a code (a scan or a list row opens it). */
export const basketPath = (code: string): string => `/floor/basket/${encodeURIComponent(code)}`

/**
 * The basket home is `/floor` (lead settle 9) on every device that opens the basket screens: a phone, and owr-s5-4 (R6 D8) a tablet at a
 * production station (frame/phone-nav.ts basketDeviceOn) — before, a tablet opened it from its Baskets tile at `/floor/baskets` (gone).
 */
export const BASKET_HOME = '/floor'

// ---- the basket's name (owr-s5-17) ----------------------------------------------------------------------------------------------

// owr-s5-17 / owr-s5-f3 (look18 N4): the name a basket SHOWS ("B-0405"), shared with the office: lib/production/basket-name.ts.
export { basketNameOf } from '../../lib/production/basket-name'

// ---- departments and pictures ---------------------------------------------------------------------------------------------------

/** A department of a read, in the page's language (null: the step names none). */
export const deptOf = (look: DepartmentLook | null | undefined, locale: string): Department | null => (look ? departmentOfAnswer(look, locale) : null)

/**
 * owr-s5-n1 (look17b L17b-2 (1); P/floor.js:7 FL, :127 the department window, P/fsteps.js:30 sNameL the Steps rows) — the small English
 * line under a department's Urdu name, by the department's id: its short name in the words' base of the floor's language (`english`: the
 * same departments named in it) where the floor speaks a language of its own (Urdu) and the name drawn (`here`) differs. Italian, English,
 * or a department with no Urdu name (it shows its English name): none — one line, as before.
 */
export function deptEnglishOf(floorLocale: string, here: readonly Department[], english: readonly Department[]): Readonly<Record<string, string>> {
  const floor = floorLocaleOf(floorLocale)
  if (!floor || baseLocaleOf(floor) === floor) return {}
  const base = new Map(english.flatMap((dept) => (dept.id ? [[dept.id, dept.shortName] as const] : [])))
  return Object.fromEntries(here.flatMap((dept) => (dept.id && base.has(dept.id) && base.get(dept.id) !== dept.shortName ? [[dept.id, base.get(dept.id)!]] : [])))
}

/** The base picture part's row picture for a basket (its own picture: the order's, stamped for this site). */
export function rowPictureOf(basket: { readonly id: string; readonly code: string; readonly label?: string | null }, picture: BasketPicture | null): RowPicture | null {
  return picture ? { styleId: basket.id, styleCode: basket.code, styleName: basket.label ?? '', fileId: picture.fileId, small: true } : null
}

/** The address the picture part holds: the read's, until its expiry (one minute when the read names none). */
export function heldOf(picture: BasketPicture | null, now: number): { readonly url: string; readonly expiresAt: string } | null {
  return picture ? { url: picture.src, expiresAt: picture.expiresAt ?? new Date(now + 60_000).toISOString() } : null
}

// ---- the basket read, whole ----------------------------------------------------------------------------------------------------

/** A read that names a basket the page can draw (every part present). */
export type BasketView = BasketRead & {
  readonly basket: NonNullable<BasketRead['basket']>
  readonly route: NonNullable<BasketRead['route']>
  readonly place: NonNullable<BasketRead['place']>
  readonly work: NonNullable<BasketRead['work']>
  readonly here: NonNullable<BasketRead['here']>
  readonly flags: NonNullable<BasketRead['flags']>
  readonly next: NonNullable<BasketRead['next']>
  readonly can: NonNullable<BasketRead['can']>
}

/** The read as a basket to draw, or null (a refusal, or an answer that lacks a part). */
export function viewOf(read: BasketRead): BasketView | null {
  if (read.refusal || !read.basket || !read.route || !read.place || !read.work || !read.here || !read.flags || !read.next || !read.can) return null
  return read as BasketView
}

/** The steps that count (a skipped step is struck through, never counted). */
const counted = (steps: readonly BasketStep[]): BasketStep[] => steps.filter((step) => step.state !== 'SKIPPED')

/** Every step reported (or skipped): the basket is ready to ship. */
export const readyOf = (steps: readonly BasketStep[]): boolean => steps.length > 0 && steps.every((step) => step.state === 'DONE' || step.state === 'SKIPPED')

// ---- the step bar ("Step 3 / 6 · Change", the route's colours, "3 Patch & print → 4 Stitching") -------------------------------

export interface StepBarStep {
  readonly key: string
  readonly dept: Department | null
  readonly name: string
  readonly state: StepState
  readonly added: boolean
}

export interface StepBarModel {
  readonly steps: readonly StepBarStep[]
  /** The step it is at, from 1; null: ready to ship. */
  readonly at: number | null
  readonly total: number
  /** Where it is now ("3 Patch & print"); null: ready to ship. */
  readonly now: StepBarStep | null
  /** The step after ("→ 4 Stitching"); null: Done makes it ready to ship. */
  readonly next: StepBarStep | null
  readonly ready: boolean
  /** The route was changed for this basket ("Own route"). */
  readonly own: boolean
}

export function stepBarOf(view: Pick<BasketView, 'route'>, locale: string): StepBarModel {
  const steps = counted(view.route.steps).map((step) => ({ key: step.operationId, dept: deptOf(step.department, locale), name: step.name, state: step.state, added: step.added }))
  const ready = readyOf(view.route.steps)
  const hereAt = steps.findIndex((step) => step.state === 'HERE')
  const nowAt = ready ? -1 : hereAt >= 0 ? hereAt : steps.findIndex((step) => step.state === 'NEXT' || step.state === 'TODO')
  const nextAt = nowAt < 0 ? -1 : steps.findIndex((step, index) => index > nowAt && (step.state === 'NEXT' || step.state === 'TODO'))
  return {
    steps,
    at: nowAt < 0 ? null : nowAt + 1,
    total: steps.length,
    now: nowAt < 0 ? null : steps[nowAt]!,
    next: nextAt < 0 ? null : steps[nextAt]!,
    ready,
    own: view.route.own,
  }
}

/** The step a basket goes back to from Quality ("Not good: send back to 4 Stitching"): the reported step right before it. */
export function previousStepOf(view: Pick<BasketView, 'route'>): BasketStep | null {
  const steps = counted(view.route.steps)
  const at = steps.findIndex((step) => step.state === 'HERE')
  for (let index = at - 1; index >= 0; index--) if (steps[index]!.state === 'DONE') return steps[index]!
  return null
}

/** Who may mend what Quality found: the departments this basket passed before the check, each once (its last step there), in their order. */
export interface Mender {
  readonly operationId: string
  readonly dept: Department
  readonly departmentNumber: number
}
export function mendersOf(view: Pick<BasketView, 'route'>, locale: string): Mender[] {
  const steps = counted(view.route.steps)
  const at = steps.findIndex((step) => step.state === 'HERE')
  const passed = (at < 0 ? [] : steps.slice(0, at)).flatMap((step): Mender[] => {
    const dept = step.state === 'DONE' ? deptOf(step.department, locale) : null
    return dept ? [{ operationId: step.operationId, dept, departmentNumber: dept.no }] : []
  })
  return passed.filter((one, index) => passed.findLastIndex((other) => other.departmentNumber === one.departmentNumber) === index)
}

// ---- the quality check: the ticks and the photos ("Passed" waits for all of them) ----------------------------------------------

export interface QualityProgress {
  readonly done: number
  readonly total: number
  readonly complete: boolean
}

/** What is done of the check: the steps when the read lists them, else its counts. */
export function qualityOf(quality: BasketRead['quality'], steps: readonly QualityStep[]): QualityProgress | null {
  if (!quality) return null
  const required = steps.filter((step) => step.required)
  const done = required.length > 0 ? required.filter((step) => step.done).length : quality.ticks.done + quality.photos.done
  const total = required.length > 0 ? required.length : quality.ticks.required + quality.photos.required
  return { done, total, complete: done >= total }
}

/** A step ticked or photographed on this phone (the read answers it at the next read). */
export const stepDone = (steps: readonly QualityStep[], code: string): QualityStep[] => steps.map((step) => (step.code === code ? { ...step, done: true } : step))

// ---- the dock: the ONE next action, 64 px, always under the thumb ----------------------------------------------------------------

export type Dock =
  /** Nothing to do here (ready to ship, another worker's basket, a lock). */
  | { readonly kind: 'none' }
  /** This phone sent it on with no network: the act is kept, and nothing is left to press here. */
  | { readonly kind: 'kept'; readonly name: string }
  /** A hold refuses the scan (pick B): why, and "Ask your team leader" instead of Start. */
  | { readonly kind: 'hold'; readonly hold: NonNullable<BasketRead['hold']>['kind']; readonly words: string }
  /**
   * owr-s5-43 step 1 (look F5; P/fplus.js:94 fHold, P floorDock): its work order is ON HOLD — the dock P draws (Start; or Pause beside
   * Done · Passed · Packed), every act HELD in words (the server refuses them: `can`), Pause alone live (the terminal never refuses a
   * pause for a hold: stopping the clock always works). `main` null: no act stands here (another worker's paused basket, a worker).
   */
  | { readonly kind: 'onHold'; readonly hold: NonNullable<BasketRead['hold']>['kind']; readonly main: 'start' | 'done' | 'passed' | 'packed' | null; readonly pause: boolean }
  /** Scanned in another department, on its route: Take it here (a TAKEN_HERE move, logged with the warning). */
  | { readonly kind: 'takeHere'; readonly operationId: string }
  /** All departments is picked: the person goes to the basket, never the basket to the department that was picked before. */
  | { readonly kind: 'workThere' }
  /** Scanned in a department that is not on its route (settle 8): its next step, and "Ask your team leader". */
  | { readonly kind: 'offRoute' }
  /** A team leader who opened it from a list, in another department: Change the step (fl6's window). */
  | { readonly kind: 'changeStep' }
  /** A changed design not looked at on this device: "I saw the new design" before the next Start. */
  | { readonly kind: 'sawDesign' }
  /** Waiting or paused: Start (owb-fl-lm6: the prototype says Start for both). */
  | { readonly kind: 'start' }
  /** Working: Pause beside Done (Passed at Quality, Packed at the last step); `held`: the check is not complete yet (a tap on Passed
   *  says what is left and does nothing else). */
  | {
      readonly kind: 'working'
      /** `release`: every point of the final check is ticked by a person who may release: "Passed and release" (their PIN signs it). */
      readonly main: 'done' | 'passed' | 'packed' | 'release'
      /** `release` that signs the check only: a paper is missing, or another person releases it. The button then says "Passed". */
      readonly waits?: boolean
      /** The step was done before, and the basket was taken back to it by hand: the dock says so, for there is no Start. */
      readonly again?: boolean
      readonly pause: boolean
      readonly held: boolean
      readonly back: BasketStep | null
      /** "Not good" stands beside it in the dock (else it is the quality card's low button). */
      readonly notGood?: boolean
    }
  /**
   * It waits for its final inspection (a page of its own): the inspection writes its Done, so none stands here. `pause`: who works on it may pause.
   */
  | { readonly kind: 'inspection'; readonly pause: boolean }
  /**
   * Nothing to start or to finish here, and why. noGoodPiece: none is left in it (a wrong count is the team leader's). signAgain: it came back to the
   * check, and only who checks signs it. Who works on it may pause.
   */
  | { readonly kind: 'stop'; readonly why: 'noGoodPiece' | 'signAgain'; readonly pause: boolean }
  /** Checked, and its release waits (the page says what for): on to the next basket. */
  | { readonly kind: 'nextBasket' }

export interface DockInput {
  readonly view: BasketView
  /** The code came from a scan (the basket is in front of the person), not a tap in a list. */
  readonly scanned: boolean
  readonly leader: boolean
  /** The leader picked All departments: no department is "here". */
  readonly all?: boolean
  /** A changed design this device has not marked seen (the order-change gate's note). */
  readonly designPending: boolean
  /** fl6's Steps window is built (until then Change the step is not offered: never a dead button). */
  readonly stepsReady: boolean
  readonly quality: QualityProgress | null
  /** The reason given for a garment label that cannot be printed (then the press releases too). */
  readonly labelReason?: string | null
}

/** In another department: a department is picked on this phone and it is not the basket's (no pick: the basket's own step). */
export const elsewhereOf = (view: Pick<BasketView, 'here'>): boolean => view.here.departmentId !== null && !view.here.sameDepartment

/**
 * owr-s5-43 step 5 (look W-85 (2); P/floor.js:72, P/fplus.js:137 Passed at QC_DEPT only): the basket is at the QUALITY step — its check is
 * the quality check (Passed, "Not good: send back"). A check the read sends at another step (its own required steps hold its Done) is not:
 * the dock says Done there. An older server's read names no `atQuality`: it sent the check at Quality only.
 */
export const atQualityOf = (view: Pick<BasketView, 'quality'>): boolean => view.quality !== null && view.quality.atQuality !== false

export function dockOf({ view, scanned, leader, all = false, designPending, stepsReady, quality, labelReason = null }: DockInput): Dock {
  if (view.restricted === 'RESTRICTED') return { kind: 'none' }
  // Who checks opens a basket whose signed check still waits, wherever it stands: what it waits for, and the next basket.
  // On a phone with no department picked too, for who signed it: the step after the check is not theirs to start.
  const signed = waitingCheckOf(view.check)
  if (signed && (readyOf(view.route.steps) || elsewhereOf(view) || (signed.mine && view.here.departmentId === null))) return { kind: 'nextBasket' }
  if (readyOf(view.route.steps)) return { kind: 'none' }
  // owr-s5-f4 (look18 N5; P floor.js:50-53): another team's basket HERE is its card's "Help: take it" (no dock); in ANOTHER department it is
  // P's `felse` card — Take it here (the server's can.moveForward says it may), else its next step and Ask your team leader.
  if (view.restricted === 'OTHER_TEAM' && !elsewhereOf(view)) return { kind: 'none' }
  if (elsewhereOf(view)) {
    // A tap in a list only looks; a scan says the basket is in front of the person (design § 5zg C).
    if (leader && !scanned) return stepsReady ? { kind: 'changeStep' } : { kind: 'none' }
    if (all) return { kind: 'workThere' }
    if (!view.here.onRoute) return { kind: 'offRoute' }
    return view.here.takeHereOperationId && view.can.moveForward ? { kind: 'takeHere', operationId: view.here.takeHereOperationId } : { kind: 'none' }
  }
  if (view.hold) return view.basket.onHold === true ? onHoldDockOf(view, view.hold.kind, leader) : { kind: 'hold', hold: view.hold.kind, words: view.hold.words }
  if (view.inspection === 'WAITS') return { kind: 'inspection', pause: view.work.state === 'WORKING' && (view.work.mine || leader) }
  // Past its check by hand: Packing does not take it (the page says where it goes).
  if (view.inspection === 'NOT_CHECKED') return { kind: 'none' }
  const stop = garmentsHere(view.basket) === 0 ? 'noGoodPiece' : view.inspection === 'SIGN' ? 'signAgain' : null
  if (stop) return { kind: 'stop', why: stop, pause: view.work.state === 'WORKING' && (view.work.mine || leader) }
  if (view.work.state !== 'WORKING') {
    if (designPending) return { kind: 'sawDesign' }
    // owr-s5-17 (F) → owr-s5-41 (full list row 5, the Owner's yes of 2026-12-02; look W-6 `otherpaused`; P/fplus.js:137 floorDock,
    // P/core.js:573 start()): another person's PAUSED work — Start for the team leader of its team only (the server's can.takeOver: that
    // Start takes it over, factory-domain production/terminal/rules takeOverOf); anyone else, a leader of another team too, no Start
    // there (the server refuses them OPEN_BY_OTHER: no dead button). Pause and Done do not stand on paused work; the leader's row stays.
    if (view.work.state === 'PAUSED' && !view.work.mine) return view.can.takeOver === true ? { kind: 'start' } : { kind: 'none' }
    return view.can.start ? { kind: 'start' } : doneBeforeDockOf(view)
  }
  if (!view.can.done) return { kind: 'none' }
  const atQuality = atQualityOf(view)
  const passes = atQuality && passesHere(view.check)
  const back = atQuality && view.can.moveBack ? previousStepOf(view) : null
  const signs = passes && quality?.complete === true
  return {
    kind: 'working',
    // The last tick turns Done into "Passed and release", for who may check and release it here ("Passed" while its release would wait).
    main: signs ? 'release' : atQuality ? 'passed' : view.next.operationId === null ? 'packed' : 'done',
    // owr-s5-16 (look W-6; P/fplus.js:134 floorDock — Pause beside Done whoever has it open): the team leader pauses another's work
    // too (the server writes it for that person: terminal/timing.ts); a worker keeps Pause on their own work only.
    pause: view.work.mine || leader,
    // owr-s5-43 step 5: a check the Done waits for holds it at any step (it says what is left); Passed and the send back only at Quality.
    held: view.quality !== null && !(quality?.complete ?? false),
    back,
    ...(signs && !releasesToo(view.check, labelReason) ? { waits: true } : {}),
    ...(passes && back ? { notGood: true } : {}),
  }
}

/**
 * Taken back by hand to a step that was done before ("Take it here", "Moved by mistake"): it is not started again, for its count stands, and its Done
 * sends it on (the server's second Done). At Quality its check decides, and at packing its points.
 */
function doneBeforeDockOf(view: BasketView): Dock {
  if (view.work.state !== 'WAITING' || !view.can.done || view.next.operationId === null || atQualityOf(view)) return { kind: 'none' }
  return { kind: 'working', main: 'done', pause: false, held: false, back: null, again: true }
}

/**
 * owr-s5-43 step 1 (look F5; P/fplus.js:94 fHold "the floor reads it on the basket", P floorDock): the dock of a basket whose work order
 * is on hold — the act P draws there, held: worked on → Pause beside Done (Passed at Quality, Packed at the last step), Pause live for
 * who may pause it (the worker on their own work, the team leader); waiting or paused → Start; another worker's paused basket → Start
 * for the team leader only (a worker: no act there, as today's dock). Never a dead button: a held act says why and does nothing.
 */
function onHoldDockOf(view: BasketView, hold: NonNullable<BasketRead['hold']>['kind'], leader: boolean): Dock {
  if (view.work.state === 'WORKING') {
    const main = atQualityOf(view) ? 'passed' : view.next.operationId === null ? 'packed' : 'done'
    return { kind: 'onHold', hold, main, pause: view.work.mine || leader }
  }
  const startStands = view.work.state !== 'PAUSED' || view.work.mine || leader
  return { kind: 'onHold', hold, main: startStands ? 'start' : null, pause: false }
}

/**
 * owr-s5-41: what the dock's Start sends — Resume for one's own paused work; a Start otherwise (a waiting basket, and another worker's
 * paused basket, which the team leader's Start takes over: the server's START, never a Resume of someone else's time).
 */
export const startRouteOf = (view: Pick<BasketView, 'work'>): 'start' | 'resume' => (view.work.state === 'PAUSED' && view.work.mine ? 'resume' : 'start')

// ---- the home -------------------------------------------------------------------------------------------------------------------

export interface HomeLists {
  /** ONE list: what is new for this person (news not opened on this device; a leader's waiting problems and asks). */
  readonly forYou: readonly ForYouItem[]
  /** S5 N25 (owner round 2026-12-17): the baskets given to this person today, at any department: first on the phone. */
  readonly given: readonly BasketRow[]
  /** The other baskets in this department: "Do this first" on top, then a problem, then the ones being worked on. */
  readonly here: readonly BasketRow[]
  /** The baskets whose next step is here (read only). */
  readonly next: readonly BasketRow[]
  /** For who checks: the baskets to check, and the checked ones whose release waits (then `here` holds the others). Null: none. */
  readonly toCheck?: { readonly rows: readonly BasketRow[] } | null
  /** For who checks: what this person released today. Null: not such a person. */
  readonly released?: readonly ReleasedToday[] | null
  /** How many baskets of another team wait here for hands (0: no line): a number, never which ones. */
  readonly otherTeam?: number
  /** The team this person helps today, by name. */
  readonly helpsTeam?: string | null
  /** How many baskets stand here that only the people they were given to may open (0: no line): a number, never which ones. */
  readonly onlyNamed?: number
}

/**
 * The person's own next basket, for the home's first card: the one they work on, else the first that was given to them today and waits.
 * Null: nothing is theirs (the department's list is what there is).
 */
export function myNextOf(lists: Pick<HomeLists, 'given' | 'here'>): BasketRow | null {
  const mine = [...lists.given, ...lists.here].find((row) => row.worker?.mine === true && row.state === 'WORKING' && !row.onHold)
  return mine ?? lists.given.find((row) => !row.onHold && (row.state === 'WAITING' || row.state === 'PAUSED')) ?? null
}

/** How many garments can be counted at the step it is at: those counted bad before it are none (an older server: the card's number). */
export const garmentsHere = (basket: { readonly quantity: number; readonly atStep?: number | undefined }): number => basket.atStep ?? basket.quantity

const rank = (row: BasketRow): number => (row.flags.first ? 0 : row.flags.problem ? 1 : row.state === 'WORKING' ? 2 : 3)

/** owr-s5-19 step 12: `gotIt` — this device's "Got it" marks (a changed design got here leaves For you). */
export function homeOf(home: BasketHome, seen: readonly string[], gotIt: readonly string[] = []): HomeLists {
  const byRank = (a: BasketRow, b: BasketRow): number => rank(a) - rank(b) || a.code.localeCompare(b.code)
  // S5 N25: a given basket stands once, at the top (an older server sends no `given`: its rows stay where they were).
  const given = [...(home.given ?? [])].sort(byRank)
  const first = new Set(given.map((row) => row.bundleId))
  const here = home.here.filter((row) => !first.has(row.bundleId)).sort(byRank)
  const check = toCheckOf(home, here)
  return {
    forYou: unseenForYou(home.forYou, seen, gotIt).sort((a, b) => b.at.localeCompare(a.at)),
    given,
    here: check ? check.rest : here,
    next: home.comingNext.filter((row) => !first.has(row.bundleId)).sort((a, b) => a.code.localeCompare(b.code)),
    ...(home.checks ? { toCheck: check ? { rows: check.rows } : null, released: home.checks.released } : {}),
    otherTeam: home.otherTeam ?? 0,
    helpsTeam: home.helpsTeam?.name ?? null,
    onlyNamed: home.onlyNamed ?? 0,
  }
}

/** A line of For you opens its basket (one tap); a handover note names none and is only read here. */
export const opensBasket = (item: ForYouItem): boolean => item.code !== null

// ---- what the home says after a Done (one line, the next time it opens) --------------------------------------------------------

export interface DoneFlash {
  readonly code: string
  /** Where it went (null: ready to ship). */
  readonly to: Department | null
  /** A second Done wrote a forward move (no scan, no pay): "Moved on to …". */
  readonly moved: boolean
  /** No network: the Done is kept on the phone and goes when the network is back. */
  readonly saved: boolean
}

let flash: DoneFlash | null = null
export const putFlash = (next: DoneFlash): void => {
  flash = next
}
/** What the home says once (read when it opens; React may read it twice in development: the home clears it after its first paint). */
export const peekFlash = (): DoneFlash | null => flash
export const clearFlash = (): void => {
  flash = null
}
