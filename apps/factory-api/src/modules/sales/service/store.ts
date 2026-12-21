import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { buyerOfParty, coverStateOf, isFinal, SERVICE_CASE_RECORD, statusWords, summaryOf, warrantyCheckOf, type BuyerKind, type CaseStatus, type Cover, type WarrantyCheck } from '@nexus/factory-domain/sales/service/rules'
import { InvalidStateError } from '@nexus/factory-domain/core/errors'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { StaleVersionError, type CommandTools, type CommandTx } from '../../../core/command'
import { reachesCustomers, seesEveryCustomer, type Customers } from '../../quality/wall'

/**
 * The reads and the one row write of a service case (B-W2b-345): its row, our garment its serial names (style, colourway,
 * size, made on, its work order's batch, the shipment it left on and when it was delivered), the batch it names (the work
 * order and its deliveries to the customer), the rows the list and the record show, and the version bump every change
 * takes. Every read names its columns and runs one after another on the client it is given (a command's transaction or a
 * scoped client: row-level security decides what it finds). Office people by id, their names in `people`; no worker's
 * name; no amount anywhere.
 */

export type Reader = FactoryClient | CommandTx

export const CASE_COLUMNS = {
  id: true,
  companyId: true,
  number: true,
  kind: true,
  channel: true,
  partyId: true,
  contactId: true,
  serial: true,
  garmentSerial: true,
  batchNumber: true,
  garmentBatch: true,
  styleId: true,
  colourwayId: true,
  size: true,
  problem: true,
  customerWants: true,
  priority: true,
  status: true,
  deliveredOn: true,
  legalGuaranteeEndsOn: true,
  factoryGuaranteeEndsOn: true,
  cover: true,
  coverDecision: true,
  coverNote: true,
  coverDecidedAt: true,
  coverDecidedById: true,
  notifyCustomer: true,
  ownerId: true,
  resolvedAt: true,
  resolution: true,
  closedAt: true,
  closedById: true,
  closeReason: true,
  internalNote: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdById: true,
} as const satisfies Prisma.ServiceCaseSelect

export type CaseRow = Prisma.ServiceCaseGetPayload<{ select: typeof CASE_COLUMNS }>

export const dayOf = (value: Date): BusinessDate => value.toISOString().slice(0, 10)
export const dayOrNull = (value: Date | null): BusinessDate | null => (value ? dayOf(value) : null)
export const asDay = (value: BusinessDate): Date => new Date(`${value}T00:00:00.000Z`)
export const iso = (value: Date | null): string | null => (value ? toUtcIso(value) : null)

export async function readCase(db: Reader, caseId: string): Promise<CaseRow | null> {
  return db.serviceCase.findUnique({ where: { id: caseId }, select: CASE_COLUMNS })
}

/** command()'s record guard by hand: the case's row FOR UPDATE, not closed, at the version the caller read. */
export async function lockCase(tools: Pick<CommandTools, 'tx'>, caseId: string, expectedVersion: number | undefined, options: { readonly closedToo?: boolean } = {}): Promise<CaseRow> {
  const [locked] = await tools.tx.$queryRaw<{ version: number; status: CaseStatus; number: string }[]>`SELECT "version", "status"::text AS "status", "number" FROM "ServiceCase" WHERE "id" = ${caseId}::uuid FOR UPDATE`
  if (!locked) throw new NotFoundError('Service case not found.')
  if (!options.closedToo && isFinal(locked.status)) throw new InvalidStateError(`Case ${locked.number} is ${statusWords(locked.status)}: it changes no more (open a new case).`)
  if (expectedVersion !== undefined && locked.version !== expectedVersion) throw new StaleVersionError(SERVICE_CASE_RECORD, caseId, locked.version, expectedVersion)
  return (await readCase(tools.tx, caseId))!
}

/** Writes the case with its version moved on (every change of it, its links included). */
export async function touchCase(tools: Pick<CommandTools, 'tx' | 'now'>, row: Pick<CaseRow, 'id'>, data: Prisma.ServiceCaseUncheckedUpdateInput = {}): Promise<CaseRow> {
  return tools.tx.serviceCase.update({ where: { id: row.id }, data: { ...data, updatedAt: tools.now, version: { increment: 1 } }, select: CASE_COLUMNS })
}

export async function peopleOf(db: Reader, ids: readonly (string | null | undefined)[]): Promise<{ id: string; name: string }[]> {
  const wanted = [...new Set(ids.filter((id): id is string => typeof id === 'string'))]
  if (wanted.length === 0) return []
  return (await db.user.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true }, orderBy: { id: 'asc' } })).map((row) => ({ id: row.id, name: row.displayName }))
}

// ---- our garment and our batch ----------------------------------------------------------------------------------------

/** Only a shipment that left with the garment counts (a DRAFT or PACKED one may still change). */
const LEFT = new Set(['SHIPPED', 'DELIVERED', 'RETURNED'])

export interface Delivery {
  readonly shipmentId: string
  readonly number: string
  readonly partyId: string
  readonly companyId: string
  readonly salesOrderId: string
  /** The day it was delivered (from the carrier), else the day it left; `delivered` says which. */
  readonly day: BusinessDate | null
  readonly delivered: boolean
}

// B-OP-043 (order page N6): `salesOrderId` is the shipment's first order, fine as such: a garment's own order is its cell's
// line's (GarmentFacts.salesOrderId), and a delivery names only its customer and day.
const deliveryOf = (shipment: { id: string; number: string; partyId: string; companyId: string; salesOrderId: string; shippedAt: Date | null; deliveredAt: Date | null }): Delivery => ({
  shipmentId: shipment.id,
  number: shipment.number,
  partyId: shipment.partyId,
  companyId: shipment.companyId,
  salesOrderId: shipment.salesOrderId,
  day: shipment.deliveredAt ? businessDate(shipment.deliveredAt) : shipment.shippedAt ? businessDate(shipment.shippedAt) : null,
  delivered: shipment.deliveredAt !== null,
})

const SHIPMENT_FACTS = { id: true, number: true, partyId: true, companyId: true, salesOrderId: true, status: true, shippedAt: true, deliveredAt: true } as const

// ── FR-1 (fix round 2026-12-21, the brand wall for OUR OWN collection too; Owner rule 2026-11-16) ───────────────────────────
/**
 * Whom a garment of ours (or a batch) is of: the work order it was made in (its company and customer, none: a sample of no
 * customer or a work order mixed before the one-customer rule), the customer its cell was made for, the customer it left
 * for, and its style's brand (none: our own collection). Read with the garment; never sent.
 */
export interface GarmentOwners {
  readonly companyId: string
  readonly brandPartyId: string | null
  readonly workOrderPartyId: string | null
  readonly madeForPartyId: string | null
  readonly shippedTo: { readonly companyId: string; readonly partyId: string } | null
}

/** Why a serial or batch of ours shows nothing: one of its customers is not the person's, or its work order names none. */
export type GarmentHidden = 'OTHER_CUSTOMER' | 'EVERY_CUSTOMER'
export interface HiddenFacts {
  readonly serial: GarmentHidden | null
  readonly batch: GarmentHidden | null
}
export const NOTHING_HIDDEN: HiddenFacts = Object.freeze({ serial: null, batch: null })

/**
 * Who reads: an office person with the view permission of the record, or a customer's own portal person or link (only that
 * customer). Null: the tenant's own system (a public or portal door that sends no fact of ours back).
 */
export type Sight = OfficeSight | { readonly partyId: string }
export interface OfficeSight {
  readonly actor: Actor
  readonly permission: Permission
}

/** What a garment's work order read selects for its owners (with `companyId` the facts use). */
export const OWNER_WORK_ORDER = { companyId: true, partyId: true, style: { select: { brandPartyId: true } } } as const satisfies Prisma.WorkOrderSelect

type OwnerWorkOrder = { readonly companyId: string; readonly partyId: string | null; readonly style: { readonly brandPartyId: string | null } }

/** A batch's owners: its work order alone (a batch names no cell and no shipment). */
export const workOrderOwners = (order: OwnerWorkOrder): GarmentOwners => ({ companyId: order.companyId, brandPartyId: order.style.brandPartyId, workOrderPartyId: order.partyId, madeForPartyId: null, shippedTo: null })

/** A garment's owners from its serial row (any shipment line it lies on counts, also one not left yet: fail closed). */
export const ownersOf = (row: { readonly workOrderSize: { readonly partyId: string | null; readonly workOrder: OwnerWorkOrder }; readonly shipmentLine?: { readonly shipment: { readonly companyId: string; readonly partyId: string } } | null }): GarmentOwners => ({
  ...workOrderOwners(row.workOrderSize.workOrder),
  madeForPartyId: row.workOrderSize.partyId,
  shippedTo: row.shipmentLine ? { companyId: row.shipmentLine.shipment.companyId, partyId: row.shipmentLine.shipment.partyId } : null,
})

/** What a serial read selects for garmentOwnersOf (beside its own facts). */
export const SERIAL_OWNERS = {
  serial: true,
  workOrderSize: { select: { partyId: true, workOrder: { select: OWNER_WORK_ORDER } } },
  shipmentLine: { select: { shipment: { select: { companyId: true, partyId: true } } } },
} as const satisfies Prisma.GarmentSerialSelect

const one = (partyId: string | null): Customers => ({ parties: partyId ? [partyId] : [], unnamed: false })
const NO_ONE: Customers = { parties: [], unnamed: true }

/** The person reaches every customer it names (quality/wall reachesCustomers; a customer's own person: that customer only). */
function reaches(sight: Sight, companyId: string | null, customers: Customers): boolean {
  if ('partyId' in sight) return !customers.unnamed && customers.parties.every((partyId) => partyId === sight.partyId)
  return reachesCustomers(sight.actor, sight.permission, companyId ? { companyId } : {}, customers)
}

/** The Owner and the production unit: every grant of the permission reaches every customer (no row is read for them). */
const seesAll = (sight: Sight | null): boolean => !sight || (!('partyId' in sight) && seesEveryCustomer(sight.actor, sight.permission))

/**
 * The ONE rule (FR-1): the facts of a garment of ours — its work order, batch and the day it was made, the customer and order it
 * was made for, the shipment it left on and its day — go only to a person who reaches every customer the garment is of, decided
 * per fact: the work order as production's wall does (quality/wall reachesCustomers; a work order of no customer: people who
 * reach every customer only), the customer it was made for, the shipment's customer, the style's brand (PR-1d,
 * product/styles/store reachesStyleBrand). Null: every fact is the person's. People who reach every customer (the Owner, the
 * production unit) read no row for it.
 */
export function hiddenFor(sight: Sight | null, owners: GarmentOwners | null): GarmentHidden | null {
  if (!sight || !owners || seesAll(sight)) return null
  const named =
    reaches(sight, owners.companyId, one(owners.madeForPartyId)) &&
    reaches(sight, owners.companyId, one(owners.workOrderPartyId)) &&
    (!owners.shippedTo || reaches(sight, owners.shippedTo.companyId, one(owners.shippedTo.partyId))) &&
    reaches(sight, null, one(owners.brandPartyId))
  if (!named) return 'OTHER_CUSTOMER'
  return owners.workOrderPartyId === null && !reaches(sight, owners.companyId, NO_ONE) ? 'EVERY_CUSTOMER' : null
}

/** The style ids a garment plan names (typed or stored, the serial's, the batch's), once each (FR-1 review B1: the brand stop reads them all). */
export const namedStylesOf = (...ids: readonly (string | null | undefined)[]): string[] => [...new Set(ids.filter((id): id is string => typeof id === 'string' && id !== ''))]

/** A garment as the person may see it: all of its facts, or none (a part would read untrue: "not shipped"). */
export function garmentFor<G extends { readonly owners: GarmentOwners }>(sight: Sight | null, garment: G | null): { garment: G | null; hidden: GarmentHidden | null } {
  const hidden = garment ? hiddenFor(sight, garment.owners) : null
  return { garment: hidden ? null : garment, hidden }
}

/** A batch as the person may see it: none when its work order is not theirs; else only the deliveries to customers they reach. */
export function batchFor(sight: Sight | null, batch: BatchFacts | null): { batch: BatchFacts | null; hidden: GarmentHidden | null } {
  const hidden = batch ? hiddenFor(sight, batch.owners) : null
  if (!batch || hidden) return { batch: null, hidden }
  if (!sight || seesAll(sight)) return { batch, hidden: null }
  return { batch: { ...batch, deliveries: batch.deliveries.filter((delivery) => reaches(sight, delivery.companyId, one(delivery.partyId))) }, hidden: null }
}

/**
 * The words a person reads when a serial or batch of ours shows nothing: they name nobody and no number but the serial on the
 * record or typed (`label`, e.g. "Serial S-1"; a batch: "This batch", as it may be one our records filled in).
 */
export function hiddenWords(hidden: GarmentHidden, label: string): string {
  return hidden === 'OTHER_CUSTOMER'
    ? `${label} is ours but was made for another customer: its facts are not shown. Check the label.`
    : `${label} is ours, but its work order is shown only to people who work for every customer: its facts are not shown. Check the label.`
}

/**
 * Stored links (a case's or a report's garmentSerial, garmentBatch and the batch filled from them) as the person may see them:
 * the serials and batches of ours among `rows` that the person does not reach, read once per page. People who reach every
 * customer read nothing.
 */
export async function hiddenLinksOf(db: Reader, sight: Sight | null, rows: readonly { readonly serial?: string | null; readonly garmentSerial?: string | null; readonly batchNumber?: string | null; readonly garmentBatch?: string | null }[]): Promise<{ serials: ReadonlySet<string>; batches: ReadonlySet<string> }> {
  const serials = new Set<string>()
  const batches = new Set<string>()
  if (seesAll(sight) || rows.length === 0) return { serials, batches }
  const wantedSerials = [...new Set(rows.flatMap((row) => [row.garmentSerial, row.serial]).filter((value): value is string => typeof value === 'string' && value !== ''))]
  const wantedBatches = [...new Set(rows.flatMap((row) => [row.garmentBatch, row.batchNumber]).filter((value): value is string => typeof value === 'string' && value !== ''))]
  if (wantedSerials.length > 0) {
    const found = await db.garmentSerial.findMany({ where: { serial: { in: wantedSerials } }, select: { ...SERIAL_OWNERS, workOrderSize: { select: { partyId: true, workOrder: { select: { ...OWNER_WORK_ORDER, batchNumber: true } } } } } })
    for (const row of found) {
      if (!hiddenFor(sight, ownersOf(row))) continue
      serials.add(row.serial)
      if (row.workOrderSize.workOrder.batchNumber) batches.add(row.workOrderSize.workOrder.batchNumber)
    }
  }
  if (wantedBatches.length > 0) {
    for (const order of await db.workOrder.findMany({ where: { batchNumber: { in: wantedBatches } }, select: { ...OWNER_WORK_ORDER, batchNumber: true } })) {
      if (order.batchNumber && hiddenFor(sight, workOrderOwners(order))) batches.add(order.batchNumber)
    }
  }
  return { serials, batches }
}

/** A stored row's links with what the person may not see left out (the serial as typed stays: it is the row's own words). */
export function wallLinks<R extends { readonly garmentSerial: string | null; readonly batchNumber: string | null; readonly garmentBatch: string | null }>(row: R, hidden: { serials: ReadonlySet<string>; batches: ReadonlySet<string> }): Pick<R, 'garmentSerial' | 'batchNumber' | 'garmentBatch'> {
  return {
    garmentSerial: row.garmentSerial && hidden.serials.has(row.garmentSerial) ? null : row.garmentSerial,
    batchNumber: row.batchNumber && hidden.batches.has(row.batchNumber) ? null : row.batchNumber,
    garmentBatch: row.garmentBatch && hidden.batches.has(row.garmentBatch) ? null : row.garmentBatch,
  }
}
// ── end FR-1 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Our garment with this serial (as read from its label): its style, colourway, size, batch, customer, the shipment it left on. */
export interface GarmentFacts {
  readonly serial: string
  readonly companyId: string
  readonly styleId: string
  readonly colourwayId: string
  readonly size: string
  /** The customer its order line is for (null: made for stock or a sample). */
  readonly partyId: string | null
  readonly salesOrderLineId: string | null
  readonly salesOrderId: string | null
  readonly madeOn: BusinessDate
  readonly workOrderId: string
  readonly workOrderNumber: string
  readonly batchNumber: string | null
  readonly shipment: (Delivery & { readonly salesOrderLineId: string; readonly size: string }) | null
  /** FR-1: whom the garment is of (never sent: garmentFor reads it). */
  readonly owners: GarmentOwners
}

export async function garmentOf(db: Reader, serial: string | null | undefined): Promise<GarmentFacts | null> {
  const wanted = (serial ?? '').trim()
  if (wanted === '') return null
  const row = await db.garmentSerial.findFirst({
    where: { serial: wanted },
    select: {
      serial: true,
      createdAt: true,
      workOrderSize: { select: { styleId: true, colourwayId: true, size: true, partyId: true, salesOrderLineId: true, salesOrderLine: { select: { orderId: true } }, workOrder: { select: { id: true, number: true, batchNumber: true, ...OWNER_WORK_ORDER } } } },
      shipmentLine: { select: { salesOrderLineId: true, size: true, shipment: { select: SHIPMENT_FACTS } } },
    },
  })
  if (!row) return null
  const cell = row.workOrderSize
  const line = row.shipmentLine
  const shipment = line && LEFT.has(line.shipment.status) ? { ...deliveryOf(line.shipment), salesOrderLineId: line.salesOrderLineId, size: line.size } : null
  return {
    serial: row.serial,
    companyId: cell.workOrder.companyId,
    styleId: cell.styleId,
    colourwayId: cell.colourwayId,
    size: cell.size,
    partyId: cell.partyId,
    salesOrderLineId: cell.salesOrderLineId,
    salesOrderId: cell.salesOrderLine?.orderId ?? null,
    madeOn: businessDate(row.createdAt),
    workOrderId: cell.workOrder.id,
    workOrderNumber: cell.workOrder.number,
    batchNumber: cell.workOrder.batchNumber,
    shipment,
    owners: ownersOf(row),
  }
}

/** Our batch with this number (the work order that made it) and its deliveries (to the customer, when one is named). */
export interface BatchFacts {
  readonly batchNumber: string
  readonly companyId: string
  readonly styleId: string
  readonly workOrderId: string
  readonly workOrderNumber: string
  readonly deliveries: readonly Delivery[]
  /** FR-1: whom the batch is of: its work order (never sent: batchFor reads it). */
  readonly owners: GarmentOwners
}

export async function batchOf(db: Reader, batchNumber: string | null | undefined, partyId: string | null): Promise<BatchFacts | null> {
  const wanted = (batchNumber ?? '').trim()
  if (wanted === '') return null
  const order = await db.workOrder.findFirst({ where: { batchNumber: wanted }, select: { id: true, number: true, styleId: true, batchNumber: true, ...OWNER_WORK_ORDER } })
  if (!order) return null
  const lines = await db.shipmentLine.findMany({
    where: { workOrderId: order.id, ...(partyId ? { partyId } : {}), shipment: { status: { in: [...LEFT] as ('SHIPPED' | 'DELIVERED' | 'RETURNED')[] } } },
    select: { shipment: { select: SHIPMENT_FACTS } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 200,
  })
  const seen = new Map<string, Delivery>()
  for (const line of lines) if (!seen.has(line.shipment.id)) seen.set(line.shipment.id, deliveryOf(line.shipment))
  return { batchNumber: wanted, companyId: order.companyId, styleId: order.styleId, workOrderId: order.id, workOrderNumber: order.number, deliveries: [...seen.values()], owners: workOrderOwners(order) }
}

/** The delivery day the facts give: the serial's shipment, else the batch's only delivery day (several: the office types it). */
export function deliveredOnOf(garment: GarmentFacts | null, batch: BatchFacts | null): { day: BusinessDate | null; delivered: boolean; from: 'SERIAL' | 'BATCH' | null; days: BusinessDate[] } {
  if (garment?.shipment?.day) return { day: garment.shipment.day, delivered: garment.shipment.delivered, from: 'SERIAL', days: [garment.shipment.day] }
  const days = [...new Set((batch?.deliveries ?? []).map((delivery) => delivery.day).filter((day): day is BusinessDate => day !== null))].sort()
  if (days.length === 1) return { day: days[0]!, delivered: batch!.deliveries.every((delivery) => delivery.delivered), from: 'BATCH', days }
  return { day: null, delivered: false, from: null, days }
}

export async function partyOf(db: Reader, partyId: string | null): Promise<{ id: string; code: string; legalName: string; kind: string; language: string; companyId: string | null; roles: string[]; status: string } | null> {
  if (!partyId) return null
  return db.party.findUnique({ where: { id: partyId }, select: { id: true, code: true, legalName: true, kind: true, language: true, companyId: true, roles: true, status: true } })
}

/**
 * What the screens show of our garment and batch (no amount; the customer by id). FR-1: only what garmentFor and batchFor let
 * through; `hidden` says why a serial or batch of ours shows nothing (the screens' words name nobody).
 */
export function garmentSummary(plan: { readonly garment: GarmentFacts | null; readonly batch: BatchFacts | null; readonly hidden?: HiddenFacts | undefined }) {
  const g = plan.garment
  const b = plan.batch
  return {
    hidden: plan.hidden ?? NOTHING_HIDDEN,
    serial: g
      ? {
          serial: g.serial,
          madeOn: g.madeOn,
          workOrderNumber: g.workOrderNumber,
          batchNumber: g.batchNumber,
          madeForPartyId: g.partyId,
          salesOrderId: g.salesOrderId,
          shipment: g.shipment ? { id: g.shipment.shipmentId, number: g.shipment.number, partyId: g.shipment.partyId, day: g.shipment.day, delivered: g.shipment.delivered } : null,
        }
      : null,
    batch: b ? { batchNumber: b.batchNumber, workOrderNumber: b.workOrderNumber, deliveries: b.deliveries.map((delivery) => ({ id: delivery.shipmentId, number: delivery.number, partyId: delivery.partyId, day: delivery.day, delivered: delivery.delivered })) } : null,
  }
}

// ---- the rows the list and the record show ----------------------------------------------------------------------------

const unique = <T>(values: readonly (T | null | undefined)[]): T[] => [...new Set(values.filter((value): value is T => value !== null && value !== undefined))]
const byId = <T extends { id: string }>(list: readonly T[]) => new Map(list.map((row) => [row.id, row]))

/** What every row of a page names, read once per page (FR-1: and the garment links the reader may not see). */
export async function rowFacts(db: Reader, rows: readonly CaseRow[], sight: Sight | null) {
  const partyIds = unique(rows.map((row) => row.partyId))
  const parties = partyIds.length ? await db.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, code: true, legalName: true, kind: true } }) : []
  const styleIds = unique(rows.map((row) => row.styleId))
  const styles = styleIds.length ? await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, code: true, name: true } }) : []
  const ids = rows.map((row) => row.id)
  const counts = ids.length ? await db.serviceCaseLink.groupBy({ by: ['caseId'], where: { caseId: { in: ids } }, _count: { _all: true } }) : []
  return { partyOf: byId(parties), styleOf: byId(styles), linksOf: new Map(counts.map((entry) => [entry.caseId, entry._count._all])), hidden: await hiddenLinksOf(db, sight, rows) }
}

export type RowFacts = Awaited<ReturnType<typeof rowFacts>>

/** The warranty check of a row as it stands (its days; the buyer from its customer). */
export function checkOfRow(row: Pick<CaseRow, 'deliveredOn' | 'legalGuaranteeEndsOn' | 'factoryGuaranteeEndsOn'>, buyer: BuyerKind, today: BusinessDate): WarrantyCheck {
  return warrantyCheckOf({ today, buyer, deliveredOn: dayOrNull(row.deliveredOn), legalGuaranteeEndsOn: dayOrNull(row.legalGuaranteeEndsOn), factoryGuaranteeEndsOn: dayOrNull(row.factoryGuaranteeEndsOn) })
}

/** One list row (contract caseRow). */
export function rowView(row: CaseRow, facts: RowFacts, today: BusinessDate) {
  const party = row.partyId ? facts.partyOf.get(row.partyId) : undefined
  const style = row.styleId ? facts.styleOf.get(row.styleId) : undefined
  const check = checkOfRow(row, buyerOfParty(party ?? null), today)
  const links = wallLinks(row, facts.hidden) // FR-1
  return {
    id: row.id,
    number: row.number,
    companyId: row.companyId,
    kind: row.kind,
    channel: row.channel,
    status: row.status,
    priority: row.priority,
    party: party ? { id: party.id, code: party.code, legalName: party.legalName } : null,
    serial: row.serial,
    garmentSerial: links.garmentSerial,
    batchNumber: links.batchNumber,
    garmentBatch: links.garmentBatch,
    style: style ? { id: style.id, code: style.code, name: style.name } : null,
    size: row.size,
    customerWants: row.customerWants,
    /** The Cover column: the decided cover, else what the check points to. */
    cover: { state: coverStateOf(row.cover as Cover | null, check), decided: row.coverDecision !== null, decision: row.coverDecision },
    openedAt: toUtcIso(row.createdAt),
    ownerId: row.ownerId,
    notifyCustomer: row.notifyCustomer,
    links: facts.linksOf.get(row.id) ?? 0,
    summary: summaryOf(row.problem),
    version: row.version,
  }
}

export type CaseRowView = ReturnType<typeof rowView>
