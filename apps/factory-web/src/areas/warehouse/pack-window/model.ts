import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import type { FinishTransport } from '@nexus/factory-domain/shipping/finish/rules'
import { isApiError, issuePath } from '../../../lib/api/errors'
import type { NewShipmentBody } from '../shipments/api'
import type { Finished, FinishInput, PackFacts } from './api'

/**
 * The window "Pack…": what the person types (a weight; the rest is filled in), what holds the press, and what it sends. Pure.
 *
 *   a shipment that is there    its boxes, who brings it, one press
 *   goods nobody planned yet    orders of one customer: together (one shipment), one by one (a shipment and a paper for each), or to our
 *                               warehouse first
 */

export const PACK_NS = 'pack-window'

export type Way = 'TOGETHER' | 'EACH' | 'WAREHOUSE'
export const WAYS: readonly Way[] = ['TOGETHER', 'EACH', 'WAREHOUSE']

/** An order of the window for goods nobody planned yet, with its released pieces. */
export interface PackOrder {
  readonly id: string
  readonly number: string
  readonly lines: NewShipmentBody['lines']
}
export type PackFor = { readonly kind: 'shipment'; readonly shipmentId: string; readonly name?: string } | { readonly kind: 'orders'; readonly orders: readonly PackOrder[] }

export interface BoxDraft {
  readonly key: string
  readonly parcelId: string | null
  readonly weight: string
  /** What lies in it, kind by kind; the last box always takes what is left. */
  readonly said: Readonly<Record<string, number>>
}

export interface PackDraft {
  readonly way: Way
  readonly warehouseId: string | null
  readonly boxes: readonly BoxDraft[]
  /** One by one: a weight for each order. */
  readonly weights: Readonly<Record<string, string>>
  readonly kind: FinishTransport
  readonly courier: { readonly code: string | null; readonly name: string }
  readonly number: string
  readonly leaves: boolean
  /** "Send it anyway": an order that is not paid. */
  readonly unpaid: boolean
  readonly serials: readonly string[]
}

let boxCount = 0
const newBox = (more: Partial<BoxDraft> = {}): BoxDraft => ({ key: `box-${++boxCount}`, parcelId: null, weight: '', said: {}, ...more })

/** "5.1000" as a person reads it: 5,1 in Italian, 5.1 in English. */
export function weightText(value: string | null, locale: 'en' | 'it'): string {
  if (value === null) return ''
  const plain = value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value
  return locale === 'it' ? plain.replace('.', ',') : plain
}
/** What was typed as kilograms, with a comma or a point ("5,1" → "5.1"); null: no weight. */
export function weightOf(typed: string): string | null {
  const text = typed.trim().replace(',', '.')
  if (!/^\d{1,6}(\.\d{1,4})?$/.test(text) || Number(text.replace('.', '')) === 0) return null
  return text
}

export function draftOf(facts: PackFacts, locale: 'en' | 'it'): PackDraft {
  const boxes = facts.boxes.map((box) => newBox({ parcelId: box.parcelId, weight: weightText(box.grossWeightKg, locale), said: Object.fromEntries(box.contents.map((entry) => [entry.cellId, entry.quantity])) }))
  const usual = facts.couriers[0] ?? null
  return {
    way: facts.warehouse && !facts.shipment ? 'WAREHOUSE' : 'TOGETHER',
    warehouseId: facts.warehouses[0]?.siteId ?? null,
    boxes: boxes.length > 0 ? boxes : [newBox()],
    weights: {},
    kind: facts.transport.kind,
    courier: facts.transport.courierName ? { code: facts.transport.courierCode, name: facts.transport.courierName } : usual ? { code: usual.code, name: usual.name } : { code: null, name: '' },
    number: facts.transport.trackingNumber ?? '',
    leaves: false,
    unpaid: false,
    serials: [],
  }
}

/** The boxes, their weights and what is in them are the ones that were read before. */
export const sameBoxes = (before: Pick<PackFacts, 'boxes'>, now: Pick<PackFacts, 'boxes'>): boolean => JSON.stringify(before.boxes) === JSON.stringify(now.boxes)

/**
 * The window reads again while it is open (a paper was asked for): what was typed stays. Only when the boxes are others than the ones it was typed
 * for (the phone opened one again, or packed them) are they taken as they are now: an old weight never goes over the phone's.
 */
export function draftKept(draft: PackDraft, before: Pick<PackFacts, 'boxes'> | null, now: PackFacts, locale: 'en' | 'it'): PackDraft {
  if (before === null || sameBoxes(before, now)) return draft
  const { boxes, serials } = draftOf(now, locale)
  return { ...draft, boxes, serials }
}

const count = (contents: Readonly<Record<string, number>>): number => Object.values(contents).reduce((sum, quantity) => sum + quantity, 0)
export const piecesOf = (facts: Pick<PackFacts, 'pieces'>): number => facts.pieces.reduce((sum, piece) => sum + piece.quantity, 0)

/** What lies in each box: what is said, never more than there is; the last box takes what is left. */
export function contentsOf(facts: Pick<PackFacts, 'pieces'>, boxes: readonly BoxDraft[]): Readonly<Record<string, number>>[] {
  const left = new Map(facts.pieces.map((piece) => [piece.cellId, piece.quantity]))
  return boxes.map((box, index) => {
    const contents: Record<string, number> = {}
    for (const piece of facts.pieces) {
      const here = index === boxes.length - 1 ? left.get(piece.cellId)! : Math.min(box.said[piece.cellId] ?? 0, left.get(piece.cellId)!)
      left.set(piece.cellId, left.get(piece.cellId)! - here)
      if (here > 0) contents[piece.cellId] = here
    }
    return contents
  })
}

/** Another box: it is empty and takes what is left, so the boxes before it keep what they have now. */
export function anotherBox(facts: Pick<PackFacts, 'pieces'>, boxes: readonly BoxDraft[]): BoxDraft[] {
  const now = contentsOf(facts, boxes)
  return [...boxes.map((box, index) => ({ ...box, said: now[index]! })), newBox()]
}
/** One kind more or less in a box; the last box takes the rest by itself. */
export const putIn = (boxes: readonly BoxDraft[], key: string, cellId: string, quantity: number): BoxDraft[] => boxes.map((box) => (box.key === key ? { ...box, said: { ...box.said, [cellId]: Math.max(0, quantity) } } : box))
export const withoutBox = (boxes: readonly BoxDraft[], key: string): BoxDraft[] => boxes.filter((box) => box.key !== key)

export type Said = { readonly key: string; readonly params?: Readonly<Record<string, string | number>> }

/** The ways of goods nobody planned yet: one by one only with several orders, our warehouse only when there is one. */
export const waysFor = (target: PackFor, facts: Pick<PackFacts, 'warehouses'>): Way[] => (target.kind === 'shipment' ? [] : WAYS.filter((way) => (way === 'EACH' ? target.orders.length > 1 : way === 'WAREHOUSE' ? facts.warehouses.length > 0 : true)))

/** Why the press waits (null: it goes). */
export function packHeld(input: { readonly target: PackFor; readonly facts: PackFacts; readonly draft: PackDraft; readonly busy: boolean; readonly other: boolean }): Said | null {
  const { target, facts, draft, busy, other } = input
  if (busy) return { key: 'held.busy' }
  if (other) return { key: 'held.other' }
  if (facts.hold) return { key: 'held.hold' }
  if (draft.kind === 'COURIER' && draft.courier.name.trim() === '' && facts.may.transport) return { key: 'held.courier' }
  if (draft.way === 'EACH' && target.kind === 'orders') return target.orders.every((order) => weightOf(draft.weights[order.id] ?? '') !== null) ? null : { key: 'held.weightEach' }
  const contents = contentsOf(facts, draft.boxes)
  const empty = contents.findIndex((box) => count(box) === 0)
  if (empty >= 0) return { key: 'held.empty', params: { box: empty + 1 } }
  const open = draft.boxes.findIndex((box) => weightOf(box.weight) === null)
  if (open >= 0) return draft.boxes.length > 1 ? { key: 'held.weightOf', params: { box: open + 1 } } : { key: 'held.weight' }
  const missing = facts.numbers.reduce((sum, need) => sum + need.missing, 0)
  if (draft.serials.length < missing) return { key: 'held.numbers', params: { count: missing - draft.serials.length } }
  if (leavesWith(facts, draft) && asksOf(facts).length > 0 && !draft.unpaid) return { key: facts.notPaid.length > 0 ? 'held.unpaid' : 'held.open' }
  return null
}

const transportOf = (facts: PackFacts, draft: PackDraft): Pick<FinishInput, 'transport'> => {
  if (!facts.may.transport) return {}
  if (draft.kind !== 'COURIER') return { transport: { kind: draft.kind } }
  return { transport: { kind: 'COURIER', courierCode: draft.courier.code, courierName: draft.courier.name.trim(), trackingNumber: draft.number.trim() || null } }
}
/** What is asked when it leaves: a payment, or something about the price, is still open. One tick passes all that the window says. */
export const asksOf = (facts: Pick<PackFacts, 'notPaid' | 'leavingAsks'>): OrderWarningKind[] => facts.leavingAsks ?? (facts.notPaid.length > 0 ? ['PAYMENT_DUE_AT_SHIP'] : [])
const passedOf = (facts: PackFacts, draft: PackDraft): Pick<FinishInput, 'overrides'> => (asksOf(facts).length > 0 && draft.unpaid ? { overrides: asksOf(facts) } : {})

/** Packed already, on the phone or here: what lies in its boxes was said there. This press weighs them and makes the paper. */
export const isPacked = (facts: Pick<PackFacts, 'shipment'>): boolean => facts.shipment !== null && facts.shipment.status !== 'DRAFT'

/** What one press sends for a shipment, or for one new shipment. One box: the app puts everything in by itself; one that is packed: only the weights. */
export function bodyOf(facts: PackFacts, draft: PackDraft): FinishInput {
  const contents = contentsOf(facts, draft.boxes)
  return {
    boxes: draft.boxes.map((box, index) => ({
      ...(box.parcelId ? { parcelId: box.parcelId } : {}),
      ...(draft.boxes.length > 1 && !isPacked(facts) ? { contents: Object.entries(contents[index]!).map(([cellId, quantity]) => ({ cellId, quantity })) } : {}),
      grossWeightKg: weightOf(box.weight) ?? '0',
    })),
    ...(draft.serials.length > 0 ? { serials: draft.serials } : {}),
    ...transportOf(facts, draft),
    ...(leavesWith(facts, draft) ? { leaves: true } : {}),
    ...passedOf(facts, draft),
  }
}

/** The new shipment(s) of a press: one for all, or one for each order. */
export function createsOf(target: PackFor & { kind: 'orders' }, draft: Pick<PackDraft, 'way' | 'warehouseId'>): NewShipmentBody[] {
  const [first] = target.orders
  if (!first) return []
  const destination = draft.way === 'WAREHOUSE' && draft.warehouseId ? { kind: 'OUR_WAREHOUSE' as const, siteId: draft.warehouseId } : { kind: 'CUSTOMER' as const }
  if (draft.way === 'EACH') return target.orders.map((order) => ({ salesOrderId: order.id, destination, lines: order.lines }))
  return [{ salesOrderId: first.id, ...(target.orders.length > 1 ? { salesOrderIds: target.orders.map((order) => order.id) } : {}), destination, lines: target.orders.flatMap((order) => order.lines) }]
}
/** One by one: each order in one box of its own weight. What the window says of a payment or a price is read of the first order only, so nothing of it is passed: each order asks at the door. */
export const eachBody = (facts: PackFacts, draft: PackDraft, orderId: string): FinishInput => ({
  boxes: [{ grossWeightKg: weightOf(draft.weights[orderId] ?? '') ?? '0' }],
  ...transportOf(facts, { ...draft, number: '' }),
  ...(leavesWith(facts, draft) ? { leaves: true } : {}),
})

/** The words of a refusal the window knows by its code; `detail`: the server's own sentence where the code says too little. */
const KNOWN = ['NOTE_NOT_READY', 'INVOICED', 'PACKED_BY_OTHER', 'WEIGHT_NEEDED', 'NOTHING_TO_DO', 'LEFT', 'NOTE_RIGHT', 'LABEL_RIGHT'] as const
const WITH_DETAIL = ['SERIALS_NEEDED', 'NOT_IN_A_BOX', 'TOO_MANY', 'EMPTY_BOX', 'PHONE_BEGAN'] as const
/** What the company's own data still lacks for its papers: by the paths of the refusal (factory-domain documents/legal), each with the field of the company's page. */
const COMPANY_NEEDS = { legalName: 'legalName', address: 'address', vatNumber: 'vatNumber', fiscalCode: 'fiscalCode', rea: 'reaNumber', shareCapital: 'shareCapital', currency: 'currency' } as const
export type CompanyNeed = keyof typeof COMPANY_NEEDS
const companyNeeds = (paths: readonly string[]): CompanyNeed[] => (Object.keys(COMPANY_NEEDS) as CompanyNeed[]).filter((need) => paths.includes(`company/${need}`))
export const companyNeedHref = (prefix: string, companyId: string, needs: readonly CompanyNeed[]): string => `${prefix}/admin/companies/${encodeURIComponent(companyId)}?tab=legal&field=${COMPANY_NEEDS[needs[0]!]}`

export interface PackProblem {
  readonly key: string
  /** The company's data that the paper waits for: the window names each, and leads to where they are typed. */
  readonly company?: readonly CompanyNeed[]
  readonly detail: string | null
  /** Read it again: somebody changed it meanwhile. */
  readonly reload: boolean
}
export function packProblem(error: unknown, locale: 'en' | 'it' = 'en'): PackProblem {
  if (!isApiError(error)) return { key: 'problem.lost', detail: null, reload: false }
  const paths = error.issues.map(issuePath)
  /** The server's sentence in the reader's language, where it has one. */
  const said = error.issues.find((issue) => issue.words)?.words?.[locale]
  if (paths.some((path) => path.split(/[./]/).includes('version'))) return { key: 'problem.moved', detail: null, reload: true }
  const code = paths.find((path) => path.startsWith('refusal/'))?.slice('refusal/'.length) ?? ''
  if ((KNOWN as readonly string[]).includes(code)) return { key: `problem.${code}`, detail: null, reload: code === 'NOTHING_TO_DO' || code === 'LEFT' }
  if ((WITH_DETAIL as readonly string[]).includes(code)) return { key: `problem.${code}`, detail: said ?? (error.message || null), reload: false }
  // Somebody else put these pieces on a shipment meanwhile, or Quality took them back: nothing of them is free.
  // The server names it `override/…` for who may pass it (garments counted by the piece), and `check/…` for all others and for garments with a number.
  if (paths.some((path) => path === 'override/SHIP_UNRELEASED' || path === 'check/SHIP_UNRELEASED')) return { key: 'problem.TAKEN', detail: null, reload: false }
  const company = companyNeeds(paths)
  if (company.length > 0) return { key: 'problem.company', detail: null, reload: false, company }
  if (error.kind === 'forbidden') return { key: 'problem.forbidden', detail: null, reload: false }
  if (error.kind === 'not_found') return { key: 'problem.gone', detail: null, reload: true }
  if (error.kind === 'conflict' || error.kind === 'invalid') return { key: 'problem.said', detail: said ?? (error.message || error.issues[0]?.message || null), reload: false }
  return { key: 'problem.lost', detail: null, reload: false }
}

/**
 * What the message says of the papers after the press, never more than is true: what the printers took, what they did not take (then it says
 * where to print it), or that the papers opened as a PDF. `opened`: null when they were to print by themselves, `note` when only the delivery
 * note is left to print (`labelsCame`).
 */
export function papersSaid(done: readonly Pick<Finished, 'labels' | 'note'>[], opened: 'yes' | 'note' | 'notReady' | 'no' | null): string {
  // Who may not make the note reads who does; a label that did not come out is said here too.
  if (done.some((entry) => entry.note.state === 'OFFICE')) return done.some((entry) => entry.labels.due && !entry.labels.printed) ? 'done.packedNoLabel' : 'done.packed'
  if (opened !== null) return opened === 'yes' ? 'done.opened' : opened === 'note' ? (done.some((entry) => entry.labels.due) ? 'done.openedNote' : 'done.openedNoteOn') : opened === 'notReady' ? 'done.noteNotReady' : 'done.notOpened'
  const label = { due: done.some((entry) => entry.labels.due), missing: done.some((entry) => entry.labels.due && !entry.labels.printed) }
  const note = { due: done.some((entry) => entry.note.id !== null), missing: done.some((entry) => entry.note.id !== null && !entry.note.printed) }
  if (note.missing && label.missing) return 'done.nothingPrinted'
  if (note.missing) return 'done.noteNotPrinted'
  if (label.missing) return 'done.labelNotPrinted'
  return note.due && label.due ? 'done.printed' : note.due ? 'done.notePrinted' : label.due ? 'done.labelPrinted' : 'done.packedOnly'
}

/** After these words a paper still has to be printed: the message carries the one button that does it. */
const STILL_TO_PRINT: readonly string[] = ['done.opened', 'done.openedNote', 'done.openedNoteOn', 'done.notOpened', 'done.noteNotPrinted', 'done.labelNotPrinted', 'done.nothingPrinted']
export const printsNext = (papers: string): boolean => STILL_TO_PRINT.includes(papers)

/** The label printer took every box label with this press, or said "printed" of each before it: the PDF does not hold them a second time, or a box gets two. */
export const labelsCame = (done: readonly Pick<Finished, 'labels' | 'note'>[]): boolean => done.some((entry) => entry.note.id !== null) && done.every(({ labels }) => (labels.toPaper ? labels.toPaper.length === 0 : labels.due ? labels.printed : labels.there === true))
/** The box labels the PDF holds: none, those of the boxes that still need one, or all of them (an older server names none; or there is no other paper to print). */
export const paperLabels = (done: readonly Pick<Finished, 'labels' | 'note'>[]): boolean | readonly string[] => {
  if (labelsCame(done)) return false
  const boxes = done.every(({ labels }) => labels.toPaper !== undefined) ? done.flatMap(({ labels }) => labels.toPaper!) : []
  return boxes.length > 0 ? boxes : true
}

/** The boxes whose new label goes over an old one, in the words of the message; null: none. */
export const overSaid = (done: readonly Pick<Finished, 'labels'>[]): string | null => done.flatMap((entry) => entry.labels.over ?? []).join(', ') || null

/** Goods that were to leave with the press and wait: the customer is over the credit limit. */
export const waitsSaid = (done: readonly Pick<Finished, 'waits'>[]): string | null => {
  const waits = done.flatMap((entry) => (entry.waits && entry.waits.for !== 'LABEL' && !entry.waits.no ? [entry.waits] : []))
  return waits.length === 0 ? null : waits.every((entry) => entry.asked) ? 'done.waitsAsked' : 'done.waitsToAsk'
}

/** Goods that were to leave and stay because somebody said no to them: who and why, each once. "It left" is where they are asked again. */
export const noSaid = (done: readonly Pick<Finished, 'waits'>[], locale: string): string | null => [...new Set(done.flatMap((entry) => (entry.waits?.no ? [locale === 'it' ? entry.waits.no.it : entry.waits.no.en] : [])))].join(' ') || null

/** Goods that were to leave and stay until a new label is on a box that was opened again. */
export const labelWaits = <Entry extends Pick<Finished, 'waits'>>(done: readonly Entry[]): Entry[] => done.filter((entry) => entry.waits?.for === 'LABEL')

/** "It leaves now" is offered only where it may: a paper of the law that is missing holds the goods here. The delivery note never does: this press makes it. */
export const leavesNow = (facts: Pick<PackFacts, 'may' | 'note' | 'papers'>): boolean => facts.may.leave && facts.note.state !== 'OFFICE' && !(facts.papers?.papers ?? []).some((row) => row.stops && row.paper !== 'NOTE')
/** It leaves with this press: ticked, and the tick still stands on the page (another way or address may have taken it away). */
export const leavesWith = (facts: Pick<PackFacts, 'may' | 'note' | 'papers'>, draft: Pick<PackDraft, 'leaves' | 'kind'>): boolean => draft.leaves && draft.kind !== 'COURIER' && leavesNow(facts)

/** The papers go to the site's printers by themselves; without one of them they open as one PDF to print. */
export const printsItself = (facts: Pick<PackFacts, 'printers' | 'note'>): boolean => facts.printers.labels && (facts.printers.papers || facts.note.state === 'NOT_NEEDED' || facts.note.state === 'OFFICE')
