import type { ListPartiesQuery } from '@nexus/factory-domain/parties/contracts'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { PARTY_KINDS, type PartyRole } from '@nexus/factory-domain/parties/rules'
import { PARTY_TAX_MODES } from '@nexus/factory-domain/parties/tax'
import { listParties } from '../../../modules/parties/parties'
import { documentCountsOf } from '../../../modules/purchasing/qualification/vault' // N33
import { barTerm, defineExportSource, type ExportColumn, dayOfRow, type FileClock, screenCompany } from '../source'
import { SUPPLIER_FILTERS } from '@nexus/factory-domain/views/filters/lists/purchasing' // N33
import { CUSTOMER_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales' // N33
// B-CL-007 (customers list): the band's door holds in the file — the work term, and the sales module's work reader registered in
// this process too (the worker runs the files; as sales-orders.ts loads customer-urgency through the orders module).
import { PARTY_WORK_GROUPS, type PartyWorkGroup } from '@nexus/factory-domain/parties/contracts'
import { dayToSay, groupToday } from '../../../core/today'
import '../../../modules/sales/orders/customer-work'

/**
 * Sales › Customers (SCR-032, `/sales/customers`) and Purchasing › Suppliers (SCR-056, `/purchasing/suppliers`): the
 * one parties list seen from each side (apps/factory-web areas/parties/_shared PartiesList + model.ts SIDES and
 * viewQuery). The address keeps the saved filter `?view=` (customers: open|active|prospects|brands|riders|invoice|vies|blocked|
 * archived|all; suppliers: open|active|prospects|suppliers|subcontractors|carriers|blocked|archived|all; nothing: open =
 * every status but archived, the side's roles), its search `?q=` and its kind / tax-mode chips `?kind=`, `?taxMode=` (F-SA-225:
 * the screen keeps them in its address too, so Export ▾ and Export N hold exactly the screen's rows). B-CL-007: Customers' band door
 * `?work=<GROUP>` too (listParties' work term, orders.view: the file holds the customers the door shows, in code order). Read through the
 * module's listParties (parties.view, its companies and parties), which also counts the view before the run. No
 * money: the Customers page's Overdue column comes from the receivables read, a read of its own, and is not part of
 * this file.
 *
 * "Full file for re-import (XLSX)": the parties importer's layout (parties.parties, key: the code) — the same importer
 * the Customers page's Import runs.
 */

type Row = Awaited<ReturnType<typeof listParties>>['parties'][number]
type Query = Omit<ListPartiesQuery, 'cursor' | 'limit'>
type Side = 'customers' | 'suppliers'
type Kind = (typeof PARTY_KINDS)[number]
type TaxMode = (typeof PARTY_TAX_MODES)[number]

const SIDE_ROLES: Readonly<Record<Side, readonly PartyRole[]>> = Object.freeze({ customers: ['CUSTOMER', 'BRAND'], suppliers: ['SUPPLIER', 'SUBCONTRACTOR', 'CARRIER'] })
const SIDE_VIEWS: Readonly<Record<Side, readonly string[]>> = Object.freeze({
  customers: ['open', 'active', 'prospects', 'brands', 'riders', 'invoice', 'vies', 'blocked', 'archived', 'all'], // B-W2b-324: riders
  suppliers: ['open', 'active', 'prospects', 'suppliers', 'subcontractors', 'carriers', 'blocked', 'archived', 'all'],
})
const VIEW_STATUSES: Readonly<Record<string, NonNullable<Query['status']>>> = Object.freeze({ active: ['ACTIVE'], prospects: ['PROSPECT'], blocked: ['BLOCKED'], archived: ['ARCHIVED'], all: ['ALL'] })
const VIEW_ROLES: Readonly<Record<string, PartyRole[]>> = Object.freeze({ brands: ['BRAND'], suppliers: ['SUPPLIER'], subcontractors: ['SUBCONTRACTOR'], carriers: ['CARRIER'] })
const VIEW_ATTENTION: Readonly<Record<string, NonNullable<Query['attention']>>> = Object.freeze({ invoice: 'INVOICE', vies: 'VIES' })
// B-W2b-324: Riders (people, design sales.customers savedRows) = the customers that are people (a team's riders and private riders).
const VIEW_KIND: Readonly<Record<string, Kind>> = Object.freeze({ riders: 'PERSON' })

const isKind = (value: string | null): value is Kind => value !== null && (PARTY_KINDS as readonly string[]).includes(value)
const isTaxMode = (value: string | null): value is TaxMode => value !== null && (PARTY_TAX_MODES as readonly string[]).includes(value)
const isWorkGroup = (value: string | null): value is PartyWorkGroup => value !== null && (PARTY_WORK_GROUPS as readonly string[]).includes(value) // B-CL-007

/** The side's query of an address (web model.ts viewQuery). */
function queryOf(side: Side, address: URLSearchParams): Query {
  const asked = address.get('view') ?? 'open'
  const view = SIDE_VIEWS[side].includes(asked) ? asked : 'open'
  const kind = address.get('kind')
  const taxMode = address.get('taxMode')
  const work = side === 'customers' ? address.get('work') : null // B-CL-007: the band's door (Customers only; Suppliers has no band)
  const q = address.get('q')?.trim().slice(0, 100) || undefined
  return {
    role: [...(Object.hasOwn(VIEW_ROLES, view) ? VIEW_ROLES[view]! : SIDE_ROLES[side])],
    status: Object.hasOwn(VIEW_STATUSES, view) ? [...VIEW_STATUSES[view]!] : undefined,
    ...(Object.hasOwn(VIEW_ATTENTION, view) ? { attention: VIEW_ATTENTION[view] } : {}),
    ...(isKind(kind) ? { kind } : {}),
    ...(Object.hasOwn(VIEW_KIND, view) ? { kind: VIEW_KIND[view]! } : {}),
    ...(isTaxMode(taxMode) ? { taxMode } : {}),
    f: barTerm(address, side === 'customers' ? CUSTOMER_FILTERS : SUPPLIER_FILTERS), // N33: the filter bar
    ...(isWorkGroup(work) ? { work } : {}), // B-CL-007: the file stays in code order (no sort): the screen's rows, by code
    q,
  }
}

const langOf = (words: (code: string) => string): 'it' | 'en' => (words('lang') === 'en' ? 'en' : 'it')

/** A region's or a language's name in the file's language (Intl), else its code. */
function displayName(code: string, type: 'region' | 'language', lang: 'it' | 'en'): string {
  try {
    const name = new Intl.DisplayNames([lang], { type }).of(code) ?? code
    return type === 'language' ? name.charAt(0).toLocaleUpperCase(lang) + name.slice(1) : name
  } catch {
    return code
  }
}

/** The VIES standing in words, with the day it was checked ("Valid 2026-10-12"). */
function viesWords(row: Row, words: (code: string) => string, clock: FileClock | undefined): string {
  const { state, checkedAt } = row.vies
  if (checkedAt && state !== 'UNCHECKED' && state !== 'NOT_APPLICABLE') return words(`vies.stateOn.${state}`).replace('{date}', dayOfRow(clock, checkedAt, row))
  return words(`vies.state.${state}`)
}

/** The SDI code or PEC of an Italian business customer: set / missing; else not needed (web model.ts sdiState). */
function sdiWords(row: Row, words: (code: string) => string): string {
  if (row.taxMode !== 'IT_B2B' || !row.roles.some((role) => role === 'CUSTOMER' || role === 'BRAND')) return words('sdi.notNeeded')
  return words(row.attention.includes('FISCAL_DRAWER') ? 'sdi.missing' : 'sdi.set')
}

/** The columns both sides share, by the frame's column ids. */
function sharedColumns<R extends Row>(side: Side): Record<string, ExportColumn<R>> {
  return {
    name: { value: (row) => `${row.tradeName ?? row.legalName} · ${row.code}${row.tradeName && row.tradeName !== row.legalName ? ` · ${row.legalName}` : ''}` },
    roles: { value: (row, words) => row.roles.map((role) => words(`role.${role}`)).join(', ') },
    status: { value: (row, words) => (side === 'customers' && row.invoiceBlocked ? `${words(`status.${row.status}`)} · ${words('cannotInvoice')}` : words(`status.${row.status}`)) },
    country: { value: (row, words) => (row.city ? `${displayName(row.country, 'region', langOf(words))} · ${row.city}` : displayName(row.country, 'region', langOf(words))) },
    language: { value: (row, words) => displayName(row.language, 'language', langOf(words)) },
  }
}

const WORDS = {
  it: {
    lang: 'it',
    'status.PROSPECT': 'Potenziale',
    'status.ACTIVE': 'Attivo',
    'status.BLOCKED': 'Bloccato',
    'status.ARCHIVED': 'Archiviato',
    'role.CUSTOMER': 'Cliente',
    'role.BRAND': 'Marchio',
    'role.SUPPLIER': 'Fornitore',
    'role.SUBCONTRACTOR': 'Terzista',
    'role.CARRIER': 'Corriere',
    'role.CONSULTANT': 'Consulente del lavoro',
    'taxMode.IT_B2B': 'Azienda italiana',
    'taxMode.IT_B2C': 'Consumatore italiano',
    'taxMode.EU_B2B': 'Azienda UE',
    'taxMode.EU_B2C': 'Consumatore UE',
    'taxMode.EXTRA_EU': 'Extra UE',
    'vies.state.NOT_APPLICABLE': 'Non serve',
    'vies.state.UNCHECKED': 'Non controllato',
    'vies.state.VALID': 'Valido',
    'vies.state.EXPIRED': 'Scaduto',
    'vies.state.INVALID': 'Non valido',
    'vies.state.HELD': 'Senza risposta',
    'vies.stateOn.VALID': 'Valido {date}',
    'vies.stateOn.EXPIRED': 'Scaduto (controllo del {date})',
    'vies.stateOn.INVALID': 'Non valido {date}',
    'vies.stateOn.HELD': 'Senza risposta {date}',
    'sdi.set': 'Presente',
    'sdi.missing': 'Mancante',
    'sdi.notNeeded': 'Non serve',
    'documents.valid': 'validi',
    'documents.expiring': 'in scadenza',
    'documents.expired': 'scaduti',
    'documents.missing': 'mancanti',
    'documents.none': 'Nessuno richiesto',
    cannotInvoice: 'Non ancora fatturabile',
    noIdentity: 'Nessuna identità fiscale',
  },
  en: {
    lang: 'en',
    'status.PROSPECT': 'Prospect',
    'status.ACTIVE': 'Active',
    'status.BLOCKED': 'Blocked',
    'status.ARCHIVED': 'Archived',
    'role.CUSTOMER': 'Customer',
    'role.BRAND': 'Brand',
    'role.SUPPLIER': 'Supplier',
    'role.SUBCONTRACTOR': 'Subcontractor',
    'role.CARRIER': 'Carrier',
    'role.CONSULTANT': 'Labour consultant',
    'taxMode.IT_B2B': 'Italian business',
    'taxMode.IT_B2C': 'Italian consumer',
    'taxMode.EU_B2B': 'EU business',
    'taxMode.EU_B2C': 'EU consumer',
    'taxMode.EXTRA_EU': 'Outside the EU',
    'vies.state.NOT_APPLICABLE': 'Not needed',
    'vies.state.UNCHECKED': 'Not checked',
    'vies.state.VALID': 'Valid',
    'vies.state.EXPIRED': 'Expired',
    'vies.state.INVALID': 'Not valid',
    'vies.state.HELD': 'No answer',
    'vies.stateOn.VALID': 'Valid {date}',
    'vies.stateOn.EXPIRED': 'Expired (checked {date})',
    'vies.stateOn.INVALID': 'Not valid {date}',
    'vies.stateOn.HELD': 'No answer {date}',
    'sdi.set': 'Set',
    'sdi.missing': 'Missing',
    'sdi.notNeeded': 'Not needed',
    'documents.valid': 'valid',
    'documents.expiring': 'expiring',
    'documents.expired': 'expired',
    'documents.missing': 'missing',
    'documents.none': 'None asked',
    cannotInvoice: "Can't invoice yet",
    noIdentity: 'No tax identity',
  },
} as const

async function readParties(caller: Parameters<typeof listParties>[0], query: Query, cursor: string | null, limit: number) {
  const page = await listParties(caller, { ...query, cursor: cursor ?? undefined, limit })
  return { rows: page.parties, next: page.nextCursor }
}

type DocumentCounts = Readonly<Record<(typeof DOCUMENT_COUNTS)[number], number>>
type SupplierRow = Row & { readonly documents: DocumentCounts | null }
const DOCUMENT_COUNTS = ['valid', 'expiring', 'expired', 'missing'] as const

/** N33: the suppliers' rows with their Documents column (the screen's counts), so a file of "Documents: expiring" says how many. */
async function readSuppliers(caller: Parameters<typeof listParties>[0], query: Query, cursor: string | null, limit: number) {
  const { rows, next } = await readParties(caller, query, cursor, limit)
  const ids = rows.map((row) => row.id)
  const counts = await caller.withClient(async (client) => documentCountsOf(client, await client.party.findMany({ where: { id: { in: ids } }, select: { id: true, supplierKinds: true } }), dayToSay(await groupToday(client, new Date()), screenCompany(caller))))
  return { rows: rows.map((row): SupplierRow => ({ ...row, documents: counts.get(row.id) ?? null })), next }
}

/** "valid: 2 · expiring: 1" — what the Documents column's pills say; nothing held or asked: "None asked". */
export function documentsWords(documents: DocumentCounts | null, words: (code: string) => string): string {
  const parts = DOCUMENT_COUNTS.filter((state) => (documents?.[state] ?? 0) > 0).map((state) => `${words(`documents.${state}`)}: ${documents![state]}`)
  return parts.length > 0 ? parts.join(' · ') : words('documents.none')
}

const countParties = async (caller: Parameters<typeof listParties>[0], query: Query): Promise<number> => (await listParties(caller, { ...query, limit: 1 })).count

const reimport = { importer: 'parties.parties', key: (row: Row) => ({ code: row.code }) }

export const customers = defineExportSource<Query, Row>({
  listKey: 'sales.customers',
  permission: PARTIES_VIEW,
  query: (address) => queryOf('customers', address),
  read: readParties,
  count: countParties,
  columns: {
    ...sharedColumns('customers'),
    taxMode: { value: (row, words) => (row.taxMode ? words(`taxMode.${row.taxMode}`) : words('noIdentity')) },
    vies: { value: (row, words, clock) => viesWords(row, words, clock) },
    sdi: { value: (row, words) => sdiWords(row, words) },
  },
  reimport,
  words: WORDS,
})

export const suppliers = defineExportSource<Query, SupplierRow>({
  listKey: 'purchasing.suppliers',
  permission: PARTIES_VIEW,
  query: (address) => queryOf('suppliers', address),
  read: readSuppliers,
  count: countParties,
  columns: {
    ...sharedColumns('suppliers'),
    vat: { value: (row, words, clock) => (row.vies.state !== 'NOT_APPLICABLE' ? `${row.vatNumber ?? row.fiscalCode ?? '—'} · ${viesWords(row, words, clock)}` : (row.vatNumber ?? row.fiscalCode)) },
    documents: { value: (row, words) => documentsWords(row.documents, words) }, // N33
  },
  reimport,
  words: WORDS,
})
