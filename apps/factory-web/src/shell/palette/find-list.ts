import type { Part } from '@nexus/factory-domain/org/parts'
import { FACTORY_RULES, type FactoryRule, type RuleId } from '@nexus/factory-domain/org/rules'
import { cardOf } from '../../areas/admin/rules/cards'
import { navAddresses, OFFICE_NAV, officeNavFor } from '../nav/office-nav'
import { ruleHref } from '../../lib/rule-address/rule-address'

/**
 * What a person looks for by plain words: a SETTING ("holiday", "vat", "customer login") and an ACT ("new customer"). One list for the
 * search (⌘K) and for "Find a setting…" on the page Settings. Pure: an entry names the page it stands on, and only a person who may open
 * that page finds it (the page's own row of the navigation decides, so this list gives no right). Its words are the catalogue `find`:
 * `setting.<id>` and `act.<id>` (what is shown), `place.<card or group>` (where a setting stands) or `does.<id>` (what an act makes),
 * `words.<id>` (other words people type, never shown). A search reads the words of both languages.
 */

/** The six cards of Settings, each one question. */
export const CARDS = ['companies', 'logins', 'people', 'connections', 'papers', 'floor'] as const
export type CardId = (typeof CARDS)[number]
/** The groups of "All other settings". */
export const GROUPS = ['selling', 'making', 'stock', 'team', 'app'] as const
export type GroupId = (typeof GROUPS)[number]

export interface FindSetting {
  readonly id: string
  /** The card it stands on, the group of the other settings, or the list of rules. */
  readonly place: CardId | GroupId | 'rules'
  /** The page of the navigation whose row decides who finds it. */
  readonly page: string
  /** Where it opens, when not the page itself; `:company` is the reader's company. */
  readonly href?: string
  /** A right it needs besides the page's own. */
  readonly needs?: string
  /** The part of the app it belongs to: no list shows it while the company does not use that part; the search finds it and says so. */
  readonly part?: Part
  /** False: only the search finds it (it stands on a page that is listed already). */
  readonly listed?: false
}

const COMPANY = '/admin/companies/:company'

export const SETTINGS: readonly FindSetting[] = Object.freeze([
  // ---- the cards
  { id: 'companies', place: 'companies', page: '/admin/companies' },
  { id: 'address', place: 'companies', page: '/admin/companies', href: `${COMPANY}?tab=legal`, listed: false },
  { id: 'vatNumber', place: 'companies', page: '/admin/companies', href: `${COMPANY}?tab=legal`, listed: false },
  { id: 'sites', place: 'companies', page: '/admin/companies', href: `${COMPANY}?tab=sites`, listed: false },
  { id: 'holidays', place: 'companies', page: '/admin/companies', href: `${COMPANY}?tab=calendars`, needs: 'calendars.view', listed: false },
  { id: 'currency', place: 'companies', page: '/admin/companies', href: `${COMPANY}?tab=defaults`, listed: false },
  { id: 'bank', place: 'companies', page: '/finance/settings', needs: 'companies.bank.view', listed: false },
  { id: 'logins', place: 'logins', page: '/sales/customers', href: '/sales/customers?tab=logins', needs: 'partners.view' },
  { id: 'portalRules', place: 'logins', page: '/admin/privacy', href: '/admin/privacy?view=notices', listed: false },
  { id: 'officePeople', place: 'people', page: '/admin/users' },
  { id: 'floorPeople', place: 'people', page: '/admin/users', href: '/admin/users?audience=floor', needs: 'workers.view', listed: false },
  { id: 'connections', place: 'connections', page: '/admin/connections' },
  { id: 'mail', place: 'connections', page: '/admin/connections', href: '/admin/connections#mail', listed: false },
  { id: 'looks', place: 'papers', page: '/admin/documents' },
  { id: 'numbers', place: 'papers', page: '/admin/documents', href: '/admin/documents?view=numbers', listed: false },
  { id: 'mailTexts', place: 'papers', page: '/admin/documents', href: '/admin/documents?view=mail', needs: 'documents.view', listed: false },
  { id: 'requiredPapers', place: 'papers', page: '/admin/documents', href: '/admin/documents?view=required', needs: 'documents.view', listed: false },
  { id: 'languages', place: 'papers', page: '/admin/languages' },
  { id: 'departments', place: 'floor', page: '/admin', href: '/admin?show=points', listed: false },
  { id: 'devices', place: 'floor', page: '/admin/devices' },
  { id: 'printers', place: 'floor', page: '/admin/devices', href: '/admin/devices?mode=printers', needs: 'print.view', listed: false },
  // ---- all other settings, in the page's order
  { id: 'quotes', place: 'selling', page: '/sales/settings' },
  { id: 'returnPolicy', place: 'selling', page: '/sales/settings', listed: false },
  { id: 'money', place: 'selling', page: '/finance/settings' },
  { id: 'vatRates', place: 'selling', page: '/finance/settings', listed: false },
  { id: 'paymentTerms', place: 'selling', page: '/finance/settings', listed: false },
  { id: 'exchangeRates', place: 'selling', page: '/finance/settings', listed: false },
  { id: 'buying', place: 'selling', page: '/purchasing/settings' },
  { id: 'floorRules', place: 'making', page: '/production/settings' },
  { id: 'reasons', place: 'making', page: '/production/settings', href: '/production/settings?tab=codes', listed: false },
  { id: 'helpCalls', place: 'making', page: '/production/settings', href: '/production/settings?tab=calls', needs: 'production.calls.view', listed: false },
  { id: 'qualityRules', place: 'making', page: '/quality/settings' },
  { id: 'faults', place: 'making', page: '/quality/defects' },
  { id: 'inspectionPlans', place: 'making', page: '/quality/plans', part: 'fullQuality' },
  { id: 'certificateRules', place: 'making', page: '/compliance/settings' },
  { id: 'machineRules', place: 'making', page: '/plant/settings' },
  { id: 'productRules', place: 'making', page: '/products/settings' },
  { id: 'places', place: 'stock', page: '/warehouse/locations' },
  { id: 'sending', place: 'stock', page: '/warehouse/shipping' },
  { id: 'stockRules', place: 'stock', page: '/warehouse/settings' },
  { id: 'planning', place: 'stock', page: '/planning/settings' },
  { id: 'roles', place: 'team', page: '/admin/roles' },
  { id: 'peopleRules', place: 'team', page: '/people/settings' },
  { id: 'security', place: 'team', page: '/admin/security' },
  { id: 'privacy', place: 'team', page: '/admin/privacy' },
  { id: 'parts', place: 'app', page: '/admin', href: '/admin?show=parts', needs: 'companies.view' },
  { id: 'approvals', place: 'app', page: '/admin/automation' },
  { id: 'fields', place: 'app', page: '/admin/fields' },
  { id: 'import', place: 'app', page: '/admin/import' },
  { id: 'audit', place: 'app', page: '/admin/audit' },
  // ---- every rule by its question: its window on the page Rules, only with the right its own page asks to read it
  { id: 'rules', place: 'rules', page: '/admin/rules', listed: false },
  ...FACTORY_RULES.map(({ id, part }: FactoryRule & { readonly id: RuleId }): FindSetting => ({ id, place: 'rules', page: '/admin/rules', href: ruleHref(id), needs: cardOf(id).needs, ...(part ? { part } : {}), listed: false })),
])

/** The settings page a rule stands on, for who wants the whole of it. */
export const settingPageOf = (rule: RuleId): string => SETTINGS.find((entry) => entry.id === cardOf(rule).setting)?.page ?? '/admin'

// ---- acts ---------------------------------------------------------------------------------------------------------------------------

export interface FindAct {
  readonly id: string
  /** The page its window stands on, whose row decides who finds it. */
  readonly page: string
  /** The address that opens its window. */
  readonly href: string
  /** Every right its command asks: who has not all of them is never offered the act. */
  readonly needs: readonly string[]
}

/** What can be started by its name from every page, the ones people start most first. Each begins with a verb: "New order…". */
export const ACTS: readonly FindAct[] = Object.freeze([
  { id: 'newOrder', page: '/sales/orders', href: '/sales/orders?new=1', needs: ['orders.manage'] },
  { id: 'newBrand', page: '/sales/customers', href: '/sales/customers?new=1', needs: ['parties.manage'] },
  { id: 'newQuote', page: '/sales/quotes', href: '/sales/quotes?new=1', needs: ['quotes.manage'] },
  { id: 'newProduct', page: '/products/styles', href: '/products/styles?new=1', needs: ['product.styles.manage'] },
  { id: 'newPurchaseOrder', page: '/purchasing/orders', href: '/purchasing/orders?new=1', needs: ['purchasing.manage'] },
  { id: 'askToBuy', page: '/purchasing/requests', href: '/purchasing/requests?new=1', needs: ['purchasing.requests.ask'] },
  { id: 'newMaterial', page: '/products/materials', href: '/products/materials?new=1', needs: ['product.materials.manage'] },
  { id: 'newSupplier', page: '/purchasing/suppliers', href: '/purchasing/suppliers?new=1', needs: ['parties.manage'] },
  { id: 'newShipment', page: '/warehouse/shipments', href: '/warehouse/shipments?new=1', needs: ['shipping.manage'] },
  { id: 'newReturn', page: '/sales/returns', href: '/sales/returns?new=1', needs: ['sales.returns.manage'] },
  { id: 'newPayment', page: '/finance/payments', href: '/finance/payments?new=1', needs: ['payments.record'] },
  { id: 'newWorkOrder', page: '/production/work-orders', href: '/production/work-orders?new=1', needs: ['workorders.manage'] },
  { id: 'newProblem', page: '/quality/ncr', href: '/quality/ncr?new=1', needs: ['quality.ncr.raise'] },
  { id: 'newTask', page: '/home/tasks', href: '/home/tasks?new=1', needs: ['tasks.manage'] },
  { id: 'newAbsence', page: '/people/attendance', href: '/people/attendance?new=1', needs: ['people.attendance.manage'] },
  { id: 'addWorker', page: '/admin/users', href: '/admin/users?new=worker', needs: ['workers.manage'] },
  { id: 'newPin', page: '/admin/users', href: '/admin/users?audience=floor', needs: ['workers.view', 'workers.credentials'] },
  { id: 'inviteOffice', page: '/admin/users', href: '/admin/users?new=invite', needs: ['users.invite'] },
  { id: 'giveLogin', page: '/sales/customers', href: '/sales/customers?tab=logins&show=nobody', needs: ['partners.view', 'partners.invite'] },
  { id: 'addTablet', page: '/admin/devices', href: '/admin/devices?enrol=1', needs: ['devices.manage'] },
  { id: 'addPrinter', page: '/admin/devices', href: '/admin/devices?mode=printers&new=printer', needs: ['print.view', 'print.manage'] },
  { id: 'newCompany', page: '/admin', href: '/admin?new=company', needs: ['companies.manage', 'sites.manage'] },
])

/** The acts this person may start: they may open the page, and they hold every right the act asks. */
export function actsFor(can: (right: string) => boolean): Findable[] {
  const open = openPages(can)
  return ACTS.filter((act) => open.has(act.page) && act.needs.every(can)).map((act) => ({ id: act.id, kind: 'act' as const, place: act.id, href: act.href, listed: false }))
}

const openPages = (can: (right: string) => boolean): ReadonlySet<string> => navAddresses(officeNavFor(can, OFFICE_NAV))

/** One entry a person may open: its id, where it stands, its address in the reader's company. */
export interface Findable {
  readonly id: string
  readonly kind: 'setting' | 'act'
  readonly place: string
  readonly href: string
  readonly listed: boolean
  /** The part of the app it belongs to, where the company does not use that part yet: it is found, and says so. */
  readonly off?: Part
}

/**
 * The settings this person may open. `companyId`: the reader's company (without it an entry of one company opens the list). `uses`: the parts
 * the company uses; a setting of another part is found too (it may have to be set before the part is used), marked `off`: no list shows it.
 */
export function settingsFor(can: (right: string) => boolean, companyId: string | null, uses: (part: Part) => boolean = () => true): Findable[] {
  const open = openPages(can)
  return SETTINGS.filter((entry) => open.has(entry.page) && (!entry.needs || can(entry.needs))).map((entry) => {
    const href = entry.href ?? entry.page
    return { id: entry.id, kind: 'setting' as const, place: entry.place, href: href.includes(':company') ? (companyId ? href.replace(':company', companyId) : entry.page) : href, listed: entry.listed !== false, ...(entry.part && !uses(entry.part) ? { off: entry.part } : {}) }
  })
}

// ---- the match ------------------------------------------------------------------------------------------------------------------

export const foldWords = (text: string): string[] =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

/** One wrong, missing, extra or swapped letter. */
export function oneTypo(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  const rest = (from: number, to: number) => a.slice(i + from) === b.slice(i + to)
  return rest(1, 1) || rest(1, 0) || rest(0, 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(2, 2))
}

export interface FindText {
  /** What is shown: its own words count most. */
  readonly label: string
  /** Where it stands, and the other words people type for it (both languages). */
  readonly more: string
}

/**
 * How well an entry answers what was typed; null: not at all. Every typed word must begin a word of the entry (so "vat" never finds
 * "private"); a long word may have one typo. Smaller is better: the name's start, then a phrase people type for it as it stands ("new
 * customer"), then words of the shown name before other words.
 */
export function findScore(query: string, text: FindText): number | null {
  const typed = foldWords(query)
  if (typed.length === 0) return null
  const label = foldWords(text.label)
  const more = foldWords(text.more)
  let score = 0
  for (const word of typed) {
    if (label.some((own) => own.startsWith(word))) continue
    if (more.some((own) => own.startsWith(word))) score += 2
    else if (word.length >= 5 && [...label, ...more].some((own) => oneTypo(word, own) || oneTypo(word, own.slice(0, word.length)))) score += 5
    else return null
  }
  const phrase = typed.join(' ')
  if (label.join(' ').startsWith(phrase)) return score
  return typed.length > 1 && ` ${more.join(' ')}`.includes(` ${phrase}`) ? Math.min(score, 1) : score + 1
}

/** The entries that answer, best first (the list's own order between equals). */
export function findAmong<T>(query: string, entries: readonly T[], textOf: (entry: T) => FindText): T[] {
  return entries
    .map((entry, order) => ({ entry, order, score: findScore(query, textOf(entry)) }))
    .filter((hit): hit is { entry: T; order: number; score: number } => hit.score !== null)
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .map((hit) => hit.entry)
}
