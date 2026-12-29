import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { ForbiddenError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { QUALITY_INCOMING_VIEW } from '@nexus/factory-domain/quality/incoming/permissions'
import { StaleVersionError, type CommandCaller, type CommandTx } from '../../../core/command'
import { inspectorOf, mayOn, signerOf, type Inspector } from '../final/access'
// B-W2b-111: goods back from a workshop (a tablet reads the receipt as the tenant's system caller: the floor has no grant on it).
import { asTenantSystem } from '../../production/bundles/codes'
import { readReceipt, type ReceiptRow } from '../../purchasing/subcontracting/inspection'
import { lotWalled } from '../../inventory/trace/wall'
import { actorOf } from '../../../core/context'
import type { WorkOrderReach } from '../../production/work-orders/scope'
import { mayOnWorkOrder, workOrderReachOf } from '../wall' // FR-1g

/**
 * What the incoming inspection's reads and commands share (B-W2b-98): the columns, one lot and one inspection as the
 * caller may reach them (office: the permission over the lot's company and site; a floor device: its own site only, as
 * can() and row-level security pin it), the inspection row locked inside a command, who records and signs it, and the
 * lot's lock that keeps two OPEN inspections of one lot from being opened at once.
 */

export type Reader = FactoryClient | CommandTx

export const LOT_COLUMNS = {
  id: true,
  code: true,
  companyId: true,
  siteId: true,
  // FR-1g: whose own material the lot is (the brand wall in lotFor).
  ownerPartyId: true,
  itemId: true,
  itemColourId: true,
  supplierId: true,
  supplierLotRef: true,
  dyeBatch: true,
  qualityStatus: true,
  receivedAt: true,
  createdById: true,
  item: { select: { id: true, code: true, name: true, kind: true, tracking: true, baseUom: true } },
  itemColour: { select: { id: true, code: true, name: true } },
} as const satisfies Prisma.LotSelect
export type LotRow = Prisma.LotGetPayload<{ select: typeof LOT_COLUMNS }>

export const INCOMING_COLUMNS = {
  id: true,
  companyId: true,
  siteId: true,
  number: true,
  lotId: true,
  itemId: true,
  subcontractReceiptId: true,
  workOrderId: true,
  planVersionId: true,
  aqlProfileId: true,
  codeLetter: true,
  lotSize: true,
  uom: true,
  sampleSize: true,
  inspectionLevel: true,
  aqlMajor: true,
  aqlMinor: true,
  acceptMajor: true,
  acceptMinor: true,
  foundCritical: true,
  foundMajor: true,
  foundMinor: true,
  status: true,
  acceptedQuantity: true,
  rejectedQuantity: true,
  toSortQuantity: true,
  computedResult: true,
  overrideReason: true,
  inspectorWorkerId: true,
  inspectorUserId: true,
  dueAt: true,
  // B-W2b-213 (W2b schema wave 24/33): the units of a counted lot's sample inspected; the rule that opened it.
  inspectedCount: true,
  openedByTriggerId: true,
  decidedAt: true,
  signatureSha256: true,
  cancelledAt: true,
  cancelReason: true,
  note: true,
  version: true,
  createdAt: true,
  createdById: true,
} as const satisfies Prisma.IncomingInspectionSelect
export type IncomingRow = Prisma.IncomingInspectionGetPayload<{ select: typeof INCOMING_COLUMNS }>

export const RESULT_COLUMNS = {
  id: true,
  hideId: true,
  seq: true,
  declaredArea: true,
  measuredArea: true,
  areaUom: true,
  shadeGroup: true,
  shadeRecordId: true,
  grade: true,
  gradeRecordId: true,
  marks: true,
  decision: true,
  note: true,
  version: true,
} as const satisfies Prisma.IncomingHideResultSelect
export type ResultRow = Prisma.IncomingHideResultGetPayload<{ select: typeof RESULT_COLUMNS }>

export const readIncoming = (db: Pick<Reader, 'incomingInspection'>, id: string): Promise<IncomingRow | null> =>
  isUuid(id) ? db.incomingInspection.findUnique({ where: { id }, select: INCOMING_COLUMNS }) : Promise.resolve(null)

export const readLot = (db: Pick<Reader, 'lot'>, id: string): Promise<LotRow | null> => (isUuid(id) ? db.lot.findUnique({ where: { id }, select: LOT_COLUMNS }) : Promise.resolve(null))

export const readResults = (db: Pick<Reader, 'incomingHideResult'>, inspectionId: string): Promise<ResultRow[]> =>
  db.incomingHideResult.findMany({ where: { incomingInspectionId: inspectionId }, select: RESULT_COLUMNS, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })

/**
 * The lot as the caller may reach it with the permission (not found outside its view; forbidden without the permission).
 * FR-1g (fix round 2026-12-21; the brand wall): a right reaches a lot of a customer's own material (Lot.ownerPartyId) only
 * where it reaches that customer (lotWalled), so another customer's lot is not found, exactly as a wrong id.
 */
export async function lotFor(caller: CommandCaller, lotId: string, permission: Permission): Promise<{ lot: LotRow; context: Inspector }> {
  const context = inspectorOf(caller)
  const lot = await caller.withClient((client) => readLot(client, lotId))
  const reaches = (right: Permission, row: LotRow): boolean => mayOn(context, right, row) && !lotWalled(actorOf(context), right, row)
  if (!lot || !(reaches(QUALITY_INCOMING_VIEW, lot) || reaches(permission, lot))) throw new NotFoundError('Lot not found.', 'Lotto non trovato.')
  if (!reaches(permission, lot)) throw new ForbiddenError("This needs a right your role does not hold over the lot's company and site.", 'Per questo serve un permesso che il tuo ruolo non ha per la società e lo stabilimento di questo lotto.')
  return { lot, context }
}

/** The workshop's receipt as the caller reads it: the office in its scope, a tablet as the tenant's system caller (its site checked first). */
export async function receiptAs(caller: CommandCaller, context: Inspector, receiptId: string): Promise<ReceiptRow | null> {
  const reader = context.audience === 'floor' ? asTenantSystem(caller, context) : caller
  return reader.withClient((client) => readReceipt(client, receiptId))
}

/**
 * FR-1g (fix round 2026-12-21; the brand wall): the work order goods back from a workshop are of — its company, site and customer —
 * read as receiptAs reads the receipt; null: gone. The receipt and its inspection follow that customer (mayOnWorkOrder: one of no
 * customer, every customer only), so another customer's is not found, as a wrong id.
 */
export async function receiptWorkOrderAs(caller: CommandCaller, context: Inspector, workOrderId: string): Promise<WorkOrderReach | null> {
  const reader = context.audience === 'floor' ? asTenantSystem(caller, context) : caller
  return (await reader.withClient((client) => workOrderReachOf(client, [workOrderId]))).get(workOrderId) ?? null
}

/** What an inspection is of: a lot (with its item), or goods back from a workshop (B-W2b-111), exactly one. */
export interface Subject {
  readonly lot: LotRow | null
  readonly receipt: ReceiptRow | null
}

/**
 * The inspection and its lot, or its workshop receipt, as the caller may reach them with the permission. FR-1g (fix round
 * 2026-12-21; the brand wall): an inspection of a lot of a customer's own material (Lot.ownerPartyId) follows its lot, as
 * lotFor does: a right reaches it only where it reaches that customer, so another customer's is not found, exactly as a wrong id.
 */
export async function incomingFor(caller: CommandCaller, inspectionId: string, permission: Permission): Promise<{ row: IncomingRow; context: Inspector } & Subject> {
  const context = inspectorOf(caller)
  const row = await caller.withClient((client) => readIncoming(client, inspectionId))
  if (!row || !(row.lotId || row.subcontractReceiptId) || !(mayOn(context, QUALITY_INCOMING_VIEW, row) || mayOn(context, permission, row))) throw new NotFoundError('Incoming inspection not found.', 'Controllo in entrata non trovato.')
  if (row.lotId) {
    const lot = (await caller.withClient((client) => readLot(client, row.lotId!)))!
    const reaches = (right: Permission): boolean => mayOn(context, right, row) && !lotWalled(actorOf(context), right, lot)
    if (!(reaches(QUALITY_INCOMING_VIEW) || reaches(permission))) throw new NotFoundError('Incoming inspection not found.', 'Controllo in entrata non trovato.')
    if (!reaches(permission)) throw new ForbiddenError("This needs a right your role does not hold over the inspection's company and site.", 'Per questo serve un permesso che il tuo ruolo non ha per la società e lo stabilimento di questa ispezione.')
    return { row, lot, receipt: null, context }
  }
  // FR-1g: goods back from a workshop follow their work order's customer (receiptWorkOrderAs).
  const work = row.workOrderId ? await receiptWorkOrderAs(caller, context, row.workOrderId) : null
  const reachesWork = (right: Permission): boolean => work !== null && mayOn(context, right, row) && mayOnWorkOrder(context, right, work)
  if (!(reachesWork(QUALITY_INCOMING_VIEW) || reachesWork(permission))) throw new NotFoundError('Incoming inspection not found.', 'Controllo in entrata non trovato.')
  if (!reachesWork(permission)) throw new ForbiddenError("This needs a right your role does not hold over the inspection's company and site.", 'Per questo serve un permesso che il tuo ruolo non ha per la società e lo stabilimento di questa ispezione.')
  const receipt = await receiptAs(caller, context, row.subcontractReceiptId!)
  if (!receipt) throw new NotFoundError('Incoming inspection not found.', 'Controllo in entrata non trovato.')
  return { row, lot: null, receipt, context }
}

/** The lot of an inspection that must have one (hides, rolls): 409 in words for goods back from a workshop. */
export function lotOf(row: Pick<IncomingRow, 'number'>, subject: Subject, what: string): LotRow {
  if (!subject.lot) throw new InvalidStateError(`Incoming inspection ${row.number} is of goods back from a workshop: it has no ${what}.`, `Il controllo in entrata ${row.number} è di merce tornata da un terzista: questa parte qui non c’è.`)
  return subject.lot
}

/** A decided or cancelled inspection never changes (409 before the trigger). */
export function assertOpen(row: Pick<IncomingRow, 'status' | 'number'>): void {
  if (row.status !== 'OPEN') throw new InvalidStateError(`Incoming inspection ${row.number} is ${row.status}; a signed or cancelled inspection never changes (a correction is an amendment).`, `Il controllo in entrata ${row.number} è firmato o annullato e non cambia più: per correggerlo chiedi una correzione.`)
}

/** The inspection's row FOR UPDATE inside a command, then its version (409 when stale) and its state (an OPEN one only). */
export async function lockIncoming(tx: CommandTx, inspectionId: string, expectedVersion: number): Promise<IncomingRow> {
  await tx.$queryRaw`SELECT "id" FROM "IncomingInspection" WHERE "id" = ${inspectionId}::uuid FOR UPDATE`
  const row = await readIncoming(tx, inspectionId)
  if (!row) throw new NotFoundError('Incoming inspection not found.', 'Controllo in entrata non trovato.')
  if (row.version !== expectedVersion) throw new StaleVersionError('IncomingInspection', row.id, row.version, expectedVersion)
  assertOpen(row)
  return row
}

/** Nobody took it yet (an inspection a rule opened, B-W2b-101): the first person who records it becomes its inspector. */
export const unassigned = (row: Pick<IncomingRow, 'inspectorWorkerId' | 'inspectorUserId'>): boolean => row.inspectorWorkerId === null && row.inspectorUserId === null

/** The caller records and signs this inspection: its inspector, or anyone with the permission while nobody took it. */
export function isOwn(context: Inspector, row: Pick<IncomingRow, 'inspectorWorkerId' | 'inspectorUserId'>): boolean {
  if (unassigned(row)) return true
  const signer = signerOf(context)
  return (signer.workerId !== null && signer.workerId === row.inspectorWorkerId) || (signer.userId !== null && signer.userId === row.inspectorUserId)
}

export function assertOwn(context: Inspector, row: Pick<IncomingRow, 'inspectorWorkerId' | 'inspectorUserId'>): void {
  if (!isOwn(context, row)) throw new ForbiddenError('This incoming inspection is recorded and signed by the inspector who took it.', 'Questo controllo in entrata lo registra e lo firma chi l’ha preso.')
}

/** The inspector columns a write sets: the caller takes an inspection nobody took; nothing changes when it is theirs. */
export function takeOver(context: Inspector, row: Pick<IncomingRow, 'inspectorWorkerId' | 'inspectorUserId'>): { inspectorWorkerId: string | null; inspectorUserId: string | null } | Record<string, never> {
  if (!unassigned(row)) return {}
  const signer = signerOf(context)
  return { inspectorWorkerId: signer.workerId, inspectorUserId: signer.userId }
}
