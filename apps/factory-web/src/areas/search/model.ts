import type { SearchMatch, SearchResult } from '@nexus/factory-domain/search/contracts'
import { SEARCH_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin' // N33
import { addressBar, termOfAddress } from '../../list-frame/filters/model'
import { recordAddress } from '../../lib/records/record-links'
import { companyPrefix } from '../../lib/session/session'

/**
 * The search screens' pure rules (B-W2a-32; SCR-004 the palette's Records group, SCR-248 All results): where a result
 * opens, the page's address terms, the words a type or status is said with, the numbers copied from a selection.
 */

/** The record types the index holds today (one indexer each, apps/factory-api platform/search/indexers/). */
export const SEARCH_TYPES = ['SalesOrder', 'Quote', 'Party', 'Style', 'Item', 'PurchaseOrder', 'WorkOrder', 'Lot', 'Hide', 'GoodsReceipt', 'Shipment', 'Invoice', /* B-W2a-83 */ 'ReturnAuthorisation', 'RepairOrder', 'Complaint', 'SupplierClaim',
  // B-W2b-23: every other W1 and W2a record type.
  'Payment', 'SupplierInvoice', 'Inspection', 'QualityHold', 'Nonconformance', 'Certificate', 'LabelTemplate', 'PpeRegisterEntry', 'StockCount', 'Location', 'Ddt', 'SubcontractOrder', 'Operation', 'SizeScale', 'Machine', 'MaintenanceJob',
  // B-W2b-149: an incident, near miss or hazard (by its number, anonymised).
  'Incident',
  // B-W2b-104: an inspection plan (by its code).
  'InspectionPlan',
  // B-W2b-119: a CAPA or an 8D (B-W2b-108's indexer).
  'Capa',
  // B-W2b-129: a cut order (B-W2b-112's indexer).
  'CutOrder',
  // B-W2b-261: a sample round (its indexer comes with its page).
  'SampleRound',
  // B-W2b-247: a library colour and a private-label brand's branding set.
  'Colour', 'BrandingSet',
  // B-W2b-244: a change request and a change order (their indexers come with Changes & versions).
  'ChangeRequest', 'ChangeOrder',
  // B-W2b-274: a point of measure and a grade rule (B-W2b-224's indexers; they open on Sizes & measurements, B-W2b-240).
  'PointOfMeasure', 'GradeRule',
  // B-W2b-322: an inquiry (B-W2b-295's indexer; it opens its full page, Sales › Inquiries).
  'Inquiry',
  // B-W2b-353: a service case (B-W2b-345's indexer; it opens its page, Sales › Warranty & service).
  'ServiceCase',
  // B-W2b-361: a product-safety report (B-W2b-351's indexer; it opens its page under Compliance › PPE register & recalls, B-W2b-357).
  'ProductSafetyReport',
  // B-W2b-383: a transfer between sites (its indexer; it opens its page, Warehouse › Transfers).
  'TransferOrder',
  // B-TH-261 follow-up (B-TH-040's indexer, #1545): a catalogue order a customer sent from its portal (orders.view; it opens beside the
  // Incoming list with its thread).
  'PortalOrderRequest',
  // B-TH-252: a project (B-TH-066's indexer, by number or name; it opens its page, Products › Development › Projects).
  'Project'] as const

/** The status codes the search catalogue says in words (`search:status.<code>`); another code is not shown. */
export const STATUS_CODES: ReadonlySet<string> = new Set([
  'PROSPECT', 'ACTIVE', 'BLOCKED', 'ARCHIVED', 'DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED',
  'CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED', 'CLOSED', 'CHANGES_PROPOSED', 'PARTLY_RECEIVED', 'RECEIVED',
  'RELEASED', 'IN_PROGRESS', 'COMPLETED', 'ON_HOLD', 'QUARANTINE', 'REJECTED', 'OPEN', 'POSTED', 'REVERSED', 'PACKED', 'DELIVERED', 'RETURNED',
  'ISSUED', 'NOT_DELIVERABLE', 'ERROR',
  // B-W2a-83: a customer return, a repair, a complaint.
  'REQUESTED', 'AUTHORISED', 'INSPECTED', 'AWAITING_GOODS', 'ESTIMATED', 'IN_REPAIR', 'REPAIRED', 'NEW', 'TRIAGED', 'INVESTIGATING', 'ANSWERED',
  // B-W2b-23: payments, supplier invoices, inspections, NCRs, certificates, label templates, counts, subcontract orders,
  // machines and maintenance jobs.
  'VOIDED', 'PAID', 'DISPUTED', 'PASSED', 'FAILED', 'CONTAINED', 'DECIDED', 'VALID', 'SUSPENDED', 'WITHDRAWN', 'RETIRED', 'COUNTING', 'SUBMITTED',
  'APPLIED', 'SIGNED_OFF', 'AT_WORKSHOP', 'RUNNING', 'DOWN', 'UNDER_MAINTENANCE', 'DO_NOT_USE', 'PLANNED', 'WAITING_PARTS', 'HANDED_BACK',
  // A quality hold in force (its indexer says ACTIVE as HELD).
  'HELD',
  // B-W2b-119: a CAPA's and an 8D's stages (CLOSED and CANCELLED are above).
  'PLAN', 'ACT', 'CHECK', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8',
  // B-W2b-129: a cut order's (PLANNED, RELEASED, IN_PROGRESS and CANCELLED are above).
  'CUT', 'RECONCILED',
  // B-W2b-261: a sample round's stages (REQUESTED, SENT, DECIDED and CANCELLED are above).
  'IN_MAKING', 'UNDER_REVIEW',
  // B-W2b-244: a change request's (OPEN, ACCEPTED, REJECTED and a change order's are above).
  'IN_REVIEW', 'DONE',
  // B-W2b-322: an inquiry's (NEW and DECLINED are above).
  'ASSIGNED', 'NEED_INFO', 'QUOTED', 'LOST',
  // B-W2b-353: a service case's (NEW, OPEN and CLOSED are above).
  'WAITING_CUSTOMER', 'WAITING_PART', 'RESOLVED',
  // B-W2b-361: a product-safety report's (NEW and CLOSED are above).
  'ASSESSING',
  // B-TH-261 follow-up: a catalogue order's (SENT, ACCEPTED and WITHDRAWN are above; a DRAFT is never indexed).
  'REFUSED',
])

/** The areas whose name the shell's navigation says (`shell:nav.<area>.area`). */
export const AREAS: ReadonlySet<string> = new Set(['home', 'sales', 'products', 'planning', 'purchasing', 'warehouse', 'production', 'quality', 'compliance', 'finance', /* B-W2b-23 */ 'plant', 'admin'])

const KNOWN_TYPES: ReadonlySet<string> = new Set(SEARCH_TYPES)

/** `search:type.<type>` (a type a later step indexes before its words exist is "Record"). */
export const typeKey = (type: string): string => `type.${KNOWN_TYPES.has(type) ? type : 'other'}`
export const chipKey = (type: string): string => `chip.${KNOWN_TYPES.has(type) ? type : 'other'}`
/** `search:status.<code>`, or null for a code without words. */
export const statusKey = (code: string | null): string | null => (code && STATUS_CODES.has(code) ? `status.${code}` : null)
export const areaKey = (area: string): string | null => (AREAS.has(area) ? `shell:nav.${area}.area` : null)
export const whyKey = (match: SearchMatch): string => `why.${match}`

/**
 * A record's second page by the area it was found in (the page as OFFICE_PAGES names it; its one dynamic segment is the
 * record's id): a party that only supplies opens on the buying side.
 */
const AREA_PAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  Party: Object.freeze({ purchasing: '/purchasing/suppliers/[partyId]' }),
})

export interface Place {
  /** The Office pages that are built (OFFICE_PAGES). */
  built: ReadonlySet<string>
  /** The companies the person may switch to (id → code), and the screen's own company code. */
  companies: readonly { id: string; code: string }[]
  company: string
}

/** Where a result opens: its company's Office (the screen's when it has none) and its record page or panels. */
export function resultHref(result: Pick<SearchResult, 'recordType' | 'recordId' | 'number' | 'title' | 'companyId' | 'siteId' | 'area'>, place: Place): string {
  const code = (result.companyId && place.companies.find((company) => company.id === result.companyId)?.code) || place.company
  const second = AREA_PAGES[result.recordType]?.[result.area]
  const address =
    second && place.built.has(second)
      ? second.replace(/\[[^\]/]+\]/, encodeURIComponent(result.recordId))
      : recordAddress({ type: result.recordType, id: result.recordId, label: result.number ?? result.title, companyId: result.companyId, siteId: result.siteId }, place.built)
  return `${companyPrefix(code)}${address}`
}

/** The company's code a result belongs to, for its row (null: every company). */
export function companyCodeOf(companyId: string | null, companies: readonly { id: string; code: string; name?: string }[]): string | null {
  if (!companyId) return null
  return companies.find((company) => company.id === companyId)?.code ?? null
}

/** The results page's address terms: `?q=`, `?type=` (one record type, the chip) and N33 `?f=`, the filter bar's. */
export interface SearchTerms {
  q: string
  type: string | null
  f: string
}

/** N33: the bar shows one record type of an address as the chip does; several are the bar's own. */
export const SEARCH_BAR = addressBar<typeof SEARCH_FILTERS, SearchTerms>(SEARCH_FILTERS, { single: { type: 'type' } })

const TYPE = /^[A-Z][A-Za-z0-9]*$/

export function readTerms(params: { get(name: string): string | null } | null | undefined): SearchTerms {
  const q = (params?.get('q') ?? '').slice(0, 200)
  const type = params?.get('type') ?? null
  return { q, type: type && TYPE.test(type) ? type : null, f: termOfAddress(params) }
}

export function termsQuery(terms: Omit<SearchTerms, 'f'> & { readonly f?: string }): string {
  const query = new URLSearchParams()
  if (terms.q.trim() !== '') query.set('q', terms.q.trim())
  if (terms.type) query.set('type', terms.type)
  if (terms.f) query.set('f', terms.f)
  const text = query.toString()
  return text ? `?${text}` : ''
}

/** The All results page for a query (full address). */
export const searchPageHref = (company: string, q: string, type: string | null = null): string => `${companyPrefix(company)}/search${termsQuery({ q, type })}`

/** The numbers of the selected results, one per line, in the order shown (results without a number are skipped). */
export function numbersOf(results: readonly Pick<SearchResult, 'recordId' | 'number'>[], selected: readonly string[]): string[] {
  const chosen = new Set(selected)
  return results.filter((result) => chosen.has(result.recordId) && result.number).map((result) => result.number!)
}

/**
 * gh-b-11 (glitch hunt 2026-12-07, BASE B27): the list after a "Show more" page arrives — its new rows after the ones shown (a row
 * already shown is not repeated). Show more asks with the request of the search on screen (the first page's AbortController, which
 * a new search — other words, another chip, Try again — aborts first): a page that arrives after that is a late page of an older
 * search and is dropped (null), so the new list and its counts stay the new search's.
 */
export function rowsAfterMore<T extends { recordId: string }>(shown: readonly T[], page: readonly T[], asked: Pick<AbortSignal, 'aborted'>): T[] | null {
  if (asked.aborted) return null
  return [...shown, ...page.filter((row) => !shown.some((seen) => seen.recordId === row.recordId))]
}

const WARNING = new Set(['PENDING_APPROVAL', 'CHANGES_PROPOSED', 'ON_HOLD', 'QUARANTINE', 'PARTLY_SHIPPED', 'PARTLY_RECEIVED', /* B-W2b-23 */ 'DISPUTED', 'SUSPENDED', 'UNDER_MAINTENANCE', 'WAITING_PARTS', 'SUBMITTED', 'HELD'])
const DANGER = new Set(['BLOCKED', 'DECLINED', 'EXPIRED', 'CANCELLED', 'REJECTED', 'NOT_DELIVERABLE', 'ERROR', 'REVERSED', 'RETURNED', /* B-W2b-23 */ 'VOIDED', 'FAILED', 'WITHDRAWN', 'DOWN', 'DO_NOT_USE', /* B-TH-261 follow-up */ 'REFUSED'])
const DONE = new Set(['ACCEPTED', 'SHIPPED', 'RECEIVED', 'RELEASED', 'COMPLETED', 'DELIVERED', 'POSTED', 'ISSUED', 'ACTIVE', 'CONFIRMED', 'APPROVED', 'INSPECTED', 'REPAIRED', 'ANSWERED', /* B-W2b-23 */ 'PAID', 'PASSED', 'VALID', 'APPLIED', 'SIGNED_OFF', 'RUNNING', 'HANDED_BACK', /* B-W2b-129 */ 'CUT', 'RECONCILED'])

/** The tone a status is drawn in (a pill): waiting, refused or stopped, done, or neutral. */
export function statusTone(code: string | null): 'neutral' | 'info' | 'success' | 'warning' | 'danger' {
  if (!code) return 'neutral'
  if (WARNING.has(code)) return 'warning'
  if (DANGER.has(code)) return 'danger'
  if (DONE.has(code)) return 'success'
  if (code === 'DRAFT' || code === 'ARCHIVED' || code === 'CLOSED' || code === 'PROSPECT' || code === 'RETIRED') return 'neutral'
  return 'info'
}

/** The view permissions of the record types the index holds: a person who holds none of them has nothing to search. */
export const SEARCH_VIEW_PERMISSIONS: readonly string[] = Object.freeze(['parties.view', 'quotes.view', 'orders.view', 'product.styles.view', 'product.materials.view', 'purchasing.view', 'workorders.view', 'inventory.stock.view', 'shipping.view', 'invoices.view', /* B-W2a-83 */ 'sales.returns.view', 'sales.repairs.view', 'quality.complaints.view',
  /* B-W2b-23 */ 'payments.view', 'payables.view', 'quality.inspections.view', 'quality.holds.view', 'quality.ncr.view', 'compliance.certificates.view', 'compliance.register.view', 'inventory.counts.view', 'inventory.locations.view', 'product.routing.view', 'plant.view',
  /* B-W2b-149 */ 'safety.incidents.view',
  /* B-W2b-104 */ 'quality.plans.view',
  /* B-W2b-119 */ 'quality.capa.view',
  /* B-W2b-129 */ 'production.cutting.view',
  /* B-W2b-261 */ 'sales.samples.view',
  /* B-W2b-244 */ 'product.changes.view',
  /* B-W2b-322 */ 'sales.inquiries.view',
  /* B-W2b-353 */ 'sales.service.view',
  /* B-W2b-361 */ 'sales.safety.view',
  /* B-TH-252: a project is read with threads.read (every office person who reads threads, decision 14) */ 'threads.read'])

export const canSearchSomething = (permissions: readonly string[]): boolean => permissions.some((permission) => SEARCH_VIEW_PERMISSIONS.includes(permission))
