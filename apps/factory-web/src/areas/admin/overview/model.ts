import { usualPlaceName } from '@nexus/factory-domain/inventory/locations/usual'
import { inItaly, legalProblems } from '@nexus/factory-domain/documents/legal'
import type { CompanyLegal } from '@nexus/factory-domain/documents/model'
import { rightRef } from '../../../lib/i18n/rights'
import { TECHNICIAN_MAIL } from '../connections/home/model'
import { adminHref } from '../shared/model'
import type { Address, Device } from '../shared/api'
import { wantsStation } from '../devices/model'
import type { CardModel } from '../settings/cards'
import type { Findable, GroupId } from '../../../shell/palette/find-list'
import { writeHref } from '../privacy/model'
import type { NoticeKind } from '../privacy/api'
import { askedSite, type EmergencySite } from '../shared/emergency/emergency'
import type { FillAnswer, SetupAnswer } from './api'
import type { LaterKept } from './later/api'
import type { PhonesLine } from '../../production/calls/phones/model'
import { lacksCalls, type DepartmentTick, type FillPlan } from './fill'

/**
 * Admin › Settings, "Get the factory ready": first the short road to the first printed basket in six steps (`road`), then two short lists,
 * for the orders and for the floor, and what the person put on Later. Each point's state is a fact read from the API, not a tick box; this file turns the reads into the points
 * (pure: the tests hold every state). What each point reads:
 *
 *   company      GET /org/companies          every active company has what its papers need (factory-domain documents/legal legalProblems: the
 *                                            address and a tax number; in Italy also the fiscal code and the company register)
 *   site         GET /org/companies          every active company has an active site, and one of them is a plant
 *   tax          GET /org/companies          (a company in Italy) its legal data is complete for an invoice (platform/admin/org `invoicing`)
 *   einvoice     GET /integrations/accounts  (a company in Italy) it has a live, active SDI connection
 *   numbers      GET /admin/setup            every active company has a series of each paper an order needs (factory-domain numbering/start)
 *   sizes        GET /admin/setup            a size list is in use, and somebody looked at the usual body measures of each
 *   departments  GET /admin/setup            a department for packing (a route ends there) and one before it; no work centre missing
 *   product      GET /admin/setup            a product is there that the law lets be printed; one that waits for its certificate, or for the word whether it
 *                                            protects its rider, is not done and says so
 *   price        GET /admin/setup            a price is in force (a list's, or an agreed one)
 *   portalRules  GET /privacy/overview       the rules of the portal are in force (without them nobody can be invited to it)
 *   customer     GET /admin/setup            a customer or a brand is there
 *   packages     GET /admin/setup            the customers can ask for a package in the portal; off is a choice (`off`): it never holds the list back
 *   mail         GET /email/identities       a sending domain is verified (`ready`)
 *   baskets      GET /admin/setup            every active plant makes the baskets at the print
 *   places       GET /admin/setup            every active plant has a goods-in place, one on hold, a store and one for finished goods
 *   morningRun   GET /admin/setup            the plan runs every day at every active plant (it works out what to buy)
 *   helpCalls    GET /admin/setup            a person who is hurt can call at every active site with a floor, and it has every usual help button
 *   phones       GET /production/calls/phones   the own phones of everybody who is called for help can ring, also when they sleep
 *   cartons      GET /admin/setup            every active company has a carton or a box in use (a packer closes no box without one)
 *   shiftEnds    GET /admin/setup            every active site with a floor says when its shifts end (then an own phone is signed out too)
 *   emergency    GET /admin/setup            the office said of every active site that the number to call when someone is badly hurt is right
 *   letter       GET /privacy/overview       the worker notice is in force (without it no floor record names a worker: the law)
 *   workData     GET /privacy/overview       a signed DPIA is stored (the same)
 *   floorNames   GET /admin/setup            the legal basis is on record at every site whose floor writes names (else the floor waits there)
 *   device       GET /auth/floor/devices     a tablet or phone is connected; one that waits for its code is "Waiting"
 *   printer      GET /print/printers         a printer is active
 *   people       GET /auth/floor/workers     somebody works on the floor and can sign in there: with a role, and a badge or a PIN
 *   languages    GET /admin/setup            every language they read is on for the screens of their site
 *   team         GET /admin/setup            every active plant has a team that takes orders
 *
 * The two points for Italy show only when an active company is in Italy: outside Italy they could never be done. Every page a point
 * opens is also in Admin's own menu.
 */

/** One read for the lists: still checking, done, failed (a message key of `admin`), or not the person's to read. */
export type Read<T> = { state: 'checking' } | { state: 'ok'; value: T } | { state: 'failed'; problem: string } | { state: 'no-right'; need: string }

export interface OverviewFacts {
  companies: Read<
    ReadonlyArray<{
      id: string
      legalName: string
      tradeName: string | null
      country: string
      status: string
      address: Address | null
      vatNumber: string | null
      fiscalCode: string | null
      reaOffice: string | null
      reaNumber: string | null
      shareCapital: string | null
      currency: string
      invoicing: { ready: boolean; issues: readonly unknown[] }
      sites: ReadonlyArray<{ id: string; companyId: string; name: string; kind: string; status: string; address: object | null }>
    }>
  >
  setup: Read<SetupAnswer>
  identities: Read<ReadonlyArray<{ domain: string; ready: boolean; status: string; /** The factory's own mailbox, and its address. */ ownMailbox?: boolean; fromAddress?: string }>>
  devices: Read<ReadonlyArray<{ status: string } & Partial<Pick<Device, 'id' | 'name' | 'siteId' | 'stationId' | 'atWarehouse' | 'mode'>>>>
  printers: Read<ReadonlyArray<{ status: string }>>
  /** False: no printer can be added on this server, labels are PDFs. */
  printing: Read<boolean>
  privacy: Read<ReadonlyArray<{ company: { id: string; name: string }; duties: ReadonlyArray<{ key: string; done: boolean }> }>>
  accounts: Read<ReadonlyArray<{ provider: string; companyId: string | null; mode: string; status: string }>>
  workers: Read<ReadonlyArray<{ status: string; hasPin: boolean; badge: unknown; roles: readonly unknown[]; displayName: string }>>
  phones: Read<{ readonly switchedOn: boolean; readonly line: PhonesLine }>
  /** The points this person put on Later (./later). */
  later: Read<LaterKept>
}
export type ReadName = keyof OverviewFacts

/** The right each read needs (the container reads only what the person holds); null: the answer itself leaves out what is not theirs. */
export const READ_RIGHTS: Readonly<Record<ReadName, string | null>> = {
  companies: 'companies.view',
  setup: null,
  identities: 'email.send',
  devices: 'devices.view',
  printers: 'print.view',
  printing: 'print.view',
  privacy: 'privacy.view',
  accounts: 'integrations.view',
  workers: 'workers.view',
  phones: 'production.calls.manage',
  later: null,
}

/**
 * The short road to the first printed basket, in its order; the site, the product and the company are points of the lists too. `company`: what its papers need
 * (VAT number, register), before the first order: without it nothing can be bought and no paper made. With no company yet it comes first and adds one.
 */
export const ROAD_IDS = ['site', 'fill', 'product', 'company', 'firstOrder', 'print'] as const
export const POINT_IDS = ['fill', 'firstOrder', 'print', 'company', 'site', 'tax', 'einvoice', 'numbers', 'sizes', 'departments', 'product', 'price', 'portalRules', 'customer', 'packages', 'mail', 'baskets', 'places', 'morningRun', 'helpCalls', 'phones', 'shiftEnds', 'emergency', 'cartons', 'letter', 'workData', 'floorNames', 'device', 'printer', 'people', 'languages', 'team'] as const
export type PointId = (typeof POINT_IDS)[number]
export const ITALY_POINTS: readonly PointId[] = ['tax', 'einvoice']

/** Which read each point rests on (a retry reads it again). */
export const POINT_READ: Readonly<Record<PointId, ReadName>> = {
  fill: 'setup',
  firstOrder: 'setup',
  print: 'setup',
  company: 'companies',
  site: 'companies',
  tax: 'companies',
  einvoice: 'accounts',
  numbers: 'setup',
  sizes: 'setup',
  departments: 'setup',
  product: 'setup',
  price: 'setup',
  portalRules: 'privacy',
  customer: 'setup',
  packages: 'setup',
  mail: 'identities',
  baskets: 'setup',
  places: 'setup',
  morningRun: 'setup',
  helpCalls: 'setup',
  phones: 'phones',
  cartons: 'setup',
  shiftEnds: 'setup',
  emergency: 'setup',
  letter: 'privacy',
  workData: 'privacy',
  floorNames: 'setup',
  device: 'devices',
  printer: 'printers',
  people: 'workers',
  languages: 'setup',
  team: 'setup',
}

/** `off`: a switch that may stay off; it is no point to do and is not counted. */
export type PointState = 'done' | 'open' | 'waiting' | 'blocked' | 'unknown' | 'failed' | 'checking' | 'off'
export type PointAction = 'address' | 'choose' | 'station' | 'connect' | 'add' | 'open' | 'write' | 'setUp' | 'look' | 'fill' | 'certificate' | 'answer' | 'newOrder' | 'draft' | 'confirm' | 'print'
/** A press that leads to one more thing of the same point: it is there, and not done by itself. */
export const ONE_MORE: readonly PointAction[] = ['look', 'certificate', 'answer', 'confirm']

/** The company whose customers may ask for a package. */
export interface PackagesOf {
  readonly companyId: string
  readonly name: string
}

export interface Point {
  readonly id: PointId
  readonly state: PointState
  /** The fact the state comes from, in words (a key of `factory-setup`); `problem`: a key of `admin`, drawn as `{problem}`. */
  readonly detail: { readonly key: string; readonly params?: Readonly<Record<string, string | number>>; readonly problem?: string; /** Language codes, drawn as `{languages}` by their names. */ readonly languages?: readonly string[]; /** What is missing, each word (`field.<key>`) a link to its own field. */ readonly fields?: readonly { readonly key: PaperField; readonly href?: string }[] }
  /** The button of an open point that a page does. */
  readonly action?: { readonly label: PointAction; readonly href: string }
  /** The other way on from here, where there is one: the order can be taken before the certificate or the company's numbers are there. */
  readonly instead?: { readonly id: PointId; readonly href: string }
  /** One press here does it: customers of this company can ask for a package from now on. */
  readonly switchOn?: PackagesOf
  /** The page where it lives: the point's name is the link. */
  readonly href?: string
  /** The point is a question, answered here: is this the number of the site? Answered: it may still be changed. */
  readonly emergency?: EmergencySite
  /** Nobody in the office can do it: who looks after the server does it when the app goes live. It is said, and not counted. */
  readonly later?: true
}

export interface ReadyLists {
  /** The six steps to the first printed basket; all done once it is printed, empty for who may not see the orders. */
  readonly road: readonly Point[]
  /** Fewer than two people work on the floor yet: the road says that one person alone cannot finish a garment, and where to add somebody. */
  readonly needsTwo?: { readonly href?: string; readonly alone?: true } | undefined
  readonly order: readonly Point[]
  readonly floor: readonly Point[]
  /** What the person put on Later: not counted, and nothing asks for it. */
  readonly aside: readonly Point[]
  /** What is done at going live, by somebody else. */
  readonly later: readonly Point[]
}
/** The first basket is not printed yet: its road stands before everything else. */
export const roadOpen = (lists: Pick<ReadyLists, 'road'>): boolean => lists.road.some((point) => point.state !== 'done')
/** The step the road is at. */
export const roadStep = (lists: Pick<ReadyLists, 'road'>): Point | undefined => lists.road.find((point) => point.state !== 'done')

export interface OverviewViewModel {
  /** `/w/<company>`. */
  prefix: string
  /** When the facts were read. */
  now: string
  lists: ReadyLists
  /** The points are this person's to read (who may not see the companies gets only the cards). */
  points: boolean
  /** The points open or folded by a press elsewhere on the page; absent: open while something is missing. */
  showPoints?: boolean | undefined
  /** Something of the page is still read for the first time. */
  readsFirst?: boolean
  /** What "Fill in" would make now; null: nothing, or not read yet (the band is not drawn). */
  plan: FillPlan | null
  /** "Which departments do you have?": null while it is not read or not the person's to see (the card is not drawn). */
  departments: { readonly rows: readonly DepartmentTick[]; readonly may: boolean; readonly busy: boolean } | null
  /** The cards this person may change something on, each with its true state. */
  cards: readonly CardModel[]
  /** Every other setting the person may open, by group. */
  others: ReadonlyArray<{ readonly id: GroupId; readonly entries: readonly Findable[] }>
  /** How many rules are not the usual ones (null: not theirs, or not read yet). */
  rules?: { readonly count: number; readonly bySetting: Readonly<Record<string, number>> } | null
  /** What "Find a setting…" looks through. */
  find: readonly Findable[]
  /** Words that stand in "Find a setting…" at once (the design index). */
  findStart?: string | undefined
  /** "New brand…" is this person's to do. */
  newBrand: boolean
  /** What the last press did, or why it was refused. */
  notice?: SetupNotice | null
  /** What went wrong since: how many things, the first one in words, and the page with all of them. Absent: nothing, or not read. */
  attention?: { readonly count: number; readonly critical: boolean; readonly first: string; readonly href: string } | null
}

/** `emergency`: a site's number to call was said to be right. `packages`: the switch for packages was pressed (it is taken back right there); `made`: what "Fill in" made; `said`: a key of `products-route` (a department act, in the departments window's own words); `problem`: a key of `admin`. */
export type SetupNotice =
  | ({ readonly kind: 'packages'; readonly on: boolean } & PackagesOf)
  | { readonly kind: 'made'; readonly answer: FillAnswer }
  | { readonly kind: 'emergency'; readonly name: string; readonly number: string }
  | { readonly kind: 'said'; readonly tone: 'success' | 'danger'; readonly key: string; readonly params?: Readonly<Record<string, string | number>> }
  | { readonly kind: 'problem'; readonly key: string }

type FirstBasket = NonNullable<SetupAnswer['firstBasket']>
type Body = Pick<Point, 'state' | 'detail' | 'action' | 'later'>

/** A point whose read is not ready: checking, failed, or not the person's. */
function pending(read: Read<unknown>): Body {
  if (read.state === 'failed') return { state: 'failed', detail: { key: 'detail.failed', problem: read.problem } }
  if (read.state === 'no-right') return notYours(read.need)
  return { state: 'checking', detail: { key: 'detail.checking' } }
}
const notYours = (right: string): Body => ({ state: 'unknown', detail: { key: 'detail.noRight', params: { right: rightRef(right) } } })
const said = (state: PointState, key: string, params?: Readonly<Record<string, string | number>>): Body => ({ state, detail: params ? { key, params } : { key } })

/** What a paper of a company needs, in the words of the page. */
export const PAPER_FIELDS = ['legalName', 'address', 'vatNumber', 'taxNumber', 'fiscalCode', 'register', 'shareCapital', 'currency'] as const
export type PaperField = (typeof PAPER_FIELDS)[number]
const empty = (value: string | null | undefined) => (value ?? '').trim() === ''

/**
 * What still stops the company's papers (the same rule the API asks before each one), said on the first day and not at the first box: each
 * missing thing by its word, and the field of the company's page (`company-<field>`) that takes it.
 */
export function fieldsForPapers(company: CompanyLegal): { readonly key: PaperField; readonly field: string }[] {
  const { address } = company
  const place = empty(address?.line1) ? 'address' : empty(address?.city) ? 'city' : empty(address?.country) ? 'addressCountry' : 'postalCode'
  const at: Readonly<Record<string, { readonly key: PaperField; readonly field: string }>> = {
    'company/legalName': { key: 'legalName', field: 'legalName' },
    'company/address': { key: 'address', field: place },
    // Outside Italy one tax number is enough: the VAT number, or the one the company has at home.
    'company/vatNumber': { key: inItaly(company) ? 'vatNumber' : 'taxNumber', field: 'vatNumber' },
    'company/fiscalCode': { key: 'fiscalCode', field: 'fiscalCode' },
    'company/rea': { key: 'register', field: empty(company.reaOffice) ? 'reaOffice' : 'reaNumber' },
    'company/shareCapital': { key: 'shareCapital', field: 'shareCapital' },
    'company/currency': { key: 'currency', field: 'currency' },
  }
  return legalProblems(company).map((problem) => at[problem.path] ?? at['company/legalName']!)
}

const nameOf = (company: { readonly tradeName: string | null; readonly legalName: string }) => company.tradeName ?? company.legalName
/** Up to three names, then how many more: "Seed A, Seed B, Seed C +2". */
const namesOf = (names: readonly string[]) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', '))

/** The two lists from what was read, in the design's order. `picked`: how many departments "Fill in" would make; `built`: the office pages that exist. */
export function readyLists(facts: OverviewFacts, picked: number, prefix: string, built: ReadonlySet<string>, locale: 'en' | 'it' = 'en'): ReadyLists {
  const link = (path: string, page = path.split('?')[0]!.split('#')[0]!) => (built.has(page) ? `${prefix}${path}` : undefined)
  const admin = (path: string, page = path.split('?')[0]!.split('#')[0]!) => (built.has(`/admin${page}`) ? adminHref(prefix, path) : undefined)
  const act = (label: PointAction, href: string | undefined) => (href ? { action: { label, href } } : {})
  const point = (id: PointId, body: Body, href?: string): Point => ({ id, ...body, ...(href ? { href } : {}) })

  const { companies, setup } = facts
  const active = companies.state === 'ok' ? companies.value.filter((company) => company.status === 'ACTIVE') : []
  const inItaly = active.filter((company) => company.country === 'IT')

  const company = (): Point => {
    if (companies.state !== 'ok') return point('company', pending(companies))
    if (active.length === 0) return point('company', { ...said('open', 'detail.company.none'), ...act('add', admin('?new=company')) }, admin('/companies'))
    const bare = active.map((entry) => ({ entry, fields: fieldsForPapers(entry) })).find(({ fields }) => fields.length > 0)
    if (bare) {
      const fields = bare.fields.map(({ key, field }) => {
        const href = admin(`/companies/${bare.entry.id}?tab=legal&field=${field}`, '/companies/[companyId]')
        return { key, ...(href ? { href } : {}) }
      })
      return point('company', { state: 'open', detail: { key: 'detail.company.missing', params: { name: nameOf(bare.entry) }, fields }, ...act('write', fields[0]!.href) }, admin('/companies'))
    }
    return point('company', said('done', 'detail.company.done', { names: namesOf(active.map(nameOf)) }), admin('/companies'))
  }

  const site = (): Point => {
    if (companies.state !== 'ok') return point('site', pending(companies))
    if (active.length === 0) return point('site', said('blocked', 'detail.blocked.company'))
    const sitesOf = (entry: (typeof active)[number]) => entry.sites.filter((each) => each.status === 'ACTIVE')
    const without = active.find((entry) => sitesOf(entry).length === 0)
    const sites = active.flatMap(sitesOf)
    if (without) return point('site', { ...said('open', 'detail.site.none', { name: nameOf(without) }), ...act('add', admin(`/companies?new=site&company=${without.id}`, '/companies')) }, admin('/companies'))
    if (!sites.some((each) => each.kind === 'PLANT')) return point('site', { ...said('open', 'detail.site.noPlant'), ...act('add', admin(`/companies?new=site&company=${active[0]!.id}`, '/companies')) }, admin('/companies'))
    // An order to a supplier prints where the goods go, and stops without it.
    const bare = sites.find((each) => each.kind !== 'OFFICE' && each.address === null)
    if (bare) return point('site', { ...said('open', 'detail.site.noAddress', { name: bare.name }), ...act('address', admin(`/companies/${bare.companyId}/sites/${bare.id}?show=address`, '/companies/[companyId]/sites/[siteId]')) }, admin('/companies'))
    return point('site', said('done', 'detail.site.done', { names: namesOf(sites.map((each) => each.name)) }), admin('/companies'))
  }

  const tax = (): Point => {
    const missing = inItaly.find((entry) => !entry.invoicing.ready)
    if (missing) return point('tax', { ...said('open', 'detail.tax.open', { name: nameOf(missing), count: missing.invoicing.issues.length }), ...act('open', admin(`/companies/${missing.id}?tab=legal`, '/companies/[companyId]')) }, admin('/companies'))
    return point('tax', said('done', 'detail.tax.done', { names: namesOf(inItaly.map(nameOf)) }), admin('/companies'))
  }

  const einvoice = (): Point => {
    const { accounts } = facts
    if (accounts.state !== 'ok') return point('einvoice', pending(accounts))
    const door = admin('/connections')
    const sdiOf = (companyId: string) => accounts.value.filter((account) => account.provider === 'SDI' && account.companyId === companyId && account.status !== 'DISABLED')
    const none = inItaly.find((entry) => sdiOf(entry.id).length === 0)
    const paused = inItaly.find((entry) => sdiOf(entry.id).length > 0 && sdiOf(entry.id).every((account) => account.status === 'PAUSED'))
    const test = inItaly.find((entry) => !sdiOf(entry.id).some((account) => account.status === 'ACTIVE' && account.mode === 'LIVE'))
    if (paused) return point('einvoice', { ...said('open', 'detail.einvoice.paused', { name: nameOf(paused) }), ...act('open', door) }, door)
    // No company of the factory can connect the tax office by itself: a technician does, with a provider. Until then the bookkeeper sends them.
    if (none) return point('einvoice', { ...said('waiting', 'detail.einvoice.none', { name: nameOf(none) }), later: true }, door)
    if (test) return point('einvoice', { ...said('waiting', 'detail.einvoice.test', { name: nameOf(test) }), later: true }, door)
    return point('einvoice', said('done', 'detail.einvoice.done', { names: namesOf(inItaly.map(nameOf)) }), door)
  }

  const numbers = (): Point => {
    if (setup.state !== 'ok') return point('numbers', pending(setup))
    if (!setup.value.numbers) return point('numbers', notYours('numbering.view'))
    const own = setup.value.numbers.companies
    const door = admin('/documents?view=numbers')
    if (own.length === 0) return point('numbers', said('blocked', 'detail.blocked.company'), door)
    const first = own.find((entry) => entry.missing.length > 0)
    if (!first) return point('numbers', said('done', 'detail.numbers.done', { count: own[0]!.needed }), door)
    const params = { have: first.needed - first.missing.length, needed: first.needed, name: first.name }
    if (!first.may) return point('numbers', said('open', 'detail.numbers.notMine', params), door)
    return point('numbers', said('open', own.length > 1 ? 'detail.numbers.openAt' : 'detail.numbers.open', params), door)
  }

  const sizes = (): Point => {
    if (setup.state !== 'ok') return point('sizes', pending(setup))
    const part = setup.value.sizes
    if (!part) return point('sizes', notYours('product.styles.view'))
    const door = link('/products/sizes')
    const [first] = part.look
    if (first) return point('sizes', part.may ? { ...said('open', 'detail.sizes.look', { names: namesOf(part.look.map((list) => list.name)) }), ...act('look', link(`/products/sizes/${encodeURIComponent(first.id)}`, '/products/sizes/[id]')) } : said('open', 'detail.sizes.lookNotMine', { names: namesOf(part.look.map((list) => list.name)) }), door)
    if (part.lists > 0) return point('sizes', said('done', 'detail.sizes.done', { count: part.lists }), door)
    if (!part.may) return point('sizes', said('open', 'detail.sizes.notMine'), door)
    if (part.missing.length === 0) return point('sizes', { ...said('open', 'detail.sizes.none'), ...act('open', door) }, door)
    return point('sizes', said('open', 'detail.sizes.open', { count: part.missing.length }), door)
  }

  const departments = (): Point => {
    if (setup.state !== 'ok') return point('departments', pending(setup))
    const part = setup.value.departments
    if (!part) return point('departments', notYours('workorders.view'))
    const open = part.departments.filter((row) => row.status !== 'CLOSED')
    if (open.length > 1 && open.some((row) => row.workCentreKind === 'PACKING')) {
      if (part.missingCentres.length > 0) return point('departments', said('open', 'detail.departments.noCentre', { count: part.missingCentres.length, sites: namesOf([...new Set(part.missingCentres.map((row) => row.siteCode))]) }))
      if (part.missingStations.length > 0) return point('departments', said('open', 'detail.departments.noStation', { count: part.missingStations.length, sites: namesOf([...new Set(part.missingStations.map((row) => row.siteCode))]) }))
      return point('departments', said('done', 'detail.departments.done', { count: open.length }))
    }
    if (!part.may) return point('departments', said('open', 'detail.departments.notMine'))
    if (picked > 0) return point('departments', said('open', 'detail.departments.picked', { count: picked }))
    return point('departments', said('open', open.length === 0 ? 'detail.departments.none' : 'detail.departments.noPacking'))
  }

  const product = (): Point => {
    if (setup.state !== 'ok') return point('product', pending(setup))
    const part = setup.value.products
    if (!part) return point('product', notYours('product.styles.view'))
    const door = link('/products/styles')
    if (part.stopped) {
      const { id, name, waits, may } = part.stopped
      const page = link(`/products/styles/${id}${waits === 'CERTIFICATE' ? '?tab=compliance' : ''}`, '/products/styles/[id]')
      const press = waits === 'CERTIFICATE' ? act('certificate', link(`/compliance/status/missing?certificate=${id}`)) : act('answer', page)
      return point('product', { ...said('open', waits === 'CERTIFICATE' ? 'detail.product.certificate' : 'detail.product.protection', { name }), ...(may ? press : {}) }, page ?? door)
    }
    if (part.count > 0) return point('product', said('done', 'detail.product.done', { count: part.count }), door)
    if (!part.may) return point('product', said('open', 'detail.product.notMine'), door)
    return point('product', { ...said('open', 'detail.product.none'), ...act('add', link('/products/styles?new=1')) }, door)
  }

  const price = (): Point => {
    if (setup.state !== 'ok') return point('price', pending(setup))
    const part = setup.value.prices
    if (!part) return point('price', notYours('pricelists.view'))
    const door = link('/sales/price-lists')
    if (part.ready) return point('price', said('done', 'detail.price.done'), door)
    if (part.draft) return point('price', { ...said('waiting', 'detail.price.draft'), ...act('open', door) }, door)
    if (setup.value.products?.count === 0) return point('price', said('blocked', 'detail.blocked.product'), door)
    // A list in force that no customer has prices no order: its page says who gets it.
    if (part.lone) return point('price', { ...said('open', part.may ? 'detail.price.lone' : 'detail.price.loneNotMine', { name: part.lone.name }), ...(part.may ? act('open', link(`/sales/price-lists/${encodeURIComponent(part.lone.id)}?tab=customers`, '/sales/price-lists/[listId]')) : {}) }, door)
    if (!part.may) return point('price', said('open', 'detail.price.notMine'), door)
    return point('price', { ...said('open', 'detail.price.none'), ...act('add', link('/sales/price-lists?price=1')) }, door)
  }

  const customer = (): Point => {
    if (setup.state !== 'ok') return point('customer', pending(setup))
    const part = setup.value.customers
    if (!part) return point('customer', notYours('parties.view'))
    const door = link('/sales/customers')
    if (part.count > 0) return point('customer', said('done', 'detail.customer.done', { count: part.count }), door)
    if (!part.may) return point('customer', said('open', 'detail.customer.notMine'), door)
    return point('customer', { ...said('open', 'detail.customer.none'), ...act('add', link('/sales/customers?new=1')) }, door)
  }

  /** Nothing for a person who may not see the switch, and nothing before there is a company: it is no point to do. */
  const packages = (): Point[] => {
    const part = setup.state === 'ok' ? setup.value.packages : null
    if (!part || part.companies.length === 0) return []
    const door = link('/warehouse/shipping')
    const off = part.companies.filter((entry) => !entry.on)
    if (off.length === 0) return [point('packages', said('done', 'detail.packages.done', { names: namesOf(part.companies.map((entry) => entry.name)) }), door)]
    const mine = off.find((entry) => entry.may)
    const words = said('off', part.companies.length > 1 ? 'detail.packages.offAt' : 'detail.packages.off', { name: (mine ?? off[0]!).name })
    return [{ ...point('packages', words, door), ...(mine ? { switchOn: { companyId: mine.companyId, name: mine.name } } : {}) }]
  }

  const mail = (): Point => {
    const { identities } = facts
    if (identities.state !== 'ok') return point('mail', pending(identities))
    const live = identities.value.filter((identity) => identity.status !== 'DISABLED')
    const ready = live.find((identity) => identity.ready)
    // Connections, in plain words: the mailbox is connected there. Only a web address whose records are missing is the technician's.
    const door = admin('/connections#mail')
    // The own mailbox leads for every company: while no mail leaves from it, a web address that is ready does not make it done.
    const box = live.find((identity) => identity.ownMailbox)
    if (box && !box.ready) return point('mail', { ...said('waiting', 'detail.mail.mailbox', { address: box.fromAddress ?? box.domain }), ...act('open', door) }, door)
    if (ready) return point('mail', said('done', 'detail.mail.done', { domain: box?.fromAddress ?? ready.domain }), door)
    const records = admin(TECHNICIAN_MAIL.slice('/admin'.length))
    if (live.length > 0) return point('mail', { ...said('waiting', 'detail.mail.waiting', { domain: live[0]!.domain }), ...act('open', records) }, records)
    return point('mail', { ...said('open', 'detail.mail.none'), ...act('open', door) }, door)
  }

  const baskets = (): Point => {
    if (setup.state !== 'ok') return point('baskets', pending(setup))
    const part = setup.value.baskets
    if (!part) return point('baskets', notYours('production.settings.view'))
    const door = link('/production/settings')
    if (part.sites.length === 0) return point('baskets', said('blocked', 'detail.blocked.site'), door)
    const off = part.sites.filter((entry) => !entry.on)
    if (off.length === 0) return point('baskets', said('done', 'detail.baskets.done', { names: namesOf(part.sites.map((entry) => entry.name)) }), door)
    return point('baskets', said('open', off.some((entry) => entry.may) ? 'detail.baskets.open' : 'detail.baskets.notMine', { names: namesOf(off.map((entry) => entry.name)) }), door)
  }

  const places = (): Point => {
    if (setup.state !== 'ok') return point('places', pending(setup))
    const part = setup.value.places
    if (!part) return point('places', notYours('inventory.locations.view'))
    const door = link('/warehouse/locations')
    if (part.sites.length === 0) return point('places', said('blocked', 'detail.blocked.site'), door)
    const bare = part.sites.find((entry) => entry.missing.length > 0)
    if (!bare) return point('places', said('done', 'detail.places.done', { names: namesOf(part.sites.map((entry) => entry.name)) }), door)
    return point('places', { ...said('open', bare.may ? 'detail.places.open' : 'detail.places.notMine', { name: bare.name, places: bare.missing.map((place) => usualPlaceName(place.name, locale)).join(', ') }), ...(bare.may ? act('fill', admin('?show=fill')) : {}) }, door)
  }

  const morningRun = (): Point => {
    if (setup.state !== 'ok') return point('morningRun', pending(setup))
    const part = setup.value.morningRun
    if (!part) return point('morningRun', notYours('planning.view'))
    const door = link('/planning/settings')
    if (part.sites.length === 0) return point('morningRun', said('blocked', 'detail.blocked.site'), door)
    const off = part.sites.filter((entry) => entry.at === null)
    if (off.length === 0) return point('morningRun', said('done', 'detail.morningRun.done', { names: namesOf(part.sites.map((entry) => entry.name)) }), door)
    return point('morningRun', said('open', off.some((entry) => entry.may) ? 'detail.morningRun.open' : 'detail.morningRun.notMine', { names: namesOf(off.map((entry) => entry.name)), time: part.usual }), door)
  }

  const helpCalls = (): Point => {
    if (setup.state !== 'ok') return point('helpCalls', pending(setup))
    const part = setup.value.helpCalls
    if (!part) return point('helpCalls', notYours('production.calls.view'))
    const door = link('/production/settings?tab=calls')
    if (part.sites.length === 0) return point('helpCalls', said('blocked', 'detail.blocked.site'), door)
    const short = part.sites.filter(lacksCalls)
    if (short.length === 0) return point('helpCalls', said('done', 'detail.helpCalls.done', { names: namesOf(part.sites.map((entry) => entry.name)) }), door)
    // The worst is said first: no button at all, then no button for a person who is hurt, then a usual one that is missing.
    const bare = short.filter((entry) => entry.calls === 0)
    const never = short.filter((entry) => entry.safety === 'NONE')
    const off = short.filter((entry) => entry.safety === 'OFF')
    const [what, sites] = bare.length > 0 ? (['none', bare] as const) : never.length > 0 ? (['noSafety', never] as const) : off.length > 0 ? (['safetyOff', off] as const) : (['some', short] as const)
    const names = namesOf(sites.map((entry) => entry.name))
    const words: Readonly<Record<string, string | number>> = what === 'some' ? { names, count: sites.reduce((sum, entry) => sum + entry.missing.length, 0) } : { names }
    return point('helpCalls', said('open', `detail.helpCalls.${what}.${sites.some((entry) => entry.may) ? 'fill' : 'notMine'}`, words), door)
  }

  const phones = (): Point => {
    if (facts.phones.state !== 'ok') return point('phones', pending(facts.phones))
    const { switchedOn, line } = facts.phones.value
    const door = `${prefix}/production/calls`
    if (!switchedOn) return point('phones', { ...said('waiting', 'detail.phones.off'), later: true }, door)
    if (line.count === 0) return point('phones', { ...said('open', 'detail.phones.none'), ...act('connect', admin('/devices?enrol=1')) }, door)
    if (line.broken > 0) return point('phones', { ...said('open', 'detail.phones.some', { broken: line.broken, count: line.count, names: line.more > 0 ? `${line.names.join(', ')} +${line.more}` : line.names.join(', ') }), ...act('open', door) }, door)
    return point('phones', said('done', 'detail.phones.done', { count: line.count }), door)
  }

  const shiftEnds = (): Point => {
    if (setup.state !== 'ok') return point('shiftEnds', pending(setup))
    const part = setup.value.shiftEnds
    if (!part) return point('shiftEnds', notYours('devices.view'))
    if (part.sites.length === 0) return point('shiftEnds', said('blocked', 'detail.blocked.site'))
    const none = part.sites.filter((entry) => entry.ends.length === 0)
    // Where they are changed later: the site's own page.
    const of = none[0] ?? part.sites[0]!
    const door = admin(`/companies/${of.companyId}/sites/${of.siteId}`, '/companies/[companyId]/sites/[siteId]')
    if (none.length === 0) return point('shiftEnds', said('done', part.sites.length === 1 ? 'detail.shiftEnds.done' : 'detail.shiftEnds.doneMany', { times: namesOf(part.sites.map((entry) => (part.sites.length === 1 ? entry.ends.join(', ') : `${entry.name} ${entry.ends.join(', ')}`))) }), door)
    return point('shiftEnds', said('open', none.some((entry) => entry.may) ? 'detail.shiftEnds.open' : 'detail.shiftEnds.notMine', { names: namesOf(none.map((entry) => entry.name)) }), door)
  }

  const emergency = (): Point => {
    if (setup.state !== 'ok') return point('emergency', pending(setup))
    const part = setup.value.emergency
    if (!part) return point('emergency', notYours('devices.view'))
    if (part.sites.length === 0) return point('emergency', said('blocked', 'detail.blocked.site'))
    const asked = askedSite(part.sites)
    if (asked) {
      const params = { name: asked.name, number: asked.number }
      return asked.may ? { ...point('emergency', said('open', 'detail.emergency.open', params)), emergency: asked } : point('emergency', said('open', 'detail.emergency.notMine', params))
    }
    const numbers = [...new Set(part.sites.map((entry) => entry.number))]
    const done = point('emergency', numbers.length === 1 ? said('done', 'detail.emergency.done', { number: numbers[0]! }) : said('done', 'detail.emergency.doneMany', { numbers: namesOf(part.sites.map((entry) => `${entry.name} ${entry.number}`)) }))
    // One site: its number is changed here; several: on each site's own page.
    return part.sites.length === 1 && part.sites[0]!.may ? { ...done, emergency: part.sites[0]! } : { ...done, ...(admin('/companies') ? { href: admin('/companies')! } : {}) }
  }

  const cartons = (): Point => {
    if (setup.state !== 'ok') return point('cartons', pending(setup))
    const part = setup.value.cartons
    if (!part) return point('cartons', notYours('shipping.settings.view'))
    const door = link('/warehouse/shipping')
    if (part.companies.length === 0) return point('cartons', said('blocked', 'detail.blocked.company'), door)
    const bare = part.companies.find((entry) => entry.boxes === 0)
    if (!bare) return point('cartons', said('done', 'detail.cartons.done', { count: part.companies.reduce((sum, entry) => sum + entry.boxes, 0) }), door)
    if (!bare.may) return point('cartons', said('open', 'detail.cartons.notMine', { name: bare.name }), door)
    // The usual ones are there and switched off: a press makes none, the page switches one on.
    if (bare.missing.length === 0) return point('cartons', { ...said('open', 'detail.cartons.off', { name: bare.name }), ...act('open', door) }, door)
    return point('cartons', said('open', 'detail.cartons.open', { name: bare.name, count: bare.missing.length }), door)
  }

  /** A paper of the law, per company; `write`: its button opens the very window that writes it; `card`: the page with only that paper on it. */
  const duty = (id: 'portalRules' | 'letter' | 'workData', key: string, view: string, write?: NoticeKind, card?: string): Point => {
    const { privacy } = facts
    if (privacy.state !== 'ok') return point(id, pending(privacy))
    const door = admin(`/privacy?view=${view}`)
    if (privacy.value.length === 0) return point(id, said('blocked', 'detail.blocked.company'), door)
    const open = privacy.value.find((entry) => !entry.duties.some((each) => each.key === key && each.done))
    if (!open) return point(id, said('done', `detail.${id}.done`, { names: namesOf(privacy.value.map((entry) => entry.company.name)) }), door)
    const page = admin(`/privacy?company=${open.company.id}&view=${view}`)
    return point(id, { ...said('open', `detail.${id}.${privacy.value.length > 1 ? 'openAt' : 'open'}`, { name: open.company.name }), ...act('open', write && page ? writeHref(prefix, open.company.id, write) : page && card ? `${page}&card=${card}` : page) }, page)
  }

  const floorNames = (): Point => {
    if (setup.state !== 'ok') return point('floorNames', pending(setup))
    const part = setup.value.floorNames
    if (!part) return point('floorNames', notYours('production.settings.view'))
    const door = link('/production/settings')
    if (part.sites.length === 0) return point('floorNames', said('blocked', 'detail.blocked.site'), door)
    const bare = part.sites.find((entry) => entry.state === 'NO_BASIS')
    if (!bare) return point('floorNames', said('done', part.sites.every((entry) => entry.state === 'STATION') ? 'detail.floorNames.station' : 'detail.floorNames.done', { names: namesOf(part.sites.map((entry) => entry.name)) }), door)
    if (!bare.may) return point('floorNames', said('open', 'detail.floorNames.notMine', { name: bare.name }), door)
    return point('floorNames', { ...said('open', bare.inItaly ? 'detail.floorNames.open' : 'detail.floorNames.letter', { name: bare.name }), ...act('choose', link(`/production/settings?site=${bare.siteId}&card=names`)) }, door)
  }

  const device = (): Point => {
    const { devices } = facts
    if (devices.state !== 'ok') return point('device', pending(devices))
    const door = admin('/devices')
    const count = (status: string) => devices.value.filter((entry) => entry.status === status).length
    if (count('ACTIVE') > 0) {
      // Where the floor writes the station only, a tablet without one reports no work, unless the office said that it stands at the warehouse. The point stays done all the same.
      const stationOnly = (setup.state === 'ok' ? (setup.value.floorNames?.sites ?? []) : []).flatMap((entry) => (entry.state === 'STATION' ? [{ id: entry.siteId, stationOnly: true }] : []))
      const bare = devices.value.flatMap(({ id, name, siteId, stationId, atWarehouse, mode, status }) => (id && name && siteId && stationId !== undefined && status === 'ACTIVE' && wantsStation({ status, siteId, stationId, atWarehouse, mode }, stationOnly) ? [{ id, name }] : []))
      if (bare[0]) return point('device', { ...said('done', 'detail.device.bare', { count: bare.length, names: namesOf(bare.map((entry) => entry.name)) }), ...act('station', bare.length === 1 ? admin(`/devices/${bare[0].id}`, '/devices/[deviceId]') : door) }, door)
      return point('device', said('done', 'detail.device.done', { count: count('ACTIVE') }), door)
    }
    if (count('PENDING') > 0) return point('device', { ...said('waiting', 'detail.device.waiting', { count: count('PENDING') }), ...act('open', door) }, door)
    return point('device', { ...said('open', 'detail.device.none'), ...act('connect', admin('/devices?enrol=1')) }, door)
  }

  const printer = (): Point => {
    const { printers } = facts
    if (printers.state !== 'ok') return point('printer', pending(printers))
    if (facts.printing.state === 'checking') return point('printer', pending(facts.printing))
    const door = admin('/devices?mode=printers')
    const count = printers.value.filter((entry) => entry.status === 'ACTIVE').length
    if (count > 0) return point('printer', said('done', 'detail.printer.done', { count }), door)
    if (facts.printing.state === 'ok' && !facts.printing.value) return point('printer', said('done', 'detail.printer.asPdf'), door)
    return point('printer', { ...said('open', 'detail.printer.none'), ...act('add', admin('/devices?mode=printers&new=printer')) }, door)
  }

  const people = (): Point => {
    const { workers } = facts
    if (workers.state !== 'ok') return point('people', pending(workers))
    const door = admin('/users?audience=floor')
    const active = workers.value.filter((entry) => entry.status === 'ACTIVE')
    const count = active.filter((entry) => entry.roles.length > 0 && (entry.hasPin || entry.badge)).length
    if (count > 0) return point('people', said('done', 'detail.people.done', { count }), door)
    if (active.length > 0) return point('people', { ...said('open', 'detail.people.cannot', { name: active[0]!.displayName }), ...act('open', admin('/users?audience=floor')) }, door)
    return point('people', { ...said('open', 'detail.people.none'), ...act('add', admin('/users?audience=floor&new=worker')) }, door)
  }

  const languages = (): Point => {
    if (setup.state !== 'ok') return point('languages', pending(setup))
    const part = setup.value.languages
    if (!part) return point('languages', notYours('workers.view'))
    const door = admin('/languages')
    if (part.sites.length === 0) return point('languages', said('blocked', 'detail.blocked.site'), door)
    const short = part.sites.find((entry) => entry.waiting.length > 0)
    if (!short) return point('languages', { state: 'done', detail: { key: 'detail.languages.done', languages: [...new Set(part.sites.flatMap((entry) => entry.locales))] } }, door)
    // A language waits for a letter in it; with the letter there, one press on the page of the languages brings it.
    const first = short.waiting.find((entry) => !entry.letter) ?? short.waiting[0]!
    const letter = built.has('/admin/privacy') ? writeHref(prefix, short.companyId, 'WORKER_FLOOR') : undefined
    return point('languages', { state: 'open', detail: { key: first.letter ? 'detail.languages.off' : 'detail.languages.letter', params: { name: short.name, count: first.workers }, languages: [first.locale] }, ...act('open', first.letter ? door : letter) }, door)
  }

  const team = (): Point => {
    if (setup.state !== 'ok') return point('team', pending(setup))
    const part = setup.value.teams
    if (!part) return point('team', notYours('people.structure.view'))
    const door = link('/people/structure')
    if (part.sites.length === 0) return point('team', said('blocked', 'detail.blocked.site'), door)
    const bare = part.sites.find((entry) => entry.teams === 0)
    const nobody = part.sites.find((entry) => entry.teams > 0 && entry.people === 0)
    if (!bare && nobody) return point('team', { ...said('open', 'detail.team.nobody', { name: nobody.name }), ...(nobody.may ? act('open', door) : {}) }, door)
    if (!bare) return point('team', said('done', 'detail.team.done', { count: part.sites.reduce((sum, entry) => sum + entry.teams, 0) }), door)
    if (!bare.may) return point('team', said('open', 'detail.team.notMine', { name: bare.name }), door)
    return point('team', { ...said('open', 'detail.team.none', { name: bare.name }), ...act('add', link('/people/structure?new=team')) }, door)
  }

  /** "Fill in the usual things": done when what a basket needs is there, whatever else the window offers. */
  const fill = (): Point => {
    if (setup.state !== 'ok') return point('fill', pending(setup))
    const { numbers: papers, departments: rooms, baskets: print } = setup.value
    if (active.length > 0 && site().state !== 'done') return point('fill', said('blocked', 'detail.blocked.site'))
    // What this person may not read says nothing about what is there.
    const short = [numbers(), departments(), baskets()].filter((each) => each.state !== 'done' && each.state !== 'unknown')
    if (short.length === 0) return point('fill', said('done', 'detail.fill.done'))
    const mine = rooms?.may === true || papers?.companies.some((entry) => entry.may) === true || print?.sites.some((entry) => entry.may) === true
    return point('fill', { ...said('open', mine ? 'detail.fill.open' : 'detail.fill.notMine'), ...(mine ? act('fill', admin('?show=fill')) : {}) })
  }

  const firstOrder = ({ order: near, may, printed }: FirstBasket): Point => {
    if (printed || near?.state === 'CONFIRMED') return point('firstOrder', said('done', 'detail.firstOrder.done'))
    if (!near) return point('firstOrder', may ? { ...said('open', 'detail.firstOrder.none'), ...act('newOrder', link('/sales/orders/new')) } : said('open', 'detail.firstOrder.notMine'))
    const page = near.kind === 'ORDER' ? link(`/sales/orders/${near.id}`, '/sales/orders/[id]') : link(`/sales/orders/new?draft=${near.id}${near.state === 'DRAFT' ? '&tab=lines' : ''}`)
    if (near.state === 'WAITS') return point('firstOrder', { ...said('waiting', 'detail.firstOrder.waits'), ...act('open', page) }, page)
    const sent = near.state === 'SENT'
    return point('firstOrder', { ...said('open', sent ? 'detail.firstOrder.sent' : 'detail.firstOrder.draft'), ...(may ? act(sent ? 'confirm' : 'draft', page) : {}) }, page)
  }
  const print = ({ order: near, printed }: FirstBasket): Point => {
    if (printed) return point('print', said('done', 'detail.print.done'))
    if (near?.state !== 'CONFIRMED') return point('print', said('blocked', 'detail.print.wait'))
    return point('print', { ...said('open', 'detail.print.open'), ...act('print', link(`/sales/orders/${near.id}`, '/sales/orders/[id]')) })
  }
  const first = setup.state === 'ok' ? setup.value.firstBasket : null
  // A factory with a printed basket is past the road, whatever changed since: nothing of it is asked again.
  const steps = first === null ? [] : [active.length === 0 ? company() : site(), fill(), product(), ...(active.length === 0 ? [] : [company()]), firstOrder(first), print(first)].map((each) => (first.printed ? { ...each, state: 'done' as const } : each))
  // A step this person may not read is no step of theirs; one that could not be read leaves the points where they are, with their Try again.
  const orderNow = steps.find((each) => each.id === 'firstOrder' && each.state === 'open')?.action
  const waitsForPaper = (each: Point) => each.id === 'product' && each.action?.label === 'certificate' && orderNow !== undefined
  // The register's number is on a paper somebody has to look for: neither the order nor the cards of the basket wait for it.
  const printNow = steps.find((each) => each.id === 'print' && each.state === 'open')?.action
  const beside = orderNow ? { id: 'firstOrder' as const, href: orderNow.href } : printNow ? { id: 'print' as const, href: printNow.href } : undefined
  const waitsForNumbers = (each: Point) => each.id === 'company' && each.action?.label === 'write' && beside !== undefined
  const road = steps.some((each) => each.state === 'failed' || each.state === 'checking') ? [] : steps.filter((each) => each.state !== 'unknown').map((each) => (waitsForPaper(each) ? { ...each, detail: { ...each.detail, key: 'detail.product.certificateOrder' }, instead: { id: 'firstOrder' as const, href: orderNow!.href } } : waitsForNumbers(each) ? { ...each, instead: beside! } : each))
  const hands = facts.workers.state === 'ok' ? facts.workers.value.filter((entry) => entry.status === 'ACTIVE').length : 0
  const more = admin('/users?audience=floor&new=worker')
  // Said only by who can see how many there are: with ten people at work it would look like something that is missing.
  const needsTwo = first !== null && !first.printed && facts.workers.state === 'ok' && hands < 2 ? { ...(more ? { href: more } : {}), ...(first.alone ? { alone: true as const } : {}) } : undefined
  const onRoad = new Set<PointId>(first?.printed ? [] : road.map((each) => each.id))

  const order = [company(), site(), ...(inItaly.length > 0 ? [tax(), einvoice()] : []), numbers(), sizes(), departments(), product(), price(), duty('portalRules', 'portalTerms', 'notices', 'PORTAL_TERMS'), customer(), ...packages(), mail()]
  const floor = [baskets(), places(), morningRun(), helpCalls(), phones(), shiftEnds(), emergency(), cartons(), duty('letter', 'workerNotice', 'notices', 'WORKER_FLOOR'), duty('workData', 'dpia', 'dpia', undefined, 'paper'), floorNames(), device(), printer(), people(), languages(), team()]
  const put = new Set(facts.later.state === 'ok' ? facts.later.value.ids : [])
  // What is done meanwhile stands in its place as done; what is on the road is the next step, and no matter for later.
  const aside = (each: Point) => put.has(each.id) && each.state !== 'done' && each.state !== 'off'
  const mine = (each: Point) => each.later !== true && !onRoad.has(each.id)
  const here = (each: Point) => mine(each) && !aside(each)
  const all = [...order, ...floor]
  return { road, ...(needsTwo ? { needsTwo } : {}), order: order.filter(here), floor: floor.filter(here), aside: all.filter((each) => mine(each) && aside(each)), later: all.filter((each) => each.later === true) }
}

/** "2 of 12 done": of what the people of the office can do. */
export const doneCount = (lists: ReadyLists): { readonly done: number; readonly total: number } => {
  const all = [...lists.order, ...lists.floor].filter((point) => point.state !== 'off')
  return { done: all.filter((point) => point.state === 'done').length, total: all.length }
}

/**
 * The long list of what is missing: folded while the points are read (no list that opens and shuts by itself), open while something is missing. `late`: the
 * points were still read when the cards under them were seen already; then it stays folded, one press away, and pushes nothing away.
 */
export const opensByItself = (points: { readonly missing: boolean; readonly reading: boolean; readonly late: boolean }): boolean => points.missing && !points.reading && !points.late
