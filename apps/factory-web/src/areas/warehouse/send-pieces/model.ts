import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { hasPostalCodes } from '@nexus/factory-domain/parties/postal-codes'
import { destinationClassOf, type CustomsRefusal } from '@nexus/factory-domain/shipping/customs/rules'
import type { TransportBy } from '@nexus/factory-domain/shipping/shipments'
import { PART_REFUSALS, partWeightKg } from '@nexus/factory-domain/shipping/warehouse-leg/parts'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { weightOf } from '../pack-window/model'
import type { Address, Pieces, SendBody, SentPart } from './api'

/** "Send pieces…": what the window holds, why it waits, what it sends. Pure. */

export const PIECES_NS = 'send-pieces'

/** `typed`: somebody who is not among the customer's addresses. */
export interface PiecesDraft {
  readonly pieces: Readonly<Record<string, number>>
  readonly serials: readonly string[]
  readonly to: number | 'typed'
  readonly typed: Omit<Address, 'line2' | 'province'>
  readonly by: TransportBy
  readonly carrier: string
  readonly number: string
  readonly weight: string
  /** The weight was typed: it is no longer proposed. */
  readonly weighed: boolean
  readonly packages: number
  readonly unpaid: boolean
}

/** The window's start: with one piece there it is chosen, else nothing; the order's address first. */
export function draftOf(facts: Pieces, locale: string): PiecesDraft {
  const pieces: Record<string, number> = facts.left === 1 ? { [facts.goods[0]!.shipmentLineId]: 1 } : {}
  return withWeight(facts, { pieces, serials: [], to: facts.addresses.length > 0 ? 0 : 'typed', typed: { name: '', line1: '', postalCode: '', city: '', country: facts.warehouse?.country || 'IT' }, by: 'CARRIER', carrier: facts.courier ?? '', number: '', weight: '', weighed: false, packages: 1, unpaid: false }, locale)
}

export const chosen = (draft: Pick<PiecesDraft, 'pieces'>): number => Object.values(draft.pieces).reduce((sum, quantity) => sum + quantity, 0)

/** A weight nobody typed follows the pieces: their share of what the boxes weighed. */
export function withWeight(facts: Pick<Pieces, 'boxGrams' | 'shipment'>, draft: PiecesDraft, locale: string): PiecesDraft {
  if (draft.weighed) return draft
  const kg = partWeightKg(facts.boxGrams, facts.shipment.garments, chosen(draft))
  return { ...draft, weight: kg === null ? '' : locale === 'it' ? kg.replace('.', ',') : kg }
}

/** All that is still there. */
export const everything = (facts: Pick<Pieces, 'goods'>): Record<string, number> => Object.fromEntries(facts.goods.map((row) => [row.shipmentLineId, row.left]))

/** The garments with a number of their own the person has to choose from: more are there than go. */
export const numbersToChoose = (facts: Pick<Pieces, 'goods'>, draft: Pick<PiecesDraft, 'pieces'>): Pieces['goods'] =>
  facts.goods.filter((row) => row.serials.length > 0 && (draft.pieces[row.shipmentLineId] ?? 0) > 0 && (draft.pieces[row.shipmentLineId] ?? 0) < row.serials.length)
const namedOf = (row: Pieces['goods'][number], draft: Pick<PiecesDraft, 'serials'>): string[] => row.serials.filter((serial) => draft.serials.includes(serial))

export const addressOf = (facts: Pick<Pieces, 'addresses'>, draft: Pick<PiecesDraft, 'to' | 'typed'>): SendBody['to'] | null => {
  const address = draft.to === 'typed' ? { ...draft.typed, line2: null, province: null } : (facts.addresses[draft.to] ?? null)
  return address && [address.name, address.line1, address.city, address.country].every((part) => part.trim() !== '') && (address.postalCode.trim() !== '' || !hasPostalCodes(address.country)) ? address : null
}

/** Whether it crosses a customs border from the country of the warehouse. */
export const crossesBorder = (facts: Pick<Pieces, 'customs' | 'addresses'>, draft: Pick<PiecesDraft, 'to' | 'typed'>): boolean => {
  const to = addressOf(facts, draft)
  return to !== null && destinationClassOf(to.country, facts.customs.from, { postalCode: to.postalCode, city: to.city }) === 'EXPORT'
}

/** What is asked when pieces leave: a payment, or something about the price, is still open. One tick passes all that the window says. */
export const asksOf = (facts: Pick<Pieces, 'paymentDue' | 'leavingAsks'>): OrderWarningKind[] => facts.leavingAsks ?? (facts.paymentDue ? ['PAYMENT_DUE_AT_SHIP'] : [])

/** Why the button waits (null: it does not); a key of the catalogue. */
export function piecesHeld(facts: Pieces, draft: PiecesDraft): string | null {
  if (facts.held) return `why.${facts.held.code}`
  if (chosen(draft) === 0) return 'held.pieces'
  if (numbersToChoose(facts, draft).some((row) => namedOf(row, draft).length !== draft.pieces[row.shipmentLineId])) return 'held.numbers'
  if (addressOf(facts, draft) === null) return 'held.address'
  if (draft.by === 'CARRIER' && draft.carrier.trim() === '') return 'held.carrier'
  if (weightOf(draft.weight) === null) return 'held.weight'
  return asksOf(facts).length > 0 && !draft.unpaid ? (facts.paymentDue ? 'held.unpaid' : 'held.open') : null
}

export function bodyOf(facts: Pieces, draft: PiecesDraft, labelFileId: string | null): SendBody {
  const choice = new Set(numbersToChoose(facts, draft).map((row) => row.shipmentLineId))
  return {
    version: facts.shipment.version,
    pieces: facts.goods.flatMap((row) => {
      const quantity = draft.pieces[row.shipmentLineId] ?? 0
      return quantity > 0 ? [{ shipmentLineId: row.shipmentLineId, quantity, ...(choice.has(row.shipmentLineId) ? { serials: namedOf(row, draft) } : {}) }] : []
    }),
    to: addressOf(facts, draft)!,
    transportBy: draft.by,
    carrierName: draft.by === 'CARRIER' ? draft.carrier.trim() : null,
    trackingNumber: draft.number.trim() || null,
    packages: draft.packages,
    grossWeightKg: weightOf(draft.weight)!,
    ...(labelFileId ? { labelFileId } : {}),
    ...(asksOf(facts).length > 0 && draft.unpaid ? { overrides: asksOf(facts) } : {}),
  }
}

/** What keeps a customs paper of these pieces from being made (factory-domain shipping/customs CUSTOMS_REFUSALS). */
export const CUSTOMS_WHY = ['NO_EORI', 'CUSTOMS_DATA', 'NO_PRICE', 'LETTERHEAD', 'NOT_WEIGHED', 'NOT_PACKED', 'CN22_LIMIT', 'NOT_EXPORT', 'NO_DESTINATION'] as const satisfies readonly CustomsRefusal[]

export interface PiecesProblem {
  readonly key: string
  readonly detail: string | null
  /** What the window shows is old: it reads again. */
  readonly reload: boolean
}
/** A refusal in the page's words, by its code; the server's sentence only where it is about a record of the reader (an invoice). */
export function piecesProblem(error: unknown): PiecesProblem {
  if (!isApiError(error)) return { key: 'problem.lost', detail: null, reload: false }
  const paths = error.issues.map(issuePath)
  if (paths.some((path) => path.split(/[./]/).includes('version'))) return { key: 'problem.moved', detail: null, reload: true }
  const code = paths.find((path) => path.startsWith('refusal/'))?.slice('refusal/'.length) ?? ''
  if ((PART_REFUSALS as readonly string[]).includes(code)) return { key: `why.${code}`, detail: null, reload: code === 'TOO_MANY' || code === 'ALL_GONE' || code === 'TAKEN_BACK' }
  if ((CUSTOMS_WHY as readonly string[]).includes(code)) return { key: `customs.why.${code}`, detail: null, reload: false }
  if (error.kind === 'forbidden' || error.kind === 'not_found') return { key: `problem.${error.kind}`, detail: null, reload: false }
  return error.kind === 'conflict' || error.kind === 'invalid' ? { key: 'problem.said', detail: error.message || null, reload: false } : { key: 'problem.lost', detail: null, reload: false }
}

/** What a customs border still asks of pieces that left: the reader makes it, asks for it, or somebody was asked. Null: nothing is missing. */
export function customsActOf(facts: Pick<Pieces, 'customs'>, part: Pick<SentPart, 'customs' | 'takenBackAt'>): 'MAKE' | 'ASK' | 'ASKED' | null {
  if (!part.customs || part.customs.invoice || part.takenBackAt !== null) return null
  if (facts.customs.mine) return 'MAKE'
  return part.customs.asked ? 'ASKED' : 'ASK'
}

/** What left, in one line: "Rider suit black, 52" or "3 pieces". */
export function goodsLine(goods: readonly { readonly name: string; readonly colour: string; readonly size: string; readonly quantity: number }[], pieces: (count: number) => string): string {
  const total = goods.reduce((sum, row) => sum + row.quantity, 0)
  const only = goods.length === 1 ? goods[0]! : null
  if (!only) return pieces(total)
  const name = [`${only.name} ${only.colour}`.trim(), only.size].filter(Boolean).join(', ')
  return total === 1 ? name : `${pieces(total)} · ${name}`
}
