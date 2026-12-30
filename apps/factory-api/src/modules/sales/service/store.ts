import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { inWords, NotFoundError } from '@nexus/factory-domain/core/errors'
import { BUSINESS_TIME_ZONE, businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { buyerOfParty, coverStateOf, isFinal, SERVICE_CASE_RECORD, statusWords, summaryOf, warrantyCheckOf, type BuyerKind, type CaseStatus, type Cover, type WarrantyCheck } from '@nexus/factory-domain/sales/service/rules'
import { InvalidStateError } from '@nexus/factory-domain/core/errors'
import { grantsFor, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { StaleVersionError, type CommandTools, type CommandTx } from '../../../core/command'
import { reachesCustomers, seesEveryCustomer, type Customers } from '../../quality/wall'
import { companyZones } from '../../../core/zones'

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
  if (!options.closedToo && isFinal(locked.status)) throw new InvalidStateError(`Case ${locked.number} is ${statusWords(locked.status)}: it changes no more (open a new case).`, `Il caso ${locked.number} è chiuso e non cambia più: apri un caso nuovo.`)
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
type ZoneOf = Awaited<ReturnType<typeof companyZones>>

const deliveryOf = (shipment: { id: string; number: string; partyId: string; companyId: string; salesOrderId: string; shippedAt: Date | null; deliveredAt: Date | null }, /** The clock of the company it left from. */ zoneOf: ZoneOf): Delivery => ({
  shipmentId: shipment.id,
  number: shipment.number,
  partyId: shipment.partyId,
  companyId: shipment.companyId,
  salesOrderId: shipment.salesOrderId,
  day: shipment.deliveredAt ? businessDate(shipment.deliveredAt, zoneOf(shipment.companyId)) : shipment.shippedAt ? businessDate(shipment.shippedAt, zoneOf(shipment.companyId)) : null,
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
  /** `left`: the shipment has left (shipped, delivered or returned): FR-1e (review N-E2) opens a stock garment to its customer only then. */
  readonly shippedTo: { readonly companyId: string; readonly partyId: string; readonly left: boolean } | null
}

/** Why a serial or batch of ours shows nothing: one of its customers is not the person's, or its work order names none. */
export type GarmentHidden = 'OTHER_CUSTOMER' | 'EVERY_CUSTOMER'
export interface HiddenFacts {
  readonly serial: GarmentHidden | null
  readonly batch: GarmentHidden | null
}
export const NOTHING_HIDDEN: HiddenFacts = Object.freeze({ serial: null, batch: null })

/**
 * Who reads: an office person with the view permission of the record, a customer's own portal person or link (only that
 * customer), or the tenant's own system (SYSTEM_SIGHT: a public door that sends no fact of ours back). FR-1e (review N5): the
 * system is named, never a null that a caller could pass by mistake.
 */
export type Sight = OfficeSight | PartySight | SystemSight
export interface PartySight {
  readonly partyId: string
}
export interface SystemSight {
  readonly system: true
}
/** The tenant's own system: it sees every fact (it answers no person; the outside doors send only a report's number back). */
export const SYSTEM_SIGHT: SystemSight = Object.freeze({ system: true })
export interface OfficeSight {
  readonly actor: Actor
  readonly permission: Permission
}

/** What a garment's work order read selects for its owners (with `companyId` the facts use). */
export const OWNER_WORK_ORDER = { companyId: true, partyId: true, style: { select: { brandPartyId: true } } } as const satisfies Prisma.WorkOrderSelect

type OwnerWorkOrder = { readonly companyId: string; readonly partyId: string | null; readonly style: { readonly brandPartyId: string | null } }

/** A batch's owners: its work order alone (a batch names no cell and no shipment). */
export const workOrderOwners = (order: OwnerWorkOrder): GarmentOwners => ({ companyId: order.companyId, brandPartyId: order.style.brandPartyId, workOrderPartyId: order.partyId, madeForPartyId: null, shippedTo: null })

/**
 * A garment's owners from its serial row (any shipment line it lies on counts, also one not left yet: fail closed). A row read
 * without the shipment's status counts as not left (FR-1e: no stock garment opens through it).
 */
export const ownersOf = (row: { readonly workOrderSize: { readonly partyId: string | null; readonly workOrder: OwnerWorkOrder }; readonly shipmentLine?: { readonly shipment: { readonly companyId: string; readonly partyId: string; readonly status?: string } } | null }): GarmentOwners => ({
  ...workOrderOwners(row.workOrderSize.workOrder),
  madeForPartyId: row.workOrderSize.partyId,
  shippedTo: row.shipmentLine ? { companyId: row.shipmentLine.shipment.companyId, partyId: row.shipmentLine.shipment.partyId, left: LEFT.has(row.shipmentLine.shipment.status ?? '') } : null,
})

/** What a serial read selects for garmentOwnersOf (beside its own facts). */
export const SERIAL_OWNERS = {
  serial: true,
  workOrderSize: { select: { partyId: true, workOrder: { select: OWNER_WORK_ORDER } } },
  shipmentLine: { select: { shipment: { select: { companyId: true, partyId: true, status: true } } } },
} as const satisfies Prisma.GarmentSerialSelect

const one = (partyId: string | null): Customers => ({ parties: partyId ? [partyId] : [], unnamed: false })
const NO_ONE: Customers = { parties: [], unnamed: true }

/** The person reaches every customer it names (quality/wall reachesCustomers; a customer's own person: that customer only). */
function reaches(sight: OfficeSight | PartySight, companyId: string | null, customers: Customers): boolean {
  if ('partyId' in sight) return !customers.unnamed && customers.parties.every((partyId) => partyId === sight.partyId)
  return reachesCustomers(sight.actor, sight.permission, companyId ? { companyId } : {}, customers)
}

/**
 * The system, the Owner and the production unit: every grant of the permission reaches every customer, one of them at every company
 * (no row is read for them). FR-1k (review N-I2): every customer at some companies only is read row by row (hiddenFor decides per
 * company): a number of another company's garment, typed on a record of theirs, stays hidden.
 */
const seesAll = (sight: Sight): boolean =>
  'system' in sight || (!('partyId' in sight) && seesEveryCustomer(sight.actor, sight.permission) && grantsFor(sight.actor, sight.permission).some((grant) => grant.companies === 'all'))

/**
 * The ONE rule (FR-1): the facts of a garment of ours — its work order, batch and the day it was made, the customer and order it
 * was made for, the shipment it left on and its day — go only to a person who reaches every customer the garment is of, decided
 * per fact: the work order as production's wall does (quality/wall reachesCustomers; a work order of no customer: people who
 * reach every customer only), the customer it was made for, the shipment's customer, the style's brand (PR-1d,
 * product/styles/store reachesStyleBrand). Null: every fact is the person's. People who reach every customer (the Owner, the
 * production unit) read no row for it.
 */
export function hiddenFor(sight: Sight, owners: GarmentOwners | null): GarmentHidden | null {
  if (!owners || 'system' in sight || seesAll(sight)) return null
  const named =
    reaches(sight, owners.companyId, one(owners.madeForPartyId)) &&
    reaches(sight, owners.companyId, one(owners.workOrderPartyId)) &&
    (!owners.shippedTo || reaches(sight, owners.shippedTo.companyId, one(owners.shippedTo.partyId))) &&
    reaches(sight, null, one(owners.brandPartyId))
  if (!named) return 'OTHER_CUSTOMER'
  return owners.workOrderPartyId === null && !reaches(sight, owners.companyId, NO_ONE) && !leftForThem(owners) ? 'EVERY_CUSTOMER' : null
}

/**
 * FR-1e (review N-E2): a garment of a stock work order (no customer) that has left for the person's customer is that customer's
 * (hiddenFor has checked it: the shipment's customer and company reached, and the customer it was made for, if any, too: never
 * one made for someone else). Its batch and work order stay every customer's (garmentFor leaves both out; batchFor hides the batch).
 */
const leftForThem = (owners: GarmentOwners): boolean => owners.workOrderPartyId === null && owners.shippedTo !== null && owners.shippedTo.left

/** The garment is seen only as its customer's stock garment (N-E2): the person does not reach its work order's every customer. */
const seenAsStock = (sight: Sight, owners: GarmentOwners): boolean => !('system' in sight) && !seesAll(sight) && leftForThem(owners) && !reaches(sight, owners.companyId, NO_ONE)

/** The style ids a garment plan names (typed or stored, the serial's, the batch's), once each (FR-1 review B1: the brand stop reads them all). */
export const namedStylesOf = (...ids: readonly (string | null | undefined)[]): string[] => [...new Set(ids.filter((id): id is string => typeof id === 'string' && id !== ''))]

/** What garmentFor reads and strips of a garment (the service, repair and complaint reads each have one). */
interface WalledGarment {
  readonly owners: GarmentOwners
  readonly batchNumber: string | null
  readonly workOrderNumber: string | null
  readonly workOrderId?: string | null
}

/**
 * A garment as the person may see it: all of its facts, or none (a part would read untrue: "not shipped"). FR-1e (review N-E2): a
 * stock garment its customer's person sees comes without its batch (the stock work order's, every customer's): nothing is filled
 * or linked from it. FR-1h (review S-R1): and without its work order, number and id (a work order of no customer may be one mixed
 * before the one-customer rule, whose other cells are other customers'): the screens show none, the plans carry none.
 */
export function garmentFor<G extends WalledGarment>(sight: Sight, garment: G | null): { garment: G | null; hidden: GarmentHidden | null } {
  const hidden = garment ? hiddenFor(sight, garment.owners) : null
  if (!garment || hidden) return { garment: null, hidden }
  return { garment: seenAsStock(sight, garment.owners) ? asStockGarment(garment) : garment, hidden }
}

/** FR-1h (review S-R1): a stock garment as its customer's person sees it: no batch, no work order (an id only where the read has one). */
const asStockGarment = <G extends WalledGarment>(garment: G): G => ({ ...garment, batchNumber: null, workOrderNumber: null, ...('workOrderId' in garment ? { workOrderId: null } : {}) })

/** A batch as the person may see it: none when its work order is not theirs; else only the deliveries to customers they reach. */
export function batchFor(sight: Sight, batch: BatchFacts | null): { batch: BatchFacts | null; hidden: GarmentHidden | null } {
  const hidden = batch ? hiddenFor(sight, batch.owners) : null
  if (!batch || hidden) return { batch: null, hidden }
  if ('system' in sight || seesAll(sight)) return { batch, hidden: null }
  return { batch: { ...batch, deliveries: batch.deliveries.filter((delivery) => reaches(sight, delivery.companyId, one(delivery.partyId))) }, hidden: null }
}

/**
 * The words a person reads when a serial or batch of ours shows nothing: they name nobody and no number but the serial on the
 * record or typed (`label`, e.g. "Serial S-1"; a batch: "This batch", as it may be one our records filled in). FR-1e (review
 * N1/N2, as R2's): neutral — the cause may be another customer, the style's brand or a company of the group; they do not say which.
 */
export function hiddenSaid(hidden: GarmentHidden, label: { readonly en: string; readonly it: string }): { readonly en: string; readonly it: string } {
  return hidden === 'OTHER_CUSTOMER'
    ? { en: `${label.en} is ours, but its facts are not shown to you. Check the label.`, it: `${label.it} è nostro, ma i suoi dati non ti sono mostrati. Controlla l’etichetta.` }
    : {
        en: `${label.en} is ours, but its work order is shown only to people who work for every customer: its facts are not shown. Check the label.`,
        it: `${label.it} è nostro, ma il suo ordine di lavoro lo vede solo chi lavora per tutti i clienti: i dati non sono mostrati. Controlla l’etichetta.`,
      }
}
/** "Serial S-1", as a label of `hiddenSaid`. */
export const serialLabel = (serial: string): { readonly en: string; readonly it: string } => ({ en: `Serial ${serial}`, it: `Il capo ${serial}` })
export const THIS_BATCH = Object.freeze({ en: 'This batch', it: 'Questo lotto' })
export const hiddenWords = (hidden: GarmentHidden, label: string): string => hiddenSaid(hidden, { en: label, it: label }).en
const issueOf = (path: string, said: { readonly en: string; readonly it: string }) => ({ path, ...inWords(said.en, said.it) })
export const hiddenIssue = (path: string, hidden: GarmentHidden, label: { readonly en: string; readonly it: string }) => issueOf(path, hiddenSaid(hidden, label))

/**
 * FR-1h (review S-R2): a serial whose batch is not the one named, when its own batch is not shown to the person (or the batch
 * named is not): the words name neither batch.
 */
export const NOT_ITS_BATCH = Object.freeze({ en: 'This serial is not of the batch named: check the serial or the batch.', it: 'Questo capo non è del lotto indicato: controlla il capo o il lotto.' })

/** The serials and batches of ours a page of rows names (the serial as typed too: it may be ours). */
export interface LinkRow {
  readonly serial?: string | null | undefined
  readonly garmentSerial?: string | null | undefined
  readonly batchNumber?: string | null | undefined
  readonly garmentBatch?: string | null | undefined
}
/** The serials and batches of ours a person may not see (hiddenLinksOf), or that a search entry may not carry (entryWallOf). */
export interface HiddenLinks {
  readonly serials: ReadonlySet<string>
  readonly batches: ReadonlySet<string>
  /**
   * FR-1h (review N-R2): the serials the person sees only as their customer's stock garment (N-E2), each with the days of its own
   * shipment (the day it left, the day it was delivered): a stored delivery day of another day may be its batch's (linkHidden).
   */
  readonly stockDays?: ReadonlyMap<string, ReadonlySet<BusinessDate>>
}

const valuesOf = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.filter((value): value is string => typeof value === 'string' && value !== ''))]

/**
 * FR-1h (review N-R2): the days of the shipment a garment left on (none while it has not left). At its company; and in Italy too: a day stored before a
 * company had its own clock is still this garment's own.
 */
function ownDaysOf(shipment: { readonly companyId: string; readonly status: string; readonly shippedAt: Date | null; readonly deliveredAt: Date | null } | null | undefined, zoneOf: ZoneOf): ReadonlySet<BusinessDate> {
  if (!shipment || !LEFT.has(shipment.status)) return new Set()
  return new Set([shipment.shippedAt, shipment.deliveredAt].filter((at): at is Date => at instanceof Date).flatMap((at) => [businessDate(at, zoneOf(shipment.companyId)), businessDate(at, BUSINESS_TIME_ZONE)]))
}

/** FR-1e: whom each serial and batch of ours that the rows name is of, read once (two reads for any page). */
async function linkOwnersOf(db: Reader, rows: readonly LinkRow[]) {
  const serials = new Map<string, { readonly owners: GarmentOwners; readonly batchNumber: string | null; readonly ownDays: ReadonlySet<BusinessDate> }>()
  const batches = new Map<string, GarmentOwners>()
  const wantedSerials = valuesOf(rows.flatMap((row) => [row.garmentSerial, row.serial]))
  const wantedBatches = valuesOf(rows.flatMap((row) => [row.garmentBatch, row.batchNumber]))
  if (wantedSerials.length > 0) {
    const zoneOf = await companyZones(db)
    const found = await db.garmentSerial.findMany({
      where: { serial: { in: wantedSerials } },
      select: {
        ...SERIAL_OWNERS,
        workOrderSize: { select: { partyId: true, workOrder: { select: { ...OWNER_WORK_ORDER, batchNumber: true } } } },
        shipmentLine: { select: { shipment: { select: { companyId: true, partyId: true, status: true, shippedAt: true, deliveredAt: true } } } }, // FR-1h (N-R2): its days
      },
    })
    for (const row of found) serials.set(row.serial, { owners: ownersOf(row), batchNumber: row.workOrderSize.workOrder.batchNumber, ownDays: ownDaysOf(row.shipmentLine?.shipment, zoneOf) })
  }
  if (wantedBatches.length > 0) {
    for (const order of await db.workOrder.findMany({ where: { batchNumber: { in: wantedBatches } }, select: { ...OWNER_WORK_ORDER, batchNumber: true } })) {
      if (order.batchNumber) batches.set(order.batchNumber, workOrderOwners(order))
    }
  }
  return { serials, batches }
}

/** The links among `names` (a row's, or a page's) whose garment or batch `hidden` says no to; a hidden serial hides its batch too. */
function linksHiddenBy(owners: Awaited<ReturnType<typeof linkOwnersOf>>, names: readonly LinkRow[], hidden: (owners: GarmentOwners) => boolean): HiddenLinks {
  const serials = new Set<string>()
  const batches = new Set<string>()
  for (const serial of valuesOf(names.flatMap((row) => [row.garmentSerial, row.serial]))) {
    const found = owners.serials.get(serial)
    if (!found || !hidden(found.owners)) continue
    serials.add(serial)
    if (found.batchNumber) batches.add(found.batchNumber)
  }
  for (const batch of valuesOf(names.flatMap((row) => [row.garmentBatch, row.batchNumber]))) {
    const found = owners.batches.get(batch)
    if (found && hidden(found)) batches.add(batch)
  }
  return { serials, batches }
}

/**
 * Stored links (a case's or a report's garmentSerial, garmentBatch and the batch filled from them) as the person may see them:
 * the serials and batches of ours among `rows` that the person does not reach, read once per page. People who reach every
 * customer read nothing.
 */
export async function hiddenLinksOf(db: Reader, sight: Sight, rows: readonly LinkRow[]): Promise<HiddenLinks> {
  if (seesAll(sight) || rows.length === 0) return { serials: new Set(), batches: new Set() }
  const owners = await linkOwnersOf(db, rows)
  const hidden = linksHiddenBy(owners, rows, (of) => hiddenFor(sight, of) !== null)
  // FR-1h (review N-R2): the stock garments the person sees as their customer's, with their own shipment's days.
  const stockDays = new Map<string, ReadonlySet<BusinessDate>>()
  for (const [serial, found] of owners.serials) if (!hidden.serials.has(serial) && seenAsStock(sight, found.owners)) stockDays.set(serial, found.ownDays)
  return { ...hidden, stockDays }
}

/** A stored row's links with what the person may not see left out (the serial as typed stays: it is the row's own words). */
export function wallLinks<R extends { readonly garmentSerial: string | null; readonly batchNumber: string | null; readonly garmentBatch: string | null }>(row: R, hidden: HiddenLinks): Pick<R, 'garmentSerial' | 'batchNumber' | 'garmentBatch'> {
  return {
    garmentSerial: row.garmentSerial && hidden.serials.has(row.garmentSerial) ? null : row.garmentSerial,
    batchNumber: row.batchNumber && hidden.batches.has(row.batchNumber) ? null : row.batchNumber,
    garmentBatch: row.garmentBatch && hidden.batches.has(row.garmentBatch) ? null : row.garmentBatch,
  }
}
// ── end FR-1 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

// ── FR-1e (fix round 2026-12-21, review S2): search and list filters keep the garment wall ───────────────────────────────────
/** The readers of one search entry (SearchEntry: its company, its customer, and whether only every-customer readers see it). */
export interface EntryReaders {
  readonly companyId: string | null
  readonly partyId: string | null
  readonly everyParty: boolean
}

/** Every reader of the entry reaches the garment: it is wholly the entry's one customer's, at the entry's company. */
function wholly(owners: GarmentOwners, entry: EntryReaders): boolean {
  if (entry.everyParty) return true
  const party = entry.partyId
  if (!party) return false
  return (
    owners.companyId === entry.companyId &&
    // FR-1e (review N-E2): a stock garment (a work order of no customer) that left for the entry's customer, at its company, is theirs.
    (owners.workOrderPartyId === party || (owners.workOrderPartyId === null && owners.shippedTo !== null && owners.shippedTo.left && owners.shippedTo.companyId === entry.companyId && owners.shippedTo.partyId === party)) &&
    (owners.madeForPartyId === null || owners.madeForPartyId === party) &&
    (owners.shippedTo === null || (owners.shippedTo.companyId === entry.companyId && owners.shippedTo.partyId === party)) &&
    (owners.brandPartyId === null || owners.brandPartyId === party)
  )
}

/**
 * The garment links a record's search entry may carry as words (platform/search/indexers: cases, safety reports, complaints,
 * repairs). The index keeps one entry for every reader, so a serial or batch of ours is a word only when EVERY reader of the entry
 * reaches its garment: an entry only every-customer readers see (everyParty) keeps them all; an entry of one customer keeps one
 * that is wholly that customer's at the entry's company (its work order, the customer it was made for, the one it left for, the
 * style's brand); an entry of no customer (any reader of the company sees it) keeps none. A number that is not ours stays: it is
 * as typed. Read once per page; the answer says, per row and entry, what to leave out (as hiddenLinksOf does for one person).
 */
export async function entryWallOf(db: Reader, rows: readonly LinkRow[]): Promise<(row: LinkRow, entry: EntryReaders) => HiddenLinks> {
  const owners = await linkOwnersOf(db, rows)
  return (row, entry) => linksHiddenBy(owners, [row], (of) => !wholly(of, entry))
}

/** A list's words look among at most this many of our batches; more (a word inside many batches): no batch word counts for a limited reader. */
const MATCH_BATCHES = 1000

/** What a limited reader's list words may not match on: our serials and batches it does not reach (`everyBatch`: no batch at all). */
export interface HiddenMatches {
  readonly serials: readonly string[]
  readonly batches: readonly string[]
  readonly everyBatch: boolean
}
const NO_HIDDEN_MATCHES: HiddenMatches = Object.freeze({ serials: [], batches: [], everyBatch: false })

/**
 * The list filters (the case, complaint and safety lists' `q`, `serial` and `batch`): a match that rests only on a link the person
 * may not see does not count for them (the row shows it walled; a hit would still say the record is about that garment). The words
 * are looked up among our batches (`q`: inside a batch, any case; `batches`: a whole batch) and our serials (`serials`: whole); the
 * ones of a garment the person does not reach come back. People who reach every customer read nothing.
 */
export async function hiddenMatchesOf(db: Reader, sight: Sight, asked: { readonly q?: string | null | undefined; readonly serials?: readonly (string | null | undefined)[]; readonly batches?: readonly (string | null | undefined)[] }): Promise<HiddenMatches> {
  if (seesAll(sight)) return NO_HIDDEN_MATCHES
  const q = (asked.q ?? '').trim()
  const named: LinkRow[] = [...valuesOf(asked.serials ?? []).map((serial) => ({ garmentSerial: serial })), ...valuesOf(asked.batches ?? []).map((batch) => ({ garmentBatch: batch }))]
  let everyBatch = false
  if (q) {
    const orders = await db.workOrder.findMany({ where: { batchNumber: { contains: q, mode: 'insensitive' } }, select: { batchNumber: true }, orderBy: { id: 'asc' }, take: MATCH_BATCHES + 1 })
    if (orders.length > MATCH_BATCHES) everyBatch = true
    else named.push(...orders.map((order) => ({ garmentBatch: order.batchNumber })))
  }
  if (named.length === 0) return { ...NO_HIDDEN_MATCHES, everyBatch }
  const hidden = await hiddenLinksOf(db, sight, named)
  return { serials: [...hidden.serials], batches: [...hidden.batches], everyBatch }
}

// ── FR-1e (review S3): the days a stored link may have filled ─────────────────────────────────────────────────────────────────
/**
 * The link the case's days may have come from is one the person may not see: its serial, else (no serial linked) its batch. A
 * serial the person sees gave the days itself (its shipment), and the database keeps a linked batch the serial's own. FR-1h (review
 * N-R2): except a stock garment the person sees as their customer's (N-E2): its batch is hidden beside it, and a day filled before
 * its shipment left came from that batch's only delivery, maybe another customer's. Its days show only when the delivery day is one
 * of its own shipment's (the day it left, the day it was delivered). `deliveredOn`: the stored day (a Date, or an audit value's day).
 */
export function linkHidden(row: { readonly garmentSerial: string | null; readonly garmentBatch: string | null; readonly deliveredOn: Date | BusinessDate | null }, hidden: HiddenLinks): boolean {
  if (row.garmentSerial === null) return row.garmentBatch !== null && hidden.batches.has(row.garmentBatch)
  if (hidden.serials.has(row.garmentSerial)) return true
  const own = hidden.stockDays?.get(row.garmentSerial)
  if (!own || row.deliveredOn === null) return false
  return !own.has(typeof row.deliveredOn === 'string' ? row.deliveredOn.slice(0, 10) : dayOf(row.deliveredOn))
}

/**
 * A case's warranty days as the person may see them. The delivery day and the legal guarantee counted from it may be another
 * customer's shipment day, filled from the garment or batch the case links (an every-customer desk opened it; a case of no
 * customer counts every delivery of its batch): while that link is hidden from the person, neither day is shown, and the warranty
 * check and the Cover column read without them. The factory guarantee is always typed: it stays.
 */
export function daysFor<R extends { readonly garmentSerial: string | null; readonly garmentBatch: string | null; readonly deliveredOn: Date | null; readonly legalGuaranteeEndsOn: Date | null }>(row: R, hidden: HiddenLinks): R {
  return linkHidden(row, hidden) ? { ...row, deliveredOn: null, legalGuaranteeEndsOn: null } : row
}
// ── end FR-1e ──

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
  /** FR-1h (review S-R1): null for a stock garment its customer's person sees (garmentFor). */
  readonly workOrderId: string | null
  readonly workOrderNumber: string | null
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
  const zoneOf = await companyZones(db)
  const cell = row.workOrderSize
  const line = row.shipmentLine
  const shipment = line && LEFT.has(line.shipment.status) ? { ...deliveryOf(line.shipment, zoneOf), salesOrderLineId: line.salesOrderLineId, size: line.size } : null
  return {
    serial: row.serial,
    companyId: cell.workOrder.companyId,
    styleId: cell.styleId,
    colourwayId: cell.colourwayId,
    size: cell.size,
    partyId: cell.partyId,
    salesOrderLineId: cell.salesOrderLineId,
    salesOrderId: cell.salesOrderLine?.orderId ?? null,
    madeOn: businessDate(row.createdAt, zoneOf(cell.workOrder.companyId)),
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
  const zoneOf = await companyZones(db)
  const seen = new Map<string, Delivery>()
  for (const line of lines) if (!seen.has(line.shipment.id)) seen.set(line.shipment.id, deliveryOf(line.shipment, zoneOf))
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
export async function rowFacts(db: Reader, rows: readonly CaseRow[], sight: Sight) {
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
  const check = checkOfRow(daysFor(row, facts.hidden), buyerOfParty(party ?? null), today) // FR-1e (review S3): the days a hidden link filled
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
