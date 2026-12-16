/**
 * Outbound › FBA — the send window's frame (FBA v3 FW-27; boards design/fba-v3/F58 FbaSendTabs, F59 FbaSendStates, and
 * the rail of F50–F57). Pure and tested.
 *
 *   rail     8 steps in the order Amazon's v2024 API needs (boxes before placement): Quantities · Cartons · Pack & weigh ·
 *            Placement · Transport · Labels · Ship & track · Receiving. The current step says who acts: "Your turn",
 *            "Nexus is on it" or "Amazon"; a done step carries its one-line result ("217 units · 5 SKUs").
 *   tabs     Now · SKUs n · Boxes n · Costs · Activity — sections of ONE scroll (lead R-V9). The ids stay the old `?tab=`
 *            values (overview, skus, shipments, timeline) plus `costs`, so a saved address still lands.
 *   pill     the window's state word (F59): Waiting for Amazon · Failed · Your pick · Options ended · In transit · 1 of 2 …
 *   states   the Now part's banners (F59): Amazon is working (with its sub-steps and the next check), Amazon refused a
 *            step (Amazon's own words + the operation id, never rewritten), the placement options ended, someone changed
 *            it first (409), outcome unknown, could not refresh, you can look, not change.
 *
 * Nothing here adds money up: the Costs rows read the server's `plan.costs` and the booked quotes.
 */
import { FBA_NOT_AT_AMAZON, fbaPackingFeeWords, fbaUnknownConfirm } from '@nexus/shared/fba-booking'
import { fbaAutoStopped, type FbaAmazonProblem, type FbaPackingFeeAnswer, type FbaPlanStep, type FbaPlanStepEntry, type FbaPlanView } from '@nexus/shared/fba-send'

import type { MilestoneStep } from '@/design-system/components/MilestoneTracker'

import { moneyWords } from '../../../_lib/money'
import { leftWords, shortDay } from '../fbaBoardModel'
import { isAmazonCancelled, statusPill } from '../fbaShipments'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const TIME_ZONE = 'Europe/Rome'

/* ── the rail ─────────────────────────────────────────────────────────────────────────────────── */

export const SEND_STEPS = ['Quantities', 'Cartons', 'Pack & weigh', 'Placement', 'Transport', 'Labels', 'Ship & track', 'Receiving'] as const
export type SendStepIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7

/** Who acts on the current step (board F50 note): a person here, Nexus by itself, or Amazon. */
export type SendWho = 'you' | 'nexus' | 'amazon'
export const WHO_WORDS: Readonly<Record<SendWho, string>> = { you: 'Your turn', nexus: 'Nexus is on it', amazon: 'Amazon' }

/** The rail step a runner step belongs to (boxes go to Amazon inside Placement: "Boxes sent ✓ · Placement options · Quotes"). */
const STEP_OF_RUNNER: Readonly<Record<FbaPlanStep, SendStepIndex>> = {
  CREATE: 2, PACK: 2, BOXES: 3, PLACE: 3, QUOTE: 3, CONFIRM: 4, LABELS: 5, TRACKING: 6, CANCEL: 2,
}

/** The runner steps that make up one rail step's wait, with their words (F59 "Boxes sent ✓ · Placement options … · Quotes"). */
export const WAIT_PARTS: Partial<Record<SendStepIndex, ReadonlyArray<{ step: FbaPlanStep; words: string }>>> = {
  2: [{ step: 'CREATE', words: 'Plan made' }, { step: 'PACK', words: 'Packing options' }],
  3: [{ step: 'BOXES', words: 'Boxes sent' }, { step: 'PLACE', words: 'Placement options' }, { step: 'QUOTE', words: 'Quotes' }],
  4: [{ step: 'CONFIRM', words: 'Pick confirmed' }],
  5: [{ step: 'LABELS', words: 'Labels' }],
}

/**
 * A draft's step in the window (FW-29, FW-30): Quantities, Cartons after "Next: cartons", Pack & weigh after "Next: pack &
 * weigh". They are the person's work on the same DRAFT (the server has no step for them), so the window holds it; every
 * other state comes from the plan.
 */
export type DraftStep = 0 | 1 | 2

/**
 * Where the plan is on the rail, and who acts there. CLOSED = every step done (current null). `packing` (FW-30): a plan at
 * BOXES whose real boxes the packing station still holds is on Pack & weigh, the person's turn.
 */
export function sendStep(
  plan: Pick<FbaPlanView, 'status' | 'step' | 'steps'> & Partial<Pick<FbaPlanView, 'confirmedBy'>>,
  draftStep: DraftStep = 0,
  packing = false,
  /** FW-32: the window holds the plan on Transport — the carrier pick after "Pick option A", or a booking whose void
   *  window is open until "Next: labels" (see sendTransportModel). */
  transport = false,
  /** FW-33: a plan ready to ship whose labels are not printed (or the window holds it there): Labels, your turn. */
  labels = false,
  /** FW-35: one shipment reached Amazon while another is still in transit (the plan is SHIPPED): Receiving. */
  receiving = false,
): { index: SendStepIndex | null; who: SendWho } {
  if (packing && plan.status !== 'DRAFT') return { index: 2, who: 'you' }
  if (transport) return { index: 4, who: 'you' }
  if (labels && plan.status === 'READY_TO_SHIP') return { index: 5, who: 'you' }
  const atRunner = (fallback: SendStepIndex): SendStepIndex => {
    const step = plan.step ?? [...plan.steps].reverse().find((e) => e.step !== 'CANCEL')?.step ?? null
    return step && step !== 'CANCEL' ? STEP_OF_RUNNER[step] : fallback
  }
  switch (plan.status) {
    case 'DRAFT': return { index: draftStep, who: 'you' }
    case 'QUEUED': case 'CREATING': return { index: 2, who: 'nexus' }
    case 'PACKING': return { index: 2, who: 'amazon' }
    case 'BOXES': case 'PLACING': case 'QUOTING': return { index: 3, who: 'amazon' }
    case 'WAITING_FOR_CHOICE': return { index: 3, who: 'you' }
    // F54: Auto within limits picked, so Nexus is booking; a person's pick waits on Amazon.
    case 'CONFIRMING': return { index: 4, who: plan.confirmedBy?.startsWith('auto:') ? 'nexus' : 'amazon' }
    case 'LABELS': return { index: 5, who: 'nexus' }
    case 'READY_TO_SHIP': return { index: 6, who: 'you' }
    case 'SHIPPED': return { index: receiving ? 7 : 6, who: 'amazon' }
    case 'AT_AMAZON': return { index: 7, who: 'amazon' }
    case 'CLOSED': return { index: null, who: 'amazon' }
    case 'FAILED': return { index: atRunner(3), who: 'you' }
    case 'HELD': return { index: atRunner(2), who: 'nexus' }
    case 'CANCELLING': case 'CANCELLED': return { index: atRunner(0), who: 'nexus' }
    default: return { index: 0, who: 'you' }
  }
}

const finished = (steps: readonly FbaPlanStepEntry[], step: FbaPlanStep): FbaPlanStepEntry | null =>
  [...steps].reverse().find((e) => e.step === step && e.result === 'SUCCESS' && e.finishedAt) ?? null

/** "Option A" — the placement the plan confirmed or picked, as the option cards name it. */
export function optionName(plan: Pick<FbaPlanView, 'options' | 'choice'>): string | null {
  const id = plan.choice?.placementOptionId
  const at = id && plan.options ? plan.options.placements.findIndex((p) => p.placementOptionId === id) : -1
  return at >= 0 ? `Option ${String.fromCharCode(65 + at)}` : null
}

const fcsOf = (plan: Pick<FbaPlanView, 'shipments'>) => [...new Set(plan.shipments.map((s) => s.destinationFc).filter(Boolean))]
const boxCount = (plan: Pick<FbaPlanView, 'shipments'>) => plan.shipments.reduce((n, s) => n + s.boxes.length, 0)

const time = (iso: string, timeZone = TIME_ZONE) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(Date.parse(iso))

/** "16:12" today, "14 Dec 16:12" on another day: a time alone would read as today's. */
export function timeOrDay(iso: string, now: number, timeZone = TIME_ZONE): string {
  const day = (at: number) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(at)
  const at = Date.parse(iso)
  return day(at) === day(now) ? time(iso, timeZone) : `${shortDay(at, now, timeZone)} ${time(iso, timeZone)}`
}

/** Each step's one-line result (board F59: "217 units · 5 SKUs", "15 boxes · 177 kg", "Weighed 14 Dec", "Option A · 2 FCs"). */
function stepResults(plan: FbaPlanView, now: number, timeZone: string): Array<string | null> {
  const day = (iso: string | null | undefined) => (iso ? shortDay(Date.parse(iso), now, timeZone) : null)
  const boxes = boxCount(plan)
  const kg = typeof plan.totalWeightKg === 'number' ? `${Math.round(plan.totalWeightKg).toLocaleString('en-GB')} kg` : null
  const weighed = finished(plan.steps, 'BOXES')
  const fcs = fcsOf(plan)
  const option = optionName(plan)
  const carrier = plan.shipments.map((s) => s.transport?.own?.carrierName ?? s.transport?.carrierName).find(Boolean) ?? null
  const shipped = plan.shipments.map((s) => s.shippedAt).filter((x): x is string => !!x).sort()[0] ?? null
  const received = plan.shipments.map((s) => s.receivingSince ?? null).filter((x): x is string => !!x).sort()[0] ?? null
  return [
    `${plural(plan.units, 'unit')} · ${plural(Math.max(plan.skus, plan.lines.length), 'SKU')}`,
    [boxes ? plural(boxes, 'box', 'boxes') : null, kg].filter(Boolean).join(' · ') || null,
    weighed ? `Weighed ${day(weighed.finishedAt)}` : null,
    [option, fcs.length ? plural(fcs.length, 'FC') : null].filter(Boolean).join(' · ') || null,
    carrier,
    null,
    shipped ? `Shipped ${day(shipped)}` : null,
    received ? `Checked in ${day(received)}` : null,
  ]
}

/** The 8-step rail as the DS MilestoneTracker draws it. */
export function sendRail(plan: FbaPlanView, opts: {
  now: number
  timeZone?: string
  /** A draft on Cartons (FW-29). */
  draftStep?: DraftStep
  /** A draft's carton plan in words ("15 boxes · 177 kg"): Cartons' note, as Amazon's boxes are after the send. */
  cartons?: string | null
  /** FW-30: the packing station holds the plan's boxes (a plan at BOXES), see sendStep. */
  packing?: boolean
  /** FW-30: Pack & weigh's note while it is the current step ("since 09:58 · marco"). */
  packingNote?: string | null
  /** FW-32: the window holds the plan on Transport: Placement's result ("Option A · 2 FCs") and Transport's note
   *  ("quotes in since 10:44", "booked 10:12"). */
  transport?: { placement: string | null; note: string | null } | null
  /** FW-33: the plan is on Labels (see sendStep), and the printed run's words once it is past it ("155 labels"). */
  labels?: { at: boolean; note: string | null } | null
  /** FW-37: what the run did with a send it left to a person ("stopped 02:12 by the run"). */
  stopped?: string | null
  /** FW-35: the plan is on Receiving, and its age there ("2 d"). */
  receiving?: { note: string | null } | null
}): MilestoneStep[] {
  const timeZone = opts.timeZone ?? TIME_ZONE
  const { index, who } = sendStep(plan, opts.draftStep ?? 0, opts.packing ?? false, !!opts.transport, opts.labels?.at ?? false, !!opts.receiving)
  const results = stepResults(plan, opts.now, timeZone)
  if (plan.status === 'DRAFT' && opts.cartons) results[1] = opts.cartons
  if (opts.transport?.placement) results[3] = opts.transport.placement
  if (opts.labels?.note) results[5] = opts.labels.note
  const closed = plan.status === 'CLOSED'
  const ended = optionsEnded(plan, opts.now)
  const since = currentSince(plan, index)
  return SEND_STEPS.map((label, i) => {
    const done = closed || (index !== null && i < index)
    const current = !closed && i === index
    const step: MilestoneStep = { id: `send-${i}`, label, state: done ? 'done' : current ? 'current' : 'todo', current }
    // The window draws the rail with hideStateWords (F59: no Done / Now / To come): a step's words go in its note line.
    if (done && results[i]) step.note = results[i]
    if (!current) return step
    if (plan.status === 'CANCELLED') return { ...step, label: `${label} · cancelled` }
    if (who === 'you') step.yourTurn = true
    // DS NEED S: a "who" tag for Amazon / Nexus; until then the word leads the note line.
    // F54: "Nexus is on it · 02:16" while Auto books (the time Auto confirmed).
    const nexusAt = who === 'nexus' && i === 4 && plan.confirmedAt ? plan.confirmedAt : null
    const whoNote = who === 'you' ? null : `${WHO_WORDS[who]}${since && who === 'amazon' ? ` ${timeOrDay(since, opts.now, timeZone)}` : nexusAt ? ` · ${timeOrDay(nexusAt, opts.now, timeZone)}` : ''}`
    // F50: a draft the nightly run made says so ("made by the 02:00 run").
    const madeBy = i === 0 && plan.source === 'automation' ? `made by the ${time(plan.createdAt, timeZone)} run` : null
    const packingNote = i === 2 ? opts.packingNote ?? null : null
    // F53: Placement, the person's pick — since when Amazon's options are in ("options in since 10:42").
    const readAt = plan.options?.readAt ?? null
    const optionsNote = i === 3 && plan.status === 'WAITING_FOR_CHOICE' && readAt && !ended ? opts.stopped ?? `options in since ${timeOrDay(readAt, opts.now, timeZone)}` : null
    const transportNote = i === 4 ? opts.transport?.note ?? null : null
    // F56: "MXP5 shipped" while another shipment still waits here.
    const gone = i === 6 && plan.status === 'READY_TO_SHIP' ? plan.shipments.filter((s) => s.shippedAt && !isAmazonCancelled(s)).map((s) => s.destinationFc || s.shipmentConfirmationId) : []
    const shipNote = gone.length ? `${gone.join(', ')} shipped` : null
    step.note = [whoNote, results[i] && i <= 1 ? results[i] : null, madeBy, packingNote, optionsNote, transportNote, shipNote, i === 7 ? opts.receiving?.note : null].filter(Boolean).join(' · ') || null
    if (ended) step.late = `ended ${time(ended, timeZone)}`
    return step
  })
}

/** When the plan's current runner step started (the "Amazon 10:42" under the step). */
function currentSince(plan: Pick<FbaPlanView, 'steps' | 'status'>, index: SendStepIndex | null): string | null {
  if (index === null) return null
  const parts = WAIT_PARTS[index]?.map((p) => p.step) ?? []
  return [...plan.steps].reverse().find((e) => parts.includes(e.step))?.startedAt ?? null
}

/** The placement options lapsed (F59 "Options ended"): their expiry, or null while they stand. */
export function optionsEnded(plan: Pick<FbaPlanView, 'status' | 'options' | 'can'>, now: number): string | null {
  if (plan.status !== 'WAITING_FOR_CHOICE') return null
  const at = plan.options?.expiresAt ?? null
  if (plan.can.newOptions) return at
  return at && Date.parse(at) <= now ? at : null
}

/* ── the tabs ─────────────────────────────────────────────────────────────────────────────────── */

export const SEND_TABS = ['overview', 'skus', 'shipments', 'costs', 'timeline'] as const
export type SendTab = (typeof SEND_TABS)[number]
export const isSendTab = (v: unknown): v is SendTab => typeof v === 'string' && (SEND_TABS as readonly string[]).includes(v)
export const SEND_TAB_LABELS: Readonly<Record<SendTab, string>> = { overview: 'Now', skus: 'SKUs', shipments: 'Boxes', costs: 'Costs', timeline: 'Activity' }
/** A section's element id in the window's scroll (the `?tab=` target). */
export const sendSectionId = (tab: SendTab): string => `fba-send-${tab}`

/** The tab row (F58): Now · SKUs 5 · Boxes 15 · Costs · Activity. */
export function sendTabs(plan: Pick<FbaPlanView, 'lines' | 'skus' | 'shipments' | 'status' | 'boxes'>, opts: { packedBoxes?: number | null } = {}): Array<{ id: SendTab; label: string; count?: number }> {
  return SEND_TABS.map((id) => {
    if (id === 'skus') return { id, label: SEND_TAB_LABELS[id], count: Math.max(plan.lines.length, plan.skus) }
    // FW-30: before Amazon names the shipments, the plan's boxes are the count (packed or not opened yet, FB-17c), else the
    // packing station's. Not read yet = no number, never 0.
    if (id === 'shipments') {
      const count = boxCount(plan) || Math.max(plan.boxes?.length ?? 0, opts.packedBoxes ?? 0)
      return { id, label: SEND_TAB_LABELS[id], ...(count || plan.boxes || plan.status === 'DRAFT' ? { count } : {}) }
    }
    return { id, label: SEND_TAB_LABELS[id] }
  })
}

/** An old address's `?tab=` (overview, skus, shipments, timeline, or the new costs); anything else lands on Now. */
export const sendTabOf = (raw: string | null | undefined): SendTab => (isSendTab(raw) ? raw : 'overview')

/* ── the header ───────────────────────────────────────────────────────────────────────────────── */

export type PillTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'
const JOB = new Set(['QUEUED', 'CREATING', 'PACKING', 'BOXES', 'PLACING', 'QUOTING', 'CONFIRMING', 'LABELS'])

/** The window's state pill (F58/F59). `unknown` = a write whose answer never came (the key is kept). */
export function sendPill(plan: FbaPlanView, opts: { now: number; unknown?: boolean; packing?: boolean; booked?: boolean; labels?: 'print' | 'printed' | null; receiving?: string | null }): { words: string; tone: PillTone } {
  if (opts.unknown) return { words: 'Outcome unknown', tone: 'warning' }
  // F52: the packing station holds the boxes (a draft on Pack & weigh, or a plan at BOXES): "Packing".
  if (opts.packing) return { words: 'Packing', tone: 'info' }
  if (plan.amazonAhead) return { words: 'Amazon is ahead', tone: 'warning' }
  // F54: a booking the window shows on Transport (its void window open); Auto within limits booking at CONFIRMING.
  if (opts.booked) return { words: 'Booked', tone: 'info' }
  if (plan.status === 'CONFIRMING' && plan.confirmedBy?.startsWith('auto:')) return { words: 'Booking', tone: 'info' }
  // F55: the label run — to print (amber), printed (blue).
  if (opts.labels) return { words: 'Labels', tone: opts.labels === 'print' ? 'warning' : 'info' }
  // F57: Receiving, or Received once every unit is counted.
  if (opts.receiving) return { words: opts.receiving, tone: 'info' }
  if (JOB.has(plan.status)) return { words: 'Waiting for Amazon', tone: 'neutral' }
  // FW-32: a person stopped the run for this plan; nothing was refused.
  if (fbaAutoStopped(plan)) return { words: 'Run stopped', tone: 'warning' }
  // Amazon refused nothing: it has only ways to pack that cost a fee.
  if (plan.packingFee) return { words: 'Packing fee', tone: 'warning' }
  if (plan.status === 'FAILED') return { words: 'Failed', tone: 'danger' }
  if (plan.status === 'WAITING_FOR_CHOICE') return optionsEnded(plan, opts.now) ? { words: 'Options ended', tone: 'warning' } : { words: 'Your pick', tone: 'warning' }
  // F56: some shipments left while others wait (the plan is still READY_TO_SHIP): "In transit · 1 of 2".
  const live = plan.shipments.filter((s) => !isAmazonCancelled(s))
  const sent = live.filter((s) => s.shippedAt).length
  if (plan.status === 'SHIPPED' || (plan.status === 'READY_TO_SHIP' && sent > 0)) {
    return { words: live.length > 1 ? `In transit · ${sent} of ${live.length}` : 'In transit', tone: 'info' }
  }
  const words = statusPill(plan)
  const tone: PillTone = words === 'Draft' ? 'neutral' : words === 'Closed' ? 'success' : words === 'Cancelled' ? 'neutral'
    : words === 'On hold' || words === 'Closed short' ? 'warning' : 'info'
  return { words, tone }
}

/* ── Now: the states ──────────────────────────────────────────────────────────────────────────── */

/** "Now · Amazon is working" · "Now · pick where it goes" · "Now · pick the carrier" · "Now · how many to send" · "Now · booked". */
export function sendNowTitle(plan: FbaPlanView, draftStep: DraftStep = 0, packing: 'pack' | 'review' | null = null, transport: 'pick' | 'parcel' | 'pallet' | null = null, labels: 'print' | 'printed' | null = null): string {
  // F52: the station's two states — packing the boxes, then every box closed.
  if (packing) return packing === 'review' ? 'Now · check the differences' : 'Now · pack and weigh'
  // F54: the carrier pick, and a booking that can still be voided.
  if (transport === 'pick') return 'Now · pick the carrier'
  if (transport === 'parcel') return 'Now · booked · you can still void it'
  if (transport === 'pallet') return 'Now · booked · pallet'
  // F55: the label run.
  if (labels) return labels === 'print' ? 'Now · print everything once' : 'Now · printed'
  if (plan.status === 'CONFIRMING' && plan.confirmedBy?.startsWith('auto:')) return 'Now · Nexus is booking'
  const { index, who } = sendStep(plan, draftStep)
  if (who === 'amazon' && JOB.has(plan.status)) return 'Now · Amazon is working'
  if (plan.status === 'HELD') return 'Now · on hold'
  if (fbaAutoStopped(plan)) return 'Now · book the carrier or cancel'
  if (plan.packingFee) return plan.packingFee.offered ? 'Now · accept the packing fee or cancel' : 'Now · cancel the send'
  switch (index) {
    case 0: return 'Now · how many to send'
    case 1: return 'Now · cartons'
    case 2: return who === 'nexus' ? 'Now · Nexus is on it' : 'Now · pack and weigh'
    case 3: return 'Now · pick where it goes'
    case 4: return 'Now · pick the carrier'
    case 5: return 'Now · labels'
    case 6: return plan.status === 'SHIPPED' ? 'Now · on the way' : 'Now · ready to ship'
    case 7: return 'Now · at Amazon'
    default: return plan.status === 'CLOSED' ? 'Now · closed' : 'Now'
  }
}

/** What Amazon is working on (F59 "Amazon is working out the placement options"). */
const WAIT_TITLE: Readonly<Partial<Record<FbaPlanStep, string>>> = {
  CREATE: 'Nexus is making the plan at Amazon',
  PACK: 'Amazon is working out the packing options',
  BOXES: 'Amazon is checking the boxes',
  PLACE: 'Amazon is working out the placement options',
  QUOTE: 'Amazon is working out the carrier quotes',
  CONFIRM: 'Amazon is confirming the pick',
  LABELS: 'Nexus is getting the labels',
}

export interface WaitPart { words: string; state: 'done' | 'current' | 'todo' }
export interface SendWait {
  title: string
  parts: WaitPart[]
  /** "Step 2 of 3 · next check in 4 s. You can close the window: Nexus keeps checking and tells you when it is ready." */
  line: string
}

/** The "Amazon is working" card, or null when the plan does not wait on the job. */
export function sendWait(plan: FbaPlanView, now: number): SendWait | null {
  if (!JOB.has(plan.status)) return null
  const { index } = sendStep(plan)
  const runner = plan.step ?? ([...plan.steps].reverse()[0]?.step ?? null)
  const group = (index !== null ? WAIT_PARTS[index] : null) ?? []
  const at = runner ? group.findIndex((p) => p.step === runner) : -1
  const parts: WaitPart[] = group.map((p, i) => ({ words: p.words, state: at < 0 ? 'todo' : i < at ? 'done' : i === at ? 'current' : 'todo' }))
  const next = plan.nextCheckAt ? Math.max(0, Math.round((Date.parse(plan.nextCheckAt) - now) / 1000)) : null
  // A check time already passed (the runner is checking now) says nothing rather than "in 0 s".
  const nextWords = next === null || next <= 0 ? null : next < 60 ? `next check in ${next} s` : next < 3600 ? `next check in ${Math.round(next / 60)} min` : `next check in ${leftWords(next * 1000)}`
  const head = [at >= 0 && group.length > 1 ? `Step ${at + 1} of ${group.length}` : null, nextWords].filter(Boolean).join(' · ')
  return {
    title: (runner && WAIT_TITLE[runner]) || 'Amazon is working',
    parts,
    line: `${head ? `${head}. ` : ''}You can close the window: Nexus keeps checking and tells you when it is ready.`,
  }
}

/** What Amazon refused, by the failed step (F59 "Amazon refused the boxes"). */
const REFUSED: Readonly<Partial<Record<FbaPlanStep, string>>> = {
  CREATE: 'Amazon refused the plan', PACK: 'Amazon refused the packing', BOXES: 'Amazon refused the boxes', PLACE: 'Amazon refused the placement',
  QUOTE: 'Amazon refused the quotes', CONFIRM: 'Amazon refused the pick', LABELS: 'Amazon refused the labels', TRACKING: 'Amazon refused the tracking',
}

/**
 * A failed plan in Amazon's own words (F59): `FBA15K…U000014: "Box dimension exceeds 63.5 cm" (operation 7c1e…, 10:42).
 * Nothing was confirmed.` Never rewritten; the operation id is cut to its first 4 characters as on the board.
 */
export function sendRefusal(plan: FbaPlanView, opts: { timeZone?: string } = {}): { title: string; text: string } | null {
  if (plan.status !== 'FAILED' || fbaAutoStopped(plan) || plan.packingFee) return null
  const failed = [...plan.steps].reverse().find((e) => e.result === 'FAILED') ?? null
  if (plan.step === 'CONFIRM') {
    // A confirm without a clear answer: Amazon refused nothing, so Nexus's own words, as they are.
    if (plan.steps.some((e) => e.call === 'confirmTransportationOptions' && e.result === 'SUCCESS')) return { title: 'Amazon did book the carrier', text: plan.message ?? '' }
    if (fbaUnknownConfirm(plan.steps)?.open || failed?.problems.some((p) => p.code === FBA_NOT_AT_AMAZON)) return { title: 'Amazon gave no clear answer', text: plan.message ?? '' }
  }
  const problems: FbaAmazonProblem[] = plan.problems.length ? plan.problems : failed?.problems ?? []
  const shipment = failed?.shipmentId ? plan.shipments.find((s) => s.id === failed.shipmentId)?.shipmentConfirmationId ?? null : null
  const what = problems.length ? problems.map((p) => `"${p.message}"`).join(' · ') : plan.message ? `"${plan.message}"` : null
  const op = failed?.operationId ? `operation ${failed.operationId.slice(0, 4)}…` : null
  const when = failed?.finishedAt ?? failed?.startedAt ?? null
  const where = [op, when ? time(when, opts.timeZone ?? TIME_ZONE) : null].filter(Boolean).join(', ')
  const body = [shipment ? `${shortId(shipment)}: ${what ?? ''}`.trim() : what, where ? `(${where})` : null].filter(Boolean).join(' ')
  return {
    title: (failed && REFUSED[failed.step]) || 'Amazon refused a step',
    text: `${body ? `${body}. ` : ''}${plan.confirmedAt ? 'The pick stays confirmed.' : 'Nothing was confirmed.'}`,
  }
}
/** Amazon has no free way to pack the send: what it costs, and the one button that accepts exactly this price. `accept` null =
 *  no price can be read: the send can only be cancelled. */
export function packingFeeStop(plan: Pick<FbaPlanView, 'packingFee'>): { title: string; text: string; accept: { label: string; title: string; price: FbaPackingFeeAnswer } | null } | null {
  if (!plan.packingFee) return null
  const { offered } = plan.packingFee
  const text = fbaPackingFeeWords(offered)
  if (!offered) return { title: 'Amazon names no price for packing this send', text, accept: null }
  const price = moneyWords(offered.feeCents / 100, offered.currency)
  return {
    title: `Amazon wants ${price} to pack this send`, text,
    accept: { label: `Accept ${price} and go on`, title: `Accept the packing fee of ${price}?`, price: { packingOptionId: offered.packingOptionId, feeCents: offered.feeCents } },
  }
}
/** Why this person cannot accept it. `isOwner` null = not read yet: nothing is held here, the server says it. */
export const packingFeeHeld = (isOwner: boolean | null): string | null => (isOwner === false ? 'Only the Owner accepts an Amazon fee' : null)
export const PACKING_FEE_ASK = {
  subtitle: 'The cheapest way to pack that Amazon offers',
  aside: 'Nexus first reads Amazon again. It goes on only at exactly this price, or with a free way. With another price it stops and asks again. No carrier is booked now; the fee is in the price before you book.',
} as const

/** "FBA15K…U000014": the first 6 and the last 7 of a long Amazon id. */
export const shortId = (id: string): string => (id.length > 14 ? `${id.slice(0, 6)}…${id.slice(-7)}` : id)

/** The placement options lapsed (F59). */
export function endedBanner(at: string, opts: { timeZone?: string } = {}): { title: string; text: string } {
  return {
    title: `The placement options ended at ${time(at, opts.timeZone ?? TIME_ZONE)}`,
    text: 'Amazon lets options lapse. The weighed boxes are kept; ask again for new options (fees may change).',
  }
}

/** The answers a write can bring back to the window (F59, Addendum 1). */
export const STATE_COPY = {
  conflictTitle: 'Someone changed this first',
  conflictAction: 'Load the new numbers',
  unknownAction: 'Check again',
  refreshTitle: 'Could not refresh',
  refreshAction: 'Try again',
  viewerTitle: 'You can look, not change',
  readTitle: 'The plan could not be read',
} as const

/** "The answer never came (10:52). Press again: Amazon sees the same request and cannot book twice." */
export function unknownWords(what: string, at: number, opts: { timeZone?: string } = {}): { title: string; text: string } {
  const hhmm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: opts.timeZone ?? TIME_ZONE }).format(at)
  return { title: `We do not know yet if ${what}`, text: `The answer never came (${hhmm}). Press again: Amazon sees the same request and cannot do it twice.` }
}

/** "The numbers below are from 09:12. Buttons still work and check the server first." */
export function refreshWords(readAt: number, opts: { timeZone?: string } = {}): string {
  const hhmm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: opts.timeZone ?? TIME_ZONE }).format(readAt)
  return `The numbers below are from ${hhmm}. Buttons still work and check the server first.`
}

/* ── SKUs · Boxes · Costs ─────────────────────────────────────────────────────────────────────── */

const ownerWord = (owner: string | null, us: string, amazon: string): string =>
  owner === 'SELLER' ? us : owner === 'AMAZON' ? amazon : '—'

export const SEND_SKU_COLUMNS = ['SKU', 'Units', 'Prep category', 'Who preps', 'Barcode', 'Dangerous goods', 'Cases'] as const
export interface SendSkuRow {
  id: string
  sku: string
  imageUrl: string | null
  units: string
  /** null = not in the plan read yet (NEED F: prep category, dangerous goods, new on FBA). */
  prepCategory: string | null
  whoPreps: string
  barcode: string
  dangerous: string | null
  cases: string
}

/** "4 × 24" · "2 × 24 + 4" · "9" (loose only). */
export function casesWords(line: Pick<FbaPlanView['lines'][number], 'cases' | 'looseUnits' | 'quantity'>): string {
  const parts = line.cases.filter((c) => c.cases > 0).map((c) => `${c.cases} × ${c.unitsPerCase}`)
  if (!parts.length) return line.quantity.toLocaleString('en-GB')
  return line.looseUnits > 0 ? `${parts.join(' + ')} + ${line.looseUnits}` : parts.join(' + ')
}

export function sendSkuRows(plan: Pick<FbaPlanView, 'lines'>): SendSkuRow[] {
  return plan.lines.map((l) => ({
    id: l.productId,
    sku: l.sku,
    imageUrl: l.imageUrl ?? null,
    units: l.quantity.toLocaleString('en-GB'),
    prepCategory: null,
    whoPreps: ownerWord(l.prepOwner, 'We prep', 'Amazon preps'),
    // The maker's barcode (EAN) is not in the plan read yet (NEED F): every labelled line reads "FNSKU label".
    barcode: l.labelOwner ? 'FNSKU label' : '—',
    dangerous: null,
    cases: casesWords(l),
  }))
}

export const SEND_SKU_NOTE = 'Prep is set once per SKU per store at Amazon (setPrepDetails). "Amazon preps" costs €0.38–1.31 a unit and stops for a person.'

export const SEND_BOX_COLUMNS = ['Box', 'Contents', 'FC', 'Plan kg', 'Weighed', 'Size cm', 'Tracking'] as const
export interface SendBoxRow {
  id: string
  n: number
  contents: string
  fc: string
  /** null = the plan's kg is not in the plan read yet (NEED F). */
  planKg: string | null
  weighed: string
  size: string
  tracking: string
}

const kgWords = (kg: number | null) => (kg == null ? '—' : kg.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }))
/** "1Z…0121": a long tracking id cut to its first 2 and last 4. */
export const shortTracking = (id: string): string => (id.length > 8 ? `${id.slice(0, 2)}…${id.slice(-4)}` : id)

/** Every box of every shipment Amazon named, numbered 1…n in shipment order (F58 Boxes). */
export function sendBoxRows(plan: Pick<FbaPlanView, 'shipments'>): SendBoxRow[] {
  let n = 0
  return plan.shipments.flatMap((s) => {
    const tracked = new Map((s.tracking?.boxes ?? []).map((b) => [b.boxId, b.trackingId]))
    return s.boxes.map((b) => {
      n += 1
      const size = b.lengthCm != null && b.widthCm != null && b.heightCm != null ? `${b.lengthCm} × ${b.widthCm} × ${b.heightCm}` : '—'
      const t = tracked.get(b.boxId)
      return {
        id: `${s.id}:${b.boxId}`,
        n,
        contents: b.items.map((i) => `${i.msku} × ${i.quantity}`).join(', ') || '—',
        fc: s.destinationFc || '—',
        planKg: null,
        weighed: kgWords(b.weightKg),
        size,
        tracking: t ? shortTracking(t) : '—',
      }
    })
  })
}

export const SEND_COST_COLUMNS = ['Cost', 'At placement', 'Booked', 'Settled (Amazon)'] as const
export interface SendCostRow { id: string; label: string; placement: string; booked: string; settled: string; total?: boolean }

/** Coming later (RULINGS L6): settlement is read by FB-20. */
export const SETTLED_LATER = 'Coming later'

/**
 * The Costs section (F58): at placement = the server's `plan.costs` (the pick, "est." while not booked); booked = the
 * quotes of the confirmed transports; settled = Amazon's settlement (FB-20, coming later).
 */
export function sendCostRows(plan: Pick<FbaPlanView, 'costs' | 'shipments'>): SendCostRow[] {
  const c = plan.costs
  const cur = c?.currency ?? 'EUR'
  const money = (v: number | null | undefined) => (v == null ? '—' : moneyWords(v, cur))
  const placement = c && c.placementFees != null ? (c.placementFees - (c.placementDiscounts ?? 0)) : null
  const quotes = plan.shipments.map((s) => s.transport?.quote).filter((q): q is NonNullable<typeof q> => !!q)
  const booked = quotes.length ? quotes.reduce((n, q) => n + q.amount, 0) : null
  const carrier = plan.shipments.map((s) => s.transport?.carrierName).find(Boolean)
  const partnered = plan.shipments.some((s) => s.transport?.shippingSolution === 'AMAZON_PARTNERED_CARRIER')
  const est = c?.basis === 'CHOICE' && c.carrier != null ? `${moneyWords(c.carrier, cur)} est.` : money(c?.carrier)
  const later = { placement: '—', booked: '—', settled: SETTLED_LATER }
  const rows: SendCostRow[] = [
    { id: 'placement', label: 'Placement', placement: money(placement), booked: booked != null ? money(placement) : '—', settled: SETTLED_LATER },
    { id: 'carrier', label: carrier ? `Carrier · ${carrier}${partnered ? ' partnered' : ''}` : 'Carrier', placement: est, booked: money(booked), settled: SETTLED_LATER },
    // Not in the plan read yet (NEED F): Amazon's prep, box content and item label fees per plan.
    { id: 'prep', label: 'Prep by Amazon', ...later },
    { id: 'boxContent', label: 'Box content (API)', ...later },
    { id: 'itemLabels', label: 'Item labels by Amazon', ...later },
  ]
  // The total is the server's (it also counts Amazon's packing fee, which has no row on the board: QUESTION F).
  rows.push({ id: 'total', label: 'Total', placement: money(c?.total), booked: booked != null ? money((placement ?? 0) + (c?.packing ?? 0) + booked) : '—', settled: SETTLED_LATER, total: true })
  return rows
}
