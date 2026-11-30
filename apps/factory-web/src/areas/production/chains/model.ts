import { isApiError, issuePath } from '../../../lib/api/errors'
import type { DepartmentTone } from '../../../lib/department/model'
import { cardToneOf } from '../../../lib/order-life-tone/order-life-tone'
import type { Chain, ChainBehalf, ChainCounted, ChainLot, ChainPicture, ChainStep, CountBody, TakeBackBody } from './api'

/**
 * owb-fl9 step 3 — the office's Chains, pure (design § 4.8; P/lines.js chainMatrix, slowStep): a matrix lots × steps; the slowest
 * step (the server's mark: where pieces wait longest) in red WITH its number and its word, never colour alone.
 */

export const CHAINS_NAMESPACE = 'production-chains'
export const CHAINS_NAMESPACES = [CHAINS_NAMESPACE] as const

/** One lot at one step: done and waiting (a step the lot never reaches reads 0 / 0). */
export function cellOf(lot: ChainLot, operationId: string): { readonly done: number; readonly waiting: number } {
  const cell = lot.perStep.find((entry) => entry.operationId === operationId)
  return { done: cell?.done ?? 0, waiting: cell?.waiting ?? 0 }
}

/** A cell is full when the lot's pieces are all done there (only when the server gives the lot's quantity). */
export const cellFull = (lot: ChainLot, done: number): boolean => lot.quantity !== undefined && lot.quantity > 0 && done >= lot.quantity

/** The share of a cell done, 0..100 (for its bar; 0 without the lot's quantity). */
export const cellShare = (lot: ChainLot, done: number): number => (lot.quantity && lot.quantity > 0 ? Math.min(100, Math.round((done / lot.quantity) * 100)) : 0)

// ---- owb-fl-lm3b (look match: P/lines.js chainHead) ----------------------------------------------------------------------------

/** The head card's facts: all pieces of the chain, its models, its size lots, one bundle's pieces (when the server says them). */
export function chainFacts(chain: Pick<Chain, 'lots'>): { readonly pieces: number; readonly models: number; readonly lots: number; readonly bundle: number | null } {
  const sizes = chain.lots.map((lot) => lot.bundleSize).filter((size): size is number => typeof size === 'number' && size > 0)
  return {
    pieces: chain.lots.reduce((sum, lot) => sum + (lot.quantity ?? 0), 0),
    models: new Set(chain.lots.map((lot) => lot.model)).size,
    lots: chain.lots.length,
    bundle: sizes.length > 0 && sizes.every((size) => size === sizes[0]) ? sizes[0]! : null,
  }
}

/** A step's share done of all the chain's pieces, 0..100 (the head card's bar). */
export const stepShare = (step: Pick<ChainStep, 'done'>, pieces: number): number => (pieces > 0 ? Math.min(100, Math.round((step.done / pieces) * 100)) : 0)

// ---- owb-fl-lm11 (look row 30: P/lines.js chainHead, P/ui.js lifeChip0 + lifeTone, P/core.js whereOf `chain`) --------------------

/**
 * owr-s5-17 (look row W-8 (1); P/core.js whereOf `o.chain`, P/ui.js lifeChip0 `w.chain`): an order MADE on the chain — in production,
 * or still Confirmed while its work stands on the line (the chain reads only live work), as the prototype's order on a chain is always
 * "in production" — wears the step it is at; any other life its own word. The floor's chain the same (floor/chains/model MADE_ON_CHAIN).
 */
export const madeOnChain = (life: string | null | undefined): boolean => life === 'CONFIRMED' || life === 'IN_PRODUCTION'

/**
 * Where the chain is (the life chip of an order made on a chain, and the head card's colour): the first step not done for every
 * piece, else the last; null when the chain has no step or names no pieces.
 */
export function chainPlaceOf(chain: Pick<Chain, 'steps'>, pieces: number): ChainStep | null {
  if (pieces <= 0 || chain.steps.length === 0) return null
  return chain.steps.find((step) => step.done < pieces) ?? chain.steps[chain.steps.length - 1]!
}

/** The head card's small line (P chainHead, the office door): "SEED-SO-0105 · Northline Track Days" — the order's number and its
 * customer's NAME (owb-fl-lm13, look row 30: the read's `customerName`; its CODE when the read names none) — else the line's code. */
export const chainCodeLineOf = (chain: Pick<Chain, 'line' | 'order'>): string | null =>
  chain.order ? [chain.order.number, chain.order.customerName?.trim() || chain.order.customerCode].filter((part): part is string => Boolean(part)).join(' · ') : (chain.line.code ?? null)

/** The head card's name: the order's subject (P chainHead `o.subject`), else the line's name. */
export const chainNameOf = (chain: Pick<Chain, 'line' | 'order'>): string => chain.order?.subject?.trim() || chain.line.name

// ---- owb-fl-lm14 (look row 30: P/lines.js chainHead `orderPics(o, 84)` + `.herocard t-<lifeTone>`, P/ui.js lifeTone) -----------------

/** The chain's model pictures (its orders' pictures the office may see); none when the read names none. */
export const chainPicturesOf = (chain: Pick<Chain, 'pictures'>): ChainPicture[] => chain.pictures ?? []

/** The head card's top edge and wash (lib/order-life-tone: the ONE table of both doors): made on the chain, the step it is at;
 *  else its order's life colour; null: the chain names no order. */
export const chainToneOf = (chain: Pick<Chain, 'order'>, place: Pick<ChainStep, 'department'> | null): DepartmentTone | null => cardToneOf(chain.order?.life, place)

// ---- owb-fl-lm16 (look row 30; P/lines.js chainSelBar, chainMatrix `.lc.on`; lead 88's yes of 2026-11-29) ---------------------------

/** The cell tapped: a lot at a step. */
export interface ChainSel {
  readonly workOrderSizeId: string
  readonly operationId: string
}

/** A sentence of this page: its key and values. */
export interface Phrase {
  readonly key: string
  readonly values?: Readonly<Record<string, string | number>>
}

/** The office may count here: the read of who a count may name answered (a 403 or any other failure: the cells stay read-only). */
export const mayCount = (behalf: ChainBehalf | null): behalf is ChainBehalf => behalf !== null

/** The selected cell's facts (P chainSelBar): the lot, the step, done of all, the pieces waiting from the step before (none for the
 *  first step), one bundle's pieces ("+12"; null: no bundle yet) and whether every piece is done there. null: the cell is gone. */
export function selectionOf(chain: Pick<Chain, 'steps' | 'lots'>, sel: ChainSel | null) {
  if (!sel) return null
  const lot = chain.lots.find((entry) => entry.workOrderSizeId === sel.workOrderSizeId)
  const index = chain.steps.findIndex((step) => step.operationId === sel.operationId)
  if (!lot || index < 0) return null
  const cell = cellOf(lot, sel.operationId)
  return {
    lot,
    step: chain.steps[index]!,
    index,
    done: cell.done,
    quantity: lot.quantity ?? null,
    waiting: index > 0 ? cell.waiting : null,
    bundle: lot.bundleSize && lot.bundleSize > 0 ? Math.min(lot.bundleSize, lot.quantity ?? lot.bundleSize) : null,
    full: cellFull(lot, cell.done),
  }
}

/** Whom the count names: the one picked, else the only one there is (one pick fewer); null: pick first. */
export const whoOf = (behalf: ChainBehalf, picked: string | null): string | null =>
  picked && behalf.who.some((entry) => entry.id === picked) ? picked : behalf.who.length === 1 ? behalf.who[0]!.id : null

/** Why the count buttons are held, in this page's words; null: they run. */
export function countHeld(behalf: ChainBehalf, who: string | null, selected: { readonly full: boolean } | null, busy: boolean): string | null {
  if (busy) return 'sel.busy'
  if (selected?.full) return 'sel.full'
  if (behalf.who.length === 0) return behalf.subject === 'STATION' ? 'sel.whoNoneStation' : 'sel.whoNone'
  return who ? null : 'sel.whoFirst'
}

/** ONE send of "+12 (a bundle)" (`all` false) or "All done": the person (a WORKER site) or the station (a STATION site), its own id. */
export const countBody = (lineId: string, sel: ChainSel, behalf: ChainBehalf, who: string, all: boolean, clientEventId: string): CountBody => ({
  lineId,
  operationId: sel.operationId,
  workOrderSizeId: sel.workOrderSizeId,
  ...(behalf.subject === 'STATION' ? { stationId: who } : { workerId: who }),
  ...(all ? { all: true as const } : {}),
  clientEventId,
})

/** The refusals (409 `refusal/<CODE>`) this page says in its own words; any other: `refusal.other`. */
export const KNOWN_REFUSALS = [
  'NOTHING_LEFT',
  'ON_HOLD',
  'FLOOR_NOT_READY',
  'WORK_ORDER_NOT_OPEN',
  'PREVIOUS_NOT_REPORTED',
  'MORE_THAN_PASSED',
  'CHECKLIST_OPEN',
  'FIRST_PIECE',
  'MACHINE_UNSAFE',
  'OTHER_KIND',
  'BEHALF_PERSON_NEEDED',
  'BEHALF_PERSON_UNKNOWN',
  'BEHALF_SELF',
  'BEHALF_NO_NOTICE',
  'BEHALF_STATION_UNKNOWN',
  'BEHALF_NAMES_NOBODY',
  // owr-s5-2 step 4: "−12" — the office's own last count taken back.
  'NOT_YOURS',
  'UNDO_TOO_LATE',
  'NEXT_REPORTED',
  'VOIDED_ALREADY',
  'NOT_A_REPORT',
] as const

const refusalPhrase = (code: string): Phrase => ({ key: (KNOWN_REFUSALS as readonly string[]).includes(code) ? `refusal.${code}` : 'refusal.other' })

/** The refusal's code of a 409 (`refusal/<CODE>`), else null. */
export function refusalCode(error: unknown): string | null {
  if (!isApiError(error)) return null
  for (const issue of error.issues) {
    const path = issuePath(issue)
    if (path.startsWith('refusal/')) return path.slice('refusal/'.length)
  }
  return null
}

/** A count that went, in words: the pieces counted; "All done" stopped by a refusal says that too (the pieces before it stand). */
export function countedPhrase(answer: ChainCounted): { readonly said: Phrase; readonly why: Phrase | null } {
  return { said: { key: answer.stopped ? 'count.stopped' : 'count.done', values: { count: answer.pieces } }, why: answer.stopped ? refusalPhrase(answer.stopped.code) : null }
}

/** A count that did not go, in words: the rule's refusal, no right, gone, else try again. */
export function countProblem(error: unknown): Phrase {
  const code = refusalCode(error)
  if (code) return refusalPhrase(code)
  if (!isApiError(error)) return { key: 'problem.write' }
  if (error.kind === 'forbidden' || error.kind === 'step_up') return { key: 'problem.forbidden' }
  if (error.kind === 'not_found') return { key: 'problem.gone' }
  return { key: 'problem.write' }
}

// ---- owr-s5-2 step 4 (R6 D1; look S5 row 30; P/lines.js chainSelBar "−12"; KEEP: −1, +1 and a worker's count) ----------------------

/**
 * How long the office's own last count keeps its "−12": the floor's one Undo time (the server's UNDO_WINDOW_MS, factory-domain
 * production/scans/rules, 2 minutes), less 5 s for the way there, so the button never stands where the server would say "too late".
 */
export const TAKE_BACK_MS = 2 * 60_000 - 5_000

/** The office person's last count, which "−12" may take back: its scan, its cell, its pieces, until when (epoch ms). */
export interface CountOffer {
  readonly scanId: string
  readonly sel: ChainSel
  readonly pieces: number
  readonly until: number
}

/**
 * The last bundle a count counted ("+12 (a bundle)", or the last of "All done"), as "−12" offers it: null when it counted none (a
 * second Done that only moved a basket on has no scan).
 */
export function offerOf(answer: ChainCounted, sel: ChainSel, now: number): CountOffer | null {
  const last = [...answer.reports].reverse().find((report) => report.scan !== null)
  return last?.scan ? { scanId: last.scan.id, sel, pieces: last.bundle.quantity, until: now + TAKE_BACK_MS } : null
}

/** "−12" stands only on its own cell, and only inside the Undo time; after it, gone. */
export const offerShown = (offer: CountOffer | null, sel: ChainSel | null, now: number): boolean =>
  offer !== null && sel !== null && offer.sel.workOrderSizeId === sel.workOrderSizeId && offer.sel.operationId === sel.operationId && now < offer.until

/** ONE send of "−12": the count's scan, its own id. */
export const takeBackBody = (lineId: string, offer: CountOffer, clientEventId: string): TakeBackBody => ({ lineId, scanId: offer.scanId, clientEventId })

/** A take-back that went, in words: the pieces taken back. */
export const takenBackPhrase = (offer: Pick<CountOffer, 'pieces'>): { readonly said: Phrase; readonly why: Phrase | null } => ({ said: { key: 'count.takenBack', values: { count: offer.pieces } }, why: null })

/**
 * owr-s5-20 step 10 (look S5-14 (1), (2); P/lines.js:15–17 chainSelBar: "↺ −b · −1 · +1 · +b (a bundle) · All done", always offered) — the
 * office's count bar on the EXISTING commands only, each button drawn always and HELD with its reason where it cannot act:
 *   ↺ −b   takes back the office person's OWN last count on this cell inside its Undo time (the page's offer, chains/take-back); with none:
 *          held ("nothing of your own to take back") — never a worker's count (that is the floor's own Undo)
 *   −1     the same take-back, only when that own last count was ONE piece; else held (it says the −n that does it)
 *   +1     the same count command, only when the cell's bundle is ONE piece (a count is one report per bundle and step: piece pay comes
 *          from it, so a part of a bundle is never counted); else held (it says the +n (a bundle) that does it)
 * `pieces`: the minus label's number (the own count's pieces, else the bundle's).
 */
export interface CountBar {
  readonly pieces: number
  readonly minusBundle: Phrase | null
  readonly minusOne: Phrase | null
  readonly plusOne: Phrase | null
}

export function countBarOf(bundle: number | null, takeBack: { readonly pieces: number } | null): CountBar {
  const pieces = takeBack?.pieces ?? bundle ?? 1
  const none: Phrase = { key: 'sel.takeBackNone' }
  return {
    pieces,
    minusBundle: takeBack ? null : none,
    minusOne: !takeBack ? none : takeBack.pieces === 1 ? null : { key: 'sel.minusOneHeld', values: { count: takeBack.pieces } },
    plusOne: bundle === 1 ? null : bundle === null ? { key: 'sel.plusOneNoBundle' } : { key: 'sel.plusOneHeld', values: { count: bundle } },
  }
}

/** owr-s5-20 step 11b (look W-8 (2b); P/lines.js chainMatrix: a lot is its MODEL, "Hoodie"): the model's name; a server before it: the item label. */
export const lotNameOf = (lot: { readonly model: string; readonly modelName?: string | null }): string => lot.modelName?.trim() || lot.model
