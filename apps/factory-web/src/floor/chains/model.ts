import type { DepartmentTone } from '../../lib/department/model'
import { cardToneOf } from '../../lib/order-life-tone/order-life-tone'
import type { ChainPicture, FloorChain, FloorChainLot, ReportBody } from './api'

/**
 * owb-fl9 step 3 — a chain on the floor, pure (design § 4.8; P/lines.js chainSteps; settle 10): ONE step on the screen (a chip per step:
 * its number, its department, done), its lots as big rows (size, model, done, waiting), **+12** = one report of the cell's next bundle,
 * **−12** = the worker's own Undo of that report while today's two minutes last. The slowest step says it in words and a number.
 */

/** Today's own Undo: two minutes after the report (the Operation screen's rule). */
export const UNDO_MS = 2 * 60_000

export const UNDO_KIND = 'production.scan.undo'

export interface LastReport {
  readonly workOrderSizeId: string
  readonly operationId: string
  readonly scanId: string
  readonly quantity: number
  readonly bundleCode: string
  /** When the phone got the answer (ms). */
  readonly at: number
}

/**
 * The step on screen: the one asked for, else this device's step (owb-fl-lm7, P/lines.js chainSteps `mine`), else the first with pieces
 * waiting, else the first.
 */
export function stepOf(chain: Pick<FloorChain, 'steps'>, asked: string | null, mine: string | null = null): string | null {
  if (asked && chain.steps.some((step) => step.operationId === asked)) return asked
  if (mine && chain.steps.some((step) => step.operationId === mine)) return mine
  return (chain.steps.find((step) => step.waiting > 0) ?? chain.steps[0])?.operationId ?? null
}

/** One lot at one step. */
export function lotAt(lot: FloorChainLot, operationId: string): { readonly done: number; readonly waiting: number; readonly full: boolean } {
  const cell = lot.perStep.find((entry) => entry.operationId === operationId)
  const done = cell?.done ?? 0
  return { done, waiting: cell?.waiting ?? 0, full: lot.quantity !== undefined && lot.quantity > 0 && done >= lot.quantity }
}

/** "+12": exactly ONE report body (one client id: a resend is answered once, never a second report). */
export const reportBody = (lineId: string, operationId: string, workOrderSizeId: string, clientEventId: string): ReportBody => ({ lineId, operationId, workOrderSizeId, clientEventId })

/** "−12": exactly ONE undo of the last report, by its scan. */
export const undoPayload = (last: Pick<LastReport, 'scanId'>): Record<string, unknown> => ({ scanId: last.scanId })

/** The last report of this lot at this step may still be undone by its worker (today's two minutes). */
export function undoOpen(last: LastReport | null | undefined, workOrderSizeId: string, operationId: string, now: number): boolean {
  return Boolean(last) && last!.workOrderSizeId === workOrderSizeId && last!.operationId === operationId && now - last!.at < UNDO_MS
}

/** The "+" button's number: one bundle's pieces when the server says it, else the word "a bundle" (null). */
export const plusOf = (lot: Pick<FloorChainLot, 'bundleSize'>): number | null => (lot.bundleSize && lot.bundleSize > 0 ? lot.bundleSize : null)

/** The device's chain: the line of a line tablet (or a person's line), else none (a phone of no chain says so in words). */
export const lineOf = (me: { readonly line?: { readonly id: string } | null } | null, device: { readonly line?: { readonly id: string } | null } | null): string | null => me?.line?.id ?? device?.line?.id ?? null

/** owb-fl-lm3b: all pieces of the chain (the head card's "· n pieces", each step's "done / all"); 0 when the server names no quantity. */
export const chainPieces = (chain: Pick<FloorChain, 'lots'>): number => chain.lots.reduce((sum, lot) => sum + (lot.quantity ?? 0), 0)

/** owb-fl-lm8 (look row 31): the chain's customers as its head card says them ("SEED-C4", several joined by " · "); '' for none. */
export const chainCustomerOf = (chain: Pick<FloorChain, 'customerCodes'>): string => (chain.customerCodes ?? []).join(' · ')

/** owb-fl-lm8: the chain's model pictures (its orders' pictures the floor may see); none when the read names none. */
export const chainPicturesOf = (chain: Pick<FloorChain, 'pictures'>): ChainPicture[] => chain.pictures ?? []

// ---- owb-fl-lm7 (look match: P/lines.js chainSteps `mine`, P/floor.js linesCard) ----------------------------------------------------

/**
 * This device's step of the chain: the step in the phone's department (the department pick, lead settle 2) — the first of them not yet
 * done for every piece, else the first of them; null when no step of the chain is in that department (or no department is picked).
 */
export function mineStepOf(chain: Pick<FloorChain, 'steps' | 'lots'>, departmentId: string | null): string | null {
  if (!departmentId) return null
  const pieces = chainPieces(chain)
  const here = chain.steps.filter((step) => step.department?.id === departmentId)
  return (here.find((step) => pieces === 0 || step.done < pieces) ?? here[0])?.operationId ?? null
}

/** The home's Chains part (P/floor.js linesCard): the chain's name, this device's step (its name, department, done / all) or, with no
 * step of its own, how many steps are done for every piece of how many. */
export interface HomeChain {
  readonly name: string
  /** owb-fl-lm8 (look row 31): its customers' code ("SEED-C4"); '' or absent for none. */
  readonly customer?: string
  /** owb-fl-lm8: its first model's picture (site-stamped, drawn with BasketPic) and how many other models it has ("+1"); absent: none. */
  readonly picture?: ChainPicture | null
  readonly more?: number
  readonly step: { readonly name: string; readonly nameI18n?: Readonly<Record<string, string>>; readonly department: FloorChain['steps'][number]['department'] | null; readonly done: number; readonly total: number } | null
  readonly stepsDone: number
  readonly steps: number
}

/**
 * owr-s5-f2 (FLOOR finish audit row 5; P floor.js:28 `myOp.ur`, lines.js:30-31 FL(op): Urdu over English) — a step's name in the floor's
 * language: in Urdu its Urdu name with its English under it (lib/floor-words FloorWords), else its own name in that language, else the
 * name as the routing says it.
 */
export function stepWordsOf(step: { readonly name: string; readonly nameI18n?: Readonly<Record<string, string>> }, locale: string | null): { readonly words: string; readonly english: string | null } {
  const own = locale ? step.nameI18n?.[locale]?.trim() : undefined
  if (!own) return { words: step.name, english: null }
  return { words: own, english: locale === 'ur' ? step.name : null }
}

export function homeChainOf(chain: FloorChain, departmentId: string | null): HomeChain {
  const pieces = chainPieces(chain)
  const mine = mineStepOf(chain, departmentId)
  const step = chain.steps.find((entry) => entry.operationId === mine) ?? null
  // owb-fl-lm8: the customers' code and the first picture ("+n" more) only when the chain names them (an older answer: lm7's shape).
  const [picture, ...others] = chainPicturesOf(chain)
  const customer = chainCustomerOf(chain)
  return {
    name: chain.line.name,
    ...(customer ? { customer } : {}),
    ...(picture ? { picture, more: others.length } : {}),
    step: step ? { name: step.name, nameI18n: step.nameI18n ?? {}, department: step.department ?? null, done: step.done, total: pieces } : null,
    stepsDone: pieces > 0 ? chain.steps.filter((entry) => entry.done >= pieces).length : 0,
    steps: chain.steps.length,
  }
}

// ---- owb-fl-lm11 (look row 31: P/lines.js chainHead "· bundles of 12", the order's subject and life chip; P/core.js whereOf `chain`) --

/** One bundle's pieces of the whole chain (the head's "bundles of 12"): the size every lot that names one shares; null: none, or they differ. */
export function chainBundleOf(chain: Pick<FloorChain, 'lots'>): number | null {
  const sizes = chain.lots.map((lot) => lot.bundleSize).filter((size): size is number => typeof size === 'number' && size > 0)
  return sizes.length > 0 && sizes.every((size) => size === sizes[0]) ? sizes[0]! : null
}

/** The head card's name: the order's subject (P chainHead `o.subject`), else the line's name. */
export const chainNameOf = (chain: Pick<FloorChain, 'line' | 'order'>): string => chain.order?.subject?.trim() || chain.line.name

/**
 * owr-s5-17 (look row W-8 (1); P/core.js whereOf `o.chain`, P/ui.js lifeChip0 `w.chain`): the lives of an order MADE on the chain —
 * in production, or still Confirmed while its work stands on the line (the chain reads only live work: RELEASED, IN_PROGRESS,
 * ON_HOLD), as the prototype's order on a chain is always "in production". Ready to ship and after: the order's own life word.
 */
export const MADE_ON_CHAIN: readonly string[] = ['CONFIRMED', 'IN_PRODUCTION']

/**
 * Where an order made on the chain is (its life chip, P/ui.js lifeChip0 `w.chain`): the first step not done for every piece, else the
 * last — only while the order is made on the chain (MADE_ON_CHAIN); null otherwise, or when the chain names no step or no pieces.
 */
export function chainPlaceOf(chain: Pick<FloorChain, 'steps' | 'lots' | 'order'>): FloorChain['steps'][number] | null {
  const pieces = chainPieces(chain)
  if (!chain.order || !MADE_ON_CHAIN.includes(chain.order.life) || pieces <= 0 || chain.steps.length === 0) return null
  return chain.steps.find((step) => step.done < pieces) ?? chain.steps[chain.steps.length - 1]!
}

// ---- owb-fl-lm14 (look row 31: P/lines.js chainHead `.herocard t-<lifeTone>`, P/ui.js lifeTone) -----------------------------------

/** The head card's top edge and wash (lib/order-life-tone: the ONE table of both doors): made on the chain, the step it is at;
 *  else its order's life colour; null: the chain names no order. */
export const chainToneOf = (chain: Pick<FloorChain, 'order'>, place: Pick<FloorChain['steps'][number], 'department'> | null): DepartmentTone | null => cardToneOf(chain.order?.life, place)

/** owr-s5-20 step 11 (look W-8 (2b); P/lines.js chainSteps): a lot is named by its model ("Hoodie"); a server before it: the item label. */
export const lotNameOf = (lot: { readonly model: string; readonly modelName?: string | null }): string => lot.modelName?.trim() || lot.model
