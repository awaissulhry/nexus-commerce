import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FloorContext } from '../../core/context'
import { systemView } from '../production/scans/access'
import { closedOrders } from '../quality/final/named-only'
import type { Reader } from './packages/store'

/**
 * Need to know at the packing bench. A box with a garment of an order that is only for named people (SalesOrder.floorRestricted) is packed by whoever
 * packs, and says no more than packing needs: how many pieces, their size, the cards of the baskets, the box, the courier, the day. What the garment
 * is, its picture and whose it is are left out of every answer until the person is named for the order today (quality/final/named-only.ts: the one rule).
 *
 * It works on the way OUT, for every route of the bench that a floor device may ask, and for a refusal too: a command keeps its whole answer for a press
 * that is sent again, and the next one who asks may be somebody else. The labels and papers that a printer prints are not touched: they go on the box.
 *
 *   which box    `shipmentId`, `salesOrderLineId` and the size row of a piece in the answer or the address; one that names a customer is closed when
 *                anything under it is
 *   left out     WORDS: an empty text; NOTHING: null; `onlyNamed: true` stands on it, so the page can say to ask the team leader
 *   sentences    a refusal or a problem in words loses the names of the garment and the customer: they are read, and stand as "…"
 */

const WORDS: ReadonlySet<string> = new Set(['styleCode', 'styleName', 'colourwayCode', 'colourwayName', 'colour', 'customer', 'workOrderNumber'])
const NOTHING: ReadonlySet<string> = new Set(['picture', 'batchNumber'])
const LISTS: ReadonlySet<string> = new Set(['batchNumbers'])
/** Keys whose text is a sentence for a person. */
const SENTENCES: ReadonlySet<string> = new Set(['message', 'words', 'problem', 'problems', 'stayWords', 'reason', 'fix', 'title'])
const HIDDEN = '…'
const NAMED_PARTS: ReadonlySet<string> = new Set(['style', 'colourway', 'workOrder'])
const NAMES: ReadonlySet<string> = new Set(['code', 'name', 'number', 'batchNumber'])

type Node = Readonly<Record<string, unknown>>
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype

interface Refs {
  readonly shipments: ReadonlySet<string>
  readonly lines: ReadonlySet<string>
  /** Sizes of a work order: a piece is known by one, too. */
  readonly cells: ReadonlySet<string>
}
const CELL: ReadonlySet<string> = new Set(['workOrderSizeId', 'cellId'])
function refsIn(value: unknown, into = { shipments: new Set<string>(), lines: new Set<string>(), cells: new Set<string>() }): Refs {
  if (Array.isArray(value)) for (const one of value) refsIn(one, into)
  else if (isNode(value))
    for (const [key, one] of Object.entries(value)) {
      if (key === 'shipmentId' && typeof one === 'string') into.shipments.add(one)
      else if (key === 'salesOrderLineId' && typeof one === 'string') into.lines.add(one)
      else if (CELL.has(key) && typeof one === 'string') into.cells.add(one)
      // The bench and the packing view name their box as `shipment`.
      else if (key === 'shipment' && isNode(one) && typeof one.id === 'string') into.shipments.add(one.id)
      refsIn(one, into)
    }
  return into
}

interface Closed extends Refs {
  /** The whole answer is about one box, or one package, and it is closed. */
  readonly whole: boolean
  /** The names that no sentence may say, the longest first. */
  readonly names: readonly string[]
}

/** What of an answer is closed to this person; null: nothing. */
async function closedIn(request: FastifyRequest, floor: FloorContext, payload: unknown): Promise<Closed | null> {
  const params = (request.params ?? {}) as { readonly shipmentId?: string; readonly packageId?: string }
  const found = refsIn(payload)
  const system = systemView(request)
  const boxes = await system.withClient(async (db: Reader) => {
    const asked = [...new Set([...found.shipments, ...(params.shipmentId ? [params.shipmentId] : [])])]
    return db.shipment.findMany({
      where: { siteId: floor.siteId, OR: [{ id: { in: asked } }, ...(params.packageId ? [{ packageId: params.packageId }] : [])] },
      select: { id: true, packageId: true, partyId: true, lines: { select: { salesOrderLineId: true } } },
    })
  })
  const cells = found.cells.size === 0 ? [] : await system.withClient((db: Reader) => db.workOrderSize.findMany({ where: { id: { in: [...found.cells] } }, select: { id: true, salesOrderLineId: true } }))
  const lineIds = new Set([...found.lines, ...boxes.flatMap((box) => box.lines.map((line) => line.salesOrderLineId)), ...cells.flatMap((cell) => cell.salesOrderLineId ?? [])])
  if (lineIds.size === 0) return null
  const lines = await system.withClient((db: Reader) => db.salesOrderLine.findMany({ where: { id: { in: [...lineIds] } }, select: { id: true, orderId: true } }))
  const closed = await closedOrders(request, floor, lines.map((line) => line.orderId))
  if (closed.size === 0) return null
  const closedLines = new Set(lines.filter((line) => closed.has(line.orderId)).map((line) => line.id))
  const closedBoxes = boxes.filter((box) => box.lines.some((line) => closedLines.has(line.salesOrderLineId)))
  return {
    shipments: new Set(closedBoxes.map((box) => box.id)),
    lines: closedLines,
    cells: new Set(cells.filter((cell) => cell.salesOrderLineId !== null && closedLines.has(cell.salesOrderLineId)).map((cell) => cell.id)),
    whole: closedBoxes.some((box) => box.id === params.shipmentId || (params.packageId !== undefined && box.packageId === params.packageId)),
    names: await system.withClient((db: Reader) => namesOf(db, [...closed], [...closedLines])),
  }
}

/** Every name of these orders and their garments that a sentence could say, the longest first. */
async function namesOf(db: Reader, orderIds: readonly string[], lineIds: readonly string[]): Promise<readonly string[]> {
  const orders = await db.salesOrder.findMany({ where: { id: { in: [...orderIds] } }, select: { number: true, customerRef: true, party: { select: { code: true, legalName: true, tradeName: true } } } })
  const lines = await db.salesOrderLine.findMany({
    where: { id: { in: [...lineIds] } },
    select: { style: { select: { code: true, name: true } }, colourway: { select: { code: true, name: true } }, workOrderSizes: { select: { workOrder: { select: { number: true } } } } },
  })
  const said = [
    ...orders.flatMap((order) => [order.number, order.customerRef, order.party.code, order.party.legalName, order.party.tradeName]),
    ...lines.flatMap((line) => [line.style.code, line.style.name, line.colourway.code, line.colourway.name, ...line.workOrderSizes.map((cell) => cell.workOrder.number)]),
  ]
  return [...new Set(said.flatMap((name) => (name && name.trim().length > 1 ? [name.trim()] : [])))].sort((a, b) => b.length - a.length)
}

const quoted = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The answer without what is closed. Pure. */
export function withoutClosed(payload: unknown, closed: Closed): unknown {
  const named = closed.names.length === 0 ? null : new RegExp(`(?<![\\p{L}\\p{N}])(?:${closed.names.map(quoted).join('|')})(?![\\p{L}\\p{N}])`, 'giu')
  const say = (text: string): string => (named === null ? text : text.replace(named, HIDDEN))
  const touches = (refs: Refs): boolean => [...refs.shipments].some((id) => closed.shipments.has(id)) || [...refs.lines].some((id) => closed.lines.has(id)) || [...refs.cells].some((id) => closed.cells.has(id))
  const isClosed = (node: Node): boolean =>
    (typeof node.shipmentId === 'string' && closed.shipments.has(node.shipmentId)) ||
    (typeof node.salesOrderLineId === 'string' && closed.lines.has(node.salesOrderLineId)) ||
    [...CELL].some((key) => typeof node[key] === 'string' && closed.cells.has(node[key] as string)) ||
    (isNode(node.shipment) && typeof node.shipment.id === 'string' && closed.shipments.has(node.shipment.id)) ||
    // A customer stands over everything beneath it.
    ('customer' in node && touches(refsIn(node)))
  const walk = (value: unknown, inside: boolean): unknown => {
    if (Array.isArray(value)) return value.map((one) => walk(one, inside))
    if (!isNode(value)) return value
    const own = isClosed(value)
    const shut = inside || own
    const out: Record<string, unknown> = {}
    for (const [key, one] of Object.entries(value)) {
      if (!shut) out[key] = walk(one, false)
      else if (NOTHING.has(key)) out[key] = null
      else if (LISTS.has(key) && Array.isArray(one)) out[key] = []
      else if (WORDS.has(key) && typeof one === 'string') out[key] = ''
      // A product, a colour and a work order that stand as their own part.
      else if (NAMED_PARTS.has(key) && isNode(one)) out[key] = Object.fromEntries(Object.entries(one).map(([part, text]) => [part, typeof text === 'string' && NAMES.has(part) ? '' : walk(text, true)]))
      // A piece: its name beside its colour. Every other `name` (a person, a printer, a box type) stays.
      else if (key === 'name' && 'colour' in value) out[key] = ''
      // The customer's own number of its package.
      else if (key === 'seq' && 'customer' in value) out[key] = null
      else if (key === 'package' && isNode(one)) out[key] = 'seq' in one ? { ...(walk(one, true) as Node), seq: null } : walk(one, true)
      else if (SENTENCES.has(key)) out[key] = typeof one === 'string' ? say(one) : Array.isArray(one) ? one.map((text) => (typeof text === 'string' ? say(text) : walk(text, true))) : walk(one, true)
      else out[key] = walk(one, true)
    }
    if (own) out.onlyNamed = true
    return out
  }
  return walk(payload, closed.whole)
}

/** Puts the rule on every route of a file of the bench (packing, boxes, packages, labels): its first line, before the routes. `under`: only on these. */
export function boxesForNamedPeople(app: Pick<FastifyInstance, 'addHook'>, under = '/'): void {
  app.addHook('preSerialization', async (request, _reply, payload) => {
    const context = request.factoryContext
    if (context?.audience !== 'floor' || !(request.routeOptions.url ?? '').startsWith(under) || payload === null || typeof payload !== 'object') return payload
    const closed = await closedIn(request, context, payload)
    return closed === null ? payload : withoutClosed(payload, closed)
  })
}
