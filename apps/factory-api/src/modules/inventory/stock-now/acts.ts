import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { saidAlways, DomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { scopeWhere, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { PlaceArea } from '@nexus/factory-domain/inventory/locations-depth/areas'
import { quantityText, reversalOf } from '@nexus/factory-domain/inventory/ledger/moves'
import { UNDO_NOTE as MOVE_UNDO_NOTE } from '@nexus/factory-domain/inventory/bin-moves/rules'
import { INVENTORY_ADJUST, INVENTORY_ISSUE, INVENTORY_REVERSE, INVENTORY_SCRAP, INVENTORY_STOCK_VIEW, INVENTORY_TRANSFER } from '@nexus/factory-domain/inventory/permissions'
import { ACT_BACK_COMMAND, ACT_MOVES, actBackOf, actKindOf, actPrefixOf, OWN_UNDO_MINUTES, partPrefixOf, USED_COMMAND, type ActBack, type ActKind } from '@nexus/factory-domain/inventory/stock-now/acts'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { changed } from '../counts/counts'
import { readCount } from '../counts/store'
import { reverseGroup, UNDO_NOTE as ISSUE_UNDO_NOTE } from '../issue/issue'
import { mayPick } from '../issue/picking'
import { readAtWorkOrders, readPickHeader, shortAtWork, type Reader } from '../issue/store'
import { assertWholeWarehouseList, mayAt, officeContextOf, reachesWholeWarehouse, stockContextOf, type StockContext } from '../ledger/access'
import { reopenScrappedHide } from '../ledger/moves'
import { askCountBack, COUNT_BACK_ASKED } from './count-back'
import { LEDGER_SELECT, maySayGood, postMoves } from '../ledger/post-moves'
import { areasOf } from '../locations-depth/areas'
import { protectiveGarments } from '../locations-depth/good-garments'
import { backMakesGood, backTakesOffHold } from '../locations-depth/moves'
import { PARTY_SELECT, partyName } from '../stock/read-kit'
import { askAgainAfterUndoInCommand } from '../tasks/lifecycle'

/**
 * STOCK › HISTORY and the way back: the moves as the acts people remember (factory-domain stock-now/acts), newest first, each with its way
 * back; and that way back, one press for the whole act.
 *
 *   history   inventory.stock.view over the warehouse, a person who reaches every customer. Who did it: an office person by name, a worker
 *             only where the plant shows its workers' names. No value.
 *   back      the act's moves the other way round, in one command: material given comes back to its shelf (../issue, so what is cut stays
 *             cut and reservations hold again), a move, a correction, something thrown away, and a whole count with every line of it.
 *             inventory.reverse, or the person who did it, with the act's own right, for a few minutes. Refused in words when what it brought
 *             was used since. A count that needed a second person asks one for its way back too (./count-back).
 */

const MOVE = {
  ...LEDGER_SELECT,
  transferLineId: true,
  item: { select: { id: true, name: true, kind: true, baseUom: true } },
  itemColour: { select: { name: true } },
  fromLocation: { select: { code: true, kind: true } },
  toLocation: { select: { code: true, kind: true } },
  reversals: { select: { id: true, createdAt: true } },
  receiptLine: { select: { receipt: { select: { id: true, number: true, supplierId: true } } } },
} as const satisfies Prisma.StockMoveSelect
type MoveRow = Prisma.StockMoveGetPayload<{ select: typeof MOVE }>

/** What the ledger keeps as the why of a way back nobody said a word to. The app's own words, so no page shows them as a person's. */
const NO_WORD = 'Taken back right after it was done.'
const APP_NOTES: ReadonlySet<string> = new Set([NO_WORD, ISSUE_UNDO_NOTE, MOVE_UNDO_NOTE])

/** Places whose stock is another record's: a workshop's kit, goods between two plants, a customer's place. */
const OF_RECORD_KINDS: ReadonlySet<string> = new Set(['SUBCONTRACTOR', 'TRANSIT', 'CUSTOMER'])
const RIGHT_OF: Partial<Readonly<Record<ActKind, Permission>>> = { GIVEN: INVENTORY_ISSUE, BROUGHT_BACK: INVENTORY_ISSUE, MOVED: INVENTORY_TRANSFER, COUNTED: INVENTORY_ADJUST, CORRECTED: INVENTORY_ADJUST, THROWN_AWAY: INVENTORY_SCRAP }
/** The right of who did it to take it back at once: what a basket used is said, and unsaid, by who reports the basket (../../production/baskets/used). */
const rightOf = (move: { readonly reason: string; readonly idempotencyKey: string }): Permission | undefined => (move.idempotencyKey.startsWith(`${USED_COMMAND}:`) ? PRODUCTION_SCAN : RIGHT_OF[actKindOf(move.reason)])
const keyOf = (move: { readonly id: string; readonly idempotencyKey: string }): string => actPrefixOf(move.idempotencyKey) ?? `one:${move.id}`
const unique = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.filter((value): value is string => Boolean(value)))]

const ofRecord = (moves: readonly MoveRow[], decided: ReadonlySet<string>): boolean =>
  moves.some(
    (move) =>
      move.transferLineId !== null ||
      decided.has(move.id) ||
      (move.reference?.startsWith('Roll ') ?? false) ||
      OF_RECORD_KINDS.has(move.fromLocation?.kind ?? '') ||
      OF_RECORD_KINDS.has(move.toLocation?.kind ?? '') ||
      (move.reason === 'SCRAP' && move.workOrderId !== null) ||
      (move.item.kind === 'FINISHED' && move.reason !== 'COUNT' && move.reason !== 'TRANSFER'),
  )

/** Every move of the acts some moves belong to. */
async function wholeActs(db: Reader, siteIds: readonly string[], keys: readonly string[]): Promise<Map<string, MoveRow[]>> {
  const prefixes = keys.filter((key) => !key.startsWith('one:'))
  const single = keys.filter((key) => key.startsWith('one:')).map((key) => key.slice(4))
  const rows = await db.stockMove.findMany({ where: { siteId: { in: [...siteIds] }, OR: [...(single.length > 0 ? [{ id: { in: single } }] : []), ...prefixes.map((prefix) => ({ idempotencyKey: { startsWith: `${prefix}:` } }))] }, select: MOVE, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const acts = new Map<string, MoveRow[]>()
  // startsWith is a LIKE: only the exact front counts.
  for (const row of rows) if (keys.includes(keyOf(row))) acts.set(keyOf(row), [...(acts.get(keyOf(row)) ?? []), row])
  return acts
}

interface ActContext {
  readonly counts: ReadonlyMap<string, { readonly id: string; readonly number: string; readonly status: string; readonly locationCode: string | null; readonly second: 'OPEN' | 'WAITS' | 'DONE' | null; /** Who counted what the act writes. */ readonly countedBy: readonly string[] }>
  readonly cut: ReadonlySet<string>
  /** Acts (their first move) that gave more than their work still holds. */
  readonly partBack: ReadonlySet<string>
  /** Moves a decision about bad material made: that record takes them back. */
  readonly decided: ReadonlySet<string>
  /** The places of the moves by where they stand, and the protective garments among the goods. */
  readonly areas: ReadonlyMap<string, PlaceArea>
  readonly protective: ReadonlySet<string>
}
async function contextOfActs(db: Reader, context: StockContext, acts: readonly (readonly MoveRow[])[]): Promise<ActContext> {
  const counted = acts.flatMap((moves) => (moves[0]!.reason === 'COUNT' ? [moves[0]!.reversalOfId ?? moves[0]!.id] : []))
  const lines = counted.length === 0 ? [] : await db.stockCountLine.findMany({ where: { moveId: { in: counted } }, select: { moveId: true, count: { select: { id: true, number: true, status: true, approvalRequired: true, location: { select: { code: true } } } } } })
  const counters = lines.length === 0 ? [] : await db.stockCountLine.findMany({ where: { countId: { in: unique(lines.map((line) => line.count.id)) }, moveId: { not: null } }, select: { countId: true, countedById: true, recountedById: true }, orderBy: { seq: 'asc' } })
  const hides = unique(acts.flatMap((moves) => (moves[0]!.reason === 'ISSUE' && !moves[0]!.reversalOfId ? moves.map((move) => move.hideId) : [])))
  const cuts = hides.length === 0 ? [] : await db.cutLog.groupBy({ by: ['hideId', 'workOrderId'], where: { hideId: { in: hides }, reversalOfId: null, reversals: { none: {} } }, _count: { _all: true } })
  // What was given and is not back: all of it is still with its work, or a part came back on its own already.
  const given = acts.flatMap((moves) => (moves[0]!.reason === 'ISSUE' && !moves[0]!.reversalOfId ? [{ id: moves[0]!.id, open: moves.filter((move) => move.reversals.length === 0) }] : []))
  const open = given.flatMap((act) => act.open)
  const held = await readAtWorkOrders(db, unique(open.map((move) => move.workOrderId)), { itemId: { in: unique(open.map((move) => move.itemId)) } })
  const isShort = (moves: readonly MoveRow[]): boolean =>
    unique(moves.map((move) => move.workOrderId)).some((id) => shortAtWork(moves.filter((move) => move.workOrderId === id), held.filter((row) => row.workOrderId === id)).length > 0)
  const partBack = new Set(given.flatMap((act) => (isShort(act.open) ? [act.id] : [])))
  // Those records are the office's: a tablet takes back only what it did itself, and it never makes one.
  const decided = context.audience === 'office' ? await db.ncrDispositionLine.findMany({ where: { stockMoveId: { in: acts.flatMap((moves) => moves.map((move) => move.id)) } }, select: { stockMoveId: true } }) : []
  // The way back of a count that needed a second person: asked already, and how that count stands.
  const big = unique(lines.map((line) => (line.count.approvalRequired ? line.count.id : null)))
  const asked = big.length === 0 || context.audience !== 'office' ? [] : await db.auditLog.findMany({ where: { recordType: 'StockCount', recordId: { in: big }, action: COUNT_BACK_ASKED }, select: { recordId: true, after: true } })
  const askedId = (row: (typeof asked)[number]): string => String((row.after as { countId?: unknown } | null)?.countId ?? '')
  const answers = new Map((await db.stockCount.findMany({ where: { id: { in: unique(asked.map(askedId)) }, status: { not: 'CANCELLED' } }, select: { id: true, status: true } })).map((row) => [row.id, row.status]))
  // A way back that was written and then taken back itself is none: the first count stands again.
  const undone = new Set<string>()
  for (const [id, status] of answers) {
    if (status !== 'APPLIED') continue
    const wrote = await db.stockCountLine.findMany({ where: { countId: id, moveId: { not: null } }, select: { move: { select: { reversals: { select: { id: true }, take: 1 } } } } })
    if (wrote.length > 0 && wrote.every((line) => (line.move?.reversals.length ?? 0) > 0)) undone.add(id)
  }
  const secondOf = (count: { readonly id: string; readonly approvalRequired: boolean | null }): 'OPEN' | 'WAITS' | 'DONE' | null => {
    if (!count.approvalRequired) return null
    const states = asked.flatMap((row) => (row.recordId === count.id && !undone.has(askedId(row)) ? [answers.get(askedId(row))] : []))
    return states.some((state) => state === 'APPLIED' || state === 'SIGNED_OFF') ? 'DONE' : states.some((state) => state !== undefined) ? 'WAITS' : 'OPEN'
  }
  const areas = await areasOf(db, acts.flatMap((moves) => moves.flatMap((move) => [move.fromLocationId, move.toLocationId])))
  const out = (move: MoveRow): boolean => areas.get(move.fromLocationId ?? '')?.finished === true && areas.get(move.toLocationId ?? '')?.finished !== true
  const protective = await protectiveGarments(db, acts.flatMap((moves) => moves.flatMap((move) => (move.item.kind === 'FINISHED' && out(move) ? [move.itemId] : []))))
  return {
    areas,
    protective,
    decided: new Set(decided.map((line) => line.stockMoveId!)),
    counts: new Map(lines.map((line) => [line.moveId!, { id: line.count.id, number: line.count.number, status: line.count.status, locationCode: line.count.location?.code ?? null, second: secondOf(line.count), countedBy: unique(counters.filter((row) => row.countId === line.count.id).flatMap((row) => [row.countedById, row.recountedById])) }])),
    cut: new Set(cuts.map((row) => `${row.hideId}|${row.workOrderId}`)),
    partBack,
  }
}

/** This person did all of it, a moment ago. */
const isOwnNow = (context: StockContext, moves: readonly MoveRow[], now: Date): boolean =>
  (context.audience === 'floor' ? moves.every((move) => move.deviceId === context.deviceId && move.createdById === context.actorId) : context.audience === 'office' && moves.every((move) => move.deviceId === null && move.createdById === context.actorId)) &&
  now.getTime() - moves[0]!.createdAt.getTime() <= OWN_UNDO_MINUTES * 60_000

/** Its way back takes goods off a hold place, or puts a protective garment among the good ones. */
function asksQuality(move: MoveRow, facts: Pick<ActContext, 'areas' | 'protective'>): boolean {
  const [from, to] = [move.fromLocationId, move.toLocationId].map((id) => (id ? (facts.areas.get(id) ?? null) : null)) as [PlaceArea | null, PlaceArea | null]
  return backTakesOffHold({ reason: move.reason, lotId: move.lotId, from, to }) || backMakesGood({ protective: facts.protective.has(move.itemId), from, to })
}

function backOf(context: StockContext, moves: readonly MoveRow[], facts: ActContext, now: Date): ActBack {
  const first = moves[0]!
  const kind = actKindOf(first.reason)
  const right = rightOf(first)
  return actBackOf({
    kind,
    isReversal: first.reversalOfId !== null,
    takenBack: moves.every((move) => move.reversals.length > 0),
    ofRecord: ofRecord(moves, facts.decided),
    cut: moves.some((move) => move.hideId !== null && facts.cut.has(`${move.hideId}|${move.workOrderId}`)),
    partBack: facts.partBack.has(first.id),
    signed: facts.counts.get(first.id)?.status === 'SIGNED_OFF',
    second: facts.counts.get(first.id)?.second ?? null,
    offHold: moves.some((move) => move.reversals.length === 0 && asksQuality(move, facts)) && !maySayGood(context, first.companyId, first.siteId),
    mayReverse: context.audience === 'office' && mayAt(context, INVENTORY_REVERSE, first),
    ownNow: isOwnNow(context, moves, now) && right !== undefined && mayAt(context, right, first),
  })
}

// ---- history ---------------------------------------------------------------------------------------------------------------------

export interface HistoryQuery {
  readonly siteId?: string | undefined
  readonly itemId?: string | undefined
  /** Left out: every colour; 'none': the material without a colour. */
  readonly itemColourId?: string | undefined
  readonly q?: string | undefined
  readonly kind?: ActKind | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

const CHUNK = 400
/** The moves stand by when they were written; those of one press carry one time and stand by their id. */
interface At {
  readonly id: string
  readonly createdAt: Date
}
const newer = (a: At, b: At): boolean => a.createdAt.getTime() > b.createdAt.getTime() || (a.createdAt.getTime() === b.createdAt.getTime() && a.id > b.id)
const olderThan = (at: At): Prisma.StockMoveWhereInput => ({ OR: [{ createdAt: { lt: at.createdAt } }, { createdAt: at.createdAt, id: { lt: at.id } }] })
const REASONS_OF: Readonly<Record<ActKind, readonly string[]>> = {
  CAME: ['RECEIPT'], GIVEN: ['ISSUE'], BROUGHT_BACK: ['RETURN', 'REMNANT'], MOVED: ['TRANSFER'], COUNTED: ['COUNT'], CORRECTED: ['ADJUSTMENT'], THROWN_AWAY: ['SCRAP'], MADE: ['PRODUCTION_RECEIPT'],
  LEFT: ['SHIPMENT'], FROM_CUSTOMER: ['CUSTOMER_RETURN'], TO_SUPPLIER: ['SUPPLIER_RETURN'], BETWEEN_PLANTS: ['TRANSFER_OUT', 'TRANSFER_IN'], START: ['OPENING'],
}

export async function actsOf(client: FactoryClient, context: StockContext, where: Prisma.StockMoveWhereInput, page: { readonly cursor?: string | undefined; readonly limit: number }) {
  const keys = new Map<string, string>()
  const from: At | null = page.cursor ? await client.stockMove.findUnique({ where: { id: page.cursor }, select: { id: true, createdAt: true } }) : null
  if (page.cursor && !from) return { acts: [], next: null }
  let cursor = from
  for (let turn = 0; turn < 25; turn += 1) {
    const rows = await client.stockMove.findMany({ where: { AND: [where, cursor ? olderThan(cursor) : {}] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: CHUNK, select: { id: true, siteId: true, idempotencyKey: true, createdAt: true } })
    for (const row of rows) if (!keys.has(keyOf(row))) keys.set(keyOf(row), row.siteId)
    cursor = rows.at(-1) ?? cursor
    if (keys.size > page.limit || rows.length < CHUNK) break
  }
  const acts = [...(await wholeActs(client, unique([...keys.values()]), [...keys.keys()].slice(0, page.limit + 20))).values()]
    // An act stands where its newest move stands; one that began on the page before was shown there.
    .filter((moves) => !from || newer(from, moves.at(-1)!))
    .sort((a, b) => (newer(a.at(-1)!, b.at(-1)!) ? -1 : 1))
  const more = acts.length > page.limit
  const shown = acts.slice(0, page.limit)
  const facts = await contextOfActs(client, context, shown)
  const every = shown.flat()
  const countersAt = (moves: readonly MoveRow[]): readonly string[] => facts.counts.get(moves[0]!.reversalOfId ?? moves[0]!.id)?.countedBy ?? []
  const counted = shown.flatMap((moves) => countersAt(moves).map((id) => ({ id, siteId: moves[0]!.siteId })))
  const gates = await workerGatesFor(client, [...every.filter((move) => move.deviceId !== null), ...counted].map((row) => row.siteId))
  const people = new Map([
    ...(await client.user.findMany({ where: { id: { in: unique([...every.map((move) => (move.deviceId ? null : move.createdById)), ...counted.map((row) => row.id)]) } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName] as const),
    ...(await client.worker.findMany({ where: { id: { in: unique([...every.map((move) => (move.deviceId && gates.at(move.siteId).open ? move.createdById : null)), ...counted.map((row) => (gates.at(row.siteId).open ? row.id : null))]) } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName] as const),
  ])
  const work = new Map((await client.workOrder.findMany({ where: { id: { in: unique(every.map((move) => move.workOrderId)) } }, select: { id: true, number: true, sizes: { select: { salesOrderLine: { select: { order: { select: { id: true, number: true } } } } } } } })).map((row) => [row.id, row]))
  const suppliers = new Map((await client.party.findMany({ where: { id: { in: unique(every.map((move) => move.receiptLine?.receipt.supplierId)) } }, select: PARTY_SELECT })).map((row) => [row.id, partyName(row)?.name ?? '']))
  const now = serverClock.now()
  return {
    acts: shown.map((moves) => {
      const first = moves[0]!
      const count = facts.counts.get(first.reversalOfId ?? first.id) ?? null
      const things = new Map<string, { name: string; colour: string | null; uom: Uom; signed: Decimal; moved: Decimal; hides: number }>()
      for (const move of moves) {
        const key = `${move.itemId}|${move.itemColourId ?? ''}`
        const thing = things.get(key) ?? { name: move.item.name, colour: move.itemColour?.name ?? null, uom: move.item.baseUom as Uom, signed: ZERO, moved: ZERO, hides: 0 }
        const quantity = new Dec(move.baseQuantity.toString())
        thing.moved = thing.moved.plus(quantity)
        thing.signed = move.fromLocationId && move.toLocationId ? thing.signed : move.toLocationId ? thing.signed.plus(quantity) : thing.signed.minus(quantity)
        thing.hides += move.hideId ? 1 : 0
        things.set(key, thing)
      }
      const orders = [...new Map(moves.flatMap((move) => (move.workOrderId ? (work.get(move.workOrderId)?.sizes ?? []).flatMap((cell) => (cell.salesOrderLine ? [[cell.salesOrderLine.order.id, cell.salesOrderLine.order] as const] : [])) : []))).values()]
      const receipt = moves.find((move) => move.receiptLine)?.receiptLine?.receipt ?? null
      const kind = actKindOf(first.reason)
      return {
        id: first.id,
        kind,
        isBack: first.reversalOfId !== null,
        siteId: first.siteId,
        at: toUtcIso(moves.at(-1)!.createdAt),
        by: first.createdById ? (people.get(first.createdById) ?? null) : null,
        moves: moves.length,
        things: [...things.values()].slice(0, 5).map((thing) => ({ name: thing.name, colour: thing.colour, uom: thing.uom, quantity: quantityText(kind === 'MOVED' ? thing.moved : thing.signed), hides: thing.hides || null })),
        moreThings: Math.max(0, things.size - 5),
        from: unique(moves.map((move) => move.fromLocation?.code)).sort(),
        to: unique(moves.map((move) => move.toLocation?.code)).sort(),
        orders: orders.map((order) => ({ id: order.id, number: order.number })),
        workOrders: unique(moves.map((move) => (move.workOrderId ? work.get(move.workOrderId)?.number : null))),
        count: count ? { id: count.id, number: count.number, place: count.locationCode, countedBy: unique(count.countedBy.map((id) => people.get(id))) } : null,
        receipt: receipt ? { id: receipt.id, number: receipt.number, supplier: suppliers.get(receipt.supplierId) ?? '' } : null,
        note: (first.reason === 'COUNT' && !first.reversalOfId) || APP_NOTES.has(first.note ?? '') ? null : first.note,
        back: backOf(context, moves, facts, now),
      }
    }),
    next: more ? shown.at(-1)!.at(-1)!.id : null,
  }
}

export async function stockHistory(caller: CommandCaller, query: HistoryQuery) {
  const context = officeContextOf(caller)
  await assertWholeWarehouseList(caller, context, INVENTORY_STOCK_VIEW, query.siteId)
  const q = query.q?.trim()
  const has = (value: string) => ({ contains: value, mode: 'insensitive' as const })
  const where: Prisma.StockMoveWhereInput = {
    AND: [
      scopeWhere(actorOf(context), INVENTORY_STOCK_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.StockMoveWhereInput,
      // No plant named: every plant of the company the screen works in, never another company's.
      query.siteId ? { siteId: query.siteId } : context.companyId ? { companyId: context.companyId } : {},
      query.itemId ? { itemId: query.itemId } : {},
      query.itemColourId ? { itemColourId: query.itemColourId === 'none' ? null : query.itemColourId } : {},
      query.kind ? { reason: { in: [...REASONS_OF[query.kind]] as Prisma.EnumStockMoveReasonFilter['in'] } } : {},
      q ? { OR: [{ item: { is: { OR: [{ name: has(q) }, { code: has(q) }] } } }, { lot: { is: { code: has(q) } } }, { hide: { is: { code: has(q) } } }, { reference: has(q) }, { note: has(q) }, { fromLocation: { is: { code: has(q) } } }, { toLocation: { is: { code: has(q) } } }] } : {},
    ],
  }
  return caller.withClient((client) => actsOf(client, context, where, { cursor: query.cursor, limit: query.limit }))
}

// ---- back ------------------------------------------------------------------------------------------------------------------------

const WHY: Readonly<Record<string, string>> = {
  IS_BACK: saidAlways('This is a way back itself: do it again instead.', 'Questo è già un ritorno indietro: fai di nuovo il movimento.'),
  TAKEN_BACK: saidAlways('It was taken back already.', 'È già stato ripreso.'),
  ITS_PAGE: saidAlways('Its own page takes it back.', 'Si riprende dalla sua pagina.'),
  CUT: saidAlways('Something is cut from it already: it does not come back to the shelf.', 'Ne è già stato tagliato un pezzo: non torna sullo scaffale.'),
  WAITS: saidAlways('Its way back is asked already: a second person says yes to it on the page Counts.', 'Il ritorno è già stato chiesto: una seconda persona dice sì nella pagina Conteggi.'),
  QUALITY: saidAlways('It put these goods on hold. Only Quality says they are good after all.', 'Ha bloccato questa merce. Solo la Qualità dice che dopo tutto è buona.'),
  PART_BACK: saidAlways('A part of it is back on the shelf already. Return what is left of it with its work order.', 'Una parte è già tornata sullo scaffale. Rendi il resto dal suo ordine di lavoro.'),
  SIGNED: saidAlways('The year-end inventory is signed: its numbers stay.', 'L’inventario di fine anno è firmato: i suoi numeri restano.'),
  MAY_NOT: saidAlways('You may not take this back. Ask a colleague of the warehouse.', 'Non puoi riprenderlo tu. Chiedi a un collega del magazzino.'),
}
const refuse = (why: string): DomainError => new DomainError(why === 'MAY_NOT' ? 'forbidden' : 'conflict', WHY[why] ?? why, [{ path: `refusal/${why}`, message: WHY[why] ?? why }])

const unknownAct = () => new NotFoundError('Nothing of this kind happened here.')

/**
 * The brand wall of an act, before any other word about it: every work order of it is one this person reaches, and a move without work asks for
 * the whole warehouse. Else it is an act nobody knows: that it is there, or what became of it, is not said.
 */
async function assertReachesAct(db: Reader, context: StockContext, permission: Permission, moves: readonly MoveRow[]): Promise<void> {
  if (context.audience === 'office' && moves.some((move) => !move.workOrderId && !reachesWholeWarehouse(actorOf(context), permission, move))) throw unknownAct()
  for (const id of unique(moves.map((move) => move.workOrderId))) {
    const header = await readPickHeader(db, id)
    if (!header || !mayPick(context, permission, header)) throw unknownAct()
  }
}

/** POST /inventory/now/acts/:moveId/back: any move of the act names it. */
export async function takeActBack(caller: CommandCaller, moveId: string, body: { readonly note?: string | null | undefined }, idempotencyKey?: string) {
  const context = stockContextOf(caller)
  const now = serverClock.now()
  const seen = isUuid(moveId) ? await caller.withClient((client) => client.stockMove.findUnique({ where: { id: moveId }, select: MOVE })) : null
  if (!seen) throw unknownAct()
  const permission = context.audience === 'office' && mayAt(context, INVENTORY_REVERSE, seen) ? INVENTORY_REVERSE : (rightOf(seen) ?? INVENTORY_REVERSE)
  if (!mayAt(context, permission, seen)) throw unknownAct()
  const note = body.note?.trim() || NO_WORD
  const base = `${ACT_BACK_COMMAND}:${idempotencyKey ?? `g-${newId()}`}`
  const { result } = await runCommand(
    caller,
    { name: ACT_BACK_COMMAND, idempotencyKey, input: { moveId, ...body } },
    async (tools) => {
      const { tx } = tools
      const moves = (await wholeActs(tx, [seen.siteId], [keyOf(seen)])).get(keyOf(seen)) ?? [seen]
      const first = moves[0]!
      await assertReachesAct(tx, context, permission, moves)
      // The count is locked before anything of it is read: two people at once take it back one after the other.
      if (first.reason === 'COUNT') await tx.$queryRaw`SELECT c.id FROM "StockCount" c JOIN "StockCountLine" l ON l."tenantId" = c."tenantId" AND l."countId" = c.id WHERE l."moveId" = ${first.reversalOfId ?? first.id}::uuid FOR UPDATE OF c`
      const facts = await contextOfActs(tx, context, [moves])
      const count = facts.counts.get(first.id)
      const back = backOf(context, moves, facts, now)
      if (back.way === 'DELIVERY') throw refuse('ITS_PAGE')
      if (back.way === 'NONE') throw refuse(back.why)
      // What of it went back already on its own stays back.
      const open = moves.filter((move) => move.reversals.length === 0)
      const own = isOwnNow(context, moves, now)
      if (back.second && count && context.audience === 'office') {
        const waits = await askCountBack(tools, { tenantId: context.tenantId, actorId: context.actorId }, count.id, open, body.note?.trim() || null)
        return { actId: first.id, kind: actKindOf(first.reason), moves: 0, count: { id: count.id, number: count.number }, waits }
      }
      const posted = first.reason === 'ISSUE' || first.reason === 'RETURN' || first.reason === 'REMNANT' ? await workBack(tools, context, permission, open, note, base, own) : await movesBack(tools, open, note, base, own)
      tools.audit({ action: 'inventory.actTakenBack', recordType: count ? 'StockCount' : 'StockMove', recordId: count?.id ?? first.id, companyId: first.companyId, siteId: first.siteId, after: { kind: actKindOf(first.reason), of: open.map((move) => move.id), moves: posted, ...(count ? { number: count.number } : {}) }, reason: note })
      const row = count ? await readCount(tx, count.id) : null
      if (row) changed(tools, row, 'TAKEN_BACK', row.status, open.length)
      return { actId: first.id, kind: actKindOf(first.reason), moves: posted.length, count: count ? { id: count.id, number: count.number } : null, waits: null }
    },
    { ...COMMAND_SETTINGS, timeoutMs: 60_000 },
  )
  return result
}

/** Material given (or brought back) goes the other way work order by work order, through the pick's own reversal. */
async function workBack(tools: CommandTools, context: StockContext, permission: Permission, moves: readonly MoveRow[], note: string, base: string, own: boolean): Promise<string[]> {
  const parts = new Map<string, MoveRow>()
  for (const move of moves) if (!parts.has(partPrefixOf(move.idempotencyKey))) parts.set(partPrefixOf(move.idempotencyKey), move)
  const out: string[] = []
  // The brand wall: every work order of the act is one this person reaches; the locks in one order.
  const sorted = [...parts.values()].sort((a, b) => (a.workOrderId! < b.workOrderId! ? -1 : a.workOrderId! > b.workOrderId! ? 1 : a.id < b.id ? -1 : 1))
  for (const [index, move] of sorted.entries()) {
    const header = await readPickHeader(tools.tx, move.workOrderId!)
    if (!header || !mayPick(context, permission, header)) throw unknownAct()
    const { reversal } = await reverseGroup(tools, move, { undo: false, note, key: `${base}:${index}`, own })
    out.push(...reversal.moves.map((row) => row.id))
  }
  return out
}

async function movesBack(tools: CommandTools, moves: readonly MoveRow[], note: string, base: string, own: boolean): Promise<string[]> {
  const posted: { readonly id: string }[] = []
  // A count of the whole house may have more lines than one post of the ledger holds.
  for (let part = 0; part * ACT_MOVES < moves.length; part += 1) {
    const some = moves.slice(part * ACT_MOVES, (part + 1) * ACT_MOVES)
    posted.push(...(await postMoves(
      tools,
      some.map((move) => ({ ...reversalOf({ ...move, quantity: move.quantity.toString(), baseQuantity: move.baseQuantity.toString() }, note), uom: move.uom })),
      { key: `${base}:${part}`, issuePath: () => 'body', holdSaid: own, byHand: true },
    )))
  }
  const first = moves[0]!
  if (first.reason === 'SCRAP') for (const hideId of unique(moves.map((move) => move.hideId))) await reopenScrappedHide(tools, { hideId, companyId: first.companyId, siteId: first.siteId }, note)
  if (first.reason === 'TRANSFER') await askAgainAfterUndoInCommand(tools, first.siteId, moves.map((move) => ({ itemId: move.itemId, lotId: move.lotId, hideId: move.hideId, fromLocationId: move.fromLocationId!, toLocationId: move.toLocationId!, postedAt: move.createdAt })))
  return posted.map((move) => move.id)
}

/** A list of one site's acts of one material for the side panel (the caller checked who reads). */
export const materialActs = (client: FactoryClient, context: StockContext, siteId: string, itemId: string, itemColourId: string | null, limit: number) =>
  actsOf(client, context, { siteId, itemId, itemColourId }, { limit })
