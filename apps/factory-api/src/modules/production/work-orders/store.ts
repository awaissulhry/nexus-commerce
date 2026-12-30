import { workOrderIs } from '@nexus/factory-domain/production/work-orders/status-words'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { sizesAsMade } from '@nexus/factory-domain/product/styles/to-measure'
import { DomainError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { sameThing } from '@nexus/factory-domain/production/one-first/rules'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { whenWords } from '@nexus/factory-domain/planning/schedule/time'
import type { OrderLineFacts } from '@nexus/factory-domain/production/work-orders/cells'
import type { WorkOrderStatus } from '@nexus/factory-domain/production/work-orders/machine'
import type { PlannedOperation } from '@nexus/factory-domain/production/work-orders/spec'
import { isGoodsLine } from '@nexus/factory-domain/sales/quotes/quotes'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { canNumber } from '../../../platform/numbering/first-use'
import type { CommandTx } from '../../../core/command'
import { madeToMeasureOf } from '../../compliance/certificates/of-cell'
import { piecesWithRest } from '../one-first/store'
import { STANDING_PRINT } from '../print-start/store'
// B-W2b-368 (XF1:01): a made-to-measure unit reads as one piece of its base size.
import { unitSizes } from './mtm-cells'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The work orders' reads (factory-db `WorkOrder`, `WorkOrderSize`, `WorkOrderOperation`, `WorkOrderMaterial`, and what
 * they name: sales order lines and orders, the style, its colourways, the site). Every read names its columns and
 * none selects relations (inside a command's transaction Prisma would send them at once on its one connection); a
 * reader takes the command's transaction or a scoped client, and row-level security decides what it finds.
 */

export type Reader = FactoryClient | CommandTx

/** A calendar day stored as @db.Date. */
export const dayOf = (value: Date): BusinessDate => value.toISOString().slice(0, 10)
export const dayOrNull = (value: Date | null): BusinessDate | null => (value ? dayOf(value) : null)
export const asDay = (value: BusinessDate): Date => new Date(`${value}T00:00:00.000Z`)
export const dec = (value: { toString(): string } | null | undefined): Decimal => (value === null || value === undefined ? ZERO : new Dec(value.toString()))

export const HEADER = {
  id: true,
  companyId: true,
  siteId: true,
  number: true,
  batchNumber: true,
  kind: true,
  styleId: true,
  styleRevisionId: true,
  labelTemplateId: true,
  status: true,
  dueDate: true,
  priority: true,
  note: true,
  releasedAt: true,
  releasedById: true,
  startedAt: true,
  completedAt: true,
  closedAt: true,
  cancelledAt: true,
  cancelReason: true,
  // B-W2a-46: the work order's own hold (wave 5): why, since when, from which status, under which record.
  heldFromStatus: true,
  heldAt: true,
  holdReason: true,
  holdRecordType: true,
  holdRecordId: true,
  // B-W2b-51 (MES-009, MES-010): the rush flag, and the work order it was split from.
  rush: true,
  splitFromId: true,
  // B-PR-01 (production plan): its one customer (null: a SAMPLE of a round for no customer, or a mixed one made before the rule).
  partyId: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdById: true,
} as const satisfies Prisma.WorkOrderSelect
export type Header = Prisma.WorkOrderGetPayload<{ select: typeof HEADER }>

export async function readWorkOrder(db: Reader, workOrderId: string): Promise<Header | null> {
  if (!isUuid(workOrderId)) return null
  return db.workOrder.findUnique({ where: { id: workOrderId }, select: HEADER })
}

/** Inside a command on the work order (its row locked by the version bump): it as it is now, in one of `allowed`. */
export async function lockedStatus(tx: CommandTx, workOrderId: string, allowed: readonly WorkOrderStatus[], doing: string): Promise<Header> {
  const row = await readWorkOrder(tx, workOrderId)
  if (!row) throw new InvalidStateError('The work order is gone.', 'L’ordine di lavoro non c’è più.')
  if (!allowed.includes(row.status)) throw new InvalidStateError(`Work order ${row.number} is ${row.status}; ${doing} only while it is ${allowed.join(' or ')}.`, `L’ordine di lavoro ${row.number} è ${workOrderIs(row.status)}: questo si può fare solo mentre è ${allowed.map(workOrderIs).join(' o ')}.`)
  return row
}

export const STYLE_COLUMNS = { id: true, code: true, name: true, companyId: true, sizes: true, ppeCategory: true, protectionSaid: true, garmentTracking: true, status: true } as const satisfies Prisma.StyleSelect
export type StyleRow = Prisma.StyleGetPayload<{ select: typeof STYLE_COLUMNS }>

export const SITE_COLUMNS = { id: true, companyId: true, code: true, name: true, kind: true, status: true, timezone: true } as const satisfies Prisma.SiteSelect
export type SiteRow = Prisma.SiteGetPayload<{ select: typeof SITE_COLUMNS }>

export const REVISION_COLUMNS = { id: true, styleId: true, revision: true, status: true, labelTemplateId: true, plannedHideYieldPct: true, releasedAt: true } as const satisfies Prisma.StyleRevisionSelect
export type RevisionRow = Prisma.StyleRevisionGetPayload<{ select: typeof REVISION_COLUMNS }>

export const LABEL_COLUMNS = { id: true, code: true, revision: true, status: true } as const satisfies Prisma.LabelTemplateSelect
export type LabelRow = Prisma.LabelTemplateGetPayload<{ select: typeof LABEL_COLUMNS }>

export async function readRevision(db: Reader, revisionId: string | null): Promise<RevisionRow | null> {
  return revisionId ? db.styleRevision.findUnique({ where: { id: revisionId }, select: REVISION_COLUMNS }) : null
}

/** The style's RELEASED revision today (at most one). */
export const readReleasedRevision = (db: Reader, styleId: string): Promise<RevisionRow | null> =>
  db.styleRevision.findFirst({ where: { styleId, status: 'RELEASED' }, select: REVISION_COLUMNS, orderBy: { revision: 'desc' } })

export async function readLabel(db: Reader, labelTemplateId: string | null): Promise<LabelRow | null> {
  return labelTemplateId ? db.labelTemplate.findUnique({ where: { id: labelTemplateId }, select: LABEL_COLUMNS }) : null
}

// ---- cells -------------------------------------------------------------------------------------------------------------

export interface CellRow {
  readonly id: string
  readonly version: number
  readonly colourwayId: string
  readonly colourwayCode: string
  readonly colourwayName: string
  readonly size: string
  /** Made to one person's measures: its size says only where the pattern starts. */
  readonly madeToMeasure: boolean
  /** The revision of the measures it is cut to. */
  readonly measurementProfileId: string | null
  readonly quantity: number
  /** B-W2b-284: null (all four) for a SAMPLE cell of an internal or uncharged round: it makes no order line. */
  readonly salesOrderLineId: string | null
  readonly partyId: string | null
  readonly lineSeq: number | null
  readonly salesOrderId: string | null
  /** B-W2b-340 (CF1:03): the option values chosen on its order line (WorkOrderSize.optionValueIds; B-W2b-225's stepIsFor reads them). */
  readonly optionValueIds?: readonly string[]
}

/** The work order's cells: colourways in code order, sizes in the style's range order (then by code). */
export async function readCells(db: Reader, workOrderId: string, styleSizes: readonly string[]): Promise<CellRow[]> {
  const rows = await db.workOrderSize.findMany({
    where: { workOrderId },
    select: { id: true, version: true, colourwayId: true, size: true, quantity: true, salesOrderLineId: true, partyId: true, /* B-W2b-340 */ optionValueIds: true, measurementProfileId: true, workOrder: { select: { kind: true } } },
  })
  if (rows.length === 0) return []
  const colourways = await db.colourway.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.colourwayId))] } }, select: { id: true, code: true, name: true } })
  const lines = await db.salesOrderLine.findMany({ where: { id: { in: [...new Set(rows.flatMap((row) => (row.salesOrderLineId === null ? [] : [row.salesOrderLineId])))] } }, select: { id: true, seq: true, orderId: true } })
  const colourwayOf = new Map(colourways.map((row) => [row.id, row]))
  const lineOf = new Map(lines.map((row) => [row.id, row]))
  const place = (size: string) => {
    const index = styleSizes.indexOf(size)
    return index === -1 ? styleSizes.length : index
  }
  return rows
    .map(({ workOrder, ...row }) => ({
      ...row,
      madeToMeasure: madeToMeasureOf(workOrder, row),
      // B-W2b-284: a SAMPLE cell of an internal or uncharged round names no order line (B-W2b-275's nullable cell).
      colourwayCode: colourwayOf.get(row.colourwayId)?.code ?? '',
      colourwayName: colourwayOf.get(row.colourwayId)?.name ?? '',
      lineSeq: row.salesOrderLineId === null ? null : (lineOf.get(row.salesOrderLineId)?.seq ?? 0),
      salesOrderId: row.salesOrderLineId === null ? null : (lineOf.get(row.salesOrderLineId)?.orderId ?? ''),
    }))
    .sort((a, b) => a.colourwayCode.localeCompare(b.colourwayCode) || place(a.size) - place(b.size) || a.size.localeCompare(b.size, undefined, { numeric: true }))
}

export const cellLabel = (cell: Pick<CellRow, 'colourwayCode' | 'size'>): string => `${cell.colourwayCode} ${sizeShown(cell.size)}`

// ---- sales orders and their lines ------------------------------------------------------------------------------------

export interface OrderRow {
  readonly id: string
  readonly companyId: string
  readonly number: string
  readonly customerRef: string | null
  readonly status: string
  readonly partyId: string
  readonly partyName: string
  readonly quoteVersionId: string | null
  readonly priority: number
  readonly requestedDate: Date | null
  readonly promiseDate: Date | null
}

export async function readOrders(db: Reader, orderIds: Iterable<string>): Promise<OrderRow[]> {
  const ids = [...new Set(orderIds)].filter(isUuid)
  if (ids.length === 0) return []
  const orders = await db.salesOrder.findMany({
    where: { id: { in: ids } },
    select: { id: true, companyId: true, number: true, customerRef: true, status: true, partyId: true, quoteVersionId: true, priority: true, requestedDate: true, promiseDate: true },
    orderBy: { number: 'asc' },
  })
  const parties = await db.party.findMany({ where: { id: { in: [...new Set(orders.map((order) => order.partyId))] } }, select: { id: true, legalName: true, tradeName: true } })
  const nameOf = new Map(parties.map((party) => [party.id, party.tradeName ?? party.legalName]))
  return orders.map((order) => ({ ...order, partyName: nameOf.get(order.partyId) ?? '' }))
}

/** A sales order line as the cell rules read it, with what the work order's defaults need. */
export interface LineRow extends OrderLineFacts {
  readonly colourwayCode: string
  readonly measurementProfileId: string | null
  /** B-W2b-368: a made-to-measure unit's base size (its `sizes` are one piece of it: ./mtm-cells unitSizes). */
  readonly baseSize: string | null
  readonly requestedDate: Date | null
  readonly promiseDate: Date | null
  readonly priority: number | null
  /** s2-lines-tabs (R6): a change of the order took it out. */
  readonly takenOut?: boolean
}

/**
 * These order lines with their size grids and orders, and the pieces of each size already on work orders that are not
 * CANCELLED, other than `exceptWorkOrderId`. A REPAIR work order's cell (B-W2a-12, MES-019) repairs a garment the line
 * sold: it is not production of the line and never counts here. W2b-5 (B-W2b-280): a FEE line is never made, so it is
 * not read here (the callers find no such line).
 */
export async function readOrderLines(db: Reader, lineIds: readonly string[], exceptWorkOrderId?: string): Promise<Map<string, LineRow>> {
  const ids = [...new Set(lineIds)].filter(isUuid)
  if (ids.length === 0) return new Map()
  const found = await db.salesOrderLine.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      seq: true,
      orderId: true,
      companyId: true,
      partyId: true,
      kind: true,
      styleId: true,
      styleRevisionId: true,
      colourwayId: true,
      measurementProfileId: true,
      baseSize: true, // B-W2b-368
      quantity: true, // owr-s2-ov2b: its count (above its size rows while its sizes are still to follow)
      siteId: true,
      requestedDate: true,
      promiseDate: true,
      priority: true,
      takenOut: true, // s2-lines-tabs (R6): taken out by a change of the order: no new work order makes it
      closedShortAt: true,
    },
  })
  const lines = found.filter(isGoodsLine)
  if (lines.length === 0) return new Map()
  const sizes = await db.salesOrderLineSize.findMany({ where: { lineId: { in: lines.map((line) => line.id) } }, select: { lineId: true, size: true, quantity: true }, orderBy: { id: 'asc' } })
  const taken = await db.workOrderSize.groupBy({
    by: ['salesOrderLineId', 'size'],
    where: { salesOrderLineId: { in: lines.map((line) => line.id) }, workOrder: { status: { not: 'CANCELLED' }, kind: { not: 'REPAIR' } }, ...(exceptWorkOrderId ? { workOrderId: { not: exceptWorkOrderId } } : {}) },
    _sum: { quantity: true },
  })
  // Of a closed line: what the work order that is changed holds already.
  const closedIds = lines.filter((line) => line.closedShortAt !== null).map((line) => line.id)
  const holds = closedIds.length === 0 || exceptWorkOrderId === undefined ? [] : await db.workOrderSize.findMany({ where: { workOrderId: exceptWorkOrderId, salesOrderLineId: { in: closedIds } }, select: { salesOrderLineId: true, size: true, quantity: true } })
  const orders = await db.salesOrder.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.orderId))] } }, select: { id: true, number: true, status: true } })
  // A part-shipped order makes work orders only of what was never started: before its first print, the rest of a first piece that left, and a
  // line that stayed without any work when the others were started.
  const partShipped = orders.filter((order) => order.status === 'PARTLY_SHIPPED').map((order) => order.id)
  const printed = new Set(partShipped.length === 0 ? [] : (await db.orderPrint.findMany({ where: { salesOrderId: { in: partShipped }, ...STANDING_PRINT }, select: { salesOrderId: true } })).map((row) => row.salesOrderId))
  const rests = new Set((await piecesWithRest(db, [...printed])).map((piece) => `${piece.salesOrderId}|${sameThing(piece.line)}`))
  const colourways = await db.colourway.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.colourwayId))] } }, select: { id: true, code: true } })
  const unsized = lines.filter((line) => line.kind === 'MADE_TO_MEASURE' && line.baseSize === null).map((line) => line.styleId)
  const styles = new Map((unsized.length === 0 ? [] : await db.style.findMany({ where: { id: { in: [...new Set(unsized)] } }, select: { id: true, baseSize: true, sizes: true } })).map((style) => [style.id, style.baseSize ?? style.sizes[0] ?? null]))
  const grids = lines.filter((line) => line.kind === 'SIZE_GRID').map((line) => line.styleId)
  const measured = new Map((grids.length === 0 ? [] : await db.style.findMany({ where: { id: { in: [...new Set(grids)] }, mtmAllowed: true }, select: { id: true, mtmAllowed: true, sizes: true } })).map((style) => [style.id, style]))
  const orderOf = new Map(orders.map((order) => [order.id, order]))
  const colourwayOf = new Map(colourways.map((colourway) => [colourway.id, colourway.code]))
  return new Map(
    lines.map((line) => {
      const onWorkOrders: Record<string, number> = {}
      for (const row of taken) if (row.salesOrderLineId === line.id) onWorkOrders[row.size] = row._sum.quantity ?? 0
      return [
        line.id,
        {
          ...line,
          orderNumber: orderOf.get(line.orderId)?.number ?? '',
          orderStatus: orderOf.get(line.orderId)?.status ?? '',
          orderPrinted: printed.has(line.orderId) && !rests.has(`${line.orderId}|${sameThing(line)}`) && taken.some((row) => row.salesOrderLineId === line.id),
          colourwayCode: colourwayOf.get(line.colourwayId) ?? '',
          // B-W2b-368 (XF1:01): a made-to-measure unit has no size rows: one piece of its base size,
          // else of the size its product starts from, else "to measure".
          sizes: line.kind === 'MADE_TO_MEASURE' ? unitSizes({ kind: line.kind, baseSize: line.baseSize ?? styles.get(line.styleId) ?? null }) : [...sizesAsMade({ quantity: line.quantity, sizes: sizes.filter((size) => size.lineId === line.id).map((size) => ({ size: size.size, quantity: size.quantity })) }, measured.get(line.styleId))],
          onWorkOrders,
          ...(line.closedShortAt === null ? {} : { closed: Object.fromEntries(holds.filter((row) => row.salesOrderLineId === line.id).map((row) => [row.size, row.quantity])) }),
        },
      ]
    }),
  )
}

/**
 * Serialises the cells made from these order lines (two drafts of one line made at once would both take what is
 * open): one transaction-scoped advisory lock per line, taken sorted, so commands that share lines queue in one order.
 */
export async function lockOrderLines(tx: CommandTx, tenantId: string, lineIds: Iterable<string>): Promise<void> {
  for (const lineId of [...new Set(lineIds)].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.work-order-line', ${tenantId}::uuid, ${lineId}::uuid), 0))`
  }
}

/** Removes a DRAFT's planned materials (BOM line × cell: the release writes them from the revision and the cells). */
export async function clearDraftMaterials(tx: CommandTx, workOrderId: string): Promise<number> {
  return (await tx.workOrderMaterial.deleteMany({ where: { workOrderId } })).count
}

// ---- a DRAFT's stored operations and the planning board (B-W2a-F3) -------------------------------------------------------

/** What a refusal says when the planning board books an operation that would go away. */
export interface BookedRefusal {
  /** The sentence's subject: what the person does ("The release", "Changing the revision"). */
  readonly doing: string
  /** Only the working plan books them: what to do after "send them back to the tray on the planning board, then …". */
  readonly then: string
  /** A published version books one (it never changes): what to do instead. */
  readonly published: string
  /**
   * owr-ov-b4 (BLOCKS B26): the release KEEPS an operation that a slot of a published version books or a file ask names, as an extra
   * operation of the work order (its row, its step's copy, the slot and the ask with it), instead of refusing until a cancel. A slot of
   * the working plan still goes back to the tray first. The database lets it: the operation still copies a step of the work order's
   * own revision, and the release's guard counts only the steps that are missing.
   */
  readonly keepHeld?: boolean
}

const OPERATION_COLUMNS = { id: true, seq: true, routingSeq: true, code: true, name: true, standardMinutes: true, scanRequired: true, workCentreId: true } as const

/**
 * The planning board never loses a bar silently: a slot names the operation it books, the database keeps an operation
 * while a slot of any plan names it (ScheduleSlot's foreign key), and a slot never moves to another operation (the
 * …_production_w2a_guards trigger). So an operation that would go away while a slot books it is refused here (409), in
 * words that name each slot and what to do: a slot of the working plan goes back to the tray on the planning board
 * first; a slot of a published version is kept as the floor was given it, for good. Issues `scheduleSlots/<plan
 * kind>/<slot id>`, one per slot.
 * B-W2b-F39: the board's record (ScheduleChange) names an operation by id with its own copy (seq, name), no foreign key, so
 * it never holds one: once its bars went back to the tray the operation leaves, and the record still names it.
 */
async function refuseBooked(tx: CommandTx, workOrder: Pick<Header, 'number' | 'siteId'>, operations: readonly { id: string; seq: number; name: string }[], refusal: BookedRefusal): Promise<void> {
  if (operations.length === 0) return
  const slots = await tx.scheduleSlot.findMany({
    where: { workOrderOperationId: { in: operations.map((op) => op.id) } },
    select: { id: true, planKind: true, planVersionId: true, workOrderOperationId: true, lineId: true, workCentreId: true, partyId: true, startAt: true },
    orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
  })
  if (slots.length === 0) return
  const idsOf = (pick: (slot: (typeof slots)[number]) => string | null): string[] => [...new Set(slots.map(pick).filter((value): value is string => value !== null))]
  const site = await tx.site.findUniqueOrThrow({ where: { id: workOrder.siteId }, select: { timezone: true } })
  const lines = new Map((await tx.line.findMany({ where: { id: { in: idsOf((slot) => slot.lineId) } }, select: { id: true, code: true } })).map((row) => [row.id, `line ${row.code}`]))
  const centres = new Map((await tx.workCentre.findMany({ where: { id: { in: idsOf((slot) => slot.workCentreId) } }, select: { id: true, code: true } })).map((row) => [row.id, `work centre ${row.code}`]))
  const parties = new Map((await tx.party.findMany({ where: { id: { in: idsOf((slot) => slot.partyId) } }, select: { id: true, legalName: true, tradeName: true } })).map((row) => [row.id, `workshop ${row.tradeName ?? row.legalName}`]))
  const plans = new Map((await tx.planVersion.findMany({ where: { id: { in: idsOf((slot) => (slot.planKind === 'PUBLISHED' ? slot.planVersionId : null)) } }, select: { id: true, number: true } })).map((row) => [row.id, row.number]))
  const operationOf = new Map(operations.map((op) => [op.id, op]))
  const words = slots.map((slot) => {
    const op = operationOf.get(slot.workOrderOperationId!)!
    const lane = (slot.lineId && lines.get(slot.lineId)) || (slot.workCentreId && centres.get(slot.workCentreId)) || (slot.partyId && parties.get(slot.partyId)) || 'its lane'
    const plan = slot.planKind === 'WORKING' ? 'working plan' : `published v${plans.get(slot.planVersionId) ?? '?'}`
    return `Op ${op.seq} ${op.name} on ${lane} from ${whenWords(slot.startAt.getTime(), site.timezone)} (${plan})`
  })
  const booked = new Set(slots.map((slot) => slot.workOrderOperationId)).size
  const published = slots.some((slot) => slot.planKind === 'PUBLISHED')
  const what = booked === 1 ? 'an operation' : `${booked} operations`
  const fix = published
    ? `A published plan keeps its slots as the floor was given them, so ${booked === 1 ? 'that operation stays' : 'those operations stay'}: ${refusal.published}.`
    : `Send ${slots.length === 1 ? 'it' : 'them'} back to the tray on the planning board (Planning › Planning board), then ${refusal.then}.`
  throw new DomainError(
    'conflict',
    `${refusal.doing} would take away ${what} of work order ${workOrder.number} that the planning board books: ${words.join('; ')}. ${fix}`,
    slots.map((slot, index) => ({ path: `scheduleSlots/${slot.planKind}/${slot.id}`, message: words[index]! })),
  )
}

// ── B-OF-031 (order files tab): a step a file ask names never goes away ──
/**
 * An ask for a file may name a step of a work order ("photos of step 20"; factory-db FileAsk.workOrderOperationId, its key Restrict),
 * and an ask is never deleted (cancelled, it still names the step). So an operation that would go away while an ask names it is
 * refused here (409), in words that name each step and say it stays — as a published plan's slot does (`refusal.published`). Issues
 * `fileAsks/<ask id>`, one per ask.
 */
async function refuseAsked(tx: CommandTx, workOrder: Pick<Header, 'number'>, operations: readonly { id: string; seq: number; name: string }[], refusal: BookedRefusal): Promise<void> {
  if (operations.length === 0) return
  const asks = await tx.fileAsk.findMany({ where: { workOrderOperationId: { in: operations.map((op) => op.id) } }, select: { id: true, workOrderOperationId: true }, orderBy: { id: 'asc' } })
  if (asks.length === 0) return
  const operationOf = new Map(operations.map((op) => [op.id, op]))
  const words = asks.map((ask) => {
    const op = operationOf.get(ask.workOrderOperationId!)!
    return `Op ${op.seq} ${op.name}`
  })
  const steps = [...new Set(words)]
  const what = steps.length === 1 ? 'an operation' : `${steps.length} operations`
  throw new DomainError(
    'conflict',
    `${refusal.doing} would take away ${what} of work order ${workOrder.number} that a file ask names: ${steps.join('; ')}. A file ask keeps the step it names, so ${steps.length === 1 ? 'that operation stays' : 'those operations stay'}: ${refusal.published}.`,
    asks.map((ask, index) => ({ path: `fileAsks/${ask.id}`, message: words[index]! })),
  )
}
// ── end B-OF-031 ──

/**
 * A DRAFT's stored operations brought to `planned` (one per routing step it takes; seq = the step's place): the row of
 * every operation whose routing step stays is KEPT and updated in place — its id, so the planning board's slots that
 * book it stay — to the planned place and copy of the step, at its own work centre while that is still ACTIVE and of
 * the step's kind (a bar on that centre's lane stays right), else at the planned one; an operation whose step goes away
 * is removed (refused while a slot books it, refuseBooked); a step it has no operation for yet is added.
 */
export async function syncDraftOperations(
  tx: CommandTx,
  workOrder: Pick<Header, 'id' | 'number' | 'siteId'>,
  revisionId: string,
  planned: readonly PlannedOperation[],
  actorId: string | null,
  refusal: BookedRefusal,
): Promise<{ kept: number; removed: number; added: number; held: number }> {
  const stored = await tx.workOrderOperation.findMany({ where: { workOrderId: workOrder.id }, select: OPERATION_COLUMNS, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
  const goes = [...stored]
  const pairs: { row: (typeof stored)[number]; op: PlannedOperation }[] = []
  const added: PlannedOperation[] = []
  for (const op of planned) {
    const at = goes.findIndex((row) => row.routingSeq === op.routingSeq)
    if (at === -1) added.push(op)
    else pairs.push({ row: goes.splice(at, 1)[0]!, op })
  }
  // owr-ov-b4 (BLOCKS B26): the ones a published slot books or a file ask names stay, as extra operations.
  const held = refusal.keepHeld ? await heldOperations(tx, goes) : new Set<string>()
  const left = goes.filter((row) => !held.has(row.id))
  await refuseBooked(tx, workOrder, left, refusal)
  await refuseAsked(tx, workOrder, left, refusal) // B-OF-031
  if (left.length > 0) await tx.workOrderOperation.deleteMany({ where: { id: { in: left.map((row) => row.id) } } })
  // A place is unique per work order: an extra one standing on a place the routing's steps take moves after them first.
  const taken = new Set(planned.map((op) => op.seq))
  let after = Math.max(0, ...stored.map((row) => row.seq), ...planned.map((op) => op.seq)) + 1
  for (const row of goes.filter((entry) => held.has(entry.id) && taken.has(entry.seq))) {
    await tx.workOrderOperation.update({ where: { id: row.id }, data: { seq: after++, version: { increment: 1 } }, select: { id: true } })
  }

  const ownCentres = [...new Set(pairs.filter(({ row, op }) => row.workCentreId !== op.workCentreId).map(({ row }) => row.workCentreId))]
  const usable = new Map(
    (ownCentres.length > 0 ? await tx.workCentre.findMany({ where: { id: { in: ownCentres } }, select: { id: true, kind: true, status: true } }) : [])
      .filter((centre) => centre.status === 'ACTIVE')
      .map((centre) => [centre.id, centre.kind as string]),
  )
  const changed = pairs
    .map(({ row, op }) => ({
      row,
      data: { seq: op.seq, code: op.code, name: op.name, standardMinutes: op.standardMinutes, scanRequired: op.scanRequired, workCentreId: usable.get(row.workCentreId) === op.workCentreKind ? row.workCentreId : op.workCentreId! },
    }))
    .filter(({ row, data }) => row.seq !== data.seq || row.code !== data.code || row.name !== data.name || !new Dec(row.standardMinutes.toString()).eq(data.standardMinutes) || row.scanRequired !== data.scanRequired || row.workCentreId !== data.workCentreId)
  // A place is unique per work order: an operation whose place changes goes through a free place first.
  let free = after
  for (const { row, data } of changed) {
    await tx.workOrderOperation.update({ where: { id: row.id }, data: { ...data, seq: row.seq === data.seq ? data.seq : free++, version: { increment: 1 } }, select: { id: true } })
  }
  for (const { row, data } of changed) {
    if (row.seq !== data.seq) await tx.workOrderOperation.update({ where: { id: row.id }, data: { seq: data.seq }, select: { id: true } })
  }
  if (added.length > 0) {
    await tx.workOrderOperation.createMany({
      data: added.map((op) => ({
        id: newId(),
        siteId: workOrder.siteId,
        workOrderId: workOrder.id,
        styleRevisionId: revisionId,
        seq: op.seq,
        routingSeq: op.routingSeq,
        code: op.code,
        name: op.name,
        standardMinutes: op.standardMinutes,
        scanRequired: op.scanRequired,
        workCentreId: op.workCentreId!,
        createdById: actorId,
      })),
    })
  }
  return { kept: pairs.length, removed: left.length, added: added.length, held: held.size }
}

/** owr-ov-b4 (BLOCKS B26): the operations a slot of a published version books or a file ask names (both keep them for good). */
async function heldOperations(tx: CommandTx, operations: readonly { id: string }[]): Promise<Set<string>> {
  if (operations.length === 0) return new Set()
  const ids = operations.map((op) => op.id)
  const slots = await tx.scheduleSlot.findMany({ where: { workOrderOperationId: { in: ids }, planKind: 'PUBLISHED' }, select: { workOrderOperationId: true } })
  const asks = await tx.fileAsk.findMany({ where: { workOrderOperationId: { in: ids } }, select: { workOrderOperationId: true } })
  return new Set([...slots, ...asks].flatMap((row) => (row.workOrderOperationId ? [row.workOrderOperationId] : [])))
}

/**
 * Removes every stored operation of a DRAFT whose revision changes (an operation copies a routing step of the work
 * order's own revision, both by foreign key, so none can stay) — refused while a slot of the planning board books one.
 */
export async function removeDraftOperations(tx: CommandTx, workOrder: Pick<Header, 'id' | 'number' | 'siteId'>, refusal: BookedRefusal): Promise<number> {
  const stored = await tx.workOrderOperation.findMany({ where: { workOrderId: workOrder.id }, select: { id: true, seq: true, name: true }, orderBy: { seq: 'asc' } })
  if (stored.length === 0) return 0
  await refuseBooked(tx, workOrder, stored, refusal)
  await refuseAsked(tx, workOrder, stored, refusal) // B-OF-031
  return (await tx.workOrderOperation.deleteMany({ where: { workOrderId: workOrder.id } })).count
}

/** The planning board or a question holds an operation of this DRAFT: its revision stays (removeDraftOperations would refuse). Writes nothing. */
export async function draftHeld(tx: CommandTx, workOrder: Pick<Header, 'id' | 'number' | 'siteId'>): Promise<boolean> {
  const stored = await tx.workOrderOperation.findMany({ where: { workOrderId: workOrder.id }, select: { id: true, seq: true, name: true }, orderBy: { seq: 'asc' } })
  if (stored.length === 0) return false
  const asked: BookedRefusal = { doing: 'The new version', then: 'save again', published: 'keep the version it has' }
  try {
    await refuseBooked(tx, workOrder, stored, asked)
    await refuseAsked(tx, workOrder, stored, asked)
    return false
  } catch (error) {
    if (error instanceof DomainError) return true
    throw error
  }
}

/** The company numbers this kind: an active series, or the one its first use makes. */
export const hasSeries = (db: Reader, companyId: string, kind: 'WORK_ORDER' | 'BATCH'): Promise<boolean> => canNumber(db, companyId, kind)
