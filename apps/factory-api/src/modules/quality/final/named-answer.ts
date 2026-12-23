import type { FastifyInstance, FastifyRequest } from 'fastify'
import { DomainError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { systemView } from '../../production/scans/access'
import { openWorkOf } from '../../production/terminal/timing'
import { codesOf } from '../../shipping/cartons/garments'
import { closedOrders, closedWorkOrders } from './named-only'
import type { Reader } from './store'

/**
 * Need to know, for every answer that the floor looks up: a box to pack, the card of a ticket somebody typed, a list. An order that is only for named
 * people (SalesOrder.floorRestricted) says no more there than the act needs: how many, the size, the codes, the step. What the garment is, its picture
 * and whose it is are left out until the person is named for the order today, or leads its team (./named-only.ts: the one rule). A basket this person
 * works on now is theirs to read.
 *
 * It works on the way OUT, for a refusal about a box too (the address says which): a command keeps its whole answer for a press that is sent again, and the next one who asks may be somebody
 * else. What a printer prints is not touched: it goes on the box and on the basket.
 *
 *   what it is about   the ids in the answer and the address (ID, PART, LIST). The nearest one above a word decides; one that names a customer, or
 *                      gathers the pictures of many, is closed when anything under it is
 *   left out           WORDS: an empty text; NOTHING: null; GATHERED: an empty list; `onlyNamed: true` stands on it, so the page can say whom to ask
 *   sentences          a refusal or a problem in words loses the names of the garment and the customer: they are read, and stand as "…". The card or label in
 *                      the hand counts too: at a box that is open to all, a refusal says what the scanned piece is, so its order is asked as well
 *
 * The doors of the WORK itself (what the cutting has to cut, what is picked, what is given to somebody today) do not ask: who has the basket in the
 * hand works on it. named-answer.pg.vitest.test.ts asks every door of the floor and holds each to one of the two.
 */

type Kind = 'shipment' | 'bundle' | 'line' | 'cell' | 'order' | 'workOrder'
/** Which of them speaks for a part that names several: a box holds its baskets, and a basket says more than its work order. */
const KINDS: readonly Kind[] = ['shipment', 'bundle', 'line', 'cell', 'order', 'workOrder']
const ID: Readonly<Record<string, Kind>> = { bundleId: 'bundle', shipmentId: 'shipment', salesOrderLineId: 'line', workOrderSizeId: 'cell', cellId: 'cell', salesOrderId: 'order', workOrderId: 'workOrder' }
/** A part of the answer with an id of its own, and lists of them. */
const PART: Readonly<Record<string, Kind>> = { bundle: 'bundle', shipment: 'shipment', cell: 'cell', workOrder: 'workOrder' }
const LIST: Readonly<Record<string, Kind>> = { bundles: 'bundle', cells: 'cell', workOrders: 'workOrder' }

const WORDS: ReadonlySet<string> = new Set(['styleCode', 'styleName', 'colourwayCode', 'colourwayName', 'colour', 'customer', 'customerCode', 'workOrderNumber', 'model', 'modelName'])
const NOTHING: ReadonlySet<string> = new Set(['picture', 'batchNumber', 'customerName', 'shade'])
/** Lists that gather a word or a picture of every garment under them. */
const GATHERED: ReadonlySet<string> = new Set(['batchNumbers', 'customerCodes', 'pictures'])
/** Keys whose text is a sentence for a person. */
const SENTENCES: ReadonlySet<string> = new Set(['message', 'words', 'problem', 'problems', 'stayWords', 'reason', 'fix', 'title', 'note', 'description', 'cancelReason', 'askedAgain'])
const NAMED_PARTS: ReadonlySet<string> = new Set(['style', 'colourway', 'workOrder'])
const NAMES: ReadonlySet<string> = new Set(['code', 'name', 'number', 'batchNumber'])
const HIDDEN = '…'

type Node = Readonly<Record<string, unknown>>
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
const text = (value: unknown): string | null => (typeof value === 'string' && isUuid(value) ? value : null)

/** The ids by which a node says that it is about one of this kind: named by its key, held as a part, or its own. */
const idsOf = (node: Node, kind: Kind, own: Kind | null): readonly string[] => [
  ...Object.keys(ID).flatMap((key) => (ID[key] === kind ? (text(node[key]) ?? []) : [])),
  ...Object.keys(PART).flatMap((key) => (PART[key] === kind && isNode(node[key]) ? (text(node[key].id) ?? []) : [])),
  ...(own === kind ? (text(node.id) ?? []) : []),
]

export type Refs = Readonly<Record<Kind, ReadonlySet<string>>>
const none = (): Record<Kind, Set<string>> => ({ bundle: new Set(), shipment: new Set(), line: new Set(), cell: new Set(), order: new Set(), workOrder: new Set() })

export function refsIn(value: unknown, own: Kind | null = null, into = none()): Refs {
  if (Array.isArray(value)) for (const one of value) refsIn(one, own, into)
  else if (isNode(value)) {
    const id = own === null ? null : text(value.id)
    if (own !== null && id) into[own].add(id)
    for (const [key, one] of Object.entries(value)) {
      const named = ID[key] ? text(one) : null
      if (named) into[ID[key]!].add(named)
      refsIn(one, PART[key] ?? LIST[key] ?? null, into)
    }
  }
  return into
}

export interface Closed {
  readonly refs: Refs
  /** Those that were asked about and are open to this person: they stay open under a closed one. */
  readonly open: Refs
  /** The whole answer is about one box, or one package, and it is closed. */
  readonly whole: boolean
  /** The piece whose card or label was scanned is closed: no sentence of the answer may say what it is, also where the rest is open. */
  readonly inHand: boolean
  /** The names that no sentence may say, the longest first. */
  readonly names: readonly string[]
}

/** What was asked: the box or the package, and what was scanned or typed. */
export interface Asked {
  readonly shipmentId?: string | undefined
  readonly packageId?: string | undefined
  readonly said: readonly string[]
}
/** The keys of a question under which the card of a basket or the label of a piece is sent. */
const SAID: ReadonlySet<string> = new Set(['code', 'serial', 'bundle'])
const saidIn = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.flatMap(saidIn) : isNode(value) ? Object.entries(value).flatMap(([key, one]) => (typeof one === 'string' ? (SAID.has(key) && one.trim() !== '' ? [one.trim()] : []) : saidIn(one))) : []
const askedOf = (request: FastifyRequest): Asked => ({ ...((request.params ?? {}) as { readonly shipmentId?: string; readonly packageId?: string }), said: [...new Set([...saidIn(request.body), ...saidIn(request.query)])] })

/** The baskets and the pieces with a label of their own that were scanned or typed. */
async function piecesInHand(caller: CommandCaller, floor: FloorContext, said: readonly string[]): Promise<{ readonly bundles: readonly string[]; readonly cells: readonly string[] }> {
  if (said.length === 0) return { bundles: [], cells: [] }
  const codes = (await Promise.all(said.map((code) => codesOf(caller, code, floor.siteId)))).flat().flatMap((code) => [code.trim(), code.trim().toUpperCase()])
  return systemView(caller).withClient(async (db: Reader) => ({
    bundles: (await db.bundle.findMany({ where: { siteId: floor.siteId, code: { in: codes } }, select: { id: true } })).map((bundle) => bundle.id),
    cells: (await db.garmentSerial.findMany({ where: { siteId: floor.siteId, serial: { in: codes } }, select: { workOrderSizeId: true } })).map((label) => label.workOrderSizeId),
  }))
}

/** What of an answer is closed to this person; null: nothing. */
async function closedIn(caller: CommandCaller, floor: FloorContext, payload: unknown, params: Asked): Promise<Closed | null> {
  const inHand = await piecesInHand(caller, floor, params.said)
  const answered = refsIn(payload)
  const found: Refs = { ...answered, bundle: new Set([...answered.bundle, ...inHand.bundles]), cell: new Set([...answered.cell, ...inHand.cells]) }
  const system = systemView(caller)
  const facts = await system.withClient(async (db: Reader) => {
    const asked = [...new Set([...found.shipment, ...(text(params.shipmentId) ? [params.shipmentId!] : [])])]
    const ofPackage = text(params.packageId) ? [{ packageId: params.packageId! }] : []
    const boxes =
      asked.length === 0 && ofPackage.length === 0
        ? []
        : await db.shipment.findMany({ where: { siteId: floor.siteId, OR: [{ id: { in: asked } }, ...ofPackage] }, select: { id: true, packageId: true, lines: { select: { salesOrderLineId: true } } } })
    const bundles = found.bundle.size === 0 ? [] : await db.bundle.findMany({ where: { id: { in: [...found.bundle] } }, select: { id: true, workOrderSizeId: true } })
    const cellIds = [...new Set([...found.cell, ...bundles.map((bundle) => bundle.workOrderSizeId)])]
    const cells = cellIds.length === 0 ? [] : await db.workOrderSize.findMany({ where: { id: { in: cellIds } }, select: { id: true, salesOrderLineId: true } })
    const lineIds = [...new Set([...found.line, ...boxes.flatMap((box) => box.lines.map((line) => line.salesOrderLineId)), ...cells.flatMap((cell) => cell.salesOrderLineId ?? [])])]
    const lines = lineIds.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, orderId: true } })
    return { boxes, bundles, cells, lines }
  })
  const orders = await closedOrders(caller, floor, [...found.order, ...facts.lines.map((line) => line.orderId)])
  const workOrders = await closedWorkOrders(caller, floor, [...found.workOrder])
  if (orders.size === 0 && workOrders.size === 0) return null
  const line = new Set(facts.lines.filter((one) => orders.has(one.orderId)).map((one) => one.id))
  const cell = new Set(facts.cells.filter((one) => one.salesOrderLineId !== null && line.has(one.salesOrderLineId)).map((one) => one.id))
  const shipment = facts.boxes.filter((box) => box.lines.some((one) => line.has(one.salesOrderLineId)))
  const shut = facts.bundles.filter((one) => cell.has(one.workOrderSizeId)).map((one) => one.id)
  const mine = shut.length === 0 ? [] : await caller.withClient((db: Reader) => openWorkOf(db, floor.siteId, { workerId: floor.actorId, stationId: null }, serverClock.now()))
  const onIt = new Set(mine.map((entry) => entry.bundleId))
  const refs: Refs = { shipment: new Set(shipment.map((box) => box.id)), bundle: new Set(shut.filter((id) => !onIt.has(id))), line, cell, order: orders, workOrder: workOrders }
  const known = (kind: Kind, ids: readonly string[]): ReadonlySet<string> => new Set(ids.filter((id) => !refs[kind].has(id)))
  return {
    refs,
    // An order or a work order opens nothing by itself: what stands under it speaks.
    open: { ...none(), shipment: known('shipment', facts.boxes.map((box) => box.id)), bundle: known('bundle', facts.bundles.map((one) => one.id)), line: known('line', facts.lines.map((one) => one.id)), cell: known('cell', facts.cells.map((one) => one.id)) },
    whole: shipment.some((box) => box.id === params.shipmentId || (params.packageId !== undefined && box.packageId === params.packageId)),
    inHand: inHand.bundles.some((id) => refs.bundle.has(id)) || inHand.cells.some((id) => cell.has(id)),
    names: await system.withClient((db: Reader) => namesOf(db, [...orders], [...workOrders])),
  }
}

/** Every name of these orders and their garments that a sentence could say, the longest first. */
async function namesOf(db: Reader, orderIds: readonly string[], workOrderIds: readonly string[]): Promise<readonly string[]> {
  // An answer may name a work order alone: its orders' names are left out too.
  const ofWork = await db.workOrderSize.findMany({ where: { workOrderId: { in: [...workOrderIds] }, salesOrderLineId: { not: null } }, select: { salesOrderLine: { select: { orderId: true } } } })
  const all = [...new Set([...orderIds, ...ofWork.flatMap((size) => size.salesOrderLine?.orderId ?? [])])]
  const orders = await db.salesOrder.findMany({ where: { id: { in: all } }, select: { number: true, customerRef: true, party: { select: { code: true, legalName: true, tradeName: true } } } })
  const lines = await db.salesOrderLine.findMany({
    where: { OR: [{ orderId: { in: all } }, { workOrderSizes: { some: { workOrderId: { in: [...workOrderIds] } } } }] },
    select: { style: { select: { code: true, name: true } }, colourway: { select: { code: true, name: true } }, workOrderSizes: { select: { workOrder: { select: { number: true } } } } },
  })
  const said = [
    ...orders.flatMap((order) => [order.number, order.customerRef, order.party.code, order.party.legalName, order.party.tradeName]),
    ...lines.flatMap((one) => [one.style.code, one.style.name, one.colourway.code, one.colourway.name, ...one.workOrderSizes.map((size) => size.workOrder.number)]),
  ]
  return [...new Set(said.flatMap((name) => (name && name.trim().length > 1 ? [name.trim()] : [])))].sort((a, b) => b.length - a.length)
}

const quoted = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The answer without what is closed. Pure. */
export function withoutClosed(payload: unknown, closed: Closed): unknown {
  const named = closed.names.length === 0 ? null : new RegExp(`(?<![\\p{L}\\p{N}])(?:${closed.names.map(quoted).join('|')})(?![\\p{L}\\p{N}])`, 'giu')
  const say = (sentence: string): string => (named === null ? sentence : sentence.replace(named, HIDDEN))
  const touches = (node: Node): boolean => {
    const under = refsIn(node)
    return KINDS.some((kind) => [...under[kind]].some((id) => closed.refs[kind].has(id)))
  }
  /** `true`: closed; `false`: open, with all that stands under it; null: it does not say. */
  const decided = (node: Node, own: Kind | null): boolean | null => {
    for (const kind of KINDS) {
      const ids = idsOf(node, kind, own)
      if (ids.some((id) => closed.refs[kind].has(id))) return true
      if (ids.some((id) => closed.open[kind].has(id))) return false
    }
    return 'customer' in node && touches(node) ? true : null
  }
  /** Every text under it: the two languages of a sentence. */
  const sayAll = (value: unknown): unknown => (typeof value === 'string' ? say(value) : Array.isArray(value) ? value.map(sayAll) : isNode(value) ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, sayAll(one)])) : value)
  /** A product, a colour or a work order that stands as a part of its own: its names go, its id and its state stay. */
  const nameless = (part: Node): Node => Object.fromEntries(Object.entries(walk(part, true, null) as Node).map(([key, one]) => [key, typeof one === 'string' && NAMES.has(key) ? '' : one]))
  const walk = (value: unknown, above: boolean | null, own: Kind | null): unknown => {
    if (Array.isArray(value)) return value.map((one) => walk(one, above, own))
    if (!isNode(value)) return value
    const here = decided(value, own)
    const shut = above ?? here
    const gathers = shut === null && Object.keys(value).some((key) => GATHERED.has(key)) && touches(value)
    // A tile, a department: its colour is its look.
    const look = 'icon' in value
    const out: Record<string, unknown> = {}
    for (const [key, one] of Object.entries(value)) {
      const next = PART[key] ?? LIST[key] ?? null
      if (shut !== true) out[key] = gathers && GATHERED.has(key) && Array.isArray(one) ? [] : closed.inHand && SENTENCES.has(key) ? sayAll(one) : walk(one, shut, next)
      else if (NOTHING.has(key)) out[key] = null
      else if (GATHERED.has(key) && Array.isArray(one)) out[key] = []
      else if (WORDS.has(key) && typeof one === 'string' && !look) out[key] = ''
      else if (NAMED_PARTS.has(key) && isNode(one)) out[key] = nameless(one)
      // A piece: its name beside its colour. Every other `name` (a person, a printer, a box type) stays.
      else if (key === 'name' && 'colour' in value && !look) out[key] = ''
      // The order itself: its number and what it is about.
      else if ((key === 'number' || key === 'subject') && 'salesOrderId' in value && typeof one === 'string') out[key] = ''
      // The customer's own number of its package.
      else if (key === 'seq' && 'customer' in value) out[key] = null
      else if (key === 'package' && isNode(one)) out[key] = 'seq' in one ? { ...(walk(one, true, null) as Node), seq: null } : walk(one, true, null)
      else if (SENTENCES.has(key)) out[key] = sayAll(one)
      else out[key] = walk(one, true, next)
    }
    if (here === true && above !== false) out.onlyNamed = true
    return out
  }
  return walk(payload, closed.whole ? true : null, null)
}

/**
 * The same rule for a refusal that another door hands on: a scan the phone kept while it was offline comes in through the floor's queue
 * (platform/floor-sync), which also KEEPS the words. The refusal without the names, else the error as it is.
 */
export async function refusalWithoutNames(caller: CommandCaller, asked: Asked, error: unknown): Promise<unknown> {
  const context = caller.factoryContext
  if (context?.audience !== 'floor' || !(error instanceof DomainError)) return error
  const closed = await closedIn(caller, context, null, asked)
  if (closed === null) return error
  const said = withoutClosed({ message: error.message, issues: error.issues ?? [] }, { ...closed, inHand: true }) as { readonly message: string; readonly issues: readonly Issue[] }
  return new DomainError(error.code, said.message, error.issues ? said.issues : undefined)
}

/**
 * Puts the rule on the routes of a file: its first line, before the routes. `under`: only on those that begin so.
 */
export function onlyForNamedPeople(app: Pick<FastifyInstance, 'addHook'>, under = '/'): void {
  app.addHook('preSerialization', async (request, _reply, payload) => {
    const context = request.factoryContext
    if (context?.audience !== 'floor' || !(request.routeOptions.url ?? '').startsWith(under) || payload === null || typeof payload !== 'object') return payload
    const closed = await closedIn(request, context, payload, askedOf(request))
    return closed === null ? payload : withoutClosed(payload, closed)
  })
}
