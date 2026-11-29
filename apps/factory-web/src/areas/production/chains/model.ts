import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { departmentToneOf, type DepartmentTone } from '../../../lib/department/model'
import type { Chain, ChainLot, ChainPicture, ChainStep } from './api'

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

/** The slowest step (the server's mark), or null when no step is marked. */
export const slowestOf = (chain: Pick<Chain, 'steps'>): { readonly step: ChainStep; readonly index: number } | null => {
  const index = chain.steps.findIndex((step) => step.slowest)
  return index >= 0 ? { step: chain.steps[index]!, index } : null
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

/**
 * The colour of an order's life on the head card (P/ui.js lifeTone): draft slate, sent blue, confirmed / ready / shipped / delivered
 * emerald, at our warehouse slate, withdrawn red; in production the step it is at (below), emerald when it names none.
 */
export const LIFE_CARD_TONE: Readonly<Record<OrderLife, DepartmentTone>> = Object.freeze({
  DRAFT: 'slate',
  SENT: 'blue',
  CONFIRMED: 'emerald',
  IN_PRODUCTION: 'emerald',
  READY_TO_SHIP: 'emerald',
  SHIPPED: 'emerald',
  AT_OUR_WAREHOUSE: 'slate',
  DELIVERED: 'emerald',
  WITHDRAWN: 'red',
})

/** The head card's top edge and wash: made on the chain, the step it is at; else its order's life colour; null: the chain names no order. */
export const chainToneOf = (chain: Pick<Chain, 'order'>, place: Pick<ChainStep, 'department'> | null): DepartmentTone | null =>
  place ? departmentToneOf(place.department?.tone) : chain.order ? LIFE_CARD_TONE[chain.order.life] : null
