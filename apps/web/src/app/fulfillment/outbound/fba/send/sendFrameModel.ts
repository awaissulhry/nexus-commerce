/**
 * Outbound › FBA — the send window's frame (FBA v3 FW-27; boards design/fba-v3/F58 FbaSendTabs, F59 FbaSendStates, and
 * the rail of F50–F57). Pure and tested.
 *
 *   rail     one step per press (easy send): Units · Price · Book · Labels · Shipped, then Receiving. What Amazon does in
 *            between (plan, packing, boxes, where it goes, quotes) is the wait inside Price. The current step says who acts:
 *            "Your turn", "Nexus is on it" or "Amazon"; a done step carries its one-line result ("217 units · 5 SKUs").
 *   tabs     Now · SKUs n · Boxes n · Costs · Activity — sections of ONE scroll (lead R-V9). The ids stay the old `?tab=`
 *            values (overview, skus, shipments, timeline) plus `costs`, so a saved address still lands.
 *   pill     the window's state word (F59): Waiting for Amazon · Failed · Ready to book · Prices expired · In transit · 1 of 2 …
 *   states   the Now part's banners (F59): Amazon is working (with its sub-steps and the next check), Amazon refused a
 *            step (Amazon's own words + the operation id, never rewritten), the placement options ended, someone changed
 *            it first (409), outcome unknown, could not refresh, you can look, not change.
 *
 * Nothing here adds money up: the Costs rows read the server's `plan.costs` and the booked quotes.
 */
import { FBA_NOT_AT_AMAZON, fbaPackingFeePrice, fbaPackingFeeWords, fbaUnknownConfirm } from '@nexus/shared/fba-booking'
import type { FbaPlanSettled, FbaSettledKind } from '@nexus/shared/fba-settlement'
import { fbaAutoStopped, type FbaAmazonProblem, type FbaPackingFeeOffer, type FbaPlanStep, type FbaPlanView } from '@nexus/shared/fba-send'

import type { MilestoneStep } from '@/design-system/components/MilestoneTracker'

import { centsWords, moneyWords } from '../../../_lib/money'
import { leftWords, shortDay } from '../fbaBoardModel'
import { isAmazonCancelled, statusPill } from '../fbaShipments'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const TIME_ZONE = 'Europe/Rome'

/* ── the rail ─────────────────────────────────────────────────────────────────────────────────── */

export const SEND_STEPS = ['Units', 'Price', 'Book', 'Labels', 'Shipped', 'Receiving'] as const
export type SendStepIndex = 0 | 1 | 2 | 3 | 4 | 5

/** Who acts on the current step (board F50 note): a person here, Nexus by itself, or Amazon. */
export type SendWho = 'you' | 'nexus' | 'amazon'
export const WHO_WORDS: Readonly<Record<SendWho, string>> = { you: 'Your turn', nexus: 'Nexus is on it', amazon: 'Amazon' }

/** The rail step a runner step belongs to. */
const STEP_OF_RUNNER: Readonly<Record<FbaPlanStep, SendStepIndex>> = {
  CREATE: 1, PACK: 1, BOXES: 1, PLACE: 1, QUOTE: 1, CONFIRM: 2, LABELS: 3, TRACKING: 4, CANCEL: 1,
}

/** The runner steps that make up one rail step's wait, with their words ("Plan ✓ · Packing … · Boxes"). */
export const WAIT_PARTS: Partial<Record<SendStepIndex, ReadonlyArray<{ step: FbaPlanStep; words: string }>>> = {
  1: [
    { step: 'CREATE', words: 'Plan' }, { step: 'PACK', words: 'Packing' }, { step: 'BOXES', words: 'Boxes' },
    { step: 'PLACE', words: 'Where it goes' }, { step: 'QUOTE', words: 'Carrier prices' },
  ],
  2: [{ step: 'CONFIRM', words: 'Booking' }],
  3: [{ step: 'LABELS', words: 'Labels' }],
}

/**
 * Where the plan is on the rail, and who acts there. CLOSED = every step done (current null). `packing` (FW-30): the
 * packing station holds the boxes (never a step of its own: a draft stays on Units, a plan at BOXES on Price), the
 * person's turn.
 */
export function sendStep(
  plan: Pick<FbaPlanView, 'status' | 'step' | 'steps'> & Partial<Pick<FbaPlanView, 'confirmedBy' | 'shipments'>>,
  packing = false,
  /** FW-33: a plan ready to ship whose labels are not printed yet: Labels, your turn. */
  labels = false,
  /** FW-35: one shipment reached Amazon while another is still in transit (the plan is SHIPPED): Receiving. */
  receiving = false,
): { index: SendStepIndex | null; who: SendWho } {
  if (packing && plan.status !== 'DRAFT') return { index: 1, who: 'you' }
  if (labels && plan.status === 'READY_TO_SHIP') return { index: 3, who: 'you' }
  const atRunner = (fallback: SendStepIndex): SendStepIndex => {
    const step = plan.step ?? [...plan.steps].reverse().find((e) => e.step !== 'CANCEL')?.step ?? null
    return step && step !== 'CANCEL' ? STEP_OF_RUNNER[step] : fallback
  }
  switch (plan.status) {
    case 'DRAFT': return { index: 0, who: 'you' }
    case 'QUEUED': case 'CREATING': return { index: 1, who: 'nexus' }
    case 'PACKING': case 'BOXES': case 'PLACING': case 'QUOTING': return { index: 1, who: 'amazon' }
    case 'WAITING_FOR_CHOICE': return { index: 2, who: 'you' }
    // F54: Auto within limits picked, so Nexus is booking; a person's booking waits on Amazon.
    case 'CONFIRMING': return { index: 2, who: plan.confirmedBy?.startsWith('auto:') ? 'nexus' : 'amazon' }
    case 'LABELS': return { index: 3, who: 'nexus' }
    case 'READY_TO_SHIP': {
      // Everything Amazon still takes has left (it cancelled the rest): nothing for a person to press.
      const live = (plan.shipments ?? []).filter((s) => !isAmazonCancelled(s))
      return { index: 4, who: live.length > 0 && live.every((s) => s.shippedAt) ? 'amazon' : 'you' }
    }
    case 'SHIPPED': return { index: receiving ? 5 : 4, who: 'amazon' }
    case 'AT_AMAZON': return { index: 5, who: 'amazon' }
    case 'CLOSED': return { index: null, who: 'amazon' }
    case 'FAILED': return { index: atRunner(1), who: 'you' }
    case 'HELD': return { index: atRunner(1), who: 'nexus' }
    case 'CANCELLING': case 'CANCELLED': return { index: atRunner(0), who: 'nexus' }
    default: return { index: 0, who: 'you' }
  }
}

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

/** Each step's one-line result ("217 units · 5 SKUs", "€23.40", "UPS · MXP5"). The boxes are in the window's head. */
function stepResults(plan: FbaPlanView, now: number, timeZone: string): Array<string | null> {
  const day = (iso: string | null | undefined) => (iso ? shortDay(Date.parse(iso), now, timeZone) : null)
  const cost = plan.costs && plan.costs.basis !== 'NONE' && plan.costs.total !== null ? moneyWords(plan.costs.total, plan.costs.currency) : null
  const carrier = plan.shipments.map((s) => s.transport?.own?.carrierName ?? s.transport?.carrierName).find(Boolean) ?? null
  const shipped = plan.shipments.map((s) => s.shippedAt).filter((x): x is string => !!x).sort()[0] ?? null
  const received = plan.shipments.map((s) => s.receivingSince ?? null).filter((x): x is string => !!x).sort()[0] ?? null
  return [
    `${plural(plan.units, 'unit')} · ${plural(Math.max(plan.skus, plan.lines.length), 'SKU')}`,
    cost,
    [carrier, fcsOf(plan).join(', ')].filter(Boolean).join(' · ') || null,
    null,
    shipped ? `Shipped ${day(shipped)}` : null,
    received ? `Checked in ${day(received)}` : null,
  ]
}

/** The rail as the DS MilestoneTracker draws it. */
export function sendRail(plan: FbaPlanView, opts: {
  now: number
  timeZone?: string
  /** FW-30: the packing station holds the plan's boxes (a plan at BOXES), see sendStep. */
  packing?: boolean
  /** FW-30: the station's note while it holds the boxes ("since 09:58 · marco"). */
  packingNote?: string | null
  /** FW-33: the plan is on Labels (see sendStep), and the printed run's words once it is past it ("155 labels"). */
  labels?: { at: boolean; note: string | null } | null
  /** FW-37: what the run did with a send it left to a person ("stopped 02:12 by the run"). */
  stopped?: string | null
  /** FW-35: the plan is on Receiving, and its age there ("2 d"). */
  receiving?: { note: string | null } | null
}): MilestoneStep[] {
  const timeZone = opts.timeZone ?? TIME_ZONE
  const { index, who } = sendStep(plan, opts.packing ?? false, opts.labels?.at ?? false, !!opts.receiving)
  const results = stepResults(plan, opts.now, timeZone)
  if (opts.labels?.note) results[3] = opts.labels.note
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
    const nexusAt = who === 'nexus' && i === 2 && plan.confirmedAt ? plan.confirmedAt : null
    const whoNote = who === 'you' ? null : i === 4 ? 'On the way' : `${WHO_WORDS[who]}${since && who === 'amazon' ? ` ${timeOrDay(since, opts.now, timeZone)}` : nexusAt ? ` · ${timeOrDay(nexusAt, opts.now, timeZone)}` : ''}`
    // F50: a draft the nightly run made says so ("made by the 02:00 run").
    const madeBy = i === 0 && plan.source === 'automation' ? `made by the ${time(plan.createdAt, timeZone)} run` : null
    const packingNote = i <= 1 && opts.packing ? opts.packingNote ?? null : null
    // The person's turn to book: since when Amazon's price is in ("price in since 10:42").
    const readAt = plan.options?.readAt ?? null
    const optionsNote = i === 2 && plan.status === 'WAITING_FOR_CHOICE' && readAt && !ended ? opts.stopped ?? `price in since ${timeOrDay(readAt, opts.now, timeZone)}` : null
    // F56: "MXP5 shipped" while another shipment still waits here.
    const gone = i === 4 && plan.status === 'READY_TO_SHIP' ? plan.shipments.filter((s) => s.shippedAt && !isAmazonCancelled(s)).map((s) => s.destinationFc || s.shipmentConfirmationId) : []
    const shipNote = gone.length ? `${gone.join(', ')} shipped` : null
    step.note = [whoNote, i === 0 ? results[i] : null, madeBy, packingNote, optionsNote, shipNote, i === 5 ? opts.receiving?.note : null].filter(Boolean).join(' · ') || null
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

/** The placement options lapsed (F59 "Prices expired"): their expiry, or null while they stand. */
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

/** The tab row (F58): Now · SKUs 5 · Boxes 15 · Costs · Activity. A draft has none: its one list is all there is yet. */
export function sendTabs(plan: Pick<FbaPlanView, 'lines' | 'skus' | 'shipments' | 'status' | 'boxes'>, opts: { packedBoxes?: number | null } = {}): Array<{ id: SendTab; label: string; count?: number }> {
  if (plan.status === 'DRAFT') return []
  return SEND_TABS.map((id) => {
    if (id === 'skus') return { id, label: SEND_TAB_LABELS[id], count: Math.max(plan.lines.length, plan.skus) }
    // FW-30: before Amazon names the shipments, the plan's boxes are the count (packed or not opened yet, FB-17c), else the
    // packing station's. Not read yet = no number, never 0.
    if (id === 'shipments') {
      const count = boxCount(plan) || Math.max(plan.boxes?.length ?? 0, opts.packedBoxes ?? 0)
      return { id, label: SEND_TAB_LABELS[id], ...(count || plan.boxes ? { count } : {}) }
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
export function sendPill(plan: FbaPlanView, opts: { now: number; unknown?: boolean; packing?: boolean; labels?: 'print' | 'printed' | null; receiving?: string | null }): { words: string; tone: PillTone } {
  if (opts.unknown) return { words: 'Outcome unknown', tone: 'warning' }
  // F52: the packing station holds the boxes (a draft on Pack & weigh, or a plan at BOXES): "Packing".
  if (opts.packing) return { words: 'Packing', tone: 'info' }
  if (plan.amazonAhead) return { words: 'Amazon is ahead', tone: 'warning' }
  // F54: Auto within limits books at CONFIRMING.
  if (plan.status === 'CONFIRMING' && plan.confirmedBy?.startsWith('auto:')) return { words: 'Booking', tone: 'info' }
  // F55: the label run is to print (amber); printed, the boxes can go.
  if (opts.labels) return opts.labels === 'print' ? { words: 'Labels', tone: 'warning' } : { words: 'Ready to ship', tone: 'info' }
  // F57: Receiving, or Received once every unit is counted.
  if (opts.receiving) return { words: opts.receiving, tone: 'info' }
  if (JOB.has(plan.status)) return { words: 'Waiting for Amazon', tone: 'neutral' }
  // FW-32: a person stopped the run for this plan; nothing was refused.
  if (fbaAutoStopped(plan)) return { words: 'Run stopped', tone: 'warning' }
  // Amazon refused nothing: it has only ways to pack that cost a fee.
  if (plan.packingFee) return { words: 'Packing fee', tone: 'warning' }
  if (plan.status === 'FAILED') return { words: 'Failed', tone: 'danger' }
  if (plan.status === 'WAITING_FOR_CHOICE') return optionsEnded(plan, opts.now) ? { words: 'Prices expired', tone: 'warning' } : { words: 'Ready to book', tone: 'warning' }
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

/** "Now · what goes to Amazon" · "Now · Amazon is working" · "Now · book it" · "Now · print the labels" · "Now · ready to ship". */
export function sendNowTitle(plan: FbaPlanView, packing: 'pack' | 'review' | null = null, labels: 'print' | 'printed' | null = null): string {
  // F52: the station's two states — packing the boxes, then every box closed.
  if (packing) return packing === 'review' ? 'Now · check the differences' : 'Now · pack and weigh'
  // F55: the label run.
  if (labels) return labels === 'print' ? 'Now · print the labels' : 'Now · the boxes can go'
  if (plan.status === 'CONFIRMING' && plan.confirmedBy?.startsWith('auto:')) return 'Now · Nexus is booking'
  const { index, who } = sendStep(plan)
  if (who === 'amazon' && JOB.has(plan.status)) return 'Now · Amazon is working'
  if (plan.status === 'HELD') return 'Now · on hold'
  if (fbaAutoStopped(plan)) return 'Now · book the carrier or cancel'
  if (plan.packingFee) return plan.packingFee.offered ? 'Now · accept the packing fee or cancel' : 'Now · cancel the send'
  switch (index) {
    case 0: return 'Now · what goes to Amazon'
    case 1: return who === 'nexus' ? 'Now · Nexus is on it' : 'Now · Amazon’s price'
    case 2: return plan.can.newOptions ? 'Now · ask Amazon again' : 'Now · book it'
    case 3: return 'Now · labels'
    case 4: return plan.status === 'SHIPPED' ? 'Now · on the way' : 'Now · ready to ship'
    case 5: return 'Now · at Amazon'
    default: return plan.status === 'CLOSED' ? 'Now · closed' : 'Now'
  }
}

/** What Amazon is working on. */
const WAIT_TITLE: Readonly<Partial<Record<FbaPlanStep, string>>> = {
  CREATE: 'Nexus is making the plan at Amazon',
  PACK: 'Amazon is working out the packing options',
  BOXES: 'Amazon is checking the boxes',
  PLACE: 'Amazon is working out where it goes',
  QUOTE: 'Amazon is working out the carrier prices',
  CONFIRM: 'Amazon is confirming the booking',
  LABELS: 'Nexus is getting the labels',
}

export interface WaitPart { words: string; state: 'done' | 'current' | 'todo' }
export interface SendWait {
  title: string
  parts: WaitPart[]
  /** "Step 4 of 5 · next check in 4 s. You can close this window. The bell tells you when the price is there." */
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
    line: `${head ? `${head}. ` : ''}You can close this window. The bell tells you when the ${index === 1 ? 'price is' : 'labels are'} there.`,
  }
}

/* ── the draft's one press ────────────────────────────────────────────────────────────────────── */

export const PRICE_COPY = { button: 'Get Amazon’s price', asking: 'Asking Amazon…', booking: 'Booking…' } as const

/** The line above the primary button: why it is held (a phone shows no tooltip), else what the press does. */
export const beforeWords = (held: string | null, does: { off: boolean; text: string } | null): { off: boolean; text: string } | null =>
  held ? { off: true, text: /[.…]$/.test(held) ? held : `${held}.` } : does

/**
 * What "Get Amazon's price" does, said above it (no pop-up asks). `writesOn` false = the server sends nothing to Amazon
 * now: said before the press; null = not read, the server says it after the press as before. null = nothing to send yet.
 */
export function priceWords(o: { units: number; from: string | null; writesOn: boolean | null; /** The unit weights the press saves first (`saveWords`). */ saves?: string | null }): { off: boolean; text: string } | null {
  if (o.units <= 0) return null
  const hold = `${plural(o.units, 'unit')}${o.from ? ` at ${o.from}` : ''}`
  const saves = o.saves ? `${o.saves} ` : ''
  return o.writesOn === false
    ? { off: true, text: `${saves}Nothing goes to Amazon: sending is switched off on the server. The button only holds ${hold}; the send waits.` }
    : { off: false, text: `${saves}Holds ${hold}. Free to cancel until you book.` }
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
export function packingFeeStop(plan: Pick<FbaPlanView, 'packingFee'>): { title: string; text: string; accept: { label: string; title: string; price: FbaPackingFeeOffer } | null } | null {
  if (!plan.packingFee) return null
  const { offered } = plan.packingFee
  const text = fbaPackingFeeWords(offered)
  if (!offered) return { title: 'Amazon names no clear price for packing this send', text, accept: null }
  const price = fbaPackingFeePrice(offered)
  return {
    title: `Amazon wants ${price} to pack this send`, text,
    accept: { label: `Accept ${price} and go on`, title: `Accept the packing fee of ${price}?`, price: offered },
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

/** Amazon's prices lapsed (F59). */
export function endedBanner(at: string, opts: { timeZone?: string } = {}): { title: string; text: string } {
  return {
    title: 'Amazon’s prices have expired',
    text: `They ended at ${time(at, opts.timeZone ?? TIME_ZONE)}. Nothing was booked and the boxes are kept: ask again for new prices.`,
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

/** "The answer never came (10:52). Press it again: the same request cannot run twice." */
export function unknownWords(what: string, at: number, opts: { timeZone?: string } = {}): { title: string; text: string } {
  const hhmm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: opts.timeZone ?? TIME_ZONE }).format(at)
  return { title: `We do not know yet if ${what}`, text: `The answer never came (${hhmm}). Press it again: the same request cannot run twice.` }
}

/** "The numbers below are from 09:12. Buttons still work and check the server first." */
export function refreshWords(readAt: number, opts: { timeZone?: string } = {}): string {
  const hhmm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: opts.timeZone ?? TIME_ZONE }).format(readAt)
  return `The numbers below are from ${hhmm}. Buttons still work and check the server first.`
}

/* ── SKUs · Boxes · Costs ─────────────────────────────────────────────────────────────────────── */

const ownerWord = (owner: string | null, us: string, amazon: string): string =>
  owner === 'SELLER' ? us : owner === 'AMAZON' ? amazon : '—'

export const SEND_SKU_COLUMNS = ['SKU', 'Units', 'Who preps', 'Barcode', 'Dangerous goods', 'Cases'] as const
export interface SendSkuRow {
  id: string
  sku: string
  imageUrl: string | null
  units: string
  whoPreps: string
  barcode: string
  dangerous: string
  cases: string
}

/** "4 × 24" · "2 × 24 + 4 loose" · "9 loose": loose units are never read as cases. */
export function casesWords(line: Pick<FbaPlanView['lines'][number], 'cases' | 'looseUnits' | 'quantity'>): string {
  const parts = line.cases.filter((c) => c.cases > 0).map((c) => `${c.cases} × ${c.unitsPerCase}`)
  if (!parts.length) return `${line.quantity.toLocaleString('en-GB')} loose`
  return line.looseUnits > 0 ? `${parts.join(' + ')} + ${line.looseUnits} loose` : parts.join(' + ')
}

export function sendSkuRows(plan: Pick<FbaPlanView, 'lines'>): SendSkuRow[] {
  return plan.lines.map((l) => ({
    id: l.productId,
    sku: l.sku,
    imageUrl: l.imageUrl ?? null,
    units: l.quantity.toLocaleString('en-GB'),
    whoPreps: ownerWord(l.prepOwner, 'We prep', 'Amazon preps'),
    barcode: [l.barcodeKind === 'MAKER_EAN' ? 'Maker’s barcode' : l.barcodeKind === 'FNSKU_LABEL' || l.labelOwner ? 'FNSKU label' : '—', l.newOnFba ? 'new at Amazon' : null].filter(Boolean).join(' · '),
    // "Yes" when the product carries a UN number or a hazard class; "—" when Nexus does not know.
    dangerous: l.dangerousGoods == null ? '—' : l.dangerousGoods ? 'Yes' : 'No',
    cases: casesWords(l),
  }))
}

export const SEND_SKU_NOTE = 'Prep is set once per SKU per store at Amazon. "Amazon preps" costs €0.38–1.31 a unit and stops for a person.'

export const SEND_BOX_COLUMNS = ['Box', 'Contents', 'FC', 'Weighed', 'Size cm', 'Tracking'] as const
export interface SendBoxRow {
  id: string
  n: number
  contents: string
  fc: string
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
        weighed: kgWords(b.weightKg),
        size,
        tracking: t ? shortTracking(t) : '—',
      }
    })
  })
}

export const SEND_COST_COLUMNS = ['Cost', 'At placement', 'Booked', 'Settled (Amazon)'] as const
export interface SendCostRow { id: string; label: string; placement: string; booked: string; settled: string; total?: boolean }

/** What Amazon's settlement charged for one kind, and how much more than expected when Amazon changed the price. */
function settledWords(settled: FbaPlanSettled | undefined, kind: FbaSettledKind): string {
  const k = settled?.kinds.find((x) => x.kind === kind)
  if (!k || k.settledCents === null) return '—'
  const amount = centsWords(k.settledCents, k.currency ?? 'EUR')
  return k.reRatedUp && k.diffCents !== null ? `${amount} · ${centsWords(k.diffCents, k.currency ?? 'EUR')} more` : amount
}

/** The line under the costs: why Amazon's column is empty, or until when it was settled. null = nothing to say (a draft). */
export function settledNote(plan: Pick<FbaPlanView, 'settled' | 'status'>, timeZone?: string): string | null {
  if (plan.status === 'DRAFT') return null
  const x = plan.settled
  if (!x) return 'What Amazon settled was not read with this send.'
  if (x.settledAt === null) return x.comingLater[0]?.words ?? null
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(Date.parse(x.settledAt))
  return [`Settled by Amazon up to ${day}.`, ...x.comingLater.map((c) => c.words)].join(' ')
}

/**
 * The Costs section (F58): at placement = the server's `plan.costs` (the pick, "est." while not booked); booked = the
 * quotes of the confirmed transports; settled = the lines of Amazon's settlement reports that name this send
 * (`plan.settled`, @nexus/shared/fba-settlement), "—" until Amazon settled it.
 */
export function sendCostRows(plan: Pick<FbaPlanView, 'costs' | 'shipments' | 'settled'>): SendCostRow[] {
  const c = plan.costs
  const cur = c?.currency ?? 'EUR'
  const money = (v: number | null | undefined) => (v == null ? '—' : moneyWords(v, cur))
  const placement = c && c.placementFees != null ? (c.placementFees - (c.placementDiscounts ?? 0)) : null
  const quotes = plan.shipments.map((s) => s.transport?.quote).filter((q): q is NonNullable<typeof q> => !!q)
  const booked = quotes.length ? quotes.reduce((n, q) => n + q.amount, 0) : null
  const carrier = plan.shipments.map((s) => s.transport?.carrierName).find(Boolean)
  const partnered = plan.shipments.some((s) => s.transport?.shippingSolution === 'AMAZON_PARTNERED_CARRIER')
  const est = c?.basis === 'CHOICE' && c.carrier != null ? `${moneyWords(c.carrier, cur)} est.` : money(c?.carrier)
  const none = { placement: '—', booked: '—' }
  const settled = (kind: FbaSettledKind) => settledWords(plan.settled, kind)
  const rows: SendCostRow[] = [
    { id: 'placement', label: 'Placement', placement: money(placement), booked: booked != null ? money(placement) : '—', settled: settled('placement') },
    { id: 'carrier', label: carrier ? `Carrier · ${carrier}${partnered ? ' partnered' : ''}` : 'Carrier', placement: est, booked: money(booked), settled: settled('transport') },
    // Not in the plan read yet (NEED F): Amazon's prep, box content and item label fees per plan.
    { id: 'prep', label: 'Prep by Amazon', ...none, settled: settled('prep') },
    { id: 'boxContent', label: 'Box content (API)', ...none, settled: '—' },
    { id: 'itemLabels', label: 'Item labels by Amazon', ...none, settled: settled('labels') },
    ...(settled('other') === '—' ? [] : [{ id: 'other', label: 'Other charges by Amazon', ...none, settled: settled('other') }]),
  ]
  // The total is the server's (it also counts Amazon's packing fee, which has no row on the board: QUESTION F).
  rows.push({ id: 'total', label: 'Total', placement: money(c?.total), booked: booked != null ? money((placement ?? 0) + (c?.packing ?? 0) + booked) : '—', settled: plan.settled?.totalCents == null ? '—' : centsWords(plan.settled.totalCents, plan.settled.currency ?? cur), total: true })
  return rows
}
