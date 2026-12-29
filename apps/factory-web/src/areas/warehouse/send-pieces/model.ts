import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { hasPostalCodes } from '@nexus/factory-domain/parties/postal-codes'
import { PLATE, plateOf } from '@nexus/factory-domain/shipping/collection/rules'
import { destinationClassOf, type CustomsRefusal } from '@nexus/factory-domain/shipping/customs/rules'
import type { TransportBy } from '@nexus/factory-domain/shipping/shipments'
import { PART_REFUSALS, partWeightKg } from '@nexus/factory-domain/shipping/warehouse-leg/parts'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { weightOf } from '../pack-window/model'
import type { Address, Pieces, SendBody, SentPart, WaitingPackage } from './api'
import { sized } from '../../../lib/size'

/** "Send pieces…": what the window holds, why it waits, what it sends. Pure. */

export const PIECES_NS = 'send-pieces'

/** `typed`: somebody who is not among the customer's addresses. */
export interface PiecesDraft {
  /** The customer's package these pieces go with: its pieces, its address, its courier; null: none. */
  readonly forPackage: string | null
  readonly pieces: Readonly<Record<string, number>>
  readonly serials: readonly string[]
  readonly to: number | 'typed'
  readonly typed: Omit<Address, 'line2' | 'province'>
  readonly by: TransportBy
  readonly carrier: string
  readonly number: string
  /** The customer fetches them: who takes them, and the plate. */
  readonly taker: { readonly name: string; readonly plate: string }
  readonly weight: string
  /** The weight was typed: it is no longer proposed. */
  readonly weighed: boolean
  readonly packages: number
  /** The number of boxes was typed: it is no longer proposed. */
  readonly counted: boolean
  readonly unpaid: boolean
}

/** How many of a line may go without a package: those that none asks for. */
export const freeOf = (row: Pick<Pieces['goods'][number], 'left' | 'free'>): number => row.free ?? row.left
export const packageOf = (facts: Pick<Pieces, 'packages'>, draft: Pick<PiecesDraft, 'forPackage'>): WaitingPackage | null => facts.packages?.find((entry) => entry.id === draft.forPackage) ?? null

/** Whether the package says where its pieces go (a customer who fetches them may have said nothing). */
export const placeOf = (pack: Pick<WaitingPackage, 'to'>): boolean => [pack.to.name, pack.to.line1, pack.to.city].every((part) => part.trim() !== '')

/** The window for a package: exactly its pieces, to its address, with its courier; what it leaves open stays as it is. */
export function withPackage(facts: Pieces, draft: PiecesDraft, pack: WaitingPackage | null, locale: string): PiecesDraft {
  if (!pack) return withWeight(facts, { ...draft, forPackage: null, pieces: {}, serials: [], to: facts.addresses.length > 0 ? 0 : 'typed' }, locale)
  const { line2: _line2, province: _province, ...to } = pack.to
  return withWeight(facts, { ...draft, forPackage: pack.id, pieces: Object.fromEntries(pack.pieces.map((piece) => [piece.shipmentLineId, piece.quantity])), serials: [], ...(placeOf(pack) ? { to: 'typed' as const, typed: { ...to, country: to.country || draft.typed.country } } : {}), by: pack.transportBy ?? draft.by, carrier: pack.carrierName ?? draft.carrier }, locale)
}

/** The window's start: all that is there (`whole`), for a package that waits, or with one free piece there that one is chosen, else nothing; the order's address first. */
export function draftOf(facts: Pieces, locale: string, packageId: string | null = null, whole = false): PiecesDraft {
  const pack = packageOf(facts, { forPackage: packageId })
  const plain = plainDraft(facts, locale)
  const start = whole ? withWeight(facts, { ...plain, pieces: everything(facts) }, locale) : plain
  return pack ? withPackage(facts, start, pack, locale) : start
}
function plainDraft(facts: Pieces, locale: string): PiecesDraft {
  const pieces: Record<string, number> = facts.left === 1 && freeOf(facts.goods[0]!) === 1 ? { [facts.goods[0]!.shipmentLineId]: 1 } : {}
  return withWeight(facts, { forPackage: null, pieces, serials: [], to: facts.addresses.length > 0 ? 0 : 'typed', typed: { name: '', line1: '', postalCode: '', city: '', country: facts.warehouse?.country || 'IT' }, by: 'CARRIER', carrier: facts.courier ?? '', number: '', taker: { name: '', plate: '' }, weight: '', weighed: false, packages: 1, counted: false, unpaid: false }, locale)
}

export const chosen = (draft: Pick<PiecesDraft, 'pieces'>): number => Object.values(draft.pieces).reduce((sum, quantity) => sum + quantity, 0)

/** A weight nobody typed follows the pieces: their share of what the boxes weighed. So does the number of boxes: all of it goes in the boxes it lies in, some of it in one. */
export function withWeight(facts: Pick<Pieces, 'boxGrams' | 'shipment' | 'boxes' | 'left'>, before: PiecesDraft, locale: string): PiecesDraft {
  const whole = facts.left === facts.shipment.garments && chosen(before) === facts.left
  const draft = before.counted ? before : { ...before, packages: whole ? (facts.boxes ?? 1) : 1 }
  if (draft.weighed) return draft
  const kg = partWeightKg(facts.boxGrams, facts.shipment.garments, chosen(draft))
  return { ...draft, weight: kg === null ? '' : locale === 'it' ? kg.replace('.', ',') : kg }
}

/**
 * Somebody was faster, and what is there is read again under what one chose. It stays, but never so that the next press sends something nobody chose:
 * - the address by what it says, never by its place in the list; not there any more, or written another way: none is chosen, and the button waits;
 * - never more of a row than is there; a garment chosen by its number that is gone takes the choice of its row away;
 * - the weight and the number of boxes follow the pieces; typed by hand they stay only while the pieces are the same;
 * - the tick for what is open goes when something else is open now: it was given for what the window said then;
 * - a package that still waits is taken as it is now: its pieces, its address, its courier.
 */
export function readAgain(before: Pieces, chosenThen: PiecesDraft, next: Pieces, locale: string): PiecesDraft {
  const unpaid = chosenThen.unpaid && asksOf(before).join() === asksOf(next).join()
  const goods = (of: Readonly<Record<string, number>>) => JSON.stringify(Object.entries(of).filter(([, count]) => count > 0).sort())
  /** What was typed by hand was about these pieces. */
  const about = (now: Readonly<Record<string, number>>) => (goods(now) === goods(chosenThen.pieces) ? {} : { weighed: false, counted: false })
  const address = chosenThen.to === 'typed' ? null : JSON.stringify(before.addresses[chosenThen.to] ?? null)
  const to = address === null ? 'typed' : next.addresses.findIndex((entry) => JSON.stringify(entry) === address)
  if (chosenThen.forPackage !== null) {
    const pack = packageOf(next, chosenThen)
    if (!pack) return { ...chosenThen, to, unpaid }
    // A package that names no address (they fetch it) keeps the one chosen by hand.
    return withPackage(next, { ...chosenThen, to, unpaid, ...about(Object.fromEntries(pack.pieces.map((piece) => [piece.shipmentLineId, piece.quantity]))) }, pack, locale)
  }
  const pieces: Record<string, number> = {}
  const serials: string[] = []
  for (const row of next.goods) {
    const wanted = chosenThen.pieces[row.shipmentLineId] ?? 0
    const was = before.goods.find((entry) => entry.shipmentLineId === row.shipmentLineId)
    // All of a row went: nobody was asked, and all its numbers were meant.
    const named = was ? (wanted >= was.serials.length ? was.serials : namedOf(was, chosenThen)) : []
    if (wanted === 0 || named.some((serial) => !row.serials.includes(serial))) continue
    pieces[row.shipmentLineId] = Math.min(freeOf(row), wanted)
    serials.push(...named)
  }
  return withWeight(next, { ...chosenThen, ...about(pieces), pieces, serials, to, unpaid }, locale)
}

/** All that is still there and that no package asks for. */
export const everything = (facts: Pick<Pieces, 'goods'>): Record<string, number> => Object.fromEntries(facts.goods.map((row) => [row.shipmentLineId, freeOf(row)]))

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
  // The package went away while the window stood open.
  if (draft.forPackage !== null && packageOf(facts, draft) === null) return 'why.PACKAGE_MOVED'
  if (numbersToChoose(facts, draft).some((row) => namedOf(row, draft).length !== draft.pieces[row.shipmentLineId])) return 'held.numbers'
  if (addressOf(facts, draft) === null) return 'held.address'
  if (draft.by === 'CARRIER' && draft.carrier.trim() === '') return 'held.carrier'
  if (draft.by === 'RECIPIENT' && draft.taker.name.trim() === '') return 'why.WHO_TAKES'
  if (draft.by === 'RECIPIENT' && draft.taker.plate.trim() !== '' && !PLATE.test(plateOf(draft.taker.plate))) return 'held.plate'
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
    ...(draft.forPackage ? { packageId: draft.forPackage } : {}),
    to: addressOf(facts, draft)!,
    transportBy: draft.by,
    carrierName: draft.by === 'CARRIER' ? draft.carrier.trim() : null,
    trackingNumber: draft.number.trim() || null,
    ...(draft.by === 'RECIPIENT' ? { collectedBy: { name: draft.taker.name.trim(), ...(draft.taker.plate.trim() ? { plate: plateOf(draft.taker.plate) } : {}) } } : {}),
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
/** Refusals that say that what the window shows is old. */
const RELOADS: ReadonlySet<string> = new Set(['TOO_MANY', 'ALL_GONE', 'TAKEN_BACK', 'PIECES_ASKED', 'PACKAGE_MOVED', 'CAME', 'CAME_ALREADY'])
/** A refusal in the page's words, by its code; the server's sentence only where it is about a record of the reader (an invoice). */
export function piecesProblem(error: unknown): PiecesProblem {
  if (!isApiError(error)) return { key: 'problem.lost', detail: null, reload: false }
  const paths = error.issues.map(issuePath)
  if (paths.some((path) => path.split(/[./]/).includes('version'))) return { key: 'problem.moved', detail: null, reload: true }
  const code = paths.find((path) => path.startsWith('refusal/'))?.slice('refusal/'.length) ?? ''
  if ((PART_REFUSALS as readonly string[]).includes(code)) return { key: `why.${code}`, detail: null, reload: RELOADS.has(code) }
  if (code === 'ANSWERED_NOW') return { key: 'why.ANSWERED_NOW', detail: null, reload: false }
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
  const name = [`${only.name} ${only.colour}`.trim(), sized(only.size)].filter(Boolean).join(', ')
  return total === 1 ? name : `${pieces(total)} · ${name}`
}
