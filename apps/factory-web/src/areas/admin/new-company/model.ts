import { companyStart, companyTaxNumber, currenciesFor, freeCompanyCode, siteNameOf, TIME_ZONES, type CompanyStanding } from '@nexus/factory-domain/org/start'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { companyPrefix } from '../../../lib/session/session'
import { ORG_CODE, type SiteKind } from '../shared/api'
import type { CompanyStart, MadeCompany, NewCompanyBody, NewCompanyFacts } from './api'

/**
 * "New company": what a person types, what the app works out from it (factory-domain org/start), what is wrong with it, and after the
 * press what is made and what is still missing, each with the button that repairs it. Pure.
 */

export const NS = 'new-company'

export interface NewCompanyDraft {
  readonly name: string
  readonly country: string
  readonly kind: SiteKind
  readonly street: string
  readonly postalCode: string
  readonly city: string
  readonly province: string
  readonly taxNumber: string
  readonly invoice: string
  readonly ddt: string
  /** What the app works out, when the person wants it another way; null: the app's. */
  readonly code: string | null
  readonly siteName: string | null
  readonly currency: string | null
  readonly timezone: string | null
  readonly locale: 'it' | 'en' | null
}
export type DraftField = keyof NewCompanyDraft

export const blankDraft = (): NewCompanyDraft => ({ name: '', country: 'IT', kind: 'PLANT', street: '', postalCode: '', city: '', province: '', taxNumber: '', invoice: '1', ddt: '1', code: null, siteName: null, currency: null, timezone: null, locale: null })

/** What the app makes of it: the person's own choice where there is one. */
export interface Worked {
  readonly code: string
  readonly siteName: string
  readonly currency: string
  readonly timezone: string
  readonly locale: 'it' | 'en'
}
export function workedOut(draft: NewCompanyDraft, facts: NewCompanyFacts | null): Worked {
  const start = companyStart(draft.country, facts?.beside ?? null)
  return {
    code: draft.code?.trim().toUpperCase() || (draft.name.trim() === '' ? '' : freeCompanyCode(draft.name, new Set(facts?.companyCodes ?? []))),
    siteName: draft.siteName ?? siteNameOf(draft.name, draft.city),
    currency: draft.currency ?? start.currency,
    timezone: draft.timezone ?? start.timezone,
    locale: draft.locale ?? start.locale,
  }
}

/** The money and the clocks one can choose: the usual ones and this country's. */
export const currencyChoices = (country: string, chosen: string): string[] => [...new Set([chosen, ...currenciesFor(country)])]
export const zoneChoices = (chosen: string): string[] => [...new Set([chosen, ...Object.values(TIME_ZONES)])].sort((a, b) => cityOf(a, 'en').localeCompare(cityOf(b, 'en')))

const CITY: Readonly<Record<string, readonly [en: string, it: string]>> = {
  'Europe/Athens': ['Athens', 'Atene'], 'Europe/Berlin': ['Berlin', 'Berlino'], 'Europe/Brussels': ['Brussels', 'Bruxelles'], 'Europe/Bucharest': ['Bucharest', 'Bucarest'], 'Europe/Copenhagen': ['Copenhagen', 'Copenaghen'], 'Europe/Dublin': ['Dublin', 'Dublino'],
  'Europe/Lisbon': ['Lisbon', 'Lisbona'], 'Europe/Ljubljana': ['Ljubljana', 'Lubiana'], 'Europe/London': ['London', 'Londra'], 'Europe/Luxembourg': ['Luxembourg', 'Lussemburgo'], 'Europe/Belgrade': ['Belgrade', 'Belgrado'], 'Europe/Paris': ['Paris', 'Parigi'],
  'Europe/Prague': ['Prague', 'Praga'], 'Europe/Rome': ['Rome', 'Roma'], 'Europe/Stockholm': ['Stockholm', 'Stoccolma'], 'Europe/Tirane': ['Tirana', 'Tirana'], 'Europe/Vatican': ['Vatican City', 'Città del Vaticano'], 'Europe/Warsaw': ['Warsaw', 'Varsavia'],
  'Europe/Zagreb': ['Zagreb', 'Zagabria'], 'Europe/Zurich': ['Zurich', 'Zurigo'], 'Africa/Algiers': ['Algiers', 'Algeri'], 'Africa/Cairo': ['Cairo', 'Il Cairo'], 'Africa/Tunis': ['Tunis', 'Tunisi'], 'Asia/Jerusalem': ['Jerusalem', 'Gerusalemme'],
  'Asia/Dhaka': ['Dhaka', 'Dacca'], 'Asia/Kolkata': ['Kolkata', 'Calcutta'], 'Asia/Shanghai': ['Shanghai', 'Shanghai'], 'America/Mexico_City': ['Mexico City', 'Città del Messico'], 'America/Sao_Paulo': ['São Paulo', 'San Paolo'], 'America/Bogota': ['Bogotá', 'Bogotà'],
}
/** A clock by its city, as people say it: "Karachi". */
export const cityOf = (zone: string, locale: string): string => CITY[zone]?.[locale === 'it' ? 1 : 0] ?? (zone.split('/').at(-1) ?? zone).replaceAll('_', ' ')

const isStart = (value: string): boolean => /^\d{1,9}$/.test(value.trim()) && Number(value) >= 1

/** What is wrong, by field, as words of the catalogue. A tax number that is missing is no problem: it is said, and may come later. */
export function draftProblems(draft: NewCompanyDraft, facts: NewCompanyFacts | null): Readonly<Partial<Record<DraftField, string>>> {
  const out: Partial<Record<DraftField, string>> = {}
  if (draft.name.trim() === '') out.name = 'wrong.name'
  if (draft.street.trim() === '') out.street = 'wrong.street'
  if (draft.city.trim() === '') out.city = 'wrong.city'
  if (draft.country === 'IT' && draft.postalCode.trim() === '') out.postalCode = 'wrong.postalCode'
  if (companyTaxNumber(draft.country, draft.taxNumber).problem) out.taxNumber = draft.country === 'IT' ? 'wrong.taxIt' : 'wrong.tax'
  if (facts?.may.numbers) {
    if (!isStart(draft.invoice)) out.invoice = 'wrong.start'
    if (!isStart(draft.ddt)) out.ddt = 'wrong.start'
  }
  const code = draft.code?.trim().toUpperCase() ?? ''
  if (code !== '') {
    if (!ORG_CODE.test(code)) out.code = 'wrong.code'
    else if (facts?.companyCodes.includes(code)) out.code = 'wrong.codeTaken'
  }
  return out
}
/** The fields that stand behind "Change…". */
export const CHANGED_FIELDS: readonly DraftField[] = ['code', 'siteName', 'currency', 'timezone', 'locale']

export function bodyOf(draft: NewCompanyDraft, facts: NewCompanyFacts | null): NewCompanyBody {
  const text = (value: string | null): string | undefined => value?.trim() || undefined
  const own = <K extends string>(key: K, value: string | null | undefined) => (value ? ({ [key]: value } as Record<K, string>) : {})
  return {
    name: draft.name.trim(),
    country: draft.country,
    kind: draft.kind,
    street: draft.street.trim(),
    postalCode: draft.postalCode.trim(),
    city: draft.city.trim(),
    ...(draft.country === 'IT' ? own('province', text(draft.province)) : {}),
    ...own('taxNumber', text(draft.taxNumber)),
    ...(facts?.may.numbers ? { starts: [{ kind: 'INVOICE' as const, startValue: Number(draft.invoice) }, { kind: 'DDT' as const, startValue: Number(draft.ddt) }] } : {}),
    ...own('code', text(draft.code)?.toUpperCase()),
    ...own('siteName', text(draft.siteName)),
    ...own('currency', draft.currency),
    ...own('timezone', draft.timezone),
    ...(draft.locale ? { locale: draft.locale } : {}),
  }
}

/** What the press answered: at a field, or above everything. */
export function pressProblem(error: unknown): { readonly field: DraftField | null; readonly key: string } {
  if (!isApiError(error)) return { field: null, key: 'wrong.other' }
  const at = error.issues.map((issue) => /^body[/.](code|taxNumber|postalCode)$/.exec(issuePath(issue))?.[1]).find(Boolean) as DraftField | undefined
  if (at) return { field: at, key: at === 'code' ? 'wrong.codeTaken' : at === 'postalCode' ? 'wrong.postalCode' : 'wrong.tax' }
  if (error.kind === 'conflict') return { field: null, key: 'wrong.again' }
  if (error.kind === 'forbidden') return { field: null, key: 'wrong.right' }
  if (error.kind === 'unavailable') return { field: null, key: 'wrong.unavailable' }
  return { field: null, key: 'wrong.other' }
}

// ---- after the press ----------------------------------------------------------------------------------------------------------------------

export type RowState = 'ok' | 'warn' | 'people'
export interface StartRow {
  readonly id: 'numbers' | 'places' | 'looks' | 'tax' | 'bank' | 'mail' | 'letter' | 'dataPaper' | 'basis' | 'portal' | 'people'
  readonly state: RowState
  /** Words of the catalogue: `row.<id>.title`, and what is missing by its field. */
  readonly detail: string
  readonly fields?: readonly string[]
  /** Names the words say as a list (the sites it is about). */
  readonly names?: readonly string[]
  readonly action?: { readonly key: string } & ({ readonly href: string } | { readonly bank: true })
  /** Who may finish it, where this person may not: they are named, and one press puts it on the Today of the first. */
  readonly who?: readonly { readonly id: string; readonly name: string }[]
}

/** A field of the company by the name a person knows it: one tax number outside Italy, the register entry as one thing. */
const FIELDS = ['address', 'vatNumber', 'fiscalCode', 'rea', 'regimeFiscale', 'pec'] as const
const fieldsOf = (paths: readonly string[]): string[] => FIELDS.filter((field) => paths.includes(field))

/** What the new company still needs, in the order it is needed; what is there already is not said. */
export function startRows(start: CompanyStart, may: (right: string) => boolean, made: MadeCompany | null = null): StartRow[] {
  const at = (path: string): string => `${companyPrefix(start.company.code)}/admin${path}`
  const rows: StartRow[] = []
  const go = (key: string, href: string, allowed: boolean): Pick<StartRow, 'action'> => (allowed ? { action: { key, href } } : {})
  if (made?.left.includes('numbers') && !start.takesOrders) rows.push({ id: 'numbers', state: 'warn', detail: 'row.numbers.notYours' })
  else if (start.numbers && start.numbers.missing > 0) rows.push({ id: 'numbers', state: 'warn', detail: start.numbers.may ? 'row.numbers.missing' : 'row.numbers.notYours', ...go('act.fillIn', at(''), start.numbers.may) })
  if (made?.left.includes('places')) rows.push({ id: 'places', state: 'warn', detail: 'row.places.notYours' })
  if (made?.left.includes('looks')) rows.push({ id: 'looks', state: 'warn', detail: 'row.looks.notYours' })
  const missing = fieldsOf([...start.papers.missing, ...start.invoices.missing])
  if (missing.length > 0) rows.push({ id: 'tax', state: 'warn', detail: start.papers.missing.length > 0 ? 'row.tax.papers' : 'row.tax.invoices', fields: missing, ...go('act.add', at(`/companies/${start.company.id}?tab=legal`), start.papers.may) })
  if (start.bank && !start.bank.set) rows.push({ id: 'bank', state: 'warn', detail: 'row.bank.missing', ...(start.bank.may ? { action: { key: 'act.add', bank: true } } : {}) })
  if (start.mail && start.mail !== 'WORKS') rows.push({ id: 'mail', state: 'warn', detail: start.mail === 'NONE' ? 'row.mail.missing' : start.mail === 'TEST' ? 'row.mail.test' : 'row.mail.paused', ...go('act.look', at('/connections#mail'), may('integrations.manage')) })
  if (start.letter && !start.letter.set) rows.push({ id: 'letter', state: 'warn', detail: 'row.letter.missing', ...go('act.open', at(`/privacy?company=${start.company.id}&view=notices`), start.letter.may) })
  if (start.dataPaper && !start.dataPaper.set) rows.push({ id: 'dataPaper', state: 'warn', detail: 'row.dataPaper.missing', ...go('act.open', at(`/privacy?company=${start.company.id}&view=dpia`), start.dataPaper.may) })
  if (start.basis && start.basis.sites.length > 0) rows.push({ id: 'basis', state: 'warn', detail: 'row.basis.missing', names: start.basis.sites, ...go('act.open', `${companyPrefix(start.company.code)}/production/settings`, start.basis.may) })
  if (start.portalTerms && !start.portalTerms.set) rows.push({ id: 'portal', state: 'warn', detail: 'row.portal.missing', ...go('act.read', at(`/privacy?company=${start.company.id}&view=notices`), start.portalTerms.may) })
  if (start.workers === 0) {
    const floor = start.sites.some((site) => site.status === 'ACTIVE' && site.kind !== 'OFFICE')
    rows.push({ id: 'people', state: 'people', detail: 'row.people.none', ...(floor ? go('act.people', at('/users?new=worker'), may('workers.manage')) : go('act.people', at('/users?new=invite'), may('users.invite'))) })
  }
  const FINISHED_BY: Partial<Record<StartRow['id'], keyof NonNullable<CompanyStart['who']>>> = { numbers: 'numbers', places: 'places', looks: 'looks', bank: 'bank', letter: 'notices', dataPaper: 'notices', basis: 'basis', portal: 'notices' }
  return rows.map((row) => {
    const thing = FINISHED_BY[row.id]
    const who = !row.action && thing ? (start.who?.[thing] ?? []) : []
    return who.length > 0 ? { ...row, who } : row
  })
}

/**
 * What of the list stands on somebody's Today already: the open tasks on the company with the very words the button writes, in either
 * language. So "Take it back" is there again when the window is opened again, and a second press makes no second task.
 */
export function askedOf<Task extends { readonly title: string; readonly status: string }>(tasks: readonly Task[], company: string, titleIn: readonly ((key: string, params: { readonly company: string }) => string)[]): Map<StartRow['id'], Task> {
  const open = tasks.filter((task) => task.status === 'OPEN')
  const found = new Map<StartRow['id'], Task>()
  for (const id of ASKED_ROWS) {
    const words = titleIn.map((words) => words(`task.${id}`, { company }))
    const task = open.find((entry) => words.includes(entry.title))
    if (task) found.set(id, task)
  }
  return found
}
const ASKED_ROWS = ['numbers', 'places', 'looks', 'bank', 'letter', 'dataPaper', 'basis', 'portal'] as const

// ---- the way back -------------------------------------------------------------------------------------------------------------------------

/** Where a person finds what still stands in the company; null: they may not open it. */
const STANDING_PAGE: Readonly<Record<CompanyStanding, { readonly path: string; readonly right: string }>> = {
  orders: { path: '/sales/orders', right: 'orders.view' },
  quotes: { path: '/sales/quotes', right: 'quotes.view' },
  customerOrders: { path: '/sales/incoming', right: 'orders.view' },
  requests: { path: '/sales/incoming', right: 'sales.inquiries.view' },
  complaints: { path: '/quality/complaints', right: 'quality.complaints.view' },
  afterSales: { path: '/sales/service', right: 'sales.service.view' },
  samples: { path: '/products/samples', right: 'sales.samples.view' },
  workOrders: { path: '/production/work-orders', right: 'workorders.view' },
  purchaseOrders: { path: '/purchasing/orders', right: 'purchasing.view' },
  invoices: { path: '/finance/invoices', right: 'invoices.view' },
  draftInvoices: { path: '/finance/invoices', right: 'invoices.view' },
  supplierInvoices: { path: '/finance/payables', right: 'payables.view' },
  outsideWork: { path: '/purchasing/subcontracting', right: 'purchasing.view' },
  returns: { path: '/sales/returns', right: 'sales.returns.view' },
  stock: { path: '/warehouse/stock', right: 'inventory.stock.view' },
  workers: { path: '/admin/users', right: 'workers.view' },
  devices: { path: '/admin/devices', right: 'devices.view' },
  printers: { path: '/admin/devices?mode=printers', right: 'print.view' },
  stations: { path: '/admin/companies', right: 'companies.view' },
}
export const standingHref = (what: CompanyStanding, companyCode: string, may: (right: string) => boolean): string | null => (may(STANDING_PAGE[what].right) ? `${companyPrefix(companyCode)}${STANDING_PAGE[what].path}` : null)

/** Which way a company goes with its button. */
export const awayHeld = (start: CompanyStart): 'last' | 'standing' | 'right' | null => (!start.putAway.may ? 'right' : start.putAway.last ? 'last' : start.putAway.standing.length > 0 ? 'standing' : null)
