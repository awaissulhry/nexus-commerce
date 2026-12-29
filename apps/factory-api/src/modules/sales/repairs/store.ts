import { reworkWaitsFor } from '@nexus/factory-domain/sales/repairs/turn'
import { SHIPPING_DDT_CANCEL } from '@nexus/factory-domain/shipping/permissions'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { QUALITY_NCR_VIEW } from '@nexus/factory-domain/quality/ncr/permissions'
import { SALES_REPAIRS_VIEW } from '@nexus/factory-domain/sales/repairs/permissions'
import {
  REPAIR_LIMITS,
  repairActions,
  reworkRoundOf,
  safetyFailures,
  safetyStateOf,
  statusWords,
  stepsOf,
  type RepairStage,
  type RepairWorkOrder,
  type SafetyChecklist,
  type SafetyFacts,
} from '@nexus/factory-domain/sales/repairs/rules'
import { categorySaid } from '@nexus/factory-domain/product/styles/rules'
import { PORTAL_RETURNS_VIEW } from '@nexus/factory-domain/sales/portal-returns/permissions'
import type { CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { partyReaders } from '../../../platform/portal/tasks/people'
import { sourceDdtsOf } from '../../shipping/ddt/sources-store'
import { wipForWorkOrders } from '../../production/scans/progress'
import { fittingOfRepair } from '../fittings/of-repair'
import { ownWordsOf } from '../repairs-depth/own-words'
import { repairRefOf } from '../repairs-depth/their-number'
import { garmentFor, OWNER_WORK_ORDER, ownersOf, type GarmentOwners } from '../service/store'
import { companyZone } from '../../../core/zones'

/**
 * The reads of a repair (B-W2a-57): its row, its live repair work order and DDT, the garment its serial names, and the
 * record the screen shows (design sales.returns "Repair order": Intake & photos, Work with the stages, Safety check,
 * Return; the Activity tab is the record's thread, type RepairOrder). Every read names its columns, runs one after
 * another on the client it is given (a command's transaction or a scoped client: row-level security decides what it
 * finds) and carries no amount.
 */

export type Reader = FactoryClient | CommandTx

export const REPAIR_RECORD = 'RepairOrder'

export const dayOf = (value: Date): BusinessDate => value.toISOString().slice(0, 10)
export const dayOrNull = (value: Date | null): BusinessDate | null => (value ? dayOf(value) : null)
export const asDay = (value: BusinessDate): Date => new Date(`${value}T00:00:00.000Z`)
const iso = (value: Date | null): string | null => (value ? toUtcIso(value) : null)

export const REPAIR_COLUMNS = {
  id: true,
  companyId: true,
  siteId: true,
  partyId: true,
  number: true,
  kind: true,
  returnLineId: true,
  complaintId: true,
  serial: true,
  styleId: true,
  colourwayId: true,
  size: true,
  problem: true,
  stage: true,
  receivedAt: true,
  inboundDdtNumber: true,
  inboundDdtDate: true,
  workOrderId: true,
  repairedAt: true,
  safetyCheckRequired: true,
  safetyChecklist: true,
  safetyCheckResult: true,
  safetyCheckedAt: true,
  safetyCheckedById: true,
  shippedAt: true,
  cancelledAt: true,
  cancelReason: true,
  ownerId: true,
  internalNote: true,
  version: true,
  createdAt: true,
  createdById: true,
} as const satisfies Prisma.RepairOrderSelect

export type RepairRow = Prisma.RepairOrderGetPayload<{ select: typeof REPAIR_COLUMNS }>

export async function readRepair(db: Reader, repairId: string): Promise<RepairRow | null> {
  return db.repairOrder.findUnique({ where: { id: repairId }, select: REPAIR_COLUMNS })
}

export const safetyFactsOf = (repair: Pick<RepairRow, 'safetyCheckRequired' | 'safetyCheckResult' | 'safetyCheckedAt' | 'repairedAt'>): SafetyFacts => ({
  required: repair.safetyCheckRequired,
  result: repair.safetyCheckResult,
  checkedAt: repair.safetyCheckedAt,
  repairedAt: repair.repairedAt,
})

/** The repair's work order, any status (the record's link), and the live one (not CANCELLED) the stage rules read. */
export async function workOrderOf(db: Reader, repair: Pick<RepairRow, 'workOrderId'>): Promise<{ any: { id: string; number: string; status: string } | null; live: RepairWorkOrder | null }> {
  const row = repair.workOrderId ? await db.workOrder.findUnique({ where: { id: repair.workOrderId }, select: { id: true, number: true, status: true } }) : null
  return { any: row, live: row && row.status !== 'CANCELLED' ? { number: row.number, status: row.status } : null }
}

/**
 * B-W2b-16: the repair's earlier work orders (a rework after the repair went back into repair gets its own): the work
 * orders it named before, from the audit rows of production's make (`workorders.createRepair`, `before.workOrderId`),
 * oldest first, without the one it names now.
 */
export async function earlierWorkOrdersOf(db: Reader, repair: Pick<RepairRow, 'id' | 'workOrderId'>): Promise<{ id: string; number: string; status: string }[]> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'RepairOrder', recordId: repair.id, action: 'workorders.createRepair' }, select: { before: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
  const ids = [...new Set(rows.flatMap((row) => {
    const before = (row.before ?? {}) as { workOrderId?: unknown }
    return typeof before.workOrderId === 'string' && before.workOrderId !== repair.workOrderId ? [before.workOrderId] : []
  }))]
  if (ids.length === 0) return []
  const found = new Map((await db.workOrder.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, status: true } })).map((row) => [row.id, row]))
  return ids.flatMap((id) => (found.has(id) ? [found.get(id)!] : []))
}

/** The repair's live DDT (one per repair; B-W2a-17), or null. */
export async function liveDdtOf(db: Reader, repairId: string): Promise<{ id: string; number: string } | null> {
  const { live } = await sourceDdtsOf(db as CommandTx, { type: 'RepairOrder', id: repairId })
  return live[0] ? { id: live[0].id, number: live[0].number } : null
}

/**
 * The live transport document of a sending, and what its way back does with it: one the sending itself issued is annulled (by who may annul: it
 * keeps its number, and the next sending gets its own); one that was there before, or that this person may not annul, goes with the next sending.
 */
export async function noteOfSending(db: Reader, actor: Actor, repair: Pick<RepairRow, 'id' | 'companyId' | 'siteId' | 'shippedAt'>): Promise<{ id: string; number: string; annulled: boolean } | null> {
  const live = await liveDdtOf(db, repair.id)
  if (!live || !repair.shippedAt) return null
  const issuedAt = (await db.ddt.findUnique({ where: { id: live.id }, select: { issuedAt: true } }))?.issuedAt ?? null
  const ofThisSending = issuedAt !== null && issuedAt.getTime() >= repair.shippedAt.getTime()
  return { ...live, annulled: ofThisSending && can(actor, SHIPPING_DDT_CANCEL, { companyId: repair.companyId, siteId: repair.siteId }) }
}

// ---- the garment a serial names (design repair.intake "Garment serial (scan or type) → style, size, colour, made on") ----

export interface GarmentFacts {
  readonly serial: string
  readonly styleId: string
  readonly colourwayId: string
  readonly size: string
  /** The customer it was made for (its order line's), to compare with the repair's. */
  readonly partyId: string | null
  readonly madeOn: BusinessDate
  /** FR-1h (review S-R1): null for a stock garment its customer's person sees (../service/store.ts garmentFor). */
  readonly workOrderNumber: string | null
  readonly batchNumber: string | null
  readonly status: string
  /** FR-1: whom the garment is of (never sent: ../service/store.ts garmentFor reads it). */
  readonly owners: GarmentOwners
}

/** Our garment with this serial (as read from its label), or null when no garment of ours carries it. */
export async function garmentOf(db: Reader, serial: string | null): Promise<GarmentFacts | null> {
  if (!serial || serial.trim() === '') return null
  const row = await db.garmentSerial.findFirst({
    where: { serial: serial.trim() },
    select: {
      serial: true,
      status: true,
      createdAt: true,
      workOrderSize: { select: { styleId: true, colourwayId: true, size: true, partyId: true, workOrder: { select: { number: true, batchNumber: true, ...OWNER_WORK_ORDER } } } },
      shipmentLine: { select: { shipment: { select: { companyId: true, partyId: true, status: true } } } }, // FR-1e (N-E2): left or not
    },
  })
  if (!row) return null
  const cell = row.workOrderSize
  const zone = await companyZone(db, cell.workOrder.companyId) // the day it was made, at the company that made it
  return { serial: row.serial, styleId: cell.styleId, colourwayId: cell.colourwayId, size: cell.size, partyId: cell.partyId, madeOn: businessDate(row.createdAt, zone), workOrderNumber: cell.workOrder.number, batchNumber: cell.workOrder.batchNumber, status: row.status, owners: ownersOf(row) }
}

export async function styleOf(db: Reader, styleId: string | null) {
  return styleId ? db.style.findUnique({ where: { id: styleId }, select: { id: true, code: true, name: true, ppeCategory: true, protectionSaid: true, ppeStandard: true } }) : null
}

/** The names of the office people a record names (the owner, who moved a stage, who signed the check). */
export async function peopleOf(db: Reader, ids: readonly (string | null | undefined)[]): Promise<{ id: string; name: string }[]> {
  const wanted = [...new Set(ids.filter((id): id is string => typeof id === 'string'))]
  if (wanted.length === 0) return []
  return (await db.user.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true }, orderBy: { id: 'asc' } })).map((row) => ({ id: row.id, name: row.displayName }))
}

// ---- the record -----------------------------------------------------------------------------------------------------

/** The people of the customer who use the portal, and of them those who read its repairs: these hear that the garment goes back (platform/portal/notifications/rules/repairs.ts). */
async function peopleWhoHear(db: Reader, context: OfficeContext, repair: Pick<RepairRow, 'companyId' | 'partyId'>): Promise<{ people: number; inPortal: number }> {
  const place = { companyId: repair.companyId, partyId: repair.partyId }
  const readers = await partyReaders(db, context.tenantId, repair.partyId, repair.companyId, serverClock.now())
  return { people: readers.filter((reader) => can(reader.actor, PORTAL_RETURNS_VIEW, place)).length, inPortal: readers.length }
}

/** GET /sales/repairs/:repairId: everything the record's tabs show, read now. */
export async function repairView(db: Reader, repair: RepairRow, context: OfficeContext) {
  const [site, party] = [
    await db.site.findUniqueOrThrow({ where: { id: repair.siteId }, select: { id: true, code: true, name: true } }),
    await db.party.findUniqueOrThrow({ where: { id: repair.partyId }, select: { id: true, code: true, legalName: true } }),
  ]
  const texts = await db.repairOrder.findUniqueOrThrow({ where: { id: repair.id }, select: { channel: true, workWanted: true } })
  const style = await styleOf(db, repair.styleId)
  const colourway = repair.colourwayId ? await db.colourway.findUnique({ where: { id: repair.colourwayId }, select: { id: true, code: true, name: true } }) : null
  // FR-1: our garment's facts and the serial's other repairs only of customers the reader reaches (never another one's problem).
  const actor = actorOf(context)
  const seen = garmentFor({ actor, permission: SALES_REPAIRS_VIEW }, await garmentOf(db, repair.serial))
  const garment = seen.garment
  const line = repair.returnLineId
    ? await db.returnLine.findUnique({ where: { id: repair.returnLineId }, select: { id: true, seq: true, returnId: true, rma: { select: { number: true } } } })
    : null
  const complaint = repair.complaintId ? await db.complaint.findUnique({ where: { id: repair.complaintId }, select: { id: true, number: true, status: true } }) : null
  const workOrder = await workOrderOf(db, repair)
  const events = await db.repairStageEvent.findMany({ where: { repairId: repair.id }, select: { id: true, fromStage: true, stage: true, at: true, note: true, createdById: true }, orderBy: [{ repairVersion: 'asc' }, { at: 'asc' }] })
  const ddts = await db.ddt.findMany({
    where: { sourceType: 'RepairOrder', sourceId: repair.id },
    select: { id: true, number: true, documentDate: true, reason: true, startAt: true, cancellations: { select: { id: true }, take: 1 } },
    orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
  })
  const live = ddts.find((ddt) => ddt.cancellations.length === 0) ?? null
  const note = repair.stage === 'SHIPPED' ? await noteOfSending(db, actor, repair) : null
  const reworkRound = reworkRoundOf(repair.stage as RepairStage, events.map((event) => ({ from: event.fromStage as RepairStage | null, to: event.stage as RepairStage })))
  const history = repair.serial ? await historyOf(db, actor, repair.serial, repair.id) : []
  const ncrs = can(actorOf(context), QUALITY_NCR_VIEW, { companyId: repair.companyId }) ? await linkedNcrs(db, repair.id) : []
  const safety = safetyFactsOf(repair)
  const checklist = repair.safetyChecklist as unknown as SafetyChecklist | null
  return {
    id: repair.id,
    number: repair.number,
    /** What the customer reads and writes on the paper of the garment: "#3". */
    customerNumber: await repairRefOf(db, repair),
    companyId: repair.companyId,
    site,
    party,
    kind: repair.kind,
    stage: repair.stage,
    status: statusWords({ stage: repair.stage as RepairStage, ...safety }),
    problem: repair.problem,
    garment: {
      serial: repair.serial,
      style: style ? { id: style.id, code: style.code, name: style.name, ppeCategory: categorySaid(style) } : null,
      colourway,
      size: repair.size,
      /** Our garment with this serial: where and when it was made, and whether it was made for this customer. */
      found: garment ? { madeOn: garment.madeOn, workOrderNumber: garment.workOrderNumber, batchNumber: garment.batchNumber, forThisCustomer: garment.partyId === null || garment.partyId === repair.partyId } : null,
      /** FR-1: why our garment with this serial shows nothing to the reader (its words name nobody). */
      hidden: seen.hidden,
    },
    source: {
      returnLine: line ? { id: line.id, seq: line.seq, returnId: line.returnId, returnNumber: line.rma.number } : null,
      complaint,
    },
    receivedAt: iso(repair.receivedAt),
    inboundDdt: repair.inboundDdtNumber ? { number: repair.inboundDdtNumber, date: dayOrNull(repair.inboundDdtDate) } : null,
    workOrder: workOrder.any,
    /** B-W2b-16: the work orders of earlier rounds (a rework after a failed check gets its own), oldest first. */
    earlierWorkOrders: await earlierWorkOrdersOf(db, repair),
    /** B-W2b-16: back into repair after it was repaired: a new work order may follow a done one. */
    reworkRound,
    /** The floor finished every piece of its work order, and nobody completed it. */
    workFinished: repair.stage === 'IN_REPAIR' && workOrder.any?.status === 'IN_PROGRESS' ? (await wipForWorkOrders(db, [{ id: workOrder.any.id, siteId: repair.siteId }])).get(workOrder.any.id)?.allFinished === true : false,
    /** Back in repair, and its work order is still the one of the work before (factory-domain sales/repairs/turn). */
    reworkWaits: reworkWaitsFor(reworkRound, repair.workOrderId ? ((await db.workOrder.findUnique({ where: { id: repair.workOrderId }, select: { createdAt: true } }))?.createdAt ?? null) : null, events.at(-1)?.at ?? null),
    repairedAt: iso(repair.repairedAt),
    safety: {
      required: repair.safetyCheckRequired,
      state: safetyStateOf(safety),
      result: repair.safetyCheckResult,
      checklist,
      failures: checklist ? safetyFailures(checklist) : [],
      checkedAt: iso(repair.safetyCheckedAt),
      checkedById: repair.safetyCheckedById,
    },
    shippedAt: iso(repair.shippedAt),
    cancelledAt: iso(repair.cancelledAt),
    cancelReason: repair.cancelReason,
    ownerId: repair.ownerId,
    internalNote: repair.internalNote,
    customerReads: { ...(await ownWordsOf(db, { ...repair, ...texts })), asSent: texts.channel !== 'OFFICE' },
    fitting: await fittingOfRepair(db, context, repair),
    /** How many people of the customer hear that the garment goes back (portal and e-mail); null: it went, or ended. */
    hearsOfIt: repair.stage === 'SHIPPED' || repair.stage === 'CANCELLED' ? null : await peopleWhoHear(db, context, repair),
    /** A garment that was sent back: what taking it back does with its transport document; null: not sent, or it has none. */
    backNote: note ? { number: note.number, annulled: note.annulled } : null,
    createdAt: toUtcIso(repair.createdAt),
    createdById: repair.createdById,
    version: repair.version,
    stages: events.map((event) => ({ id: event.id, from: event.fromStage, to: event.stage, at: toUtcIso(event.at), note: event.note, byId: event.createdById })),
    steps: stepsOf(repair.stage as RepairStage, events.map((event) => ({ stage: event.stage as RepairStage, at: event.at }))),
    ddts: ddts.map((ddt) => ({ id: ddt.id, number: ddt.number, documentDate: dayOf(ddt.documentDate), reason: ddt.reason, startAt: toUtcIso(ddt.startAt), live: ddt.cancellations.length === 0 })),
    history: history.map((row) => ({ id: row.id, number: row.number, kind: row.kind, stage: row.stage, problem: row.problem, createdAt: toUtcIso(row.createdAt) })),
    ncrs,
    actions: repairActions({ number: repair.number, stage: repair.stage as RepairStage, workOrder: workOrder.live, liveDdt: live ? { number: live.number } : null, reworkRound, ...safety }),
    people: await peopleOf(db, [repair.ownerId, repair.createdById, repair.safetyCheckedById, ...events.map((event) => event.createdById)]),
  }
}

export type RepairView = Awaited<ReturnType<typeof repairView>>

/**
 * FR-1: the other repairs of a serial the reader may see (each one's own company, site and customer, and its style's brand),
 * newest first; another customer's repair is left out, its number and problem with it.
 */
export async function historyOf(db: Reader, actor: Actor, serial: string, exceptId: string | null) {
  const rows = await db.repairOrder.findMany({
    where: { serial, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true, number: true, kind: true, stage: true, problem: true, createdAt: true, ...SEEN_REPAIR },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: REPAIR_LIMITS.history,
  })
  return rows.filter((row) => seesRepair(actor, row))
}

/** FR-1: what seesRepair reads of a repair. */
export const SEEN_REPAIR = { companyId: true, siteId: true, partyId: true, style: { select: { brandPartyId: true } } } as const satisfies Prisma.RepairOrderSelect

/** FR-1: the reader sees this repair (its own company, site and customer, and its style's brand when it has one). */
export const seesRepair = (actor: Actor, row: { readonly companyId: string; readonly siteId: string; readonly partyId: string; readonly style: { readonly brandPartyId: string | null } | null }): boolean =>
  can(actor, SALES_REPAIRS_VIEW, { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId }) && (!row.style?.brandPartyId || can(actor, SALES_REPAIRS_VIEW, { partyId: row.style.brandPartyId }))

/** The NCRs the repair is linked to or carries out (B-W2a-47: a repair as an NCR's follow-up). */
async function linkedNcrs(db: Reader, repairId: string): Promise<{ id: string; number: string; stage: string }[]> {
  const links = await db.ncrLink.findMany({ where: { recordType: REPAIR_RECORD, recordId: repairId }, select: { ncrId: true } })
  const followUps = await db.ncrDispositionLine.findMany({ where: { followUpType: REPAIR_RECORD, followUpId: repairId }, select: { ncrId: true } })
  const ids = [...new Set([...links, ...followUps].map((row) => row.ncrId))]
  if (ids.length === 0) return []
  return db.nonconformance.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, stage: true }, orderBy: { number: 'asc' } })
}
