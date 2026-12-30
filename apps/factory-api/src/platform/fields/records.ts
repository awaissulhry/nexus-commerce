import type { Prisma } from '@nexus/factory-db'
import type { Permission, ScopedRecord } from '@nexus/factory-domain/core/permissions'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
// owb-ss5 5.3 (design § 5zd "YOUR OWN FACTS"): a team or unit and a person take custom fields too.
import { PEOPLE_EMPLOYEES_MANAGE, PEOPLE_VIEW } from '@nexus/factory-domain/people/employees/permissions'
import { PEOPLE_STRUCTURE_MANAGE } from '@nexus/factory-domain/people/structure/permissions'
import { EVERY_PARTY_MARKER } from '../../modules/quality/wall'
// B-OO-014: a sales order's custom values keep the order's version and its freeze.
import { said, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { StaleVersionError, type CommandTools } from '../../core/command'

/**
 * The records that take custom fields (B-W2b-421; PLT-111): ONE line each. Every list frame, record form, filter, export
 * and import reads a record type's fields through platform/fields/registry.ts by this registry — a record type gains
 * custom fields here and nowhere else.
 *
 *   key          the record type in the API's addresses (`/fields/values/ORDER/:id`) and in Admin › Fields & lists
 *   model        the Prisma model (CustomField.recordType keeps it). Customers and suppliers are both a Party: a field
 *                on one is on the other (the schema has no party role on a field; see the step's notes)
 *   view, edit   the record's OWN permissions: reading its custom values needs `view` over the record (its company,
 *                site and party), writing them `edit` — never a permission of the fields area
 *   listKey      the list frame (and its export source) that shows the custom columns
 *   importer     the import of its custom values (platform/imports registry)
 *   keyColumn    the record's own code or number: the import's Record column and a link field's import value
 *   portal       whether a partner reads it in the portal (the fields shown in it, on the party's own record)
 */

export const CUSTOM_RECORD_KEYS = ['CUSTOMER', 'SUPPLIER', 'QUOTE', 'ORDER', 'STYLE', 'MATERIAL', 'PURCHASE_ORDER', 'LOT', 'WORK_ORDER', 'TEAM', 'EMPLOYEE'] as const
export type CustomRecordKey = (typeof CUSTOM_RECORD_KEYS)[number]

export const CUSTOM_MODELS = ['Party', 'Quote', 'SalesOrder', 'Style', 'Item', 'PurchaseOrder', 'Lot', 'WorkOrder', 'Team', 'Employee'] as const
export type CustomModel = (typeof CUSTOM_MODELS)[number]

export interface CustomRecord {
  readonly key: CustomRecordKey
  readonly model: CustomModel
  readonly labelIt: string
  readonly labelEn: string
  readonly view: Permission
  readonly edit: Permission
  readonly listKey: string
  readonly importer: string
  readonly keyColumn: 'code' | 'number' | 'employeeCode'
  readonly portal: boolean
}

export const CUSTOM_RECORDS: readonly CustomRecord[] = Object.freeze([
  { key: 'CUSTOMER', model: 'Party', labelIt: 'Cliente', labelEn: 'Customer', view: 'parties.view', edit: 'parties.manage', listKey: 'sales.customers', importer: 'fields.customers', keyColumn: 'code', portal: true },
  { key: 'QUOTE', model: 'Quote', labelIt: 'Offerta', labelEn: 'Quote', view: 'quotes.view', edit: 'quotes.manage', listKey: 'sales.quotes', importer: 'fields.quotes', keyColumn: 'number', portal: true },
  { key: 'ORDER', model: 'SalesOrder', labelIt: 'Ordine', labelEn: 'Order', view: ORDERS_VIEW, edit: ORDERS_MANAGE, listKey: 'sales.orders', importer: 'fields.orders', keyColumn: 'number', portal: true },
  { key: 'STYLE', model: 'Style', labelIt: 'Modello', labelEn: 'Style', view: 'product.styles.view', edit: 'product.styles.manage', listKey: 'products.styles', importer: 'fields.styles', keyColumn: 'code', portal: false },
  { key: 'MATERIAL', model: 'Item', labelIt: 'Materiale', labelEn: 'Material', view: 'product.materials.view', edit: 'product.materials.manage', listKey: 'products.materials', importer: 'fields.materials', keyColumn: 'code', portal: false },
  { key: 'SUPPLIER', model: 'Party', labelIt: 'Fornitore', labelEn: 'Supplier', view: 'parties.view', edit: 'parties.manage', listKey: 'purchasing.suppliers', importer: 'fields.suppliers', keyColumn: 'code', portal: true },
  { key: 'PURCHASE_ORDER', model: 'PurchaseOrder', labelIt: 'Ordine di acquisto', labelEn: 'Purchase order', view: 'purchasing.view', edit: 'purchasing.manage', listKey: 'purchasing.orders', importer: 'fields.purchaseOrders', keyColumn: 'number', portal: true },
  { key: 'LOT', model: 'Lot', labelIt: 'Lotto', labelEn: 'Lot', view: 'inventory.stock.view', edit: 'inventory.lots.manage', listKey: 'warehouse.lots', importer: 'fields.lots', keyColumn: 'code', portal: false },
  { key: 'WORK_ORDER', model: 'WorkOrder', labelIt: 'Ordine di lavoro', labelEn: 'Work order', view: 'workorders.view', edit: 'workorders.manage', listKey: 'production.work-orders', importer: 'fields.workOrders', keyColumn: 'number', portal: false },
  // owb-ss5 5.3: a team or unit of the factory structure (kept by people.structure.manage) and a person (the payroll's code is the
  // import's key; a person without one is not found by an import). Office only: never in the portal.
  { key: 'TEAM', model: 'Team', labelIt: 'Squadra o unità', labelEn: 'Team or unit', view: PEOPLE_VIEW, edit: PEOPLE_STRUCTURE_MANAGE, listKey: 'people.teams', importer: 'fields.teams', keyColumn: 'code', portal: false },
  { key: 'EMPLOYEE', model: 'Employee', labelIt: 'Dipendente', labelEn: 'Employee', view: PEOPLE_VIEW, edit: PEOPLE_EMPLOYEES_MANAGE, listKey: 'people.employees', importer: 'fields.employees', keyColumn: 'employeeCode', portal: false },
] satisfies readonly CustomRecord[])

const BY_KEY = new Map<string, CustomRecord>(CUSTOM_RECORDS.map((record) => [record.key, record]))

export const customRecordOf = (key: string): CustomRecord | undefined => BY_KEY.get(key)
/** The record types of a model (Party: customer and supplier). */
export const recordsOfModel = (model: string): readonly CustomRecord[] => CUSTOM_RECORDS.filter((record) => record.model === model)
export const isCustomModel = (model: string): model is CustomModel => (CUSTOM_MODELS as readonly string[]).includes(model)

// ---- reading the records themselves -----------------------------------------------------------------------------------

type Client = Prisma.TransactionClient

/** A record as the registry needs it: its scope (for can()), its code or number, and the words a link shows. */
export interface RecordFacts extends ScopedRecord {
  readonly id: string
  readonly companyId: string | null
  readonly key: string
  readonly label: string
}

interface ModelReader {
  findMany(args: { where: Record<string, unknown>; select: Record<string, true>; take?: number }): Promise<Record<string, unknown>[]>
}

/** What each model's row gives: scope columns, its code or number, a label (`JKT-01 · Giacca`). */
const MODEL_SHAPES: Readonly<Record<CustomModel, { readonly select: Record<string, true>; readonly facts: (row: Record<string, unknown>) => RecordFacts }>> = {
  Party: { select: { id: true, companyId: true, code: true, legalName: true }, facts: (row) => ({ id: row.id as string, companyId: (row.companyId as string | null) ?? null, partyId: row.id as string, key: row.code as string, label: `${String(row.code)} · ${String(row.legalName)}` }) },
  Quote: { select: { id: true, companyId: true, partyId: true, number: true }, facts: (row) => ({ id: row.id as string, companyId: row.companyId as string, partyId: row.partyId as string, key: row.number as string, label: row.number as string }) },
  SalesOrder: { select: { id: true, companyId: true, partyId: true, number: true }, facts: (row) => ({ id: row.id as string, companyId: row.companyId as string, partyId: row.partyId as string, key: row.number as string, label: row.number as string }) },
  // fix-pr-8 (the brand wall): a private-label style is its customer's (our own collection names none).
  Style: { select: { id: true, companyId: true, brandPartyId: true, code: true, name: true }, facts: (row) => ({ id: row.id as string, companyId: (row.companyId as string | null) ?? null, ...(row.brandPartyId ? { partyId: row.brandPartyId as string } : {}), key: row.code as string, label: `${String(row.code)} · ${String(row.name)}` }) },
  Item: { select: { id: true, companyId: true, code: true, name: true }, facts: (row) => ({ id: row.id as string, companyId: (row.companyId as string | null) ?? null, key: row.code as string, label: `${String(row.code)} · ${String(row.name)}` }) },
  PurchaseOrder: { select: { id: true, companyId: true, siteId: true, partyId: true, number: true }, facts: (row) => ({ id: row.id as string, companyId: row.companyId as string, siteId: row.siteId as string, partyId: row.partyId as string, key: row.number as string, label: row.number as string }) },
  Lot: { select: { id: true, companyId: true, siteId: true, code: true }, facts: (row) => ({ id: row.id as string, companyId: row.companyId as string, siteId: row.siteId as string, key: row.code as string, label: row.code as string }) },
  // fix-pr-8 (the brand wall): a work order is its customer's; one of no customer (mixed, made before the rule) every customer's.
  WorkOrder: { select: { id: true, companyId: true, siteId: true, partyId: true, number: true }, facts: (row) => ({ id: row.id as string, companyId: row.companyId as string, siteId: row.siteId as string, partyId: (row.partyId as string | null) ?? EVERY_PARTY_MARKER, key: row.number as string, label: row.number as string }) },
  // owb-ss5 5.3: a team (its code is unique on its site) and a person (no customer: never behind the brand wall).
  Team: { select: { id: true, companyId: true, siteId: true, code: true, name: true }, facts: (row) => ({ id: row.id as string, companyId: row.companyId as string, siteId: row.siteId as string, key: row.code as string, label: `${String(row.code)} · ${String(row.name)}` }) },
  Employee: { select: { id: true, companyId: true, siteId: true, employeeCode: true, firstName: true, lastName: true }, facts: (row) => ({ id: row.id as string, companyId: row.companyId as string, siteId: row.siteId as string, key: (row.employeeCode as string | null) ?? '', label: `${String(row.firstName)} ${String(row.lastName)}` }) },
}

const readerOf = (client: Client, model: CustomModel): ModelReader => (client as unknown as Record<string, ModelReader>)[model.charAt(0).toLowerCase() + model.slice(1)]!

/** The records of a model by id (the ones the client may see; RLS keeps the tenant). */
export async function recordFactsOf(client: Client, model: CustomModel, ids: readonly string[]): Promise<Map<string, RecordFacts>> {
  if (ids.length === 0) return new Map()
  const shape = MODEL_SHAPES[model]
  const rows = await readerOf(client, model).findMany({ where: { id: { in: [...new Set(ids)] } }, select: shape.select })
  return new Map(rows.map((row) => [row.id as string, shape.facts(row)]))
}

/**
 * The records of a record type by their code or number, in a company (null: tenant-wide master data is found in any
 * company's scope; a company's records only in theirs). Two records with one code in the scope: none is taken.
 */
export async function recordsByKey(client: Client, record: Pick<CustomRecord, 'model' | 'keyColumn'>, keys: readonly string[], companyId: string | null): Promise<Map<string, RecordFacts>> {
  if (keys.length === 0) return new Map()
  const shape = MODEL_SHAPES[record.model]
  const scope = companyId === null ? {} : { OR: [{ companyId }, ...(record.model === 'Party' || record.model === 'Style' || record.model === 'Item' ? [{ companyId: null }] : [])] }
  const rows = await readerOf(client, record.model).findMany({ where: { [record.keyColumn]: { in: [...new Set(keys)] }, ...scope }, select: shape.select })
  const found = new Map<string, RecordFacts[]>()
  for (const row of rows) {
    const facts = shape.facts(row)
    found.set(facts.key, [...(found.get(facts.key) ?? []), facts])
  }
  return new Map([...found].filter(([, list]) => list.length === 1).map(([key, list]) => [key, list[0]!]))
}

// ── B-OO-014 (order overview §8.3: the lost update vs the Orders sheet; closed orders) ──────────────────────────────────────
/**
 * A sales order's custom values are part of the order. The Orders sheet (platform/views/bulk/targets/sales-orders.ts) edits them at
 * the ORDER's version and never in a closed or cancelled order; every other write of them keeps both rules here — the record
 * page's PUT (./fields.ts writeValues) and the import (./importer.ts). The sheet keeps its own lock and version move. Every other
 * record type keeps no version of its own for its values (unchanged).
 */
const FINAL_ORDER_STATES: readonly string[] = ['CLOSED', 'CANCELLED']

/** The sheet's words for an order that never changes again (one wording: the sheet, the record page and the import). */
export const finalOrderWords = (number: string, status: string): string => said(`Sales order ${number} is ${status.toLowerCase()}: it never changes.`, `L’ordine ${number} è chiuso: non cambia più.`)

/** A record's state for its custom values: the version they are written at (null: a type that keeps none), and why they may not change at all (the sheet's words), or null. */
export interface RecordState {
  readonly version: number | null
  readonly final: string | null
}

/** Read (no lock): the GET's editHeld and recordVersion, and the import's row check. */
export async function recordStateOf(client: Client, record: Pick<CustomRecord, 'model'>, recordId: string): Promise<RecordState> {
  if (record.model !== 'SalesOrder') return { version: null, final: null }
  const order = await client.salesOrder.findUnique({ where: { id: recordId }, select: { number: true, status: true, version: true } })
  if (!order) return { version: null, final: null }
  return { version: order.version, final: FINAL_ORDER_STATES.includes(order.status) ? finalOrderWords(order.number, order.status) : null }
}

/**
 * Around the write of a record's custom values, inside its command: a sales order is locked first (FOR UPDATE, before any value is
 * written), refused when closed or cancelled (409, the sheet's words), checked against the version the person read when sent
 * (`recordVersion`; stale: 409, "changed since it was read"); then `write` runs, and once it set or cleared something the order's
 * version moves by one with updatedAt — so the sheet's next edit at the old row version is stale, never a silent overwrite. A
 * write that changes nothing moves nothing. Answers the record's version after (null: a record type that keeps none).
 */
export async function touchRecordInCommand(tools: CommandTools, record: Pick<CustomRecord, 'model'>, facts: Pick<RecordFacts, 'id'>, recordVersion: number | undefined, write: () => Promise<boolean>): Promise<number | null> {
  if (record.model !== 'SalesOrder') {
    await write()
    return null
  }
  const rows = await tools.tx.$queryRaw<{ number: string; status: string; version: number }[]>`SELECT number, status::text AS status, version FROM "SalesOrder" WHERE id = ${facts.id}::uuid FOR UPDATE`
  const order = rows[0]
  if (!order) throw new NotFoundError('Order not found.')
  if (FINAL_ORDER_STATES.includes(order.status)) throw new InvalidStateError(finalOrderWords(order.number, order.status))
  if (recordVersion !== undefined && recordVersion !== order.version) throw new StaleVersionError('SalesOrder', facts.id, order.version, recordVersion)
  if (!(await write())) return order.version
  await tools.tx.salesOrder.update({ where: { id: facts.id }, data: { version: order.version + 1, updatedAt: tools.now }, select: { id: true } })
  return order.version + 1
}
// ── end B-OO-014 ──
