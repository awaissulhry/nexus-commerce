import type { PayerChoice } from '@nexus/factory-domain/shipping-packages/rules'
import { PACKAGE_REFUSALS } from '@nexus/factory-domain/shipping-packages/words'
import { isApiError, issuePath } from '../../../lib/api/errors'
import type { LineInput, NewPackage, OfficeAddress, OfficeFull, OfficeLine, OfficePackage, OfficePiece, OfficePieces, Proposal, WayInput } from './api'
import { sized } from '../../../lib/size'

/** The office's card of a package, its rules: what is missing, which ways go to the customer, and what the main button does. Pure. */

export const NS = 'office-packages'
export type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

export const pieceName = (piece: Pick<OfficePiece, 'name' | 'colour' | 'size'>): string => [`${piece.name} ${piece.colour}`.trim(), sized(piece.size)].filter(Boolean).join(', ')
export const packName = (t: Translate, pack: Pick<OfficePackage, 'seq'>): string => (pack.seq === null ? t('card.noNumber') : t('card.name', { seq: pack.seq }))
export const missingLines = (pack: Pick<OfficePackage, 'lines' | 'state'>): OfficeLine[] => (pack.state === 'ASKED' ? pack.lines.filter((line) => line.ready < line.quantity) : [])

// ---- the ways for a piece that is not ready ----

/**
 * What the office makes of the app's ways for one line. `first`: the one that is sent (or, when the customer must say yes, the one shown
 * first); `off`: ways that are not offered; `added`: other pieces the office picked itself. Untouched: the app's own order.
 */
export interface Choice {
  readonly first: number
  readonly off: readonly number[]
  readonly added: readonly Proposal[]
}
export type Choices = Readonly<Record<string, Choice>>
const UNTOUCHED: Choice = Object.freeze({ first: 0, off: [], added: [] })

export interface Way {
  readonly index: number
  readonly way: Proposal
  readonly first: boolean
  /** Goes to the customer with the first one, to pick from. */
  readonly offered: boolean
}
/** Every way of a line: the app's, then the office's own; the first one marked, and which go with it. */
export function waysOf(line: OfficeLine, choice: Choice = UNTOUCHED): Way[] {
  const all = [...line.proposals, ...choice.added]
  const asks = all[choice.first]?.needsCustomer ?? false
  return all.map((way, index) => ({ index, way, first: index === choice.first, offered: asks && index !== choice.first && canBeOffered(way) && !choice.off.includes(index) }))
}
/** The same piece is no question, so it is never one of the ways to pick from. */
const canBeOffered = (way: Proposal): boolean => way.answer === 'WAIT_UNTIL' || way.answer === 'REPLACED' || way.answer === 'LEFT_OUT'

export const pickFirst = (choices: Choices, lineId: string, index: number): Choices => ({ ...choices, [lineId]: { ...(choices[lineId] ?? UNTOUCHED), first: index, off: (choices[lineId]?.off ?? []).filter((entry) => entry !== index) } })
export const offer = (choices: Choices, lineId: string, index: number, on: boolean): Choices => {
  const now = choices[lineId] ?? UNTOUCHED
  return { ...choices, [lineId]: { ...now, off: on ? now.off.filter((entry) => entry !== index) : [...now.off, index] } }
}
/** "Another piece…": it becomes the first way; the app's own stay to pick from. */
export function addPiece(choices: Choices, line: OfficeLine, other: OfficeFull['others'][number]['pieces'][number]): Choices {
  const now = choices[line.id] ?? UNTOUCHED
  const all = [...line.proposals, ...now.added]
  const known = all.findIndex((way) => way.instead?.piece.salesOrderLineId === other.piece.salesOrderLineId && way.instead.piece.sizeKey === other.piece.sizeKey)
  if (known >= 0) return pickFirst(choices, line.id, known)
  const way: Proposal = { kind: other.same ? 'SAME_PIECE' : 'REPLACE', answer: other.same ? 'SAME_PIECE' : 'REPLACED', keeps: line.ready, instead: { piece: other.piece, quantity: Math.min(other.ready, line.quantity - line.ready) }, waitUntil: null, needsCustomer: !other.same, after: other.after }
  return { ...choices, [line.id]: { first: all.length, off: now.off, added: [...now.added, way] } }
}

const insteadOf = (way: Pick<Proposal, 'instead'>) => (way.instead ? { salesOrderLineId: way.instead.piece.salesOrderLineId, size: way.instead.piece.sizeKey, quantity: way.instead.quantity } : null)
/** An answer is sent only for a line the office touched; for the rest the server takes what the card shows. */
export function linesOf(pack: Pick<OfficePackage, 'lines' | 'state'>, choices: Choices): LineInput[] {
  return missingLines(pack).flatMap((line) => {
    const choice = choices[line.id]
    const ways = waysOf(line, choice)
    const first = ways.find((entry) => entry.first)?.way
    if (!choice || !first) return []
    const offers: WayInput[] = ways.filter((entry) => entry.offered).map(({ way }) => ({ answer: way.answer as WayInput['answer'], instead: insteadOf(way), waitUntil: way.waitUntil }))
    return [{ lineId: line.id, answer: first.answer, keeps: first.keeps, instead: insteadOf(first), waitUntil: first.waitUntil, offers }]
  })
}
/** What the main button does with the ways that stand. */
export function mainOf(pack: Pick<OfficePackage, 'main' | 'lines' | 'state'>, choices: Choices): 'YES' | 'YES_WITH' | 'SEND_CHANGE' | 'PICK' | null {
  if (pack.main === null) return null
  const missing = missingLines(pack)
  if (missing.length === 0) return 'YES'
  const firsts = missing.map((line) => waysOf(line, choices[line.id]).find((entry) => entry.first)?.way)
  if (firsts.some((way) => way === undefined)) return 'PICK'
  return firsts.some((way) => way!.needsCustomer) ? 'SEND_CHANGE' : 'YES_WITH'
}

/** Who pays the transport, as the office picked it or as it said the last time for this customer; null: nothing is asked, or nobody ever said it. */
export const payerOf = (pack: Pick<OfficePackage, 'payerAsk'>, picked: PayerChoice | undefined): PayerChoice | null => (pack.payerAsk ? (picked ?? pack.payerAsk.last) : null)

/** "Do it so": what the packing table proposes, as the office's answer. */
export const benchLines = (pack: Pick<OfficePackage, 'proposal'>): LineInput[] => (pack.proposal?.lines ?? []).map((line) => ({ lineId: line.lineId, answer: line.answer, keeps: line.keeps, instead: insteadOf(line), waitUntil: line.waitUntil }))

// ---- the cards ----

/** What a card is about; the order they stand in: what waits for us first, then what waits for the customer. */
export type CardKind = 'STOP' | 'BENCH' | 'ASKED' | 'WAITS' | 'PACK' | 'OVER'
/** Single pieces of a box in our warehouse that still wait to leave with this package: "Send pieces…". */
export const piecesToSend = (pack: Pick<OfficePackage, 'state' | 'shipments'>): OfficePackage['shipments'][number] | null =>
  pack.state === 'CONFIRMED' ? (pack.shipments.find((shipment) => shipment.some === true && !shipment.partId) ?? null) : null
export const kindOf = (pack: Pick<OfficePackage, 'stopAskedAt' | 'proposal' | 'state' | 'stage' | 'shipments'>): CardKind =>
  pack.stopAskedAt !== null ? 'STOP' : pack.proposal !== null ? 'BENCH' : pack.state === 'ASKED' ? 'ASKED' : pack.state === 'CHANGED' ? 'WAITS' : piecesToSend(pack) !== null || pack.stage === 'CONFIRMED' || pack.stage === 'PACKING' ? 'PACK' : 'OVER'
const RANK: Readonly<Record<CardKind, number>> = { STOP: 0, BENCH: 1, ASKED: 2, WAITS: 3, PACK: 4, OVER: 5 }
export const inOrder = (packs: readonly OfficePackage[]): OfficePackage[] => [...packs].sort((a, b) => RANK[kindOf(a)] - RANK[kindOf(b)] || a.askedAt.localeCompare(b.askedAt))

/** Nobody answered for a working day (Saturday and Sunday do not count): the card says it in red. */
export function isLate(askedAt: string, now: Date): boolean {
  let hours = 0
  for (let time = new Date(askedAt).getTime(); time < now.getTime() && hours <= 24; time += 3_600_000) if (![0, 6].includes(new Date(time).getUTCDay())) hours++
  return hours > 24
}

/** The office's own last act, while nothing happened after it. */
export const undoable = (pack: Pick<OfficePackage, 'steps'>): string | null => {
  const last = pack.steps.at(-1)
  return last && last.side === 'OFFICE' && last.kind !== 'UNDONE' ? last.id : null
}

/**
 * What a card counts and shows: what they ask for, and once it is agreed what goes, also what it still waits for. A piece that stays on its
 * order is nobody's to pack.
 */
export function goingOf(pack: Pick<OfficePackage, 'lines' | 'orders' | 'state'>): { readonly shares: readonly { readonly piece: OfficePiece; readonly quantity: number }[]; readonly count: number; readonly orders: OfficePackage['orders'] } {
  const shares = pack.lines.flatMap((line) => {
    const answer = pack.state === 'CONFIRMED' ? line.answered : null
    const own = !answer || answer.answer === 'KEEP' || answer.answer === 'WAIT_UNTIL' ? line.quantity : answer.keeps
    return [...(own > 0 ? [{ piece: line.piece, quantity: own }] : []), ...(answer?.instead ? [answer.instead] : [])]
  })
  const ids = new Set(shares.map((share) => share.piece.order.id))
  return { shares, count: shares.reduce((sum, share) => sum + share.quantity, 0), orders: pack.orders.filter((order) => ids.has(order.id)) }
}

/** The pictures of a card: each design once with how many of it, five at most; `ready`: all of it is there. */
export function picturesOf(pack: Pick<OfficePackage, 'lines' | 'orders' | 'state'>): { readonly shown: readonly { readonly key: string; readonly piece: OfficePiece; readonly count: number; readonly ready: boolean }[]; readonly more: number } {
  const byPiece = new Map<string, { piece: OfficePiece; count: number; ready: boolean }>()
  const missing = new Set(pack.lines.filter((line) => line.ready < line.quantity).map((line) => rowKeyOf(line.piece)))
  for (const share of goingOf(pack).shares) {
    const key = `${share.piece.code}|${share.piece.colour}|${share.piece.picture?.fileId ?? ''}`
    const now = byPiece.get(key)
    byPiece.set(key, { piece: now?.piece ?? share.piece, count: (now?.count ?? 0) + share.quantity, ready: (now?.ready ?? true) && !missing.has(rowKeyOf(share.piece)) })
  }
  const all = [...byPiece].map(([key, value]) => ({ key, ...value }))
  return { shown: all.slice(0, 5), more: all.slice(5).reduce((sum, entry) => sum + entry.count, 0) }
}

/** Ready pieces of each order that wait in a package for an answer: the page that sends says so on the order's row. */
export function askedByOrder(packs: readonly OfficePackage[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const pack of packs)
    if (pack.state === 'ASKED' || pack.state === 'CHANGED')
      for (const line of pack.lines) if (line.place === 'FACTORY' && line.ready > 0) out[line.piece.order.id] = (out[line.piece.order.id] ?? 0) + Math.min(line.ready, line.quantity)
  return out
}

/** The code of a refusal of packages (its sentence stands in the office's own words); null: another one. */
export function refusalOf(error: unknown): string | null {
  if (!isApiError(error)) return null
  for (const issue of error.issues) {
    const code = issuePath(issue).replace(/\./g, '/').split('refusal/')[1]
    if (code && Object.hasOwn(PACKAGE_REFUSALS, code)) return code
  }
  return null
}
/** Only these have words of their own in the office; any other says "It did not work. Look again." */
export const SAID_REFUSALS: ReadonlySet<string> = new Set(['NOT_ENOUGH', 'NOT_NOW', 'NOTHING_LEFT', 'NEEDS_THEIR_YES', 'NO_CHANGE', 'NOT_READY', 'OTHER_KIND', 'DECLARED', 'LEFT', 'UNDO_LATE', 'OTHER_NAME', 'NAMES_A_PRICE', 'NO_SITE', 'PACKED_BY_OTHER'])

// ---- a package for a customer who called ----

export interface NewDraft {
  /** `<line>|<size>` → how many. */
  readonly picks: Readonly<Record<string, number>>
  readonly boxes: readonly string[]
  /** `<box>|<line>|<size>` → how many single pieces of a box in our warehouse. */
  readonly some: Readonly<Record<string, number>>
  readonly to: OfficeAddress | null
  readonly courier: NewPackage['courier']
  readonly wantedOn: string | null
}
export const NEW_DRAFT: NewDraft = Object.freeze<NewDraft>({ picks: {}, boxes: [], some: {}, to: null, courier: { kind: 'FACTORY_PICKS', name: null }, wantedOn: null })
export const rowKeyOf = (piece: Pick<OfficePiece, 'salesOrderLineId' | 'sizeKey'>): string => `${piece.salesOrderLineId}|${piece.sizeKey}`
export const boxKeyOf = (shipmentId: string, piece: Pick<OfficePiece, 'salesOrderLineId' | 'sizeKey'>): string => `${shipmentId}|${rowKeyOf(piece)}`
/** The whole box, or none of it: single pieces of it are no longer chosen. */
export const tickBox = (draft: NewDraft, shipmentId: string): NewDraft => ({
  ...draft,
  boxes: draft.boxes.includes(shipmentId) ? draft.boxes.filter((id) => id !== shipmentId) : [...draft.boxes, shipmentId],
  some: Object.fromEntries(Object.entries(draft.some).filter(([key]) => !key.startsWith(`${shipmentId}|`))),
})
/** Single pieces of a box: then the box does not go whole. */
export function pickSome(draft: NewDraft, shipmentId: string, piece: Pick<OfficePiece, 'salesOrderLineId' | 'sizeKey'>, many: number): NewDraft {
  const { [boxKeyOf(shipmentId, piece)]: _gone, ...rest } = draft.some
  return { ...draft, boxes: draft.boxes.filter((id) => id !== shipmentId), some: many > 0 ? { ...rest, [boxKeyOf(shipmentId, piece)]: many } : rest }
}
const someOf = (draft: NewDraft, pieces: OfficePieces) =>
  pieces.boxes.flatMap((box) => box.shares.flatMap((share) => {
    const quantity = Math.min(draft.some[boxKeyOf(box.shipmentId, share.piece)] ?? 0, share.free)
    return quantity > 0 ? [{ shipmentId: box.shipmentId, salesOrderLineId: share.piece.salesOrderLineId, size: share.piece.sizeKey, quantity }] : []
  }))
export const countOf = (draft: NewDraft, pieces: OfficePieces): number =>
  Object.values(draft.picks).reduce((sum, count) => sum + count, 0) + someOf(draft, pieces).reduce((sum, entry) => sum + entry.quantity, 0) + pieces.boxes.filter((box) => draft.boxes.includes(box.shipmentId)).reduce((sum, box) => sum + box.shares.reduce((inner, entry) => inner + entry.quantity, 0), 0)
/** The pieces on the list, the ticked ones first, then by the words that are typed. */
export function rowsFound(pieces: OfficePieces, query: string): OfficePieces['rows'] {
  const wanted = query.trim().toLowerCase()
  return pieces.rows.filter((row) => row.ready + row.soon > 0 && (wanted === '' || `${pieceName(row.piece)} ${row.piece.code} ${row.piece.order.number}`.toLowerCase().includes(wanted)))
}
export const placeReady = (to: OfficeAddress | null): boolean => to !== null && [to.name, to.lines, to.city].every((part) => part.trim() !== '')
export const NO_PLACE: OfficeAddress = Object.freeze({ from: 'TYPED', name: '', lines: '', postcode: null, city: '', country: null, phone: null })
export function newPackageOf(place: { readonly companyId: string; readonly partyId: string }, draft: NewDraft, pieces: OfficePieces): NewPackage | null {
  if (countOf(draft, pieces) === 0 || (draft.courier.kind !== 'COLLECTS' && !placeReady(draft.to))) return null
  const lines = pieces.rows.flatMap((row) => {
    const quantity = Math.min(draft.picks[rowKeyOf(row.piece)] ?? 0, row.ready + row.soon)
    return quantity > 0 ? [{ salesOrderLineId: row.piece.salesOrderLineId, size: row.piece.sizeKey, quantity }] : []
  })
  // Its two ids by name: what else the page knows of the customer is not the server's.
  return { companyId: place.companyId, partyId: place.partyId, lines, boxes: [...draft.boxes], boxPieces: someOf(draft, pieces), to: draft.to ?? NO_PLACE, courier: draft.courier, whenNotReady: 'ASK', wantedOn: draft.wantedOn, word: null }
}

/** The shipment "Pack…" opens: the first one of the package that still lies here open. */
export const toPackOf = (pack: Pick<OfficePackage, 'shipments'>): OfficePackage['shipments'][number] | null => pack.shipments.find((shipment) => (shipment.status === undefined ? shipment.stage === 'WAITS' || shipment.stage === 'PACKING' : shipment.status === 'DRAFT')) ?? null
/**
 * How far the packing is. Somebody has it open: their name, or that somebody does. Else a piece that lies in a box of an open shipment says
 * so; a courier's label alone packs nothing. `packed` of `all`: its shipments that are packed whole.
 */
export function packingOf(pack: Pick<OfficePackage, 'shipments'>): { readonly by: string | null; readonly now: boolean; readonly packed: number; readonly all: number } {
  const packer = pack.shipments.find((shipment) => shipment.packer !== null)?.packer ?? null
  const packed = pack.shipments.filter((shipment) => shipment.status === 'PACKED').length
  return { by: packer?.name ?? null, now: packer !== null || pack.shipments.some((shipment) => shipment.status === 'DRAFT' && (shipment.boxed ?? 0) > 0), packed, all: pack.shipments.length }
}
/** Everything of it is packed and waits for the driver: the page shows its shipments as rows, the card is done. */
export const allPacked = (pack: Pick<OfficePackage, 'state' | 'shipments' | 'stopAskedAt' | 'proposal'>): boolean =>
  pack.state === 'CONFIRMED' && pack.stopAskedAt === null && pack.proposal === null && pack.shipments.length > 0 && piecesToSend(pack) === null && pack.shipments.every((shipment) => shipment.status !== undefined && shipment.status !== 'DRAFT')
