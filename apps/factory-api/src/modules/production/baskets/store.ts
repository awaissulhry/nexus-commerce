import type { Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isSmallPartsType } from '@nexus/factory-domain/production/baskets/at-print'
import { basketMaterialOf, basketWordsOf, type BasketWords } from '@nexus/factory-domain/production/baskets/label'
import type { MoveFact } from '@nexus/factory-domain/production/baskets/place'
import type { RouteEditFact } from '@nexus/factory-domain/production/baskets/route'
import { departmentOfStep, type DepartmentLook, type DevicePlace } from '@nexus/factory-domain/production/baskets/steps'
import { departmentForKind } from '@nexus/factory-domain/production/departments/kinds'
import { floorOrderPicture } from '../../sales/orders/floor-picture'
import { FLOOR_MESSAGES } from '../dispatch/mywork-messages'
import { customerCodesOf } from '../dispatch/world'
import type { OperationRow, Reader } from '../scans/store'

/** A basket the caller does not reach (unknown, another site's, another customer's): ONE answer for all three. */
export const NOT_A_BASKET_WORDS = 'Not a basket of this site: scan its ticket.'

/**
 * The brand wall's words (F1, owb-fl-f1b; B-PR-10 sweep): a basket read or act that reaches the basket's work order through the
 * scans' checks (scans/access scanWorkOrder, scans/views bundleCard) answers another customer's basket in the SAME words as an
 * unknown one — never "Work order not found." or the scan card's words beside "Not a basket …" for an unknown id.
 */
export async function asUnknownBasket<T>(words: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof NotFoundError) throw new NotFoundError(words)
    throw error
  }
}

/**
 * The basket's reads (owb- order workflow, S5 fl1). Every read names its columns and runs as the caller: the floor role reads its
 * own site's rows (row-level security), the office its tenant's. What the floor role may not read — the order (SalesOrder,
 * SalesOrderLine), the customer (Party) — is read by `orderFactsOf` through the tenant's system view AFTER the basket read's own
 * checks (scans/access systemView), as dispatch reads the customer codes; it answers the customer's CODE only, never a name.
 */

const DEPARTMENT_LOOK = { id: true, number: true, name: true, shortName: true, tone: true, icon: true, nameI18n: true, workCentreKind: true } as const satisfies Prisma.DepartmentSelect

const asWords = (value: Prisma.JsonValue | null): Record<string, string> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).flatMap(([key, word]) => (typeof word === 'string' ? [[key, word]] : []))) : {}

/** Every department of the tenant the reader sees, as the chips draw them. */
export async function departmentLooks(db: Reader): Promise<DepartmentLook[]> {
  const rows = await db.department.findMany({ select: DEPARTMENT_LOOK, orderBy: [{ seq: 'asc' }, { number: 'asc' }] })
  return rows.map((row) => ({ ...row, nameI18n: asWords(row.nameI18n) }))
}

/** Each operation's department of one work order (factory-domain baskets/steps departmentOfStep), by operation id. */
export async function stepDepartments(db: Reader, workOrderId: string, operations: readonly OperationRow[], departments: readonly DepartmentLook[]): Promise<Map<string, DepartmentLook | null>> {
  return stepDepartmentsOf(db, [workOrderId], operations, departments)
}

/** The same for many work orders at once (the home): `operations` are theirs, by operation id. */
export async function stepDepartmentsOf(db: Reader, workOrderIds: readonly string[], operations: readonly OperationRow[], departments: readonly DepartmentLook[]): Promise<Map<string, DepartmentLook | null>> {
  if (workOrderIds.length === 0) return new Map()
  const rows = await db.workOrderOperation.findMany({ where: { workOrderId: { in: [...workOrderIds] } }, select: { id: true, routingSeq: true, operationId: true, styleRevisionId: true } })
  const revisionIds = [...new Set(rows.map((row) => row.styleRevisionId))]
  const routing = revisionIds.length === 0 ? [] : await db.routingOperation.findMany({ where: { revisionId: { in: revisionIds } }, select: { revisionId: true, seq: true, departmentId: true } })
  const routingOf = new Map(routing.map((row) => [`${row.revisionId}|${row.seq}`, row.departmentId]))
  const libraryIds = [...new Set(rows.flatMap((row) => (row.operationId ? [row.operationId] : [])))]
  const library = new Map(libraryIds.length === 0 ? [] : (await db.operation.findMany({ where: { id: { in: libraryIds } }, select: { id: true, departmentId: true } })).map((row) => [row.id, row.departmentId]))
  const kindOf = new Map(operations.map((operation) => [operation.id, operation.workCentreKind]))
  return new Map(
    rows.map((row) => [
      row.id,
      departmentOfStep(
        {
          routingDepartmentId: row.routingSeq === null ? null : (routingOf.get(`${row.styleRevisionId}|${row.routingSeq}`) ?? null),
          operationDepartmentId: row.operationId ? (library.get(row.operationId) ?? null) : null,
          workCentreKind: kindOf.get(row.id) ?? 'SEWING',
        },
        departments,
      ),
    ]),
  )
}

/** The operations of many work orders at once, as scans/store readOperations reads one (by work order id). */
export async function operationsOf(db: Reader, workOrderIds: readonly string[]): Promise<Map<string, OperationRow[]>> {
  if (workOrderIds.length === 0) return new Map()
  const rows = await db.workOrderOperation.findMany({ where: { workOrderId: { in: [...workOrderIds] } }, select: { id: true, workOrderId: true, seq: true, routingSeq: true, code: true, name: true, scanRequired: true, parallelGroup: true, workCentreId: true, plannedQuantity: true }, orderBy: [{ workOrderId: 'asc' }, { seq: 'asc' }] })
  const centres = new Map((await db.workCentre.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.workCentreId))] } }, select: { id: true, kind: true } })).map((row) => [row.id, row.kind as OperationRow['workCentreKind']]))
  const out = new Map<string, OperationRow[]>()
  for (const { routingSeq, workOrderId, ...row } of rows) out.set(workOrderId, [...(out.get(workOrderId) ?? []), { ...row, unplanned: routingSeq === null, workCentreKind: centres.get(row.workCentreId) ?? 'SEWING' }])
  return out
}

/** A hand move as the readers read it (factory-domain baskets/place MoveFact), with who and where. */
export interface MoveRow extends MoveFact {
  /** The words it was moved with (a send back's "what is wrong"). */
  readonly note: string | null
  readonly workerId: string | null
  readonly userId: string | null
  readonly deviceId: string | null
}
/** A route edit as the readers read it (factory-domain baskets/route RouteEditFact), with when, who and where. */
export interface EditRow extends RouteEditFact {
  /** The act it is part of (its one Undo). */
  readonly groupId: string
  readonly serverTime: Date
  readonly workerId: string | null
  readonly userId: string | null
  readonly deviceId: string | null
}

// owr-s5-13: the reason too (a BACK's REDO opens its steps for a new round: factory-domain baskets/place redoMoveOf).
const MOVE = { id: true, kind: true, fromOperationId: true, toOperationId: true, undoesId: true, serverTime: true, workerId: true, userId: true, deviceId: true, reason: true, note: true } as const satisfies Prisma.BasketMoveSelect
const EDIT = { kind: true, operationId: true, groupId: true, serverTime: true, workerId: true, userId: true, deviceId: true } as const satisfies Prisma.BasketRouteEditSelect

/** The basket's hand moves, oldest first. */
export async function readMoves(db: Reader, bundleIds: readonly string[]): Promise<Map<string, MoveRow[]>> {
  const rows = bundleIds.length === 0 ? [] : await db.basketMove.findMany({ where: { bundleId: { in: [...bundleIds] } }, select: { ...MOVE, bundleId: true }, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }] })
  const out = new Map<string, MoveRow[]>()
  for (const { bundleId, ...row } of rows) out.set(bundleId, [...(out.get(bundleId) ?? []), row])
  return out
}

/** The basket's route edits, oldest first. */
export async function readEdits(db: Reader, bundleIds: readonly string[]): Promise<Map<string, EditRow[]>> {
  const rows = bundleIds.length === 0 ? [] : await db.basketRouteEdit.findMany({ where: { bundleId: { in: [...bundleIds] } }, select: { ...EDIT, bundleId: true }, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }] })
  const out = new Map<string, EditRow[]>()
  for (const { bundleId, ...row } of rows) out.set(bundleId, [...(out.get(bundleId) ?? []), row])
  return out
}

/** The baskets' standing "Do this first" marks (bundle ids). */
export async function readFirstFlags(db: Reader, bundleIds: readonly string[]): Promise<Set<string>> {
  if (bundleIds.length === 0) return new Set()
  return new Set((await db.basketFlag.findMany({ where: { bundleId: { in: [...bundleIds] }, kind: 'FIRST', clearedAt: null }, select: { bundleId: true } })).map((row) => row.bundleId))
}

/** The open "Will be late" warnings of the work orders: of a basket, or of the whole work order (bundleId null); newest first. */
export async function readLate(db: Reader, workOrderIds: readonly string[]) {
  if (workOrderIds.length === 0) return []
  return db.floorLateWarning.findMany({ where: { workOrderId: { in: [...workOrderIds] }, state: 'OPEN' }, select: { workOrderId: true, bundleId: true, days: true, reason: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
}

// owr-s5-15 (W-19 (2)): + askTo, whom the worker picked in the Ask window (null: by the code).
// owr-s5-f2: + customerAskedAt — an ask the office passed to the customer (the worker's card says "With the customer"; never who asked).
const CALL = { id: true, bundleId: true, typeId: true, status: true, sentAt: true, escalatedAt: true, solvedAt: true, resolutionNote: true, spot: true, workerId: true, deviceId: true, askTo: true, customerAskedAt: true } as const satisfies Prisma.HelpCallSelect
export type CallRow = Prisma.HelpCallGetPayload<{ select: typeof CALL }> & { readonly typeCode: string }

/** The help calls about these baskets (newest first), each with its type's code. */
export async function readCalls(db: Reader, where: Prisma.HelpCallWhereInput, take = 200): Promise<CallRow[]> {
  const rows = await db.helpCall.findMany({ where, select: CALL, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], take })
  const typeIds = [...new Set(rows.map((row) => row.typeId))]
  const codes = new Map(typeIds.length === 0 ? [] : (await db.helpCallType.findMany({ where: { id: { in: typeIds } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]))
  return rows.map((row) => ({ ...row, typeCode: codes.get(row.typeId) ?? '' }))
}

/** The basket's own columns the card does not carry. */
export async function readBasketRow(db: Reader, bundleId: string) {
  return db.bundle.findUnique({ where: { id: bundleId }, select: { id: true, code: true, madeAtPrint: true, part: true, workOrderSizeId: true } })
}

/**
 * owr-s5-2 step 5b (R6 C13; BASE owr-b-1): the styles whose product type PROFILE is marked small parts (ProductTypeProfile.smallParts:
 * a molded part). The profile is the office's table — the floor role reads none: call it with the system view or an office reader.
 */
export async function smallPartStyles(db: Reader, styleIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(styleIds)]
  if (ids.length === 0) return new Set()
  const rows = await db.style.findMany({ where: { id: { in: ids }, productTypeProfile: { is: { smallParts: true } } }, select: { id: true } })
  return new Set(rows.map((row) => row.id))
}

/** What may read the product type profile's mark (owr-s5-2): `profiles` only with the system view or an office reader. */
export interface SmallPartsReads {
  readonly profiles?: boolean
}

/**
 * Whether the work order's style makes small parts (one basket a cell; at-print isSmallPartsType). owr-s5-2 step 5b: with
 * `profiles`, its product type profile's mark counts too (a molded part).
 */
export async function smallPartsOf(db: Reader, styleId: string, reads: SmallPartsReads = {}): Promise<boolean> {
  const style = await db.style.findUnique({ where: { id: styleId }, select: { productType: true } })
  return isSmallPartsType(style?.productType ?? null, reads.profiles ? (await smallPartStyles(db, [styleId])).has(styleId) : null)
}

/**
 * The department the phone picked in its open session (and the station it took), else the one its station's kind of work is done in; for
 * one basket at a quality station, baskets/steps hereDepartmentOf.
 */
export async function hereOfDevice(db: Reader, deviceId: string, departments: readonly DepartmentLook[]): Promise<DevicePlace & { readonly stationId: string | null }> {
  const device = await db.device.findUnique({ where: { id: deviceId }, select: { currentSessionId: true, stationId: true } })
  const session = device?.currentSessionId ? await db.floorSession.findUnique({ where: { id: device.currentSessionId }, select: { departmentId: true, stationId: true, endedAt: true } }) : null
  if (session && session.endedAt === null && session.departmentId) return { departmentId: session.departmentId, stationId: session.stationId, picked: true, stationKind: null }
  if (!device?.stationId) return { departmentId: null, stationId: null, picked: false, stationKind: null }
  const station = await db.station.findUnique({ where: { id: device.stationId }, select: { workCentreId: true } })
  const centre = station ? await db.workCentre.findUnique({ where: { id: station.workCentreId }, select: { kind: true } }) : null
  return { departmentId: centre ? (departmentForKind(centre.kind, departments)?.id ?? null) : null, stationId: device.stationId, picked: false, stationKind: centre?.kind ?? null }
}

/** The order facts of a basket the floor role may not read (see the file's head). */
export interface OrderFacts {
  readonly salesOrderId: string | null
  /** owb-fl-lm8 (look row 29): the order's office number (SalesOrder.number); null: no order. */
  readonly salesOrderNumber: string | null
  /** owb-fl-lm13 (look row 4): the order line its cell makes (WorkOrderSize.salesOrderLineId); null: no order line. */
  readonly salesOrderLineId: string | null
  readonly customerCode: string | null
  readonly floorRestricted: boolean
  readonly picture: { readonly fileId: string; readonly contentType: string } | null
  /** The open teams of the order: in charge, and the baskets each one holds. */
  readonly teams: readonly { readonly teamId: string; readonly inCharge: boolean; readonly bundleIds: readonly string[] }[]
}

/** Read through the tenant's system view (or the office's own client): the basket's order, customer code, picture, teams. */
export async function orderFactsOf(db: Reader, input: { readonly workOrderId: string; readonly workOrderSizeId: string; readonly siteId: string }): Promise<OrderFacts> {
  const cell = await db.workOrderSize.findUnique({ where: { id: input.workOrderSizeId }, select: { salesOrderLineId: true } })
  const line = cell?.salesOrderLineId ? await db.salesOrderLine.findUnique({ where: { id: cell.salesOrderLineId }, select: { orderId: true } }) : null
  const salesOrderId = line?.orderId ?? null
  const order = salesOrderId ? await db.salesOrder.findUnique({ where: { id: salesOrderId }, select: { floorRestricted: true, number: true } }) : null
  const customerCode = (await customerCodesOf(db, [input.workOrderId])).get(input.workOrderId) ?? null
  const picture = salesOrderId ? await floorOrderPicture(db, { salesOrderId, siteId: input.siteId }) : null
  const teams = salesOrderId ? await db.orderTeam.findMany({ where: { salesOrderId, endedAt: null }, select: { teamId: true, inCharge: true, bundleIds: true } }) : []
  return { salesOrderId, salesOrderNumber: order?.number ?? null, salesOrderLineId: line ? (cell?.salesOrderLineId ?? null) : null, customerCode, floorRestricted: order?.floorRestricted ?? false, picture, teams }
}

/**
 * The team a basket is with (the basket read's rule): the open team row that names it, else the order's team in charge.
 * owr-s5-41: moved here from ./help-take.ts unchanged, so the terminal's take over (terminal/take-over.ts) reads the same rule without
 * importing help-take.ts (which imports ./read.ts, which imports the terminal).
 */
export function basketTeamOf(teams: OrderFacts['teams'], bundleId: string): string | null {
  return teams.find((team) => team.bundleIds.includes(bundleId))?.teamId ?? teams.find((team) => team.inCharge)?.teamId ?? null
}

/**
 * owr-s5-43 step 2 (look F2 (1); NEED TO KNOW; P/teams.js:40 teamsOfBasket) — every team a basket is with: the open rows that NAME it
 * (a split: its own team only); when none names it, the order's team in charge and every row of the whole order (no baskets named: two
 * teams together see it both). basketTeamOf's team is always one of them. The team leader's lists ("My team") hold a basket only when
 * their team is one of these.
 */
export function basketTeamsOf(teams: OrderFacts['teams'], bundleId: string): string[] {
  const named = teams.filter((team) => team.bundleIds.includes(bundleId))
  const holding = named.length > 0 ? named : teams.filter((team) => team.inCharge || team.bundleIds.length === 0)
  return [...new Set(holding.map((team) => team.teamId))]
}

/**
 * owr-s5-43 step 2: the open team rows of many orders at once (the shape orderFactsOf answers per order). Read through the tenant's system
 * view (the floor role reads no OrderTeam).
 */
export async function orderTeamsOf(db: Reader, salesOrderIds: readonly string[]): Promise<Map<string, OrderFacts['teams']>> {
  const ids = [...new Set(salesOrderIds)]
  const rows = ids.length === 0 ? [] : await db.orderTeam.findMany({ where: { salesOrderId: { in: ids }, endedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { salesOrderId: true, teamId: true, inCharge: true, bundleIds: true } })
  const out = new Map<string, OrderFacts['teams']>()
  for (const row of rows) out.set(row.salesOrderId, [...(out.get(row.salesOrderId) ?? []), { teamId: row.teamId, inCharge: row.inCharge, bundleIds: row.bundleIds }])
  return out
}

/**
 * owr-s5-43 step 2 (look F2 (1); NEED TO KNOW): what the worker's home needs of EVERY basket it lists to keep need-to-know — its order's
 * floor restriction and the open team rows of its order (basketTeamOf: the basket read's one rule) — with no picture limit (the home read
 * the restriction only for the first HOME_LIMITS.pictures work orders, so a restricted order beyond them would have been listed). Read
 * through the tenant's system view after the floor's checks (the floor role reads no order and no OrderTeam).
 */
export async function basketScopesOf(db: Reader, bundles: readonly { readonly id: string; readonly workOrderSizeId: string }[]): Promise<Map<string, { readonly restricted: boolean; readonly teams: OrderFacts['teams'] }>> {
  if (bundles.length === 0) return new Map()
  const cells = await db.workOrderSize.findMany({ where: { id: { in: [...new Set(bundles.map((bundle) => bundle.workOrderSizeId))] } }, select: { id: true, salesOrderLineId: true } })
  const lineIds = [...new Set(cells.flatMap((cell) => (cell.salesOrderLineId ? [cell.salesOrderLineId] : [])))]
  const lines = lineIds.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, orderId: true } })
  const orderOfLine = new Map(lines.map((line) => [line.id, line.orderId]))
  const orderIds = [...new Set(lines.map((line) => line.orderId))]
  const restrictedOrders = new Set((orderIds.length === 0 ? [] : await db.salesOrder.findMany({ where: { id: { in: orderIds }, floorRestricted: true }, select: { id: true } })).map((order) => order.id))
  const teamsOf = await orderTeamsOf(db, orderIds)
  const orderOfCell = new Map(cells.map((cell) => [cell.id, cell.salesOrderLineId ? (orderOfLine.get(cell.salesOrderLineId) ?? null) : null]))
  return new Map(
    bundles.map((bundle) => {
      const orderId = orderOfCell.get(bundle.workOrderSizeId) ?? null
      return [bundle.id, { restricted: orderId !== null && restrictedOrders.has(orderId), teams: orderId ? (teamsOf.get(orderId) ?? []) : [] }] as const
    }),
  )
}

/** The team a worker is in today (its employee's open TeamMember row), or null. */
export async function teamOfWorker(db: Reader, workerId: string, today: Date): Promise<string | null> {
  const worker = await db.worker.findUnique({ where: { id: workerId }, select: { employeeId: true } })
  if (!worker?.employeeId) return null
  const member = await db.teamMember.findFirst({ where: { employeeId: worker.employeeId, since: { lte: today }, OR: [{ until: null }, { until: { gte: today } }] }, select: { teamId: true }, orderBy: { since: 'desc' } })
  return member?.teamId ?? null
}

/** A team as its chip draws it (no photo: letters or an icon on a tone). */
export async function teamLook(db: Reader, teamId: string) {
  const team = await db.team.findUnique({ where: { id: teamId }, select: { id: true, name: true, pictureKind: true, pictureIcon: true, pictureColour: true } })
  return team ? { id: team.id, name: team.name, picture: { kind: team.pictureKind, icon: team.pictureIcon, colour: team.pictureColour } } : null
}


// ---- owb-fl-lm8 (S5 LM round 2; LF look/S5.md G6, rows 1, 17): what every basket row says under its number -------------------

/**
 * Each basket's label and pieces (factory-domain baskets/label basketWordsOf): its work order's style's name, the part it carries,
 * and its pieces when that is not one garment. Read as the caller (the floor reads its site's work orders and the styles).
 */
export async function basketWordsFor(db: Reader, bundles: readonly { readonly id: string; readonly workOrderId: string; readonly quantity: number; readonly part: string | null }[], reads: SmallPartsReads = {}): Promise<Map<string, BasketWords>> {
  if (bundles.length === 0) return new Map()
  const workOrders = await db.workOrder.findMany({ where: { id: { in: [...new Set(bundles.map((bundle) => bundle.workOrderId))] } }, select: { id: true, styleId: true } })
  const styleOf = new Map(workOrders.map((row) => [row.id, row.styleId]))
  const styleIds = [...new Set(workOrders.map((row) => row.styleId))]
  const styles = new Map((await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, name: true, productType: true } })).map((row) => [row.id, row]))
  // owr-s5-2 step 5b: a molded part's profile marks it small parts (read only where the profile may be read).
  const marked = reads.profiles ? await smallPartStyles(db, styleIds) : new Set<string>()
  return new Map(
    bundles.map((bundle) => {
      const style = styles.get(styleOf.get(bundle.workOrderId) ?? '') ?? null
      return [bundle.id, basketWordsOf({ styleName: style?.name ?? null, part: bundle.part, quantity: bundle.quantity, smallParts: isSmallPartsType(style?.productType ?? null, style ? marked.has(style.id) : null) })]
    }),
  )
}

/**
 * owb-fl-lm11 (S5 LM round 3; LF look/S5.md rows 26, 28): each basket's material (factory-domain baskets/label basketMaterialOf) — the
 * name of the colourway its cell is made in, as the order page says a line's Material; null when it names nothing. Read as the caller
 * (the floor reads its site's cells and the colourways).
 */
export async function basketMaterialsFor(db: Reader, bundles: readonly { readonly id: string; readonly workOrderSizeId: string }[]): Promise<Map<string, string | null>> {
  if (bundles.length === 0) return new Map()
  const cells = await db.workOrderSize.findMany({ where: { id: { in: [...new Set(bundles.map((bundle) => bundle.workOrderSizeId))] } }, select: { id: true, colourwayId: true } })
  const colourwayIds = [...new Set(cells.map((cell) => cell.colourwayId))]
  const names = new Map((colourwayIds.length === 0 ? [] : await db.colourway.findMany({ where: { id: { in: colourwayIds } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))
  const colourwayOf = new Map(cells.map((cell) => [cell.id, cell.colourwayId]))
  return new Map(bundles.map((bundle) => [bundle.id, basketMaterialOf(names.get(colourwayOf.get(bundle.workOrderSizeId) ?? '') ?? null)]))
}

/** The words S3's "Print again → A small change" writes on the work order's floor note (owb-ss2's fixed wording). */
export const DESIGN_CHANGED_PREFIX = 'The design changed:'

/**
 * The work orders whose design changed lately: a "The design changed: …" note for the floor stands on the work order's open
 * thread, not older than a tablet shows a note (FLOOR_MESSAGES.days). Whether a person saw it stays on the device (settle 12):
 * this says only that it changed. Read through the tenant's system view (the floor role reads no thread).
 */
export async function designChangedOf(db: Reader, workOrderIds: readonly string[], now: Date): Promise<Set<string>> {
  const ids = [...new Set(workOrderIds)]
  if (ids.length === 0) return new Set()
  const threads = await db.thread.findMany({ where: { recordType: 'WorkOrder', recordId: { in: ids }, status: 'OPEN' }, select: { id: true, recordId: true } })
  if (threads.length === 0) return new Set()
  const orderOf = new Map(threads.map((thread) => [thread.id, thread.recordId]))
  const notes = await db.message.findMany({
    where: {
      threadId: { in: threads.map((thread) => thread.id) },
      direction: 'INTERNAL_NOTE',
      channel: 'APP',
      forFloor: true,
      at: { gte: new Date(now.getTime() - FLOOR_MESSAGES.days * 24 * 60 * 60 * 1000) },
      bodyText: { startsWith: DESIGN_CHANGED_PREFIX },
    },
    distinct: ['threadId'],
    select: { threadId: true },
  })
  return new Set(notes.flatMap((note) => (orderOf.has(note.threadId) ? [orderOf.get(note.threadId)!] : [])))
}

/** The note's words without its "The design changed:" prefix (the line's title says it; look/S5.md W-82); the words as written otherwise. */
export const designWordsOf = (text: string): string => (text.startsWith(DESIGN_CHANGED_PREFIX) ? text.slice(DESIGN_CHANGED_PREFIX.length).trim() : text.trim())

/**
 * owr-s5-14 (look/S5.md W-82; P/fplus.js fnewsList `chg`: every basket of the department whose design changed) — the newest "The design
 * changed: …" note for the floor of each of these work orders, on its open thread, not older than a tablet shows a note
 * (FLOOR_MESSAGES.days): its words (at most FLOOR_MESSAGES.text letters, the prefix kept: designWordsOf takes it off) and when. The same
 * notes designChangedOf finds; whether a person saw one stays on the device (settle 12). Read through the tenant's system view (the
 * floor role reads no thread). owr-s5-19 step 12: its `id` too (the note's own id, as the floor's "For your work" read names it), so a
 * phone hides the For-you line once "Got it" was tapped on it there — the mark stays on the device, nothing comes back.
 */
export async function designNotesOf(db: Reader, workOrderIds: readonly string[], now: Date): Promise<Map<string, { readonly id: string; readonly text: string; readonly at: Date }>> {
  const ids = [...new Set(workOrderIds)]
  if (ids.length === 0) return new Map()
  const threads = await db.thread.findMany({ where: { recordType: 'WorkOrder', recordId: { in: ids }, status: 'OPEN' }, select: { id: true, recordId: true } })
  if (threads.length === 0) return new Map()
  const orderOf = new Map(threads.map((thread) => [thread.id, thread.recordId]))
  const notes = await db.message.findMany({
    where: {
      threadId: { in: threads.map((thread) => thread.id) },
      direction: 'INTERNAL_NOTE',
      channel: 'APP',
      forFloor: true,
      at: { gte: new Date(now.getTime() - FLOOR_MESSAGES.days * 24 * 60 * 60 * 1000) },
      bodyText: { startsWith: DESIGN_CHANGED_PREFIX },
    },
    // Newest first: `distinct` keeps the first note of each thread in this order (the newest).
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    distinct: ['threadId'],
    select: { id: true, threadId: true, bodyText: true, at: true },
  })
  const out = new Map<string, { readonly id: string; readonly text: string; readonly at: Date }>()
  for (const note of notes) {
    const workOrderId = orderOf.get(note.threadId)
    if (workOrderId && !out.has(workOrderId)) out.set(workOrderId, { id: note.id, text: note.bodyText.slice(0, FLOOR_MESSAGES.text), at: note.at })
  }
  return out
}
