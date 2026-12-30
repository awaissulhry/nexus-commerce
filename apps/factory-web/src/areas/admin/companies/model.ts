import { ownNumberProblems } from '@nexus/factory-domain/org/own-numbers'
import { companyCountry } from '@nexus/factory-domain/documents/legal'
import { allZones, zoneOfCountry, zonesOfCountry } from '@nexus/factory-domain/parties/zones'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { canonicalVatNumber } from '@nexus/factory-domain/parties/tax'
import { crossesItaly, isAbroadCompany } from '@nexus/factory-domain/tax/abroad'
import { whenRead } from '../../../lib/when-read'
import type { Address, Company, CompanyWithSites, Site, SiteKind } from '../shared/api'
import { ORG_CODE } from '../shared/api'
import { matches, type Loaded, type Notice, type StepUpModel } from '../shared/model'

/**
 * SCR-008 Companies & sites (design 02 admin.org): ONE page — a tree of the legal companies and their sites, with what
 * each is missing — and the Company record (Legal & tax · Sites · Defaults · Calendars, the thread docked beside them — B-TH-269). Pure: the rows of the tree, the
 * readiness banner, the form checks and the Company record's form drafts.
 */

export interface OrgAbilities {
  /** companies.manage: new company, edit legal and defaults, archive. */
  manageCompanies: boolean
  /** sites.view: the sites under each company. */
  viewSites: boolean
  /** sites.manage: new site. */
  manageSites: boolean
  /** calendars.view: the Company record's Calendars tab and "Holidays for all sites" (B-W2a-59; absent without it). */
  viewCalendars?: boolean
  /** calendars.manage: keep the company's working days and holidays (the API asks it over every site of the company). */
  manageCalendars?: boolean
}

export type OrgDialog = 'new-site'

export interface CompaniesViewModel {
  prefix: string
  companies: Loaded<CompanyWithSites>
  asOf: string | null
  can: OrgAbilities
  query: string
  showArchived: boolean
  /** Companies whose sites are folded away. */
  collapsed: readonly string[]
  /** Pages of 50 rows shown ("Show 50 more" adds one). */
  pages: number
  notice?: Notice | null
  /** A dialog open at first (design fixtures; `?new=site`). */
  dialog?: OrgDialog | null
  /** The company a new site starts in. */
  dialogCompanyId?: string | null
  busy?: boolean
  /** The dialog's refusal (a message key). */
  dialogProblem?: string | null
  /** The company of the address: "Holidays for all sites" opens its calendar (B-W2a-59). */
  currentCompanyId?: string | null
}

/** One row of the tree: a company, or one of its sites under it. */
export type TreeRow = { kind: 'company'; company: CompanyWithSites; expanded: boolean } | { kind: 'site'; site: Site; company: CompanyWithSites }

/** The tree's rows for a search: a company whose site matches stays (with the matching sites), folded ones show no sites. */
export function treeRows(companies: readonly CompanyWithSites[], query: string, collapsed: readonly string[], showArchived: boolean): TreeRow[] {
  const rows: TreeRow[] = []
  const folded = new Set(collapsed)
  for (const company of companies) {
    if (!showArchived && company.status === 'ARCHIVED') continue
    const sites = company.sites.filter((site) => showArchived || site.status === 'ACTIVE')
    const companyHit = matches(query, company.legalName, company.tradeName, company.code, company.vatNumber)
    const siteHits = sites.filter((site) => matches(query, site.name, site.code))
    if (!companyHit && siteHits.length === 0) continue
    const expanded = !folded.has(company.id) || (query.trim() !== '' && siteHits.length > 0)
    rows.push({ kind: 'company', company, expanded })
    if (expanded) for (const site of companyHit ? sites : siteHits) rows.push({ kind: 'site', site, company })
  }
  return rows
}

/** Whether the company's papers follow Italian law: its address says so, else its country (factory-domain documents/legal `inItaly`). */
export const italianCompany = (company: Pick<Company, 'address' | 'country'>, typed = ''): boolean => (typed.trim() || company.address?.country || company.country || 'IT').toUpperCase() === 'IT'

/** The message key of a readiness issue path (`company/vatNumber` → `org.issue.vatNumber`). */
export const issueKey = (path: string, italian = true): string => {
  const field = path.replace(/^company\//, '')
  if (field.endsWith('/WRONG')) return `org.issue.${field.slice(0, -6)}Wrong`
  // Only the tax number and the address have a name of their own outside Italy.
  const own = field === 'vatNumber' || field === 'address'
  return field.startsWith('country/') ? `company.country.stop.${field.slice(8)}` : field === 'taxNumber' ? 'company.abroad.numberMissing' : `org.issue.${field}${italian || !own ? '' : 'Abroad'}`
}
export const ISSUE_FIELDS = ['vatNumber', 'regimeFiscale', 'address', 'pec', 'rea', 'fiscalCode', 'legalName', 'shareCapital', 'currency'] as const

/** The one most serious gap, said plainly (design 02 admin.org "Can each company work?"). */
export type Readiness =
  | { kind: 'invoicing'; company: Company; issues: readonly string[] }
  | { kind: 'no-site'; company: Company }
  | { kind: 'no-station'; site: Site; company: Company }
  | null

export function readiness(companies: readonly CompanyWithSites[]): Readiness {
  const active = companies.filter((company) => company.status === 'ACTIVE')
  const notReady = active.find((company) => !company.invoicing.ready)
  if (notReady) return { kind: 'invoicing', company: notReady, issues: notReady.invoicing.issues.map((issue) => issue.path) }
  const plants = active.flatMap((company) => company.sites.filter((site) => site.status === 'ACTIVE' && site.kind === 'PLANT').map((site) => ({ site, company })))
  const bare = plants.find(({ site }) => site.counts.stations === 0)
  if (bare) return { kind: 'no-station', site: bare.site, company: bare.company }
  return null
}

export interface NewSiteDraft {
  companyId: string
  name: string
  kind: SiteKind
  code: string
  timezone: string
  line1: string
  line2: string
  postalCode: string
  city: string
  province: string
  /** Where the site stands: its company's country until another one is chosen. */
  country: string
  /** The company has no address yet, and it is this one (its papers ask for it: the garment label, the transport paper, the invoice). */
  companyToo: boolean
}

/** A link names what a paper needs ("the address"): the field to type is the first one of it that is empty. */
export function fieldToType(company: { readonly address: { readonly line1?: string | null; readonly city?: string | null; readonly country?: string | null; readonly postalCode?: string | null } | null; readonly reaOffice?: string | null }, asked: string): string {
  const empty = (value: string | null | undefined): boolean => (value ?? '').trim() === ''
  if (asked === 'reaNumber' && empty(company.reaOffice)) return 'reaOffice'
  if (asked !== 'address' || empty(company.address?.line1)) return asked
  return empty(company.address?.city) ? 'city' : empty(company.address?.country) ? 'addressCountry' : empty(company.address?.postalCode) ? 'postalCode' : asked
}

/** The address of the site is also the company's: asked only while the company has none, in its own country. */
export const asksCompanyToo = (draft: AddressDraft, company: SiteCompany | undefined): boolean =>
  company !== undefined && company.address === null && companyCountry(company) === draft.country && siteAddress(draft) !== null

/** Field → message key of what is wrong (empty: ready). */
/** `company`: the one it is made for; a site in another country than its company needs the address that says so. */
export function newSiteProblems(draft: NewSiteDraft, taken: readonly string[], company?: SiteCompany): Record<string, string> {
  const out: Record<string, string> = {}
  if (!draft.companyId) out.companyId = 'form.required'
  if (draft.name.trim() === '') out.name = 'form.required'
  const code = draft.code.trim().toUpperCase()
  if (!ORG_CODE.test(code)) out.code = 'form.code'
  else if (taken.map((item) => item.toUpperCase()).includes(code)) out.code = 'form.codeTaken'
  if (draft.timezone === '') out.timezone = 'form.required'
  const anyAddress = !noAddress(draft) || (company !== undefined && companyCountry(company) !== draft.country)
  return anyAddress ? { ...out, ...addressProblems(draft) } : out
}

/** An address as a window holds it, in its fields. */
export type AddressDraft = Pick<NewSiteDraft, 'line1' | 'postalCode' | 'city' | 'province' | 'country'> & { readonly line2?: string }

const noAddress = (draft: AddressDraft): boolean => [draft.line1, draft.line2 ?? '', draft.postalCode, draft.city].every((part) => part.trim() === '')

/** A CAP has five digits: with another number an electronic invoice does not leave. */
export const isCap = (typed: string): boolean => /^\d{5}$/.test(typed.trim())
/** The province of an Italian company: two letters (MI). Its invoices ask for it, as for the CAP. */
export const isProvince = (typed: string): boolean => /^[A-Za-z]{2}$/.test(typed.trim())

/** What an address still lacks: street and town, and in Italy the postal code (some countries have none), whole. */
export function addressProblems(draft: AddressDraft): Record<string, string> {
  const out: Record<string, string> = {}
  if (draft.line1.trim() === '') out.line1 = 'form.required'
  if (draft.country === 'IT' && !isCap(draft.postalCode)) out.postalCode = draft.postalCode.trim() === '' ? 'form.required' : 'form.cap'
  if (draft.city.trim() === '') out.city = 'form.required'
  return out
}

export function siteAddress(draft: AddressDraft): Address | null {
  if (noAddress(draft)) return null
  const line2 = (draft.line2 ?? '').trim()
  return { line1: draft.line1.trim(), ...(line2 === '' ? {} : { line2 }), postalCode: draft.postalCode.trim(), city: draft.city.trim(), province: draft.country === 'IT' ? draft.province.trim() || null : null, country: draft.country }
}

/** The same fields for another country: an address nobody typed (`filled`) is not there, so it goes. */
export const siteAtCountry = (draft: AddressDraft, country: string, filled: boolean): AddressDraft => ({ ...draft, ...(filled && country !== draft.country ? NO_ADDRESS : {}), country })

/** The fields of an address that is written already. */
export const addressDraft = (address: Address): AddressDraft & { readonly line2: string } => ({ line1: address.line1, line2: address.line2 ?? '', postalCode: address.postalCode, city: address.city, province: address.province ?? '', country: address.country })

type SiteCompany = Pick<Company, 'id' | 'address' | 'country' | 'timezone'> & { readonly sites?: readonly Pick<Site, 'status'>[] }

const NO_ADDRESS = { line1: '', line2: '', postalCode: '', city: '', province: '' }
/**
 * The address a new site starts with: the first place of a company is where the company is, so it stands in the window, to look at and to
 * change. The second place is somewhere else: nobody guesses where.
 */
export function addressToStart(company: SiteCompany | undefined): (AddressDraft & { readonly line2: string }) | null {
  if (!company?.address || (company.sites ?? []).some((site) => site.status === 'ACTIVE')) return null
  return addressDraft(company.address)
}

/** The clock of a site in this country: the one it has, else its company's, while it is one of the country's; else the country's only one; '': somebody picks. */
function clockIn(country: string, now: string, company: SiteCompany | undefined): string {
  const zones = zonesOfCountry(country)
  const kept = [now, company?.timezone ?? ''].find((zone) => zones.includes(zone))
  return kept ?? zoneOfCountry(country) ?? ''
}

/** A blank site of this company: in its country, with the clock of that country. */
export const blankSite = (company: SiteCompany | undefined): NewSiteDraft =>
  siteAtCompany({ companyId: '', name: '', kind: 'PLANT', code: '', timezone: '', ...NO_ADDRESS, country: '', companyToo: true }, company)

/** A short code no site has yet (S1, S2, …): it stands in the window, so that nobody has to think of one; it may be typed over. */
export function readySiteCode(taken: readonly string[]): string {
  const held = new Set(taken.map((code) => code.toUpperCase()))
  let next = 1
  while (held.has(`S${next}`)) next += 1
  return `S${next}`
}

type SitePlace = Pick<NewSiteDraft, 'line1' | 'line2' | 'postalCode' | 'city' | 'province'>
const NO_PLACE: SitePlace = NO_ADDRESS
const placeOf = (company: SiteCompany | undefined): SitePlace =>
  company?.address ? { line1: company.address.line1, line2: company.address.line2 ?? '', postalCode: company.address.postalCode, city: company.address.city, province: company.address.province ?? '' } : NO_PLACE
const samePlace = (one: SitePlace, other: SitePlace): boolean => (Object.keys(NO_PLACE) as (keyof SitePlace)[]).every((part) => one[part].trim() === other[part].trim())

/** The window says the company's own address: nobody typed another one. */
export const standsAtCompany = (draft: NewSiteDraft, company: SiteCompany | undefined): boolean => company?.address != null && samePlace(draft, placeOf(company))

/**
 * The same site at another company: it stands where that company does, at its address and in its country, until somebody says another. `before`: the company
 * the window stood at; an address somebody typed themselves stays.
 */
export const siteAtCompany = (draft: NewSiteDraft, company: SiteCompany | undefined, before?: SiteCompany): NewSiteDraft => {
  if (!company) return draft
  const place = samePlace(draft, NO_PLACE) || standsAtCompany(draft, before) ? placeOf(company) : {}
  return { ...siteInCountry({ ...draft, ...place, timezone: '' }, companyCountry(company), company), companyId: company.id }
}

/** The same site in this country; its clock follows. */
export const siteInCountry = (draft: NewSiteDraft, country: string, company: SiteCompany | undefined): NewSiteDraft => ({
  ...draft,
  // In another country it is not at the company's address; back in its own it is again, while nobody typed one.
  ...(company && country !== companyCountry(company) && standsAtCompany(draft, company) ? NO_PLACE : {}),
  ...(company && country === companyCountry(company) && samePlace(draft, NO_PLACE) ? placeOf(company) : {}),
  country,
  timezone: clockIn(country, draft.timezone, company),
})

/** The window that is open now: "New site" waits for the companies, because it starts with the country and the clock of one. */
export const dialogToShow = (dialog: OrgDialog | null, companies: Loaded<CompanyWithSites>): OrgDialog | null => whenRead(dialog, dialog === 'new-site' ? companies.items : true)

/** A site that says Italy while its company stands elsewhere (a window once wrote Italy by itself): the two countries to ask about; null: no doubt. */
export function siteCountryDoubt(site: Pick<Site, 'address'>, company: string): { readonly site: string; readonly company: string } | null {
  const country = site.address?.country.trim().toUpperCase()
  return country === 'IT' && company !== 'IT' ? { site: country, company } : null
}
/** What one press writes: the same address in the company's country, and that country's clock when the site's is not one of its. */
export const siteMovedTo = (site: Pick<Site, 'address' | 'timezone'>, country: string): { address: Address; timezone?: string } => siteWithAddress(site, { ...site.address!, country })

/** What a new address of a site writes: it, and the clock of its country when the site's is not one of its. */
export function siteWithAddress(site: Pick<Site, 'timezone'>, address: Address): { address: Address; timezone?: string } {
  const timezone = clockIn(address.country, site.timezone, undefined)
  return { address, ...(timezone !== '' && timezone !== site.timezone ? { timezone } : {}) }
}

/** An address on one line ("Via Esempio 1, 00000 Demoville MI"). */
export function addressLine(address: Address | null): string | null {
  if (!address) return null
  return [address.line1, address.line2, [address.postalCode, address.city, address.province].filter(Boolean).join(' ')].filter((part) => part && part.trim() !== '').join(', ')
}

// ---- the Company record ----------------------------------------------------------------------------------------------

// B-W2a-59: Calendars (Working days and holidays), after Defaults as the design orders them; shown with calendars.view.
// ---- B-TH-269 (threads plan TH-6; 08-tabs O-ADM-CO; the rule of picture 38): tabs 5 → 4. Activity goes (R-ACT: its tools are in the
// docked thread's "⋯"); Legal & tax, Sites, Defaults and Calendars stay.
export const COMPANY_TABS = ['legal', 'sites', 'defaults', 'calendars'] as const
export type CompanyTab = (typeof COMPANY_TABS)[number]
/** Every old `?tab=` keeps working (R-8): Activity → Legal & tax with the thread opened (RecordFrame reads the address). */
export const COMPANY_MERGED_TABS: Readonly<Record<string, CompanyTab>> = Object.freeze({ activity: 'legal' })
export function companyTabOf(value: string | null | undefined): CompanyTab {
  const asked = value ?? ''
  if ((COMPANY_TABS as readonly string[]).includes(asked)) return asked as CompanyTab
  return Object.hasOwn(COMPANY_MERGED_TABS, asked) ? COMPANY_MERGED_TABS[asked]! : 'legal'
}
// ---- end B-TH-269
export const REGIMES = ['RF01', 'RF02', 'RF04', 'RF05', 'RF06', 'RF07', 'RF08', 'RF09', 'RF10', 'RF11', 'RF12', 'RF13', 'RF14', 'RF15', 'RF16', 'RF17', 'RF18', 'RF19'] as const
/** The choices of a time zone: `near` the one it has now and those of its country (no country named: Rome and Karachi), `others` all the rest. */
export function timeZoneChoices(now: string, country?: string | null): { readonly near: readonly string[]; readonly others: readonly string[] } {
  const near = [...new Set([...(now ? [now] : []), ...(country ? zonesOfCountry(country) : ['Europe/Rome', 'Asia/Karachi'])])]
  return { near, others: allZones().filter((zone) => !near.includes(zone)) }
}

/** The Legal & tax and Defaults forms as text fields (what the inputs hold). */
export interface CompanyDraft {
  legalName: string
  tradeName: string
  vatNumber: string
  fiscalCode: string
  regimeFiscale: string
  reaOffice: string
  reaNumber: string
  shareCapital: string
  soleShareholder: boolean
  inLiquidation: boolean
  line1: string
  line2: string
  postalCode: string
  city: string
  province: string
  addressCountry: string
  pec: string
  sdiReceiverCode: string
  documentFooter: string
  /** A company outside Italy: the tax rate of a sale inside its own country, in percent. */
  homeTaxRatePct: string
  locale: string
  timezone: string
  fiscalYearStartMonth: string
}

export function companyDraft(company: Company): CompanyDraft {
  const text = (value: string | null | undefined) => value ?? ''
  return {
    legalName: company.legalName,
    tradeName: text(company.tradeName),
    vatNumber: text(company.vatNumber),
    fiscalCode: text(company.fiscalCode),
    regimeFiscale: text(company.regimeFiscale),
    reaOffice: text(company.reaOffice),
    reaNumber: text(company.reaNumber),
    shareCapital: text(company.shareCapital),
    soleShareholder: company.soleShareholder,
    inLiquidation: company.inLiquidation,
    line1: text(company.address?.line1),
    line2: text(company.address?.line2),
    postalCode: text(company.address?.postalCode),
    city: text(company.address?.city),
    province: text(company.address?.province),
    addressCountry: company.address?.country ?? company.country,
    pec: text(company.pec),
    sdiReceiverCode: text(company.sdiReceiverCode),
    documentFooter: text(company.documentFooter),
    homeTaxRatePct: text(company.homeTaxRatePct),
    locale: company.locale,
    timezone: company.timezone,
    fiscalYearStartMonth: String(company.fiscalYearStartMonth),
  }
}

export const LEGAL_FIELDS = [
  'legalName',
  'tradeName',
  'vatNumber',
  'fiscalCode',
  'regimeFiscale',
  'reaOffice',
  'reaNumber',
  'shareCapital',
  'soleShareholder',
  'inLiquidation',
  'line1',
  'line2',
  'postalCode',
  'city',
  'province',
  'addressCountry',
  'pec',
  'sdiReceiverCode',
  'documentFooter',
  'homeTaxRatePct',
] as const satisfies ReadonlyArray<keyof CompanyDraft>
export const DEFAULT_FIELDS = ['locale', 'timezone', 'fiscalYearStartMonth'] as const satisfies ReadonlyArray<keyof CompanyDraft>

/** The fields of a form that differ from what was read. */
export function changedFields(before: CompanyDraft, after: CompanyDraft, fields: ReadonlyArray<keyof CompanyDraft>): Array<keyof CompanyDraft> {
  return fields.filter((field) => before[field] !== after[field])
}

/** Whether the draft's registered office is outside Italy: then the form asks none of the Italian things (factory-domain tax/abroad). */
export const draftAbroad = (draft: Pick<CompanyDraft, 'addressCountry'>): boolean => isAbroadCompany({ country: draft.addressCountry, address: null })

/** The VAT number as it is kept: an Italian one stands on every paper without its "IT", and is taken so. */
const vatOf = (draft: Pick<CompanyDraft, 'addressCountry' | 'vatNumber'>): string => (draftAbroad(draft) ? draft.vatNumber : (canonicalVatNumber(draft.vatNumber, 'IT', 'IT_B2B') ?? ''))

/** The same value of a field, also where the server keeps it another way than it is typed (a VAT number without its "IT"). */
export const sameCompanyField = (field: keyof CompanyDraft, one: CompanyDraft, other: CompanyDraft): boolean =>
  field === 'vatNumber' ? vatOf(one) === vatOf(other) : String(one[field]).trim() === String(other[field]).trim()

/** What is wrong with the draft, per field (a message key); the API checks again. */
/** `before`: what was read: a number that stood wrong before does not hold back another change. */
export function companyProblems(draft: CompanyDraft, before?: CompanyDraft): Partial<Record<keyof CompanyDraft, string>> {
  const out: Partial<Record<keyof CompanyDraft, string>> = {}
  if (draft.legalName.trim() === '') out.legalName = 'form.required'
  const abroad = draftAbroad(draft)
  if (abroad && draft.homeTaxRatePct.trim() !== '' && !/^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/.test(draft.homeTaxRatePct.trim())) out.homeTaxRatePct = 'form.percent'
  if (!abroad && draft.vatNumber.trim() !== '' && !/^[A-Z]{2}[0-9A-Z]{2,13}$/i.test(vatOf(draft))) out.vatNumber = 'form.vat'
  for (const { path } of abroad ? [] : ownNumberProblems({ country: 'IT', vatNumber: draft.vatNumber, fiscalCode: draft.fiscalCode })) {
    const field = path as 'vatNumber' | 'fiscalCode'
    if (!out[field] && (!before || !sameCompanyField(field, before, draft))) out[field] = field === 'vatNumber' ? 'form.vatDigit' : 'form.fiscalCode'
  }
  if (draft.shareCapital.trim() !== '' && !/^\d{1,16}(\.\d{1,2})?$/.test(draft.shareCapital.trim())) out.shareCapital = 'form.amount'
  if (draft.sdiReceiverCode.trim() !== '' && !/^[A-Z0-9]{7}$/i.test(draft.sdiReceiverCode.trim())) out.sdiReceiverCode = 'form.sdi'
  if (draft.pec.trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.pec.trim())) out.pec = 'form.email'
  const anyAddress = [draft.line1, draft.postalCode, draft.city].some((part) => part.trim() !== '')
  if (anyAddress) {
    if (draft.line1.trim() === '') out.line1 = 'form.required'
    // Some countries have no postal codes.
    if (!abroad && draft.postalCode.trim() === '') out.postalCode = 'form.required'
    // What was wrong before, or not there, stops no other change; an address that comes only now, or moves to Italy, is asked whole.
    const now = (field: 'postalCode' | 'province') => !before || draftAbroad(before) || before.line1.trim() === '' || !sameCompanyField(field, before, draft)
    if (!abroad && !out.postalCode && !isCap(draft.postalCode) && now('postalCode')) out.postalCode = 'form.cap'
    if (!abroad && !isProvince(draft.province) && now('province')) out.province = 'form.province'
    if (draft.city.trim() === '') out.city = 'form.required'
  }
  return out
}

/** The PATCH body for the changed fields (empty text = cleared; the address is sent whole). */
export function companyPatch(before: CompanyDraft, after: CompanyDraft, fields: ReadonlyArray<keyof CompanyDraft>, version: number): Record<string, unknown> & { version: number } {
  const body: Record<string, unknown> & { version: number } = { version }
  const changed = new Set(changedFields(before, after, fields))
  const text = (value: string) => (value.trim() === '' ? null : value.trim())
  const plain = ['tradeName', 'vatNumber', 'fiscalCode', 'regimeFiscale', 'reaOffice', 'reaNumber', 'shareCapital', 'pec', 'sdiReceiverCode', 'documentFooter', 'homeTaxRatePct'] as const
  if (changed.has('legalName')) body.legalName = after.legalName.trim()
  for (const field of plain) if (changed.has(field)) body[field] = text(field === 'vatNumber' ? vatOf(after) : after[field])
  if (changed.has('soleShareholder')) body.soleShareholder = after.soleShareholder
  if (changed.has('inLiquidation')) body.inLiquidation = after.inLiquidation
  if (['line1', 'line2', 'postalCode', 'city', 'province', 'addressCountry'].some((field) => changed.has(field as keyof CompanyDraft))) {
    body.address = after.line1.trim() === '' && after.postalCode.trim() === '' && after.city.trim() === '' ? null : { line1: after.line1.trim(), line2: text(after.line2), postalCode: after.postalCode.trim(), city: after.city.trim(), province: text(after.province), country: (after.addressCountry.trim() || before.addressCountry).toUpperCase() }
  }
  if (changed.has('locale')) body.locale = after.locale
  if (changed.has('timezone')) body.timezone = after.timezone
  if (changed.has('fiscalYearStartMonth')) body.fiscalYearStartMonth = Number(after.fiscalYearStartMonth)
  return body
}

export interface Crossing {
  readonly way: 'OUT' | 'IN'
  readonly body: Record<string, unknown> & { version: number }
}
/** Which way these changes take the company over the border of Italy; null: they do not. */
export function crossingOf(company: Pick<Company, 'country' | 'address'>, body: Record<string, unknown>): Crossing['way'] | null {
  const address = 'address' in body ? (body.address as { country?: string | null } | null) : company.address
  return crossesItaly(company, { country: company.country, address })
}
/** Why the company may not change to that country, in this app's words; null: another trouble. */
export function countryStopOf(error: unknown): string | null {
  if (!isApiError(error) || error.kind !== 'conflict') return null
  const stop = error.issues.map((issue) => /^country[./](INVOICES|TAX_OFFICE|REGIME|VAT_NUMBER)$/.exec(issuePath(issue))?.[1]).find(Boolean)
  return stop ? `company.country.stop.${stop}` : null
}

export interface CompanyRecordModel {
  /** The question before the company crosses the border of Italy. */
  crossing?: Crossing['way'] | null
  stepUp?: StepUpModel
  prefix: string
  tab: CompanyTab
  /** Null while it is read. */
  company: Company | null
  sites: Loaded<Site>
  problem?: string | null
  can: OrgAbilities
  /** The draft the form shows (a fixture shows one being edited). */
  draft?: CompanyDraft | null
  busy?: boolean
  notice?: Notice | null
  fieldProblems?: Partial<Record<keyof CompanyDraft, string>>
  /** B-TH-269: who reads (the docked thread's width is remembered per person and record type); design cases: none. */
  personId?: string | null
}
