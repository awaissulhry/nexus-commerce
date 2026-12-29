import { namedFor, everyNameOf } from '../../../platform/portal/product-name'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { can } from '@nexus/factory-domain/core/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import type { Words } from '@nexus/factory-domain/portal/tasks/kinds'
import {
  ALL_WORDS,
  byNewest,
  fingerprintOf,
  GROUP_RULES,
  groupOf,
  groupsFor,
  isNew,
  KIND_RULES,
  kindOfFile,
  kindOfInvoice,
  matchesSearch,
  maySee,
  replacementsOf,
  titleOf,
  type DocumentAccess,
  type DocumentGroup,
  type LibraryChip,
  type PortalDocumentKind,
} from '@nexus/factory-domain/sales/portal-documents/library'
import { PORTAL_CUSTOMER_DOCUMENTS_CONFORMITY, PORTAL_CUSTOMER_DOCUMENTS_FINANCE, PORTAL_CUSTOMER_DOCUMENTS_VIEW } from '@nexus/factory-domain/sales/portal-documents/permissions'
import { contentWalledFor } from '../../../platform/files/content-wall' // fix-pr-4
import { shownNamesFor } from '../../../platform/files/shown-names'
import { filesOfWaitingMails, unsentPortalFiles } from '../../../platform/threads/chat/unsent-files'
import { withoutDraftFiles } from '../../../platform/files/draft-read' // s2-draft-files
// fix-portal-numbers-1 (B-TH-303): the customer's own order and quote numbers, never the office's series.
import { customerNumberOf, customerRefOf, type CustomerNumber } from '@nexus/factory-domain/sales/customer-numbers'
import { shippingPapersHeld } from '../../brand-privacy/papers' // N22 (session 6)
import { portalReader, type PortalReader } from '../portal-orders/access'
import { liveDdts } from '../portal-orders/store' // owb-po-f1a: a shipment's live DDT (the ONE rule of the portal's Shipments tab)
import {
  lastVisitOf,
  openedBy,
  readAnyFile,
  readComplianceDocuments,
  readCreations,
  readGenerated,
  readInvoices,
  readIssuedDocumentsOfStyles,
  readOrderLines, // B-PR-44
  readOrders,
  readOrdersOfVersions,
  readQuotes,
  readQuoteVersions,
  readSharedFiles,
  readShipments,
  readSources,
  readStyles,
  readStylesByCode,
  type ComplianceRow,
  type GeneratedRow,
  type InvoiceRow,
  type OrderRow,
  type Reader, // B-PR-44
  type SharedFileRow,
} from './store'
// B-OP-044 (order page N6, lines-derived): the orders a shipment carries.
import { papersOnShipments } from '../../shipping/documents/read'
import { orderIdsOfShipments } from '../../shipping/shipments/orders-of'
import { actorOf, requireContext } from '../../../core/context'
import { documentChoicesOf, documentsAsks, entryKeeps, type DocumentChoiceFacts } from './bar' // N33
import { portalTimeZone } from '../../../platform/portal/clock'

/**
 * A customer's document library (B-W2b-178; SAL-086, SAL-092, QHS-111; design portal.customer.documents › Which documents,
 * All documents; the order record's Documents tab; Home's New documents). Read for one portal request:
 *
 *   1. the partner's own, in the party's scope: the files shared with its portal (AVAILABLE: fixed) and its issued invoices,
 *      then the shipments, orders, quotes and DDTs they are of
 *   2. the tenant's, as the person, for exactly those: what made each file (its copy's source, its first audit row, the
 *      generated document it is a version of), the declarations' styles and revisions, the person's last visit and what
 *      they opened, the invoices' office-only PDF and XML
 *   3. the rules (factory-domain sales/portal-documents/library): each file's kind and group, who may see it, its version
 *      and the one that replaced it, NEW
 *
 * A declaration whose revision the office WITHDREW leaves the library and names the newer one (`withdrawn`); a quality
 * document's copy the office replaced with a newer version is no longer shared with the party (B-W2b-123), so it is gone
 * from the partner's reads already: `withdrawnCopy` finds it again for the one document the person asks for, and names the
 * version that replaced it. Money shows only with the price grain (the contract marks it).
 */

/** The audit action of a portal preview or download (QHS-111: downloads logged); also what "opened" reads. */
export const DOWNLOAD_ACTION = 'customerDocuments.download'

export interface OrderRef {
  readonly id: string
  /** The office's order number (SO-…): only matched by the search, never in what the customer reads (fix-portal-numbers-1). */
  readonly number: string
  readonly customerRef: string | null
  /** fix-portal-numbers-1 (B-TH-303, plan §0.5): the customer's own order number ("Your order 12"); null: none yet. */
  readonly yourNumber: CustomerNumber | null
}

// ---- fix-portal-numbers-1 (B-TH-303; Owner decision PR-06, plan §0.5 "counts do not leak") ---------------------------------
/** An order's short reference as the customer reads it ("#12"), or null: never the office's SO-… series. */
const ownOrderRef = (order: OrderRef | null | undefined): string | null => customerRefOf('ORDER', order?.yourNumber?.seq ?? null)
/** A quote's short reference as the customer reads it ("#3"), or null: never the office's QT-… series. */
const ownQuoteRef = (quote: { readonly customerSeq: number | null } | null | undefined): string | null => customerRefOf('QUOTE', quote?.customerSeq ?? null)
// ---- end fix-portal-numbers-1

export interface ForRecord {
  readonly type: string
  readonly id: string
  readonly label: string | null
  /** The label in both languages, when it holds a word (a shipment by its delivery note). */
  readonly words?: Words
  readonly order: OrderRef | null
}

export interface FileRef {
  readonly fileId: string
  /** PDF, XML (the legal e-invoice) or FILE. */
  readonly format: 'PDF' | 'XML' | 'FILE'
  readonly name: string
  readonly contentType: string
  readonly sizeBytes: number
}

export interface LibraryEntry {
  readonly id: string
  readonly kind: PortalDocumentKind
  readonly group: DocumentGroup
  readonly title: Words
  readonly for: ForRecord | null
  readonly style: { readonly id: string; readonly code: string; readonly name: string } | null
  readonly date: Date
  readonly version: number
  readonly sha256: string
  readonly language: string | null
  readonly files: readonly FileRef[]
  readonly grossTotal: number | null
  readonly currency: string | null
  readonly expiresOn: string | null
  /** Its versions' series (null: it has none). */
  readonly series: string | null
  readonly superseded: boolean
  /** The orders it belongs to (the order's Documents tab). */
  readonly orderIds: readonly string[]
  readonly shipmentId: string | null
  /** What the conformity section needs of a declaration or leaflet. */
  readonly compliance: { readonly styleId: string; readonly revision: number; readonly certificateId: string | null } | null
  /** The source revision was withdrawn: not listed; the newer one named. */
  readonly withdrawn: { readonly replacedBy: Replacement | null } | null
  /** Filled after all entries are known. */
  replacedById: string | null
  /** A paper that was wrong and was taken back on that day (YYYY-MM-DD). */
  readonly notValidSince: string | null
  isNew: boolean
  readonly search: readonly string[]
}

/** The document that replaced another: its id when the party sees it, else only its title and version. */
export interface Replacement {
  readonly id: string | null
  readonly title: Words
  readonly version: number
}

export interface Library {
  readonly reader: PortalReader
  readonly access: DocumentAccess
  readonly entries: readonly LibraryEntry[]
  readonly lastVisitAt: Date | null
  /** The party's orders as the customer knows them (N33: the library bar names an order an entry carries, its own or a shipment's). */
  readonly orders: ReadonlyMap<string, OrderRef>
}

/** What the person holds over the portal's company and their own party. */
export function accessOf(reader: PortalReader): DocumentAccess {
  const scope = { companyId: reader.session.company.id, partyId: reader.session.partyId }
  return {
    view: can(reader.actor, PORTAL_CUSTOMER_DOCUMENTS_VIEW, scope),
    conformity: can(reader.actor, PORTAL_CUSTOMER_DOCUMENTS_CONFORMITY, scope),
    finance: can(reader.actor, PORTAL_CUSTOMER_DOCUMENTS_FINANCE, scope),
    price: reader.seesPrices,
  }
}

const uniq = <T>(values: Iterable<T | null | undefined>): T[] => [...new Set([...values].filter((value): value is T => value !== null && value !== undefined))]
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)
const int = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) ? value : null)
const formatOf = (contentType: string): FileRef['format'] => (contentType === 'application/pdf' ? 'PDF' : contentType.endsWith('/xml') ? 'XML' : 'FILE')
const day = (value: Date | null): string | null => (value ? value.toISOString().slice(0, 10) : null)

/** Reads and classifies every document of the party the library knows (also the ones the person may not see). */
export async function readLibrary(app: FastifyInstance, request: FastifyRequest, now: Date): Promise<Library> {
  const reader = portalReader(app, request)
  const access = accessOf(reader)
  const companyId = reader.session.company.id

  // 1. The partner's own.
  const own = await request.withClient(async (client) => {
    // of-fx6s (B-OF-005): no priced file without prices; s2-draft-files: a draft's only for who reads that draft.
    // By their shown names from here on: a title and the search are made of them too.
    const shared = await withoutDraftFiles(client, reader.actor, await readSharedFiles(client, companyId, access.price))
    // What one of their people wrote in a chat and that has not gone: its papers are theirs alone until then.
    const unsent = await reader.inTenant(async (tenant) => new Set([...(await unsentPortalFiles(tenant, shared.map((file) => file.id))), ...(await filesOfWaitingMails(tenant, shared.map((file) => file.id)))]))
    const listed = shared.filter((file) => !unsent.has(file.id))
    const shown = await shownNamesFor(request, listed.map((file) => file.id))
    const files = listed.map((file) => ({ ...file, originalName: shown.get(file.id)?.shown ?? file.originalName }))
    const invoices = await readInvoices(client, companyId)
    const shipments = await readShipments(client, uniq(files.filter((file) => file.recordType === 'Shipment').map((file) => file.recordId)))
    const quotes = await readQuotes(client, uniq(files.filter((file) => file.recordType === 'Quote').map((file) => file.recordId)))
    const versions = await readQuoteVersions(client, quotes.map((quote) => quote.id))
    const accepted = versions.filter((version) => version.status === 'ACCEPTED').map((version) => version.id)
    const ordersOfQuotes = await readOrdersOfVersions(client, accepted)
    // B-PR-44: an order line's files (its artwork shown to the customer) and its quote line's artwork are the order's.
    const lineOrders = await readLineOrders(client, files)
    // B-OP-044 (order page N6): a shared shipment's papers are on every order it carries (all the customer's own).
    const carried = await orderIdsOfShipments(client, shipments)
    const orderIds = uniq([
      ...files.filter((file) => file.recordType === 'SalesOrder').map((file) => file.recordId),
      ...shipments.map((shipment) => shipment.salesOrderId),
      ...[...carried.values()].flat(),
      ...invoices.map((invoice) => invoice.salesOrderId),
      ...lineOrders.values(), // B-PR-44
    ])
    const orders = [...(await readOrders(client, orderIds)), ...ordersOfQuotes]
    return { files, invoices, shipments, quotes, versions, orders, lineOrders, carried }
  })

  // 2. The tenant's, for exactly those.
  const fileIds = own.files.map((file) => file.id)
  const invoiceFileIds = uniq(own.invoices.flatMap((invoice) => [invoice.pdfFileId, invoice.xmlFileId]))
  const tenant = await reader.inTenant(async (client) => {
    const sources = await readSources(client, fileIds)
    // A shipment's copy of a paper that was wrong and was taken back: marked, as on the shipment's link, and it names the right one beside it.
    // One filed in the wrong place first is named by the paper it stands for now.
    const papers = await papersOnShipments(client, own.files.filter((file) => file.recordType === 'Shipment').map((file) => file.recordId))
    const wrong = new Map(papers.wrong.map((paper) => [paper.fileId, paper]))
    for (const [fileId, documents] of papers.standsFor) {
      const source = sources.get(fileId)
      if (source?.recordType === 'ComplianceDocument' && !documents.includes(source.recordId)) sources.set(fileId, { ...source, recordId: documents[0]! })
    }
    const compliance = await readComplianceDocuments(client, uniq([...sources.values()].filter((source) => source.recordType === 'ComplianceDocument').map((source) => source.recordId)))
    const generated = await readGenerated(client, uniq([...fileIds, ...[...sources.values()].map((source) => source.id)]))
    const creations = await readCreations(client, fileIds)
    const codes = uniq([...creations.values()].map((created) => text(created.details.styleCode)))
    const byCode = await readStylesByCode(client, codes)
    const styleIds = uniq([...compliance.map((row) => row.styleId), ...byCode.map((row) => row.id), ...own.files.filter((file) => file.recordType === 'Style').map((file) => file.recordId)])
    const styles = await namedFor(client, await readStyles(client, styleIds), reader.locale)
    const everyName = await everyNameOf(client, styleIds)
    const withdrawnStyles = uniq(compliance.filter((row) => row.status === 'WITHDRAWN').map((row) => row.styleId))
    const issued = await readIssuedDocumentsOfStyles(client, withdrawnStyles)
    const invoiceFiles = invoiceFileIds.length > 0 ? await client.storedFile.findMany({ where: { id: { in: invoiceFileIds }, status: 'AVAILABLE' }, select: { id: true, originalName: true, contentType: true, sizeBytes: true, sha256: true } }) : []
    const opened = await openedBy(client, reader.session.userId, DOWNLOAD_ACTION)
    const lastVisitAt = reader.session.preview ? null : await lastVisitOf(client, reader.session.userId, reader.session)
    // fix-pr-4 (the brand wall; the threads lane's one content rule): an old copy whose content is another customer's (its source's
    // record, a copy of a copy …) is never listed, counted or opened — left out as if it were not there.
    // N22 (session 6): and, for a designer, a shipment's papers unless the Admin shares the addresses.
    const walled = new Set([...(await contentWalledFor(client, reader.session.partyId, fileIds)), ...(await shippingPapersHeld(client, { actor: reader.actor, partyId: reader.session.partyId }, fileIds))])
    return { sources, wrong, compliance, generated, creations, byCode, styles, everyName, issued, invoiceFiles, opened, lastVisitAt, walled }
  })
  // The DDTs the shipment copies are of (the partner reads its own DDTs).
  const ddtIds = uniq([...tenant.creations.values()].filter((created) => created.details.documentKind === 'DDT').map((created) => text(created.details.documentId)))
  const ddts = ddtIds.length > 0 ? await request.withClient((client) => client.ddt.findMany({ where: { id: { in: ddtIds } }, select: { id: true, number: true } })) : []

  // 3. The rules.
  const shipmentOf = new Map(own.shipments.map((row) => [row.id, row]))
  const orderOf = new Map(own.orders.map((row) => [row.id, row]))
  const quoteOf = new Map(own.quotes.map((row) => [row.id, row]))
  const complianceOf = new Map(tenant.compliance.map((row) => [row.id, row]))
  const generatedOf = new Map(tenant.generated.map((row) => [row.fileId, row]))
  const styleOf = new Map(tenant.styles.map((row) => [row.id, row]))
  const styleByCode = new Map(tenant.byCode.map((row) => [row.code, row.id]))
  const ddtNumber = new Map(ddts.map((row) => [row.id, row.number]))
  // owb-po-f1a (the brand wall, plan §0.5): a document made for a shipment that prints the office's shipment number (SH-…: its
  // certificate of conformity, inspection report) is titled by the shipment's DDT, else by its order's own number. A document with a
  // number of its own (a proforma's PF-…) keeps it.
  const shipmentIds = uniq([...own.shipments.map((row) => row.id), ...tenant.generated.filter((row) => row.recordType === 'Shipment').map((row) => row.recordId)])
  const { ddtOfShipment, officeNumberOf } = await reader.inTenant(async (client) => ({
    ddtOfShipment: await liveDdts(client, shipmentIds),
    officeNumberOf: new Map((shipmentIds.length > 0 ? await client.shipment.findMany({ where: { id: { in: shipmentIds } }, select: { id: true, number: true } }) : []).map((row) => [row.id, row.number] as const)),
  }))
  const shipmentRef = (shipmentId: string): string | Words | null => {
    const ddt = ddtOfShipment.get(shipmentId)
    return ddt ? { it: `DDT ${ddt.number}`, en: `Delivery note ${ddt.number}` } : ownOrderRef(orderRef(shipmentOf.get(shipmentId)?.salesOrderId))
  }
  const orderRef = (id: string | null | undefined): OrderRef | null => {
    const order = id ? orderOf.get(id) : undefined
    return order ? { id: order.id, number: order.number, customerRef: order.customerRef, yourNumber: customerNumberOf('ORDER', order.customerSeq) /* fix-portal-numbers-1 */ } : null
  }
  const orderOfVersion = new Map(own.orders.filter((order) => order.quoteVersionId).map((order) => [order.quoteVersionId!, order]))

  // A file's first version is in its series once a later version names it (or once it was superseded).
  const seriesRoots = new Set(own.files.flatMap((file) => (file.seriesId ? [file.seriesId] : [])))
  const entries: LibraryEntry[] = []
  for (const file of own.files) {
    if (tenant.walled.has(file.id)) continue // fix-pr-4
    const source = tenant.sources.get(file.id) ?? null
    const compliance = source?.recordType === 'ComplianceDocument' ? (complianceOf.get(source.recordId) ?? null) : null
    const generated = (source ? generatedOf.get(source.id) : undefined) ?? generatedOf.get(file.id) ?? null
    const created = tenant.creations.get(file.id) ?? null
    const quote = file.recordType === 'Quote' ? (quoteOf.get(file.recordId) ?? null) : null
    const version = quote ? (own.versions.find((row) => row.quoteId === quote.id && row.documentSha256 === file.sha256) ?? null) : null
    const kind = kindOfFile({
      recordType: file.recordType,
      fileKind: file.kind,
      category: file.category,
      created,
      source: source ? { complianceKind: compliance?.kind ?? null, generatedKind: generatedOf.get(source.id)?.kind ?? null } : null,
      generatedKind: generatedOf.get(file.id)?.kind ?? null,
      quoteAccepted: version ? version.status === 'ACCEPTED' : null,
    })
    if (kind === null) continue
    const styleId = compliance?.styleId ?? styleByCode.get(text(created?.details.styleCode) ?? '') ?? (file.recordType === 'Style' ? file.recordId : null)
    const style = styleId ? (styleOf.get(styleId) ?? null) : null
    const forRecord = forOf(file, { shipmentOf, shipmentRef, orderRef, quote, orderOfQuote: version ? (orderOfVersion.get(version.id) ?? null) : null, style, /* B-PR-44 */ lineOrder: own.lineOrders.get(file.id) ?? null })
    const revision = compliance?.revision ?? int(created?.details.revision)
    const inSeries = file.seriesId !== null || file.supersededAt !== null || seriesRoots.has(file.id)
    const versionNo = inSeries ? file.versionNo : (compliance?.revision ?? generated?.version ?? version?.revision ?? int(created?.details.version) ?? file.versionNo)
    const series = inSeries ? `file:${file.seriesId ?? file.id}` : version ? `quote:${version.quoteId}` : generated ? `generated:${generated.recordType}:${generated.recordId}:${generated.kind}` : null
    const reference =
      kind === 'DDT'
        ? (ddtNumber.get(text(created?.details.documentId) ?? '') ?? null)
        : kind === 'ORDER_CONFIRMATION'
          ? (ownOrderRef(forRecord?.order) ?? ownQuoteRef(quote)) // fix-portal-numbers-1: the customer's own numbers
          : kind === 'QUOTE'
            ? ownQuoteRef(quote) // fix-portal-numbers-1
            : (compliance?.number ?? (generated?.recordType === 'Shipment' && generated.number === officeNumberOf.get(generated.recordId) ? shipmentRef(generated.recordId) : (generated?.number ?? null))) // owb-po-f1a
    // What it is of: its number or style (and a declaration's revision); a document with neither is named by its file.
    const byFile = kind === 'OTHER' || kind === 'PROOF' || kind === 'FISCAL_DOCUMENT' || (reference === null && style === null)
    const titleParts = byFile ? [file.originalName] : [reference, style?.code, revision !== null && (kind === 'DECLARATION_OF_CONFORMITY' || kind === 'USER_INFORMATION') ? `v${revision}` : null]
    entries.push({
      id: file.id,
      kind,
      group: groupOf(kind),
      title: titleOf(kind, titleParts),
      for: forRecord,
      style: style ? { id: style.id, code: style.code, name: style.name } : null,
      date: file.availableAt ?? file.createdAt,
      version: versionNo,
      sha256: file.sha256,
      language: compliance?.language ?? generated?.language ?? version?.language ?? text(created?.details.language),
      files: [{ fileId: file.id, format: formatOf(file.contentType), name: file.originalName, contentType: file.contentType, sizeBytes: file.sizeBytes }],
      grossTotal: null,
      currency: null,
      expiresOn: day(file.expiresOn),
      series,
      superseded: file.supersededAt !== null,
      // B-OP-044: a shipment's paper is on every order it carries.
      orderIds: uniq([forRecord?.order?.id, ...(file.recordType === 'Shipment' ? (own.carried.get(file.recordId) ?? []) : [])]),
      shipmentId: file.recordType === 'Shipment' ? file.recordId : null,
      compliance: compliance && (kind === 'DECLARATION_OF_CONFORMITY' || kind === 'USER_INFORMATION') ? { styleId: compliance.styleId, revision: compliance.revision, certificateId: compliance.certificateId } : null,
      withdrawn: compliance?.status === 'WITHDRAWN' ? { replacedBy: null } : null,
      notValidSince: tenant.wrong.get(file.id)?.on ?? null,
      replacedById: null,
      isNew: false,
      // fix-portal-numbers-1: the office's order and quote numbers are only matched (printed on the papers the customer holds).
      // owb-po-f1b: a shipment's office number (printed on its papers) is only matched, never shown.
      search: [file.originalName, forRecord?.label, file.recordType === 'Shipment' ? shipmentOf.get(file.recordId)?.number : null, forRecord?.order?.number, forRecord?.order?.customerRef, style?.code, style?.name, ...(style ? (tenant.everyName.get(style.id) ?? []) : []), reference, quote?.number].filter((value): value is string => typeof value === 'string'),
    })
  }

  const invoiceFileOf = new Map(tenant.invoiceFiles.map((row) => [row.id, row]))
  const invoiceOf = new Map(own.invoices.map((row) => [row.id, row]))
  for (const invoice of own.invoices) entries.push(...invoiceEntry(invoice, { invoiceFileOf, invoiceOf, orderRef }))

  // Versions: each earlier version names the current one of its series.
  const replaced = replacementsOf(entries.filter((entry) => !entry.withdrawn).map((entry) => ({ id: entry.id, series: entry.series, order: entry.version, superseded: entry.superseded })))
  for (const entry of entries) entry.replacedById = replaced.get(entry.id) ?? null
  // A wrong paper names the right one of the same product and kind on the same shipment, once that is there: in its language, else in the one there is.
  for (const entry of entries) {
    const paper = tenant.wrong.get(entry.id)
    const right = paper ? entries.filter((other) => other.notValidSince === null && !other.withdrawn && other.shipmentId === paper.shipmentId && other.kind === entry.kind && other.compliance?.styleId === paper.styleId) : []
    if (paper) entry.replacedById = (right.find((other) => other.language === paper.language) ?? right[0])?.id ?? null
  }
  // A withdrawn declaration names the newest issued revision of its style, kind and language (its copy when shared).
  for (const [index, entry] of entries.entries()) {
    if (!entry.withdrawn) continue
    const source = tenant.compliance.find((row) => row.id === tenant.sources.get(entry.id)?.recordId)
    entries[index] = { ...entry, withdrawn: { replacedBy: source ? newerDeclaration(source, tenant.issued, entries) : null } }
  }
  for (const entry of entries) entry.isNew = !entry.withdrawn && entry.notValidSince === null && entry.replacedById === null && isNew({ availableAt: entry.date, lastVisitAt: tenant.lastVisitAt, opened: entry.files.some((ref) => tenant.opened.has(ref.fileId)), now })
  const orders = new Map(own.orders.flatMap((order) => { const ref = orderRef(order.id); return ref ? [[order.id, ref] as const] : [] }))
  return { reader, access, entries, lastVisitAt: tenant.lastVisitAt, orders }
}

// ---- B-PR-44 ------------------------------------------------------------------------------------------------------------
/**
 * The order each shared file of an order line belongs to, read in the party's scope (row-level security: its own lines, quote
 * lines and orders only; the database keeps a file shared with a party a file of that party's own record): a SalesOrderLine's
 * file → the line's order; a QuoteLine's artwork → the order of the line made from that quote line or from the same line (seq
 * and style) on another version of its quote — the artwork travels without a copy (modules/sales/configurator `artworkOf`).
 */
async function readLineOrders(client: Reader, files: readonly SharedFileRow[]): Promise<Map<string, string>> {
  const byFile = new Map<string, string>()
  const lineFiles = files.filter((file) => file.recordType === 'SalesOrderLine')
  if (lineFiles.length > 0) {
    const orderOfLine = new Map((await readOrderLines(client, uniq(lineFiles.map((file) => file.recordId)))).map((line) => [line.id, line.orderId]))
    for (const file of lineFiles) {
      const orderId = orderOfLine.get(file.recordId)
      if (orderId) byFile.set(file.id, orderId)
    }
  }
  const quoteFiles = files.filter((file) => file.recordType === 'QuoteLine')
  if (quoteFiles.length === 0) return byFile
  const asked = await client.quoteLine.findMany({ where: { id: { in: uniq(quoteFiles.map((file) => file.recordId)) } }, select: { id: true, versionId: true, seq: true, styleId: true } })
  const askedVersions = asked.length === 0 ? [] : await client.quoteVersion.findMany({ where: { id: { in: uniq(asked.map((line) => line.versionId)) } }, select: { quoteId: true } })
  const versions = askedVersions.length === 0 ? [] : await client.quoteVersion.findMany({ where: { quoteId: { in: uniq(askedVersions.map((version) => version.quoteId)) } }, select: { id: true, quoteId: true } })
  const quoteOf = new Map(versions.map((version) => [version.id, version.quoteId]))
  const keyOf = (line: { readonly versionId: string; readonly seq: number; readonly styleId: string }): string => `${quoteOf.get(line.versionId) ?? ''}|${line.seq}|${line.styleId}`
  const siblings = versions.length === 0 ? [] : await client.quoteLine.findMany({ where: { versionId: { in: versions.map((version) => version.id) } }, select: { id: true, versionId: true, seq: true, styleId: true } })
  const made = siblings.length === 0 ? [] : await client.salesOrderLine.findMany({ where: { quoteLineId: { in: siblings.map((line) => line.id) } }, select: { quoteLineId: true, orderId: true }, orderBy: [{ orderId: 'asc' }] })
  const keyOfSibling = new Map(siblings.map((line) => [line.id, keyOf(line)]))
  const orderOfKey = new Map<string, string>()
  for (const line of made) {
    const key = line.quoteLineId ? keyOfSibling.get(line.quoteLineId) : undefined
    if (key && !orderOfKey.has(key)) orderOfKey.set(key, line.orderId)
  }
  const askedById = new Map(asked.map((line) => [line.id, line]))
  for (const file of quoteFiles) {
    const line = askedById.get(file.recordId)
    const orderId = line ? orderOfKey.get(keyOf(line)) : undefined
    if (orderId) byFile.set(file.id, orderId)
  }
  return byFile
}
// ---- end B-PR-44

/** What the document is for: its record, labelled, and the order it belongs to. */
function forOf(
  file: SharedFileRow,
  facts: {
    readonly shipmentOf: Map<string, { readonly number: string; readonly salesOrderId: string }>
    /** owb-po-f1b: a shipment as the customer names it (its DDT, else its order's own number), never the office's SH-…. */
    readonly shipmentRef: (shipmentId: string) => string | Words | null
    readonly orderRef: (id: string | null | undefined) => OrderRef | null
    readonly quote: { readonly id: string; readonly number: string; readonly customerSeq: number | null } | null
    readonly orderOfQuote: OrderRow | null
    readonly style: { readonly code: string } | null
    /** B-PR-44: the order a file of an order line (or of the quote line it was made from) belongs to. */
    readonly lineOrder: string | null
  },
): ForRecord {
  const base = { type: file.recordType, id: file.recordId }
  switch (file.recordType) {
    // ---- B-PR-44 (production plan L16: the order tab shows the files shared on the order AND its lines): a line's artwork, or the
    // artwork of the quote line it was made from, is listed under the line's order (labelled with the order's number).
    case 'SalesOrderLine':
    case 'QuoteLine': {
      const order = facts.orderRef(facts.lineOrder)
      return { ...base, label: ownOrderRef(order) /* fix-portal-numbers-1: never the office's SO-… */, order }
    }
    // ---- end B-PR-44
    case 'Shipment': {
      const shipment = facts.shipmentOf.get(file.recordId)
      const named = facts.shipmentRef(file.recordId) // owb-po-f1b: never the office's SH-…
      return { ...base, label: named === null || typeof named === 'string' ? named : named.it, ...(named !== null && typeof named === 'object' ? { words: named } : {}), order: facts.orderRef(shipment?.salesOrderId) }
    }
    case 'SalesOrder': {
      const order = facts.orderRef(file.recordId)
      return { ...base, label: ownOrderRef(order) /* fix-portal-numbers-1 */, order }
    }
    case 'Quote':
      // fix-portal-numbers-1: the quote and its order by the customer's own numbers.
      return { ...base, label: ownQuoteRef(facts.quote), order: facts.orderOfQuote ? facts.orderRef(facts.orderOfQuote.id) : null }
    case 'Style':
      return { ...base, label: facts.style?.code ?? null, order: null }
    default:
      return { ...base, label: null, order: null }
  }
}

/** An issued invoice or credit note: one document, its PDF copy and its XML (the legal e-invoice). */
function invoiceEntry(
  invoice: InvoiceRow,
  facts: {
    readonly invoiceFileOf: Map<string, { readonly id: string; readonly originalName: string; readonly contentType: string; readonly sizeBytes: number; readonly sha256: string }>
    readonly invoiceOf: Map<string, InvoiceRow>
    readonly orderRef: (id: string | null | undefined) => OrderRef | null
  },
): LibraryEntry[] {
  const files = [invoice.pdfFileId, invoice.xmlFileId].flatMap((id) => {
    const row = id ? facts.invoiceFileOf.get(id) : undefined
    return row ? [{ fileId: row.id, format: formatOf(row.contentType), name: row.originalName, contentType: row.contentType, sizeBytes: row.sizeBytes, sha256: row.sha256 }] : []
  })
  // Its files are made when it is issued; until they are there it has nothing to open.
  if (files.length === 0 || !invoice.number) return []
  const kind = kindOfInvoice(invoice.docType)
  const credited = invoice.creditOfId ? facts.invoiceOf.get(invoice.creditOfId) : undefined
  const order = facts.orderRef(invoice.salesOrderId ?? credited?.salesOrderId)
  // fix-portal-numbers-1: an invoice keeps its legal number; its order is named by the customer's own number.
  const forRecord: ForRecord = credited ? { type: 'Invoice', id: credited.id, label: credited.number, order } : order ? { type: 'SalesOrder', id: order.id, label: ownOrderRef(order), order } : { type: 'Invoice', id: invoice.id, label: invoice.number, order: null }
  return [
    {
      id: files[0]!.fileId,
      kind,
      group: groupOf(kind),
      title: titleOf(kind, [invoice.number]),
      for: forRecord,
      style: null,
      date: invoice.issuedAt ?? invoice.issueDate ?? new Date(0),
      version: 1,
      sha256: files[0]!.sha256,
      language: null,
      files: files.map(({ sha256: _sha256, ...ref }) => ref),
      grossTotal: invoice.grossTotal,
      currency: invoice.currency,
      expiresOn: null,
      series: null,
      superseded: false,
      orderIds: uniq([order?.id]),
      shipmentId: null,
      compliance: null,
      withdrawn: null,
      notValidSince: null,
      replacedById: null,
      isNew: false,
      search: [invoice.number, credited?.number, order?.number, order?.customerRef].filter((value): value is string => typeof value === 'string'),
    },
  ]
}

/** The newest issued revision of a withdrawn declaration's style, kind and language, with its copy when the party has one. */
function newerDeclaration(withdrawn: ComplianceRow, issued: readonly ComplianceRow[], entries: readonly LibraryEntry[]): Replacement | null {
  const newer = issued.filter((row) => row.styleId === withdrawn.styleId && row.kind === withdrawn.kind && row.language === withdrawn.language && row.revision > withdrawn.revision).sort((a, b) => b.revision - a.revision)[0]
  if (!newer) return null
  const kind = newer.kind as PortalDocumentKind
  const copy = entries.find((entry) => !entry.withdrawn && entry.compliance?.styleId === newer.styleId && entry.kind === kind && entry.compliance.revision === newer.revision)
  return { id: copy?.id ?? null, title: copy?.title ?? titleOf(kind, [newer.number, `v${newer.revision}`]), version: newer.revision }
}

// ---- views ---------------------------------------------------------------------------------------------------------

/** One document as the answers show it (money only when the role sees prices: the contract drops it otherwise). */
export function documentView(entry: LibraryEntry, entries: ReadonlyMap<string, LibraryEntry>) {
  const replacedBy = entry.replacedById ? entries.get(entry.replacedById) : undefined
  return {
    id: entry.id,
    kind: entry.kind,
    kindWords: KIND_RULES[entry.kind].words,
    group: entry.group,
    title: entry.title,
    // fix-portal-numbers-1 (B-TH-303): the order by its PO and the customer's own number; the office's number never leaves.
    for: entry.for ? { ...entry.for, order: entry.for.order ? { id: entry.for.order.id, customerRef: entry.for.order.customerRef, yourNumber: entry.for.order.yourNumber } : null } : null,
    style: entry.style ? { code: entry.style.code, name: entry.style.name } : null,
    date: toUtcIso(entry.date),
    version: entry.version,
    sha256: entry.sha256,
    fingerprint: fingerprintOf(entry.sha256),
    language: entry.language,
    current: entry.replacedById === null && entry.notValidSince === null,
    notValidSince: entry.notValidSince,
    replacedBy: replacedBy ? { id: replacedBy.id, title: replacedBy.title, version: replacedBy.version } : null,
    new: entry.isNew,
    expiresOn: entry.expiresOn,
    files: entry.files.map((ref) => ({ ...ref })),
    grossTotal: asMoney('price', entry.grossTotal),
    currency: entry.currency,
  }
}

export interface ListQuery {
  readonly group: LibraryChip
  readonly q?: string | undefined
  readonly orderId?: string | undefined
  readonly shipmentId?: string | undefined
  readonly versions: 'current' | 'all'
  readonly new: 'true' | 'false'
  /** N33: the bar's term. */
  readonly f?: string | undefined
  readonly limit: number
  readonly offset: number
}

const LIVE = { events: ['partner_notification.created'] }

/** What the documents page itself lists: also a paper that was wrong, marked (never a withdrawn one). Only a page that draws the mark asks this. */
export const markedEntries = (library: Library): LibraryEntry[] => library.entries.filter((entry) => !entry.withdrawn && maySee(library.access, entry.group))
/** The entries the person may see and use: never a withdrawn one, never one that was wrong. The order's page, the ZIP and every other reader ask this. */
export const visibleEntries = (library: Library): LibraryEntry[] => markedEntries(library).filter((entry) => entry.notValidSince === null)

/** GET /portal/customer-documents: the library with its chips (the groups the person sees), newest first. */
export async function listDocuments(app: FastifyInstance, request: FastifyRequest, query: ListQuery, now: Date) {
  // N33: the bar's term is read first (400 / 403 before any read), and kept after every wall, before the chips, the count and the page.
  const asks = documentsAsks(actorOf(requireContext(request)), query.f)
  const zone = await portalTimeZone(request)
  const keeps = entryKeeps(asks, businessDate(now, zone), zone)
  const library = await readLibrary(app, request, now)
  const groups = groupsFor(library.access)
  if (query.group !== 'ALL' && !groups.includes(query.group)) throw new ValidationError('That kind of documents is not part of your access.', [{ path: 'querystring/group', ...inWords('Not one of the groups your role sees.', 'Il vostro accesso non comprende questi documenti: chiedete al vostro amministratore.') }], 'Il vostro accesso non comprende questo tipo di documenti.')
  const byId = new Map(library.entries.map((entry) => [entry.id, entry]))
  const searched = markedEntries(library).filter(
    (entry) =>
      (query.versions === 'all' || entry.replacedById === null) &&
      (!query.orderId || entry.orderIds.includes(query.orderId)) &&
      (!query.shipmentId || entry.shipmentId === query.shipmentId) &&
      (query.new !== 'true' || entry.isNew) &&
      keeps(entry) &&
      matchesSearch(query.q, [entry.title.it, entry.title.en, KIND_RULES[entry.kind].words.it, KIND_RULES[entry.kind].words.en, ...entry.search]),
  )
  const inGroup = searched.filter((entry) => query.group === 'ALL' || entry.group === query.group).sort(byNewest)
  const chips = [
    { chip: 'ALL' as const, words: ALL_WORDS, count: searched.length },
    ...groups.map((group) => ({ chip: group, words: GROUP_RULES[group].words, count: searched.filter((entry) => entry.group === group).length })),
  ]
  return {
    asOf: toUtcIso(now),
    seesPrices: library.access.price,
    group: query.group,
    chips,
    count: inGroup.length,
    newCount: visibleEntries(library).filter((entry) => entry.isNew).length,
    lastVisitAt: library.lastVisitAt ? toUtcIso(library.lastVisitAt) : null,
    items: inGroup.slice(query.offset, query.offset + query.limit).map((entry) => documentView(entry, byId)),
    live: LIVE,
  }
}

/** N33: the choices of the library's bar — the library read as the list reads it, the session's party, only what this person sees. */
export async function documentChoiceFacts(app: FastifyInstance, request: FastifyRequest, now: Date): Promise<DocumentChoiceFacts> {
  const library = await readLibrary(app, request, now)
  return documentChoicesOf(markedEntries(library), library.orders)
}

/** The entry a file of the library belongs to (a document's PDF or XML), or null. */
export const entryOfFile = (library: Library, fileId: string): LibraryEntry | null => library.entries.find((entry) => entry.files.some((ref) => ref.fileId === fileId)) ?? null

/**
 * A quality document's copy the office withdrew from the party (B-W2b-123: a newer version shared on the same shipment
 * unshares the older copy): read in the tenant's scope, only when it was a copy on one of the party's own shipments; named
 * with the version that replaced it (the party's current copy of the same document, when it has one).
 */
export async function withdrawnCopy(request: FastifyRequest, library: Library, fileId: string): Promise<{ readonly title: Words; readonly version: number; readonly replacedBy: Replacement | null } | null> {
  const row = await library.reader.inTenant((client) => readAnyFile(client, fileId))
  if (!row || row.recordType !== 'Shipment' || row.visibility.includes('PARTNER') || !row.sourceFileId) return null
  // The shipment is the party's own: the partner's scope must see it.
  const own = await request.withClient((client) => readShipments(client, [row.recordId]))
  if (own.length === 0 || own[0]!.companyId !== library.reader.session.company.id) return null
  const generated: GeneratedRow | undefined = (await library.reader.inTenant((client) => readGenerated(client, [row.sourceFileId!])))[0]
  if (!generated) return null
  const kind = kindOfFile({ recordType: 'Shipment', fileKind: 'DOCUMENT', category: null, created: null, source: { complianceKind: null, generatedKind: generated.kind }, generatedKind: null, quoteAccepted: null })
  if (kind === null || !maySee(library.access, groupOf(kind))) return null
  const series = `generated:${generated.recordType}:${generated.recordId}:${generated.kind}`
  const current = visibleEntries(library).find((entry) => entry.series === series && entry.replacedById === null && entry.version > generated.version)
  return { title: titleOf(kind, [generated.number]), version: generated.version, replacedBy: current ? { id: current.id, title: current.title, version: current.version } : null }
}

/** GET /portal/customer-documents/:fileId: one document with its other versions; a withdrawn one names the newer. */
export async function oneDocument(app: FastifyInstance, request: FastifyRequest, fileId: string, now: Date) {
  const library = await readLibrary(app, request, now)
  const byId = new Map(library.entries.map((entry) => [entry.id, entry]))
  const entry = entryOfFile(library, fileId)
  if (entry && maySee(library.access, entry.group)) {
    if (entry.withdrawn) return { document: null, withdrawn: { title: entry.title, version: entry.version, replacedBy: entry.withdrawn.replacedBy }, versions: [], live: LIVE }
    const versions = entry.series ? markedEntries(library).filter((other) => other.series === entry.series).sort((a, b) => b.version - a.version || byNewest(a, b)) : [entry]
    return { document: documentView(entry, byId), withdrawn: null, versions: versions.map((other) => documentView(other, byId)), live: LIVE }
  }
  if (!entry) {
    const withdrawn = await withdrawnCopy(request, library, fileId)
    if (withdrawn) return { document: null, withdrawn, versions: [], live: LIVE }
  }
  throw new NotFoundError('Document not found.', 'Il documento non si trova.')
}
