import { departmentOfAnswer } from '../../../lib/department/model'
import type { CompanyLegal } from '@nexus/factory-domain/documents/model'
import type { SetupAnswer } from '../overview/api'
import { fieldsForPapers, type Read } from '../overview/model'
import type { Address } from '../shared/api'
import { adminHref } from '../shared/model'
import type { Logins } from '../../sales/customers/logins/api'
import { daysUntil } from '../../sales/customers/logins/model'
import type { CardId } from '../../../shell/palette/find-list'
import type { SettingsFacts } from './api'

/**
 * The six cards of Settings, each one question: which companies are mine, which customers can sign in, who works here, what is
 * connected, how do my papers look, what is on my floor. Pure: facts in, rows out; the tests hold every state.
 *
 * A row says what is true and, where it can be repaired or changed, has the ONE button that does it. A person sees only the cards they
 * may change something on (`cardsFor`), and in them only the rows they may read. A connection is only called working when a mail, an
 * invoice or a label really leaves; one that is not there has no "Connect": the page says how it is done by hand.
 */

export type RowState = 'ok' | 'warn' | 'bad' | 'waits' | 'plain' | 'checking'

/** What a button does here instead of opening a page. */
export type CardAct =
  | { readonly kind: 'points' }
  | { readonly kind: 'fill' }
  /** The bank account of one company, in its window. */
  | { readonly kind: 'bank'; readonly companyId: string; readonly name: string }
  | { readonly kind: 'login'; readonly act: 'newLink' | 'invite'; readonly partyId: string; readonly personId: string | null }
  /** The Owner's yes to files from customers and suppliers, or their no: one press, done at once. */
  | { readonly kind: 'outsideFiles'; readonly allowed: boolean }

/** Words of the catalogue `settings-page`; `times` are moments the view says in the reader's language. */
export interface CardText {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
  readonly times?: Readonly<Record<string, string>>
}

export interface CardRow {
  readonly id: string
  readonly state: RowState
  /** A name of the factory's own, or words. */
  readonly title: { readonly name: string } | { readonly key: string; readonly params?: Readonly<Record<string, string | number>> }
  readonly detail: CardText
  /** Where the row's name leads. */
  readonly href?: string
  readonly action?: { readonly label: string; readonly main?: boolean } & ({ readonly href: string } | { readonly act: CardAct })
}

export interface CardModel {
  readonly id: CardId
  readonly count: CardText | null
  readonly rows: readonly CardRow[]
  readonly foot: { readonly all: { readonly key: string; readonly href: string } | null; readonly add: { readonly key: string; readonly href: string } | null }
}

export interface CardFacts {
  readonly companies: Read<
    ReadonlyArray<CompanyLegal & {
      readonly id: string
      readonly legalName: string
      readonly tradeName: string | null
      readonly country: string
      readonly status: string
      readonly address: Address | null
      readonly vatNumber?: string | null
      readonly sites: ReadonlyArray<{ readonly kind: string; readonly name: string; readonly status: string }>
    }>
  >
  readonly setup: Read<SetupAnswer>
  readonly more: Read<SettingsFacts>
  readonly devices: Read<ReadonlyArray<{ readonly name: string; readonly status: string; readonly lastSeenAt: string | null }>>
  readonly printers: Read<ReadonlyArray<{ readonly status: string }>>
  readonly workers: Read<ReadonlyArray<{ readonly status: string; readonly hasPin: boolean; readonly badge: unknown }>>
  readonly accounts: Read<ReadonlyArray<{ readonly provider: string; readonly companyId: string | null; readonly mode: string; readonly status: string }>>
}

export interface CardContext {
  readonly can: (right: string) => boolean
  /** `/w/<company>`. */
  readonly prefix: string
  /** The pages this person may open (company-free). */
  readonly opens: ReadonlySet<string>
  readonly locale: string
  readonly now: Date
}

const DAY_MS = 24 * 60 * 60_000
/** At most this many rows of a list on a card: the rest is one press away. */
export const CARD_ROWS = 3

// ---- who sees which card -------------------------------------------------------------------------------------------------------------

/** One of these rights lets a person change something on the card. */
export const CARD_RIGHTS: Readonly<Record<CardId, readonly string[]>> = Object.freeze({
  companies: ['companies.manage', 'sites.manage', 'companies.bank.manage'],
  logins: ['partners.invite', 'partners.manage'],
  people: ['users.invite', 'users.suspend', 'workers.manage', 'workers.credentials', 'roles.manage'],
  connections: ['integrations.manage', 'email.manage'],
  papers: ['documents.templates.manage', 'documents.branding.manage', 'numbering.manage'],
  floor: ['devices.manage', 'print.manage', 'production.departments.manage'],
})
export const cardsFor = (can: (right: string) => boolean): CardId[] => (Object.keys(CARD_RIGHTS) as CardId[]).filter((card) => CARD_RIGHTS[card].some(can))

// ---- small helpers -------------------------------------------------------------------------------------------------------------------

const nameOf = (company: { readonly tradeName: string | null; readonly legalName: string }): string => company.tradeName ?? company.legalName
const said = (key: string, params?: CardText['params'], times?: CardText['times']): CardText => ({ key, ...(params ? { params } : {}), ...(times ? { times } : {}) })
const listed = (names: readonly string[], locale: string): string => new Intl.ListFormat(locale, { type: 'conjunction' }).format(names)
const countryName = (code: string, locale: string): string => {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}
const languageName = (code: string, locale: string): string => {
  const name = new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code
  return name.charAt(0).toUpperCase() + name.slice(1)
}

type Title = CardRow['title']
/** A row whose read is not there: checking or failed (null: it is not the reader's, and is not drawn). */
function pendingRow(id: string, title: Title, read: Read<unknown>): CardRow | null {
  if (read.state === 'no-right') return null
  if (read.state === 'failed') return { id, state: 'plain', title, detail: said('failed') }
  return { id, state: 'checking', title, detail: said('checking') }
}

/** The links of a card: only to a page the person may open. */
function linksOf(context: CardContext) {
  const page = (path: string): string => path.split('?')[0]!.split('#')[0]!
  const link = (path: string): string | undefined => (context.opens.has(page(path)) ? `${context.prefix}${path}` : undefined)
  const admin = (path: string, needs = `/admin${page(path)}`): string | undefined => (context.opens.has(needs) ? adminHref(context.prefix, path) : undefined)
  const go = (label: string, href: string | undefined, main?: true): Pick<CardRow, 'action'> => (href ? { action: { label, href, ...(main ? { main } : {}) } } : {})
  const at = (href: string | undefined): Pick<CardRow, 'href'> => (href ? { href } : {})
  return { link, admin, go, at }
}
const footOf = (all: { readonly key: string; readonly href: string | undefined }, add: { readonly key: string; readonly href: string | undefined } | null): CardModel['foot'] => ({
  all: all.href ? { key: all.key, href: all.href } : null,
  add: add?.href ? { key: add.key, href: add.href } : null,
})

// ---- the cards -----------------------------------------------------------------------------------------------------------------------

export function companiesCard(facts: CardFacts, context: CardContext): CardModel {
  const { admin, link, go, at } = linksOf(context)
  const { can, locale } = context
  /** The first account that is missing, else the only one; several that are all set are changed on the page of the money. */
  const bankPress = (all: NonNullable<SettingsFacts['bank']>): Pick<CardRow, 'action'> => {
    const mine = all.filter((row) => row.may)
    const missing = mine.find((row) => !row.set)
    const one = missing ?? (all.length === 1 ? mine[0] : undefined)
    if (one) return { action: { label: missing ? 'add' : 'change', act: { kind: 'bank', companyId: one.companyId, name: one.name } } }
    return mine.length > 0 ? go('change', link('/finance/settings')) : {}
  }
  const foot = footOf({ key: 'companies.all', href: admin('/companies') }, can('companies.manage') ? { key: 'companies.add', href: admin('?new=company', '/admin') } : null)
  const { companies } = facts
  if (companies.state !== 'ok') {
    const row = pendingRow('companies', { key: 'companies.title' }, companies)
    return { id: 'companies', count: null, rows: row ? [row] : [], foot }
  }
  const active = companies.value.filter((company) => company.status === 'ACTIVE')
  const numbers = facts.setup.state === 'ok' ? (facts.setup.value.numbers?.companies ?? null) : null
  const single = active.length === 1

  const rows: CardRow[] = active.map((company): CardRow => {
    const sites = company.sites.filter((site) => site.status === 'ACTIVE')
    const place = { country: countryName(company.country, locale), count: sites.length }
    const own = numbers?.find((row) => row.companyId === company.id)
    const base = { id: `company:${company.id}`, title: { name: nameOf(company) }, ...at(admin(`/companies/${company.id}`, '/admin/companies')) }
    if (!company.address) return { ...base, state: 'warn', detail: said('companies.noAddress', place), ...(can('companies.manage') ? go('add', admin(`/companies/${company.id}?tab=legal`, '/admin/companies')) : {}) }
    if (sites.length === 0) return { ...base, state: 'warn', detail: said('companies.noSite', place), ...(can('sites.manage') ? go('add', admin(`/companies?new=site&company=${company.id}`, '/admin/companies')) : {}) }
    // The same rule as "Get the factory ready": without the register, the VAT number … no paper leaves, so it is not ready for an order.
    const lacks = fieldsForPapers(company)
    if (lacks.length > 0) {
      const detail = lacks.length === 1 ? said(`companies.lacks.${lacks[0]!.key}`, { country: place.country }) : said('companies.lacksMany', { country: place.country, missing: lacks.length })
      return { ...base, state: 'warn', detail, ...(can('companies.manage') ? go('add', admin(`/companies/${company.id}?tab=legal&field=${lacks[0]!.field}`, '/admin/companies')) : {}) }
    }
    if (own && own.missing.length > 0) {
      const missing = { ...place, missing: own.missing.length }
      return own.may ? { ...base, state: 'warn', detail: said('companies.noNumbers', missing), action: { label: 'fillIn', act: { kind: 'fill' } } } : { ...base, state: 'warn', detail: said('companies.noNumbersNotMine', missing) }
    }
    // Without the right to the number series the row says only what it knows.
    return { ...base, state: 'ok', detail: said(own ? 'companies.ready' : 'companies.set', place) }
  })
  // What is missing stands first; the others keep their order.
  rows.sort((a, b) => Number(a.state === 'ok') - Number(b.state === 'ok'))

  if (single) {
    const [company] = active
    if (company!.address) {
      const { line1, postalCode, city } = company!.address
      const where = [line1, [postalCode, city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
      const edit = can('companies.manage') ? admin(`/companies/${company!.id}?tab=legal`, '/admin/companies') : undefined
      rows.push({ id: 'address', state: 'plain', title: { key: 'companies.address' }, detail: said('companies.addressIs', { where }), ...go('change', edit) })
      rows.push(company!.vatNumber ? { id: 'vat', state: 'plain', title: { key: 'companies.vat' }, detail: said('companies.vatIs', { number: company!.vatNumber }), ...go('change', edit) } : { id: 'vat', state: 'plain', title: { key: 'companies.vat' }, detail: said('companies.vatNone'), ...go('add', edit) })
    }
  }
  const bank = facts.more.state === 'ok' ? facts.more.value.bank : null
  const shown = single ? rows : rows.slice(0, CARD_ROWS - (bank ? 1 : 0))
  if (bank && bank.length > 0) {
    const set = bank.filter((row) => row.set).map((row) => row.name)
    const none = bank.filter((row) => !row.set).map((row) => row.name)
    const detail = none.length === 0 ? said(single ? 'bank.set' : 'bank.setFor', { names: listed(set, locale) }) : set.length === 0 ? said(single ? 'bank.none' : 'bank.noneFor', { names: listed(none, locale) }) : said('bank.some', { set: listed(set, locale), none: listed(none, locale) })
    shown.push({ id: 'bank', state: none.length === 0 ? 'ok' : 'warn', title: { key: 'bank.title' }, detail, ...bankPress(bank) })
  }
  return { id: 'companies', count: active.length > 1 ? said('companies.count', { count: active.length }) : null, rows: shown, foot }
}

/** Who of the customers can sign in: a brand where nobody can, or where a link waits, stands before the ones that work. */
export function loginsCard(read: Read<Logins>, rules: 'there' | 'missing' | 'unknown', context: CardContext): CardModel {
  const { link, go } = linksOf(context)
  const { can, now } = context
  const list = link('/sales/customers')
  const foot = footOf({ key: 'logins.all', href: list ? `${list}?tab=logins` : undefined }, can('partners.invite') ? { key: 'logins.add', href: list ? `${list}?tab=logins&show=nobody` : undefined } : null)
  if (read.state !== 'ok') {
    const row = pendingRow('logins', { key: 'logins.title' }, read)
    return { id: 'logins', count: null, rows: row ? [row] : [], foot }
  }
  const brands = read.value.brands.filter((brand) => brand.customer)
  const comesIn = (brand: (typeof brands)[number]) => brand.people.filter((person) => person.state === 'SIGNS_IN' || person.state === 'ENDS_SOON')
  const rows: CardRow[] = brands.map((brand): CardRow => {
    const base = { id: `brand:${brand.party.id}`, title: { name: brand.party.name }, ...(list ? { href: `${list}/${brand.party.id}` } : {}) }
    const asks = brand.people.find((person) => person.state === 'ASKS')
    const waits = brand.people.find((person) => person.state === 'LINK_WAITS')
    const stale = brand.people.find((person) => person.state === 'NO_LINK')
    const inside = comesIn(brand)
    const newLink = (person: { readonly id: string; readonly way: string | null }, main?: true): Pick<CardRow, 'action'> => (brand.may.invite && person.way !== null ? { action: { label: 'newLink', ...(main ? { main } : {}), act: { kind: 'login', act: 'newLink', partyId: brand.party.id, personId: person.id } } } : {})
    if (asks) return { ...base, state: 'warn', detail: said('logins.asks', { name: asks.displayName }), ...newLink(asks, true) }
    if (inside.length > 0) {
      const last = inside.map((person) => person.last?.at ?? '').sort().at(-1)
      return { ...base, state: 'ok', detail: last ? said('logins.in', { count: inside.length }, { last }) : said('logins.inNever', { count: inside.length }) }
    }
    if (waits) return { ...base, state: 'waits', detail: waits.link ? said('logins.waits', { name: waits.displayName, count: daysUntil(waits.link.expiresAt, now) }) : said('logins.waitsOnly', { name: waits.displayName }), ...newLink(waits) }
    if (stale) return { ...base, state: 'warn', detail: said('logins.stale', { name: stale.displayName }), ...newLink(stale) }
    if (brand.closed) return { ...base, state: 'plain', detail: said('logins.closed') }
    if (brand.people.length > 0) return { ...base, state: 'warn', detail: said('logins.noneNow') }
    return { ...base, state: 'bad', detail: said('logins.nobody'), ...(brand.may.invite ? { action: { label: 'invite', act: { kind: 'login', act: 'invite', partyId: brand.party.id, personId: null } } } : {}) }
  })
  const weight = (row: CardRow): number => ['warn', 'waits', 'bad', 'plain', 'ok'].indexOf(row.state)
  rows.sort((a, b) => weight(a) - weight(b))
  const first: CardRow[] =
    rules === 'missing'
      ? [{ id: 'rules', state: 'bad', title: { key: 'logins.rules' }, detail: said('logins.rulesBody'), ...(can('privacy.manage') ? go('read', link('/admin/privacy') ? `${link('/admin/privacy')}?view=notices` : undefined, true) : {}) }]
      : []
  const shown = brands.length === 0 && first.length === 0 ? [{ id: 'none', state: 'plain' as const, title: { key: 'logins.empty' }, detail: said('logins.emptyBody') }] : [...first, ...rows].slice(0, CARD_ROWS)
  return { id: 'logins', count: brands.length > 0 ? said('logins.count', { done: brands.filter((brand) => comesIn(brand).length > 0).length, total: brands.length }) : null, rows: shown, foot }
}

/**
 * "Customers and suppliers may send files", under the logins: off until the Owner presses, and only they can. Without a virus scanner that works, or with
 * an old list of viruses, these doors are shut, and the row says so. Its name leads to the history. No row where there is nothing to say (a practice machine, no right to read it).
 */
export function outsideFilesRow(more: CardFacts['more'], context: CardContext): CardRow[] {
  const outside = more.state === 'ok' ? more.value.outsideFiles : null
  if (!outside) return []
  const { admin, at } = linksOf(context)
  const base = { id: 'outsideFiles', title: { key: 'files.title' }, ...at(outside.since ? admin(`/audit?${new URLSearchParams({ type: 'SecuritySettings', record: outside.record }).toString()}`) : undefined) }
  const press = (allowed: boolean): Pick<CardRow, 'action'> => (outside.may ? { action: { label: allowed ? 'allow' : 'stop', act: { kind: 'outsideFiles', allowed } } } : {})
  const works = outside.scanner === 'WORKS'
  if (outside.allowed && works && !outside.room) return [{ ...base, state: 'warn', detail: said('files.noRoom'), ...press(false) }]
  if (outside.allowed) return [works ? { ...base, state: 'ok', detail: outside.since ? said('files.yes', undefined, { since: outside.since }) : said('files.yesNow'), ...press(false) } : { ...base, state: 'warn', detail: said(outside.scanner === 'OLD' ? 'files.waitsList' : 'files.waits'), ...press(false) }]
  if (!works) return [{ ...base, state: 'plain', detail: said(outside.scanner === 'OLD' ? 'files.oldList' : 'files.noScanner') }]
  return [{ ...base, state: 'plain', detail: said(outside.may ? 'files.no' : 'files.noNotMine'), ...press(true) }]
}

export function peopleCard(facts: CardFacts, context: CardContext): CardModel {
  const { admin, link, go, at } = linksOf(context)
  const { can } = context
  const users = admin('/users')
  const floorList = users ? `${users}?audience=floor` : undefined
  const rows: CardRow[] = []
  let total: number | null = null
  const office = facts.more.state === 'ok' ? facts.more.value.office : null
  if (office) {
    total = office.people
    const title = { key: 'people.office' }
    rows.push(
      office.waiting > 0
        ? { id: 'office', state: 'waits', title, detail: said('people.officeWaiting', { people: office.people, count: office.waiting }), ...at(users), ...go('look', users) }
        : { id: 'office', state: 'ok', title, detail: office.thisWeek === office.people ? said('people.officeAll', { count: office.people }) : said('people.officeWeek', { count: office.people, week: office.thisWeek }), ...at(users) },
    )
  }
  const { workers } = facts
  if (workers.state === 'ok') {
    const active = workers.value.filter((worker) => worker.status === 'ACTIVE')
    total = (total ?? 0) + active.length
    const shut = active.filter((worker) => !worker.hasPin && !worker.badge).length
    const title = { key: 'people.floor' }
    if (active.length === 0) rows.push({ id: 'floor', state: 'warn', title, detail: said('people.floorNone'), ...at(floorList), ...(can('workers.manage') && floorList ? go('add', `${floorList}&new=worker`) : {}) })
    else if (shut > 0) rows.push({ id: 'floor', state: 'warn', title, detail: said('people.floorShut', { people: active.length, count: shut }), ...at(floorList), ...go('look', floorList) })
    else rows.push({ id: 'floor', state: 'ok', title, detail: said('people.floorAll', { count: active.length }), ...at(floorList) })
  } else {
    const row = pendingRow('floor', { key: 'people.floor' }, workers)
    if (row) rows.push(row)
  }
  const roles = facts.more.state === 'ok' ? facts.more.value.roles : null
  if (roles) rows.push({ id: 'roles', state: 'plain', title: { key: 'people.roles' }, detail: roles.own > 0 ? said('people.rolesOwn', { all: roles.all, count: roles.own }) : said('people.rolesUsual', { count: roles.all }), ...at(admin('/roles')) })
  return {
    id: 'people',
    count: total === null ? null : said('people.count', { count: total }),
    rows,
    foot: footOf({ key: 'people.all', href: link('/people/employees') ?? users ?? undefined }, can('workers.manage') ? { key: 'people.add', href: floorList ? `${floorList}&new=worker` : undefined } : can('users.invite') ? { key: 'people.add', href: users ? `${users}?new=invite` : undefined } : null),
  }
}

export function connectionsCard(facts: CardFacts, context: CardContext): CardModel {
  const { admin, go, at } = linksOf(context)
  const { locale } = context
  const page = admin('/connections')
  const look = (hash = ''): Pick<CardRow, 'action'> => go('look', page ? `${page}${hash}` : undefined)
  const rows: CardRow[] = []
  let works = 0
  const { more, accounts, companies } = facts
  const mail = more.state === 'ok' ? more.value.mail : null
  if (mail && mail.length > 0) {
    const of = (state: string) => mail.filter((row) => row.state === state).map((row) => row.name)
    // The words of Connections: in practice the mail works, and nothing leaves.
    const [practice, paused, stopped] = [of('TEST'), of('PAUSED'), of('STOPPED')]
    const good = mail.filter((row) => row.state === 'WORKS' || row.state === 'TEST').map((row) => row.name)
    const base = { id: 'mail', ...at(page ? `${page}#mail` : undefined), ...look('#mail') }
    if (good.length === mail.length) {
      works++
      rows.push({ ...base, state: 'ok', title: { key: 'mail.works' }, detail: said(practice.length > 0 ? 'mail.practice' : 'mail.worksBody') })
    } else if (good.length > 0) rows.push({ ...base, state: 'warn', title: { key: 'mail.some' }, detail: said('mail.someBody', { good: listed(good, locale), none: listed(mail.map((row) => row.name).filter((name) => !good.includes(name)), locale) }) })
    else if (paused.length > 0) rows.push({ ...base, state: 'bad', title: { key: 'mail.paused' }, detail: said('mail.pausedBody') })
    else if (stopped.length > 0) rows.push({ ...base, state: 'bad', title: { key: 'mail.stopped' }, detail: said('mail.stoppedBody') })
    else rows.push({ ...base, state: 'bad', title: { key: 'mail.none' }, detail: said('mail.noneBody') })
  }
  if (accounts.state === 'ok') {
    const live = (provider: string) => accounts.value.filter((account) => account.provider === provider && account.status !== 'DISABLED')
    const real = (account: { readonly mode: string; readonly status: string }) => account.mode === 'LIVE' && account.status === 'ACTIVE'
    const italian = companies.state === 'ok' ? companies.value.filter((company) => company.status === 'ACTIVE' && company.country === 'IT') : []
    // The tax office takes e-invoices from a company in Italy only.
    if (italian.length > 0) {
      const own = live('SDI')
      const without = italian.filter((company) => !own.some((account) => account.companyId === company.id && real(account)))
      if (without.length === 0) works++
      rows.push(
        without.length === 0
          ? { id: 'tax', state: 'ok', title: { key: 'tax.works' }, detail: said('tax.worksBody'), ...at(page), ...look() }
          : own.length > 0 && without.length < italian.length
            ? { id: 'tax', state: 'warn', title: { key: 'tax.some' }, detail: said('tax.someBody', { names: listed(without.map(nameOf), locale) }), ...at(page), ...look() }
            : { id: 'tax', state: 'warn', title: { key: 'tax.none' }, detail: said('tax.noneBody'), ...at(page), ...look() },
      )
    }
    const carriers = live('SENDCLOUD')
    if (carriers.some(real)) works++
    rows.push(
      carriers.some(real)
        ? { id: 'carrier', state: 'ok', title: { key: 'carrier.works' }, detail: said('carrier.worksBody'), ...at(page), ...look() }
        : { id: 'carrier', state: 'plain', title: { key: 'carrier.none' }, detail: said('carrier.noneBody'), ...at(page), ...look() },
    )
  } else {
    const row = pendingRow('accounts', { key: 'connections.title' }, accounts)
    if (row) rows.push(row)
  }
  const known = rows.filter((row) => ['mail', 'tax', 'carrier'].includes(row.id)).length
  return { id: 'connections', count: known > 0 ? said('connections.count', { done: works, total: known }) : null, rows, foot: footOf({ key: 'connections.all', href: page }, null) }
}

export function papersCard(facts: CardFacts, context: CardContext): CardModel {
  const { admin, go, at } = linksOf(context)
  const { can, locale } = context
  const page = admin('/documents')
  const rows: CardRow[] = []
  const more = facts.more.state === 'ok' ? facts.more.value : null
  if (more?.papers && more.papers.length > 0) {
    const bare = more.papers.filter((row) => !row.logo && !row.look)
    const change = more.papers.some((row) => row.may) ? go('change', page) : {}
    const title = { key: 'papers.look' }
    if (bare.length === 0) rows.push({ id: 'look', state: 'ok', title, detail: said(more.papers.every((row) => row.logo) ? 'papers.lookSet' : 'papers.lookNoLogo'), ...at(page), ...change })
    else rows.push({ id: 'look', state: 'plain', title, detail: more.papers.length === 1 ? said('papers.lookPlain') : said('papers.lookPlainFor', { names: listed(bare.map((row) => row.name), locale) }), ...at(page), ...change })
  }
  const numbers = facts.setup.state === 'ok' ? facts.setup.value.numbers : null
  if (numbers && numbers.companies.length > 0) {
    const href = page ? `${page}?view=numbers` : undefined
    const title = { key: 'papers.numbers' }
    const open = numbers.companies.find((company) => company.missing.length > 0)
    if (!open) rows.push({ id: 'numbers', state: 'ok', title, detail: said('papers.numbersAll', { count: numbers.companies[0]!.needed }), ...at(href), ...go('look', href) })
    else {
      const params = { name: open.name, have: open.needed - open.missing.length, needed: open.needed }
      rows.push({ id: 'numbers', state: 'warn', title, detail: said(numbers.companies.length > 1 ? 'papers.numbersOpenAt' : 'papers.numbersOpen', params), ...at(href), ...(open.may ? { action: { label: 'fillIn', act: { kind: 'fill' as const } } } : go('look', href)) })
    }
  }
  if (more?.floorLanguages) {
    const href = admin('/languages')
    const office = listed(['en', 'it'].map((code) => languageName(code, locale)), locale)
    const detail = more.floorLanguages.length > 0 ? said('papers.languagesBoth', { office, floor: listed(more.floorLanguages.map((code) => languageName(code, locale)), locale) }) : said('papers.languagesOffice', { office })
    rows.push({ id: 'languages', state: 'ok', title: { key: 'papers.languages' }, detail, ...at(href), ...(can('sites.manage') ? go('change', href) : {}) })
  }
  return { id: 'papers', count: null, rows, foot: footOf({ key: 'papers.all', href: page }, null) }
}

export function floorCard(facts: CardFacts, context: CardContext): CardModel {
  const { admin, link, go, at } = linksOf(context)
  const { can, locale, now } = context
  const devicesPage = admin('/devices')
  const rows: CardRow[] = []
  const setup = facts.setup.state === 'ok' ? facts.setup.value : null
  if (setup?.departments) {
    const open = setup.departments.departments.filter((row) => row.status !== 'CLOSED')
    const change: Pick<CardRow, 'action'> = setup.departments.may ? { action: { label: 'change', act: { kind: 'points' } } } : {}
    const off = setup.baskets?.sites.filter((site) => !site.on).map((site) => site.name) ?? []
    const title = open.length > 0 ? { key: 'floor.departments', params: { count: open.length } } : { key: 'floor.departmentsNone' }
    if (open.length === 0) rows.push({ id: 'departments', state: 'warn', title, detail: said('floor.departmentsAsk'), ...change })
    else if (setup.departments.missingCentres.length > 0) rows.push({ id: 'departments', state: 'warn', title, detail: said('floor.noCentre', { count: setup.departments.missingCentres.length }), action: { label: 'fillIn', act: { kind: 'fill' } } })
    else {
      const wordOf = (department: (typeof open)[number]): string => departmentOfAnswer(department, locale).shortName
      const span = { first: wordOf(open[0]!), last: wordOf(open.at(-1)!) }
      rows.push({ id: 'departments', state: off.length > 0 ? 'warn' : 'ok', title, detail: setup.baskets === null || setup.baskets.sites.length === 0 ? said('floor.span', span) : off.length > 0 ? said('floor.spanOff', { ...span, names: listed(off, locale) }) : said('floor.spanOn', span), ...change })
    }
  }
  const { devices, printers } = facts
  if (devices.state === 'ok') {
    const active = devices.value.filter((device) => device.status === 'ACTIVE')
    const waiting = devices.value.filter((device) => device.status === 'PENDING').length
    const silent = active.filter((device) => device.lastSeenAt === null || now.getTime() - Date.parse(device.lastSeenAt) > DAY_MS)
    const base = { id: 'devices', ...at(devicesPage) }
    const title = active.length > 0 ? { key: 'floor.devices', params: { count: active.length } } : { key: 'floor.devicesNone' }
    if (active.length === 0) rows.push({ ...base, state: 'warn', title, detail: waiting > 0 ? said('floor.devicesWaiting', { count: waiting }) : said('floor.devicesAsk'), ...go(waiting > 0 ? 'look' : 'connect', waiting > 0 ? devicesPage : devicesPage && can('devices.manage') ? `${devicesPage}?enrol=1` : undefined) })
    else if (silent.length > 0) rows.push({ ...base, state: 'warn', title, detail: silent.length === 1 ? said('floor.silentOne', { name: silent[0]!.name }) : said('floor.silent', { count: silent.length }), ...go('look', devicesPage) })
    else rows.push({ ...base, state: 'ok', title, detail: said('floor.devicesSeen') })
  } else {
    const row = pendingRow('devices', { key: 'floor.devicesTitle' }, devices)
    if (row) rows.push(row)
  }
  if (printers.state === 'ok') {
    const page = devicesPage ? `${devicesPage}?mode=printers` : undefined
    const prints = facts.more.state === 'ok' ? facts.more.value.prints : null
    const active = printers.value.filter((printer) => printer.status === 'ACTIVE').length
    const base = { id: 'printer', ...at(page) }
    if (active === 0) rows.push({ ...base, state: 'plain', title: { key: 'floor.printerNone' }, detail: said('floor.printerNoneBody'), ...(can('print.manage') ? go('add', page ? `${page}&new=printer` : undefined) : {}) })
    else {
      const title = { key: 'floor.printers', params: { count: active } }
      if (prints && prints.failed > 0) rows.push({ ...base, state: 'warn', title, detail: said('floor.printsFailed', { count: prints.failed }), ...go('look', page) })
      else rows.push({ ...base, state: 'ok', title, detail: prints?.lastAt ? said('floor.printLast', undefined, { at: prints.lastAt }) : said('floor.printNever') })
    }
  }
  return {
    id: 'floor',
    count: null,
    rows,
    foot: footOf({ key: 'floor.all', href: devicesPage ?? link('/production/settings') }, can('devices.manage') ? { key: 'floor.add', href: devicesPage ? `${devicesPage}?enrol=1` : undefined } : null),
  }
}
