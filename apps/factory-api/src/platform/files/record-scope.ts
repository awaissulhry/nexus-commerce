import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, grantsFor, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { writeOffGroupOf } from '@nexus/factory-domain/inventory/ledger/write-off'
import { PRICE_LIST_PDF_RECORD } from '@nexus/factory-domain/prices-followups/price-list-pdf'
import type { CommandTx } from '../../core/command'
import { customersOf, partyOfCustomers } from '../../modules/quality/wall'
import { EVERY_PARTY_MARKER } from '../../modules/quality/wall' // B-SA-002
import { EVERY_CUSTOMER_RECORDS, NO_CUSTOMER_RECORDS } from '../audit/history-scope'
import { partiesOfMails } from '../email-in/whose'
import { mayOnThread, resolveRecord, wallPartyOf, type WallScope } from '../threads/records'
import { MAX_RECORD_HOPS, RECORD_PARENTS } from './record-parents' // PR-1 (the audit wall)

/**
 * B-PR-44 (the production lane's finding, in B-TH-029's area; Decision 17: "a customer limit covers customer records"): the scope
 * a file's RECORD is read in, for the office's file reads — by id, download, preview, versions, history, a record's list, a
 * copy's origin, the measurement-sheet gate (B-TH-083) and Use on (B-TH-024). Before, a record type the thread resolver did not
 * know (an order or quote LINE: a configured line's artwork) fell back to the file's company, so a person limited to customer B
 * who had the id of customer A's line artwork opened it. Now, in this order:
 *
 *   record     the thread resolver's own scope (company, site, customer; a work order's, hold's or NCR's wall party), or its
 *              PARENT's for a child record files hang on: an order line → its order, a quote line → its version's quote, a
 *              request, catalogue-order or change-request line → its request, a style's revision, colourway, picture or
 *              technical file → the style, a kit line → its subcontract order, an NCR's disposition or concession → the NCR, a
 *              return line → the return, a repair estimate → the repair order
 *              (session 6, N22: a quote line or version an order took is read as the order's, TAKEN_BY_ORDER)
 *   customer   a record of one work order (a bundle, a serial, an inspection, a scan, a rework order, an in-process check) names
 *              its work order's customer (quality's wall.ts); any other table that names its party (the database's own
 *              `factory_file_record_party`: partyId, a style's brand, an invoice's buyer, a certificate's holder, a lot's or a
 *              receipt's supplier, a CAPA's customer) names it — read at the file's company
 *   unknown    a type that carries a customer but this record's could not be read (gone): only a person who reaches every
 *              customer and every site opens its files (fail closed for a limited person)
 *   none       a type that names no customer (a hide, a chemical, a payroll export …): the file's company decides, as before
 *              (`untyped` when nothing here knows the type, and it is not on the list of types that name no customer,
 *              platform/audit/history-scope.ts: then only a person who reaches every customer reads it, its files and its history)
 *
 * A record of SEVERAL customers (the same file's list EVERY_CUSTOMER_RECORDS: a bank statement, a bank's collection file, a hand-over
 * to the accountant, a day's list for the carrier …) is read by one rule: its files hold rows of all of them, so they open only for a
 * person who reaches every customer at the file's company. Some of them say themselves whose they are (OWNERS_OF_MIXED).
 *
 * PR-1 (next round 2026-12-18, the audit wall): a child record of a customer's record that no map above knew (a style's BOM line,
 * variant, artwork or pattern piece, a work order's cut log …) is read through the record it hangs on (./record-parents.ts).
 *
 * A person without a customer or site limit (the default: the factory sees it all) reads what they read before.
 */

type Reader = FactoryClient | CommandTx
type Ref = { readonly type: string; readonly id: string }

export type FileRecordScope =
  | { readonly kind: 'record'; readonly recordType: string; readonly scope: WallScope }
  | { readonly kind: 'customer'; readonly partyId: string }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'none'; /* the type is known nowhere here and is on no list of what names no customer: closed */ readonly untyped?: true }

const ref = (type: string, id: string | null | undefined): Ref | null => (id ? { type, id } : null)

/** A child record files hang on → the record whose thread resolver reads it (null: the child is gone). */
export const PARENT_RECORDS: Readonly<Record<string, (client: Reader, id: string) => Promise<Ref | null>>> = Object.freeze({
  SalesOrderLine: async (client, id) => ref('SalesOrder', (await client.salesOrderLine.findUnique({ where: { id }, select: { orderId: true } }))?.orderId),
  QuoteLine: async (client, id) => {
    const line = await client.quoteLine.findUnique({ where: { id }, select: { versionId: true } })
    return line ? ref('Quote', (await client.quoteVersion.findUnique({ where: { id: line.versionId }, select: { quoteId: true } }))?.quoteId) : null
  },
  QuoteVersion: async (client, id) => ref('Quote', (await client.quoteVersion.findUnique({ where: { id }, select: { quoteId: true } }))?.quoteId),
  InquiryLine: async (client, id) => ref('Inquiry', (await client.inquiryLine.findUnique({ where: { id }, select: { inquiryId: true } }))?.inquiryId),
  PortalOrderRequestLine: async (client, id) => ref('PortalOrderRequest', (await client.portalOrderRequestLine.findUnique({ where: { id }, select: { requestId: true } }))?.requestId),
  OrderChangeRequestLine: async (client, id) => ref('OrderChangeRequest', (await client.orderChangeRequestLine.findUnique({ where: { id }, select: { requestId: true } }))?.requestId),
  // s2-lines-tabs: a new line the customer asked for after Confirm → its order (the line it became, once confirmed, is the same order's).
  OrderLineAsk: async (client, id) => ref('SalesOrder', (await client.orderLineAsk.findUnique({ where: { id }, select: { orderId: true } }))?.orderId),
  StyleRevision: async (client, id) => ref('Style', (await client.styleRevision.findUnique({ where: { id }, select: { styleId: true } }))?.styleId),
  Colourway: async (client, id) => ref('Style', (await client.colourway.findUnique({ where: { id }, select: { styleId: true } }))?.styleId),
  StyleImage: async (client, id) => ref('Style', (await client.styleImage.findUnique({ where: { id }, select: { styleId: true } }))?.styleId),
  TechnicalFile: async (client, id) => ref('Style', (await client.technicalFile.findUnique({ where: { id }, select: { styleId: true } }))?.styleId),
  SubcontractKitLine: async (client, id) => ref('SubcontractOrder', (await client.subcontractKitLine.findUnique({ where: { id }, select: { subcontractOrderId: true } }))?.subcontractOrderId),
  NcrDispositionLine: async (client, id) => ref('Nonconformance', (await client.ncrDispositionLine.findUnique({ where: { id }, select: { ncrId: true } }))?.ncrId),
  NcrConcession: async (client, id) => ref('Nonconformance', (await client.ncrConcession.findUnique({ where: { id }, select: { ncrId: true } }))?.ncrId),
  ReturnLine: async (client, id) => ref('ReturnAuthorisation', (await client.returnLine.findUnique({ where: { id }, select: { returnId: true } }))?.returnId),
  RepairEstimate: async (client, id) => ref('RepairOrder', (await client.repairEstimate.findUnique({ where: { id }, select: { repairId: true } }))?.repairId),
})

/**
 * Session 6 (Owner round 2026-12-17, N22): a quote's files ask quotes.view (platform/threads/records THREAD_GATES). What an ORDER took
 * from it without a copy — the artwork of a configured line (modules/sales/configurator artworkOf), the proofs of the accepted version
 * (modules/sales/quote-proofs orders.ts) — is that order's too: the files of such a line or version are read as the order's (the same
 * company and customer), by whoever works on it: the designer, production.
 */
const TAKEN_BY_ORDER: Readonly<Record<string, (client: Reader, id: string) => Promise<boolean>>> = Object.freeze({
  QuoteLine: async (client, id) => (await client.salesOrderLine.findFirst({ where: { quoteLineId: id }, select: { id: true } })) !== null,
  QuoteVersion: async (client, id) => (await client.salesOrder.findFirst({ where: { quoteVersionId: id }, select: { id: true } })) !== null,
})

/** The records of one work order: quality's wall names their work order's customer (customersOf). */
export const WORK_ORDER_RECORDS: readonly string[] = Object.freeze(['Bundle', 'GarmentSerial', 'Inspection', 'OperationScan', 'ReworkOrder', 'InProcessCheck'])

// ── B-PR-08b (production plan §2 "files", PW-05 files) ─────────────────────────────────────────────────────────────────────
/**
 * Production records whose files hang on another production record, read through THAT record's own scope (its thread resolver:
 * a work order's wall party is its customer, a mixed one or one of none reaches only who reaches every customer; a style's is its
 * brand). Before, these fell through to the database's party mapping or to the file's company: a production hold names its work
 * order's customer only when the work order has one (a mixed one's hold names none), and a defect or a check result names none at
 * all, so a person limited to customer B opened customer A's defect photos by id and listed them.
 *
 *   WorkOrderHold           a production hold or an accepted pause → its work order
 *   InspectionDefect        a final inspection's defect (its photos) → the inspection's work order
 *   InspectionCheckResult   a plan check's result (its photos) → its final inspection's or in-process check's work order; an
 *                           incoming inspection's (a supplier's lot) or a line check's (no work order) names no customer
 *   WorkInstruction         a work instruction's media → its style (B-PR-37: walled by the style's brand); one of every style
 *                           names no customer
 *
 * `found` false: the record is gone (a customer-carrying type: only every-customer readers, fail closed); `parent` null: it names
 * no customer (the file's company decides).
 */
export const PRODUCTION_CHILD_RECORDS: Readonly<Record<string, (client: Reader, id: string) => Promise<{ readonly found: boolean; readonly parent: Ref | null }>>> = Object.freeze({
  WorkOrderHold: async (client, id) => {
    const row = await client.workOrderHold.findUnique({ where: { id }, select: { workOrderId: true } })
    return { found: row !== null, parent: ref('WorkOrder', row?.workOrderId) }
  },
  InspectionDefect: async (client, id) => {
    const row = await client.inspectionDefect.findUnique({ where: { id }, select: { workOrderId: true } })
    return { found: row !== null, parent: ref('WorkOrder', row?.workOrderId) }
  },
  InspectionCheckResult: async (client, id) => {
    const row = await client.inspectionCheckResult.findUnique({ where: { id }, select: { inspectionId: true, inProcessCheckId: true } })
    if (!row) return { found: false, parent: null }
    if (row.inspectionId) {
      const inspection = await client.inspection.findUnique({ where: { id: row.inspectionId }, select: { workOrderId: true } })
      return { found: inspection !== null, parent: ref('WorkOrder', inspection?.workOrderId) }
    }
    if (row.inProcessCheckId) {
      const check = await client.inProcessCheck.findUnique({ where: { id: row.inProcessCheckId }, select: { workOrderId: true } })
      return { found: check !== null, parent: ref('WorkOrder', check?.workOrderId) }
    }
    return { found: true, parent: null }
  },
  WorkInstruction: async (client, id) => {
    const row = await client.workInstruction.findUnique({ where: { id }, select: { styleId: true, styleRevisionId: true } })
    if (!row) return { found: false, parent: null }
    const styleId = row.styleId ?? (row.styleRevisionId ? ((await client.styleRevision.findUnique({ where: { id: row.styleRevisionId }, select: { styleId: true } }))?.styleId ?? null) : null)
    return { found: true, parent: ref('Style', styleId) }
  },
})
// ── end B-PR-08b ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The party column the database's `factory_file_record_party` reads for a record type (its CASE, word for word). */
const PARTY_COLUMN: Readonly<Record<string, string>> = Object.freeze({ Party: 'id', Style: 'brandPartyId', Invoice: 'buyerPartyId', Certificate: 'holderPartyId', Lot: 'supplierId', GoodsReceipt: 'supplierId', Capa: 'customerId' })
export const partyColumnOf = (recordType: string): string => (Object.hasOwn(PARTY_COLUMN, recordType) ? PARTY_COLUMN[recordType]! : 'partyId')

/**
 * gh-c WS-PY-1 (wall sweep 12-07): records that name no party but whose files are another party's papers — an SDI inbox item keeps
 * the XML of a supplier's undelivered e-invoice (modules/payables/sdi.ts keepXml). A file is never wider than its record (the
 * inbox reads only for every-party readers), so these files open only for a person who reaches every customer and site.
 */
export const EVERY_PARTY_RECORDS: readonly string[] = Object.freeze(['SdiInboxItem'])

/**
 * Records whose files stand behind the wall of their own module, asked right after this one (./files.ts officeReachesRecord): the PDF of a
 * price list is for who sees that list. Their history stays for who reaches every customer.
 */
export const OWN_WALL_RECORDS: ReadonlySet<string> = new Set([PRICE_LIST_PDF_RECORD])

/** Of a record that may hold several customers': whose it is, read from the record itself (none: it names nobody). */
type Owners = { readonly found: boolean; readonly partyIds: readonly string[]; /** Read as a record of no customer when it names nobody. */ readonly nobodyIsOpen?: true }
const OWNERS_OF_MIXED: Readonly<Record<string, (client: Reader, id: string) => Promise<Owners>>> = Object.freeze({
  /** A collection sent to the bank: the customers it collects from. One alone: who works for that customer made it and sends it. */
  RibaBatch: async (client, id) => {
    const items = await client.ribaItem.findMany({ where: { batchId: id }, select: { partyId: true }, distinct: ['partyId'] })
    return { found: items.length > 0, partyIds: items.map((item) => item.partyId) }
  },
  /** The photos of a write-off (its id: its first stock move's): whose goods ALL its moves are, a lot a customer owns or a customer's own product. */
  StockWriteOff: async (client, id) => {
    const first = await client.stockMove.findUnique({ where: { id }, select: { siteId: true, idempotencyKey: true } })
    const group = first ? writeOffGroupOf(first.idempotencyKey) : null
    if (!first || !group) return { found: false, partyIds: [] }
    const moves = await client.stockMove.findMany({
      where: { siteId: first.siteId, reason: 'SCRAP', idempotencyKey: { startsWith: `${group}:` } },
      select: { idempotencyKey: true, lot: { select: { ownerPartyId: true } }, item: { select: { variant: { select: { colourway: { select: { style: { select: { brandPartyId: true } } } } } } } } },
    })
    const owners = moves.filter((move) => writeOffGroupOf(move.idempotencyKey) === group).flatMap((move) => [move.lot?.ownerPartyId, move.item.variant?.colourway.style.brandPartyId])
    return { found: true, partyIds: [...new Set(owners.filter((owner): owner is string => typeof owner === 'string'))], nobodyIsOpen: true }
  },
  /** The photo of a paper on a note at the door: who brought the goods, as the note or the delivery made from it says. A name that is only typed may be anybody's: for who reaches everybody. */
  DoorNote: async (client, id) => {
    const note = await client.doorNote.findUnique({ where: { id }, select: { supplierId: true, receipt: { select: { supplierId: true } } } })
    const supplierId = note?.receipt?.supplierId ?? note?.supplierId
    return { found: note !== null, partyIds: supplierId ? [supplierId] : [] }
  },
  /** A mail: whose its text is too (platform/email-in/whose.ts). A stranger's: nobody's. */
  InboundEmail: async (client, id) => {
    const party = (await partiesOfMails(client, [id])).get(id)
    return { found: party !== undefined, partyIds: party ? [party] : [], nobodyIsOpen: true }
  },
})

/** The scope of a record on the list of several customers': the one it names, or every customer. */
export async function mixedScope(client: Reader, record: { readonly recordType: string; readonly recordId: string }): Promise<FileRecordScope> {
  const every: FileRecordScope = { kind: 'customer', partyId: EVERY_PARTY_MARKER }
  if (!isUuid(record.recordId) || !Object.hasOwn(OWNERS_OF_MIXED, record.recordType)) return every
  const { found, partyIds, nobodyIsOpen } = await OWNERS_OF_MIXED[record.recordType]!(client, record.recordId)
  if (partyIds.length === 1) return { kind: 'customer', partyId: partyIds[0]! }
  return found && partyIds.length === 0 && nobodyIsOpen ? { kind: 'none' } : every
}

// ── FR-1l (fix round 2026-12-21; review N-K4, the register's per-company wall) ──────────────────────────────────────────────────
/**
 * Records of the PPE register's own wall (modules/compliance/register registerWall; recall/requests requestReach): an authority
 * request names any customer's batches and its company's register entry, so it is read only by a person who reaches every customer
 * at ITS company. Its files and its history are read the same way (the every-party marker at the request's company, as a register
 * entry's thread and files are read): never through its style's brand, nor the file's own company. Gone: every customer only.
 */
export const EVERY_CUSTOMER_AT_COMPANY: Readonly<Record<string, (client: Reader, id: string) => Promise<string | null>>> = Object.freeze({
  AuthorityRequest: async (client, id) => (await client.authorityRequest.findUnique({ where: { id }, select: { companyId: true } }))?.companyId ?? null,
  // FR-1m (review F-L1): a recall names the batches and shipments of its scope, of any customer — not through its style's brand.
  RecallAction: async (client, id) => (await client.recallAction.findUnique({ where: { id }, select: { companyId: true } }))?.companyId ?? null,
})
// ── end FR-1l ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

// ── FR-1n (fix round 2026-12-21; review N-M2) ─────────────────────────────────────────────────────────────────────────────
/**
 * An evidence pack built FOR AN AUTHORITY (purpose AUTHORITY) prints the batch numbers its builder typed — of any customer, any style
 * (modules/compliance/techfiles/build.ts) — so it is read as the register's records are: every customer at the pack's OWN company,
 * whether a request names it, no longer names it (a later pack replaced it), does not name it yet, or none ever did (one built on the
 * technical file's page). Asked before the pack's parents (./record-parents.ts EvidencePack refuses such a pack on any other walk),
 * by the files, the technical file's pack list and pack read, and a record's history (platform/audit/history-scope.ts). Any other
 * pack, a pack not found, another record type: null (read as before).
 */
export async function authorityPackScope(client: Reader, record: { readonly recordType: string; readonly recordId: string }): Promise<FileRecordScope | null> {
  if (record.recordType !== 'EvidencePack' || !isUuid(record.recordId)) return null
  const pack = await client.evidencePack.findUnique({ where: { id: record.recordId }, select: { purpose: true, companyId: true } })
  return pack?.purpose === 'AUTHORITY' ? authorityPackRecord(pack.companyId) : null
}

/** FR-1o (review of #3382, N-N1, N-N2): that scope from the pack's company alone — for a row read already, or a pack not made yet. */
export const authorityPackRecord = (companyId: string): FileRecordScope => ({ kind: 'record', recordType: 'EvidencePack', scope: { companyId, siteId: null, partyId: EVERY_PARTY_MARKER } })
// ── end FR-1n ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

// PR-1c: `through` false reads each record's OWN scope, without the customer a shareable record's thread is read through (records.ts
// throughPartyId) — platform/audit/history-scope.ts works that customer out from this very scope.
export async function fileRecordScope(client: Reader, tenantId: string, record: { readonly recordType: string; readonly recordId: string }, /* PR-1 */ hops = 0, /* PR-1c */ through = true): Promise<FileRecordScope> {
  const own = await resolveRecord(client, record.recordType, record.recordId, through)
  if (own) return { kind: 'record', recordType: record.recordType, scope: own }
  if (EVERY_CUSTOMER_RECORDS.has(record.recordType)) return mixedScope(client, record)
  if (!isUuid(record.recordId)) return { kind: 'none' }
  if (EVERY_PARTY_RECORDS.includes(record.recordType)) return { kind: 'unknown' } // gh-c WS-PY-1
  // FR-1l (review N-K4): a record of the register's wall: every customer at its own company.
  const companyOf = Object.hasOwn(EVERY_CUSTOMER_AT_COMPANY, record.recordType) ? EVERY_CUSTOMER_AT_COMPANY[record.recordType]! : null
  if (companyOf) {
    const companyId = await companyOf(client, record.recordId)
    return companyId ? { kind: 'record', recordType: record.recordType, scope: { companyId, siteId: null, partyId: EVERY_PARTY_MARKER } } : { kind: 'unknown' }
  }
  const authorityPack = await authorityPackScope(client, record) // FR-1n (review N-M2): before the pack's parents
  if (authorityPack) return authorityPack
  // B-PR-08b: a production record's file through the record it hangs on (a work order, a style).
  const productionParentOf = Object.hasOwn(PRODUCTION_CHILD_RECORDS, record.recordType) ? PRODUCTION_CHILD_RECORDS[record.recordType]! : null
  if (productionParentOf) {
    const child = await productionParentOf(client, record.recordId)
    if (!child.found) return { kind: 'unknown' }
    if (child.parent === null) return { kind: 'none' }
    const scope = await resolveRecord(client, child.parent.type, child.parent.id, through)
    return scope ? { kind: 'record', recordType: child.parent.type, scope } : { kind: 'unknown' }
  }
  const parentOf = Object.hasOwn(PARENT_RECORDS, record.recordType) ? PARENT_RECORDS[record.recordType]! : null
  if (parentOf) {
    const parent = await parentOf(client, record.recordId)
    const scope = parent ? await resolveRecord(client, parent.type, parent.id, through) : null
    if (!scope || !parent) return { kind: 'unknown' }
    // A yes asked of a customer for goods of nobody: that customer's own word.
    if (record.recordType === 'NcrConcession' && wallPartyOf(scope) === null) {
      const asked = await client.ncrConcession.findUnique({ where: { id: record.recordId }, select: { partyId: true } })
      return asked ? { kind: 'record', recordType: parent.type, scope: { ...scope, wallPartyId: asked.partyId } } : { kind: 'unknown' }
    }
    const taken = Object.hasOwn(TAKEN_BY_ORDER, record.recordType) && (await TAKEN_BY_ORDER[record.recordType]!(client, record.recordId)) // session 6 (N22)
    return { kind: 'record', recordType: taken ? 'SalesOrder' : parent.type, scope }
  }
  // PR-1 (the audit wall): a child of a customer's record through the record it hangs on (a parent may be another child: read again).
  const recordParentOf = Object.hasOwn(RECORD_PARENTS, record.recordType) ? RECORD_PARENTS[record.recordType]! : null
  if (recordParentOf) {
    const child = hops < MAX_RECORD_HOPS ? await recordParentOf(client, record.recordId) : { found: false, parent: null }
    if (!child.found) return { kind: 'unknown' }
    return child.parent ? fileRecordScope(client, tenantId, { recordType: child.parent.type, recordId: child.parent.id }, hops + 1, through) : { kind: 'none' }
  }
  if (WORK_ORDER_RECORDS.includes(record.recordType)) {
    const named = (await customersOf(client, [{ type: record.recordType, id: record.recordId }])).get(`${record.recordType}:${record.recordId}`)
    if (!named) return { kind: 'unknown' }
    const partyId = partyOfCustomers(named)
    return partyId ? { kind: 'customer', partyId } : { kind: 'none' }
  }
  // Any other table that names its party: the database's own mapping (the files guards read it too). `carries`: the type's
  // table has that party column (then a record not found is a gone record of a customer-carrying type: unknown).
  const [row] = await client.$queryRaw<{ known: boolean; party: string | null; carries: boolean }[]>`
    SELECT r.known, r.party::text AS party,
           EXISTS (SELECT 1 FROM pg_attribute a
                    WHERE a.attrelid = to_regclass(quote_ident(${record.recordType})) AND a.attnum > 0 AND NOT a.attisdropped
                      AND a.attname = ${partyColumnOf(record.recordType)}) AS carries
      FROM "factory_file_record_party"(${tenantId}::uuid, ${record.recordType}, ${record.recordId}::uuid) r`
  if (row?.known) return row.party ? { kind: 'customer', partyId: row.party } : { kind: 'none' }
  if (row?.carries) return { kind: 'unknown' }
  return NO_CUSTOMER_RECORDS.has(record.recordType) ? { kind: 'none' } : { kind: 'none', untyped: true } // PR-1: no map and no party column knows the type
}

/** Every grant of the permission at this company reaches every customer and every site: the production unit. */
function reachesEverything(actor: Actor, permission: Permission, companyId: string | null): boolean {
  if (actor.audience !== 'office' && actor.audience !== 'system') return false
  const grants = grantsFor(actor, permission).filter((grant) => !companyId || grant.companies === 'all' || grant.companies.includes(companyId))
  return grants.some((grant) => grant.parties === 'all' && grant.sites === 'all')
}

/**
 * May the office person hold `permission` over the file's record (`companyId`: the file's, for a record read at its company)?
 * A record: as threads read it (mayOnThread: its gate and wall party; a parent's type for a child). A customer: that customer at
 * the file's company (several: who reaches every customer there). Unknown: every customer and site only. None: the file's company
 * (already asked by the caller's can()); a type nobody placed: who reaches every customer there.
 */
export function reachesFileRecord(actor: Actor, permission: Permission, found: FileRecordScope, companyId: string | null): boolean {
  switch (found.kind) {
    case 'record':
      return mayOnThread(actor, permission, found.recordType, found.scope)
    case 'customer':
      return can(actor, permission, { companyId, partyId: found.partyId })
    case 'unknown':
      return reachesEverything(actor, permission, companyId)
    default:
      // Nobody has placed this type of record: nothing says that it names no customer.
      return can(actor, permission, found.untyped ? { companyId, partyId: EVERY_PARTY_MARKER } : { companyId })
  }
}

/** The customer (or supplier) the file's record names, for Use on's brand wall (a work order's: its wall party); null: none. */
export function fileRecordParty(found: FileRecordScope): string | null {
  if (found.kind === 'record') return wallPartyOf(found.scope)
  if (found.kind === 'customer') return found.partyId
  return null
}

// ── B-SA-002 (Sales page plan P17') ────────────────────────────────────────────────────────────────────────────────────────
/**
 * The party `file.available` names for the office's live wall (events/live.ts): the customer of the file's record exactly as the
 * office's file reads judge it (fileRecordScope: its own, a child record's parent's, a production record's work order's). None
 * (null) for the every-party marker (several customers, or customer work of none), a record not found, or a record of no
 * customer — then only people who reach every customer receive it (fails closed). Read in the emitting command, never a
 * caller's value.
 */
export async function fileLivePartyId(client: Reader, tenantId: string, record: { readonly recordType: string; readonly recordId: string }): Promise<string | null> {
  const party = fileRecordParty(await fileRecordScope(client, tenantId, record))
  return party === EVERY_PARTY_MARKER ? null : party
}
// ── end B-SA-002 ──
