import { inWords, DomainError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, EVERY_PARTY_WORDS, holds, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import { PRICE_LISTS_MANAGE, PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import { activationPlan, inForceOn, listPriceText, nextStartAfter, PRICE_LIST_LIMITS, priceFrom, type FirstPriceNo } from '@nexus/factory-domain/sales/pricelists/pricelists'
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
import type { Prisma } from '@nexus/factory-db'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { ifNothingChanged, NothingChanged } from '../../../core/nothing-changed'
import { serverClock } from '../../../core/time'
import { holderNamed } from '../../../platform/tasks/ask-holder'
import { setListAtCompanyInCommand } from '../../parties/company-terms/company-terms'
import { priceListFor } from '../../parties/company-terms/in-force'
import { mayWrite as mayWriteParty } from '../../parties/store'
import { mayWrite } from '../../product/materials/store'
import { styleBrandWhere } from '../../product/styles/store'
import { NOT_A_PRICE_HOLDER } from '../brand-prices/store'
import { closedByFirstList } from '../portal-ordering/no-list'
import { officeContextOf, type Reader } from '../quotes/store'
import { givePriceListInCommand } from './assignments'
import { listCodesOf, listProblemFor, lockBase } from './lists'
import { assertMayChangeList, changeHeldOf, dayValue, keepsEveryList, LIST_COLUMNS, lockList, priceChainOf, priceListWall, versionFactsOf, versionsOf, type ListRow } from './store'
import { targetIssues } from './targets'
import { companyDay } from '../../../core/zones'

/**
 * "What does it cost?": the price of ONE product that has none yet, for every customer or for one, in force at once. The person says a price;
 * where it is kept is made behind it:
 *
 *   for every customer   the company's own standard list (kind BASE) in its currency. None yet: it is made, and falls back to the standard list
 *                        of every company when there is one
 *   for one customer     the list that prices this customer alone. None yet: it is made (the customer gets it, and it falls back to the standard
 *                        list, made empty when there is none, so a later price for every customer reaches this customer too)
 *
 * In that list the price joins the version in force today and every version after it, the draft too: where the product has no price there. A list
 * with nothing in force begins today with this price alone; one that is written and not in force yet is somebody's work, and is left to them. A
 * price that is there is never changed here: that is the price list's page. The way back takes away what the press wrote, for ten minutes; the
 * empty list stays and prices nothing.
 *
 * Nobody may write more here than on the page of the price lists: pricelists.manage over the company, over every customer for the standard list
 * and over the one customer (with parties.manage when the customer gets a list) else, and the price right.
 */

export const FIRST_PRICE_UNDO_MINUTES = 10

/** Why the price is not written here. The page says it in the person's language, with the way to the list. */
const NO_WORDS: Readonly<Record<FirstPriceNo, string>> = Object.freeze({
  PRICED: 'This product has a price there already: change it on the price list.',
  AGREED: 'This customer has an agreed price for this product: change it there.',
  OTHER_LIST: 'This customer is priced from a list that is not theirs alone, or not in use: change it on the price list.',
  WRITTEN: 'A price list is written there and does not hold yet: put it in force first.',
  CURRENCY: "The customer's documents are in another currency than this company's.",
  MEANWHILE: 'Somebody changed the prices of this customer meanwhile: look again.',
  TOO_LATE: 'The time to take it back is over: change it on the price list.',
  MOVED_ON: 'A new version of the price list was made since: change the price there.',
})
const refused = (code: FirstPriceNo): DomainError => new DomainError('conflict', NO_WORDS[code], [{ path: `refusal/${code}`, message: NO_WORDS[code] }])

type Company = { readonly id: string; readonly name: string; readonly currency: string }
type Party = { readonly id: string; readonly code: string; readonly name: string; readonly companyId: string | null; readonly currency: string; readonly priceListId: string | null; readonly createdAt: Date }
type No = Exclude<FirstPriceNo, 'MEANWHILE' | 'TOO_LATE' | 'MOVED_ON'>

/** Where a price of this product would go, and why it does not. */
interface Place {
  readonly no: No | null
  /** The price it has there, when it has one for every colour. */
  readonly price: string | null
  /** Beside it, some colours or some days have a price of their own there. */
  readonly others: boolean
  readonly list: ListRow | null
  /** The last day this price holds, when no version comes after the one it joins (null: it goes on). */
  readonly until: BusinessDate | null
}

async function companyFor(caller: CommandCaller, companyId: string): Promise<Company> {
  const row = await caller.withClient((client) => client.company.findUnique({ where: { id: companyId }, select: { id: true, legalName: true, tradeName: true, currency: true } }))
  if (!row) throw new NotFoundError('Company not found.')
  return { id: row.id, name: row.tradeName?.trim() || row.legalName, currency: row.currency }
}

const styleFor = (db: Reader, actor: Actor, companyId: string, styleId: string) =>
  isUuid(styleId) ? db.style.findFirst({ where: { AND: [{ id: styleId, OR: [{ companyId: null }, { companyId }] }, styleBrandWhere(actor, PRICE_LISTS_VIEW)] }, select: { id: true, code: true, name: true, status: true, brandPartyId: true, sizes: true } }) : null

const PARTY_COLUMNS = { id: true, code: true, legalName: true, tradeName: true, companyId: true, currency: true, priceListId: true, createdAt: true } as const
const partyOf = (row: Omit<Party, 'name'> & { readonly legalName: string; readonly tradeName: string | null }): Party => ({ ...row, name: row.tradeName?.trim() || row.legalName })

/** A customer of this company whose prices this person may read; a customer out of reach reads as none. */
async function partyFor(db: Reader, actor: Actor, companyId: string, partyId: string): Promise<Party> {
  const mine = scopeWhere(actor, PRICE_LISTS_VIEW, { party: 'id' }) as Prisma.PartyWhereInput
  const row = isUuid(partyId)
    ? await db.party.findFirst({ where: { AND: [{ id: partyId, status: 'ACTIVE', roles: { hasSome: ['CUSTOMER', 'BRAND'] }, OR: [{ companyId: null }, { companyId }] }, mine] }, select: PARTY_COLUMNS })
    : null
  if (!row) throw new NotFoundError('Customer not found.')
  return partyOf(row)
}

const ownBase = (db: Reader, company: Company) => db.priceList.findFirst({ where: { kind: 'BASE', status: 'ACTIVE', companyId: company.id, currency: company.currency }, select: LIST_COLUMNS })

/** In this list: what the product has there today, else whether the list can take its price today. */
async function placeIn(db: Reader, list: ListRow, styleId: string, today: BusinessDate): Promise<Place> {
  const versions = await versionsOf(db, [list.id])
  const facts = versions.map(versionFactsOf)
  const now = inForceOn(facts, today)
  const next = nextStartAfter(facts, today)
  if (now) {
    const there = await db.priceListEntry.findMany({ where: { versionId: now.id, styleId }, select: { colourwayId: true, unitPrice: true, validFrom: true, validTo: true } })
    const whole = there.find((entry) => entry.colourwayId === null && entry.validFrom === null && entry.validTo === null)
    return { no: there.length > 0 ? 'PRICED' : null, price: whole ? listPriceText(whole.unitPrice.toString()) : null, others: whole !== undefined && there.length > 1, list, until: next ? null : now.validTo }
  }
  const draft = versions.find((version) => version.status === 'DRAFT')
  // A draft with a price, or with a day somebody planned for it, is their work.
  const written = draft ? draft.validFrom !== null || draft.validTo !== null || (await db.priceListEntry.count({ where: { versionId: draft.id } })) > 0 : false
  return { no: written ? 'WRITTEN' : null, price: null, others: false, list, until: null }
}

/** For every customer: what an order of a customer without a list of their own finds today, else the company's standard list. */
async function placeForEveryone(db: Reader, company: Company, styleId: string, today: BusinessDate): Promise<Place> {
  const chain = await priceChainOf(db, { companyId: company.id, currency: company.currency, partyListId: null, pinnedVersionId: null, day: today, styleIds: [styleId] })
  const level = chain.levels.find((each) => each.entries.length > 0)
  if (level) {
    const found = await db.priceList.findUnique({ where: { id: level.listId }, select: LIST_COLUMNS })
    const price = priceFrom(chain.levels, styleId, '')?.unitPrice ?? null
    return { no: 'PRICED', price, others: price !== null && level.entries.length > 1, list: found, until: null }
  }
  const list = await ownBase(db, company)
  return list ? placeIn(db, list, styleId, today) : { no: null, price: null, others: false, list: null, until: null }
}

/** The list this customer is priced from: NONE yet, THEIRS alone, or an OTHER one (the standard list, one they share, one that does not hold for them). */
async function listOf(db: Reader, company: Pick<Company, 'id'>, party: Party): Promise<{ readonly is: 'NONE' | 'THEIRS' | 'OTHER'; readonly list: ListRow | null }> {
  const listId = await priceListFor(db, party, company.id)
  if (listId === null) return { is: 'NONE', list: null }
  const list = await db.priceList.findUnique({ where: { id: listId }, select: LIST_COLUMNS })
  // Their list is another company's: with this company they have none, and get one by their terms here.
  if (list && list.companyId !== null && list.companyId !== company.id) return { is: 'NONE', list: null }
  const alone = async () =>
    (await db.party.count({ where: { priceListId: listId, id: { not: party.id } }, take: 1 })) + (await db.partyCompanyTerms.count({ where: { priceListId: listId, endedAt: null, partyId: { not: party.id } }, take: 1 })) + (await db.priceList.count({ where: { baseListId: listId }, take: 1 })) === 0
  return { is: list && list.kind !== 'BASE' && listProblemFor(list, party) === null && (await alone()) ? 'THEIRS' : 'OTHER', list }
}

/** For one customer: the list that prices this customer alone. */
async function placeForOne(db: Reader, actor: Actor, company: Company, party: Party, styleId: string, today: BusinessDate): Promise<Place> {
  const nothing = { price: null, others: false, list: null, until: null }
  if (party.currency !== company.currency) return { ...nothing, no: 'CURRENCY' }
  if ((await db.agreedPrice.count({ where: { companyId: company.id, partyId: party.id, styleId }, take: 1 })) > 0) return { ...nothing, no: 'AGREED' }
  const { is, list } = await listOf(db, company, party)
  if (is === 'NONE') return { ...nothing, no: null }
  if (is === 'OTHER' || !list || (await changeHeldOf(db, actor, list.id)) !== null) return { ...nothing, no: 'OTHER_LIST', list }
  return placeIn(db, list, styleId, today)
}

/** The customers this person reads who have a price list of their own in use here, with it. `partyId`: this one alone. */
async function ownListsOf(db: Reader, actor: Actor, company: Company, partyId: string | null): Promise<{ readonly fallsTo: ReadonlyMap<string, string | null>; readonly customers: readonly { readonly id: string; readonly name: string; readonly listId: string; /** Their list is a standard one, given by name. */ readonly house: boolean }[] }> {
  const lists = await db.priceList.findMany({ where: { status: 'ACTIVE', currency: company.currency, OR: [{ companyId: null }, { companyId: company.id }] }, select: { id: true, baseListId: true, kind: true } })
  const house = new Set(lists.filter((row) => row.kind === 'BASE').map((row) => row.id))
  const fallsTo = new Map(lists.map((row) => [row.id, row.baseListId]))
  const terms = { some: { companyId: company.id, endedAt: null, priceListId: { not: null } } }
  const parties = await db.party.findMany({
    where: { AND: [{ status: 'ACTIVE', roles: { hasSome: ['CUSTOMER', 'BRAND'] }, ...(partyId ? { id: partyId } : {}) }, { OR: [{ companyId: null }, { companyId: company.id }] }, { OR: [{ priceListId: { not: null } }, { companyTerms: terms }] }, scopeWhere(actor, PRICE_LISTS_VIEW, { party: 'id' }) as Prisma.PartyWhereInput] },
    select: { id: true, legalName: true, tradeName: true, priceListId: true, companyTerms: { where: terms.some, select: { priceListId: true } } },
    orderBy: [{ legalName: 'asc' }, { id: 'asc' }],
  })
  // As priceListFor reads it: the list of the customer's terms with this company, else its own; one that is not in use counts as none.
  const customers = parties.flatMap((party) => {
    const listId = party.companyTerms[0]?.priceListId ?? party.priceListId
    return listId !== null && fallsTo.has(listId) ? [{ id: party.id, name: party.tradeName?.trim() || party.legalName, listId, house: house.has(listId) }] : []
  })
  return { fallsTo, customers }
}
type OwnLists = Awaited<ReturnType<typeof ownListsOf>>

/**
 * How many customers do not get a price of this list (null: a standard list that is made now), though it is for every customer: an order of theirs
 * asks the list they have, and the lists that one falls back to.
 */
function notReached({ fallsTo, customers }: OwnLists, listId: string | null): number {
  const reaches = (from: string): boolean => {
    let step: string | null = from
    for (let depth = 0; step !== null && fallsTo.has(step) && depth < PRICE_LIST_LIMITS.chain; depth += 1) {
      if (step === listId) return true
      step = fallsTo.get(step) ?? null
    }
    return false
  }
  return customers.filter((customer) => !reaches(customer.listId)).length
}

/** The customers with a price of their own for the product, in their own list today; null: a price for some colours or some days. */
async function ownPricesOf(db: Reader, { customers }: OwnLists, styleId: string, today: BusinessDate): Promise<{ id: string; name: string; price: string | null; others: boolean }[]> {
  const listIds = [...new Set(customers.filter((customer) => !customer.house).map((customer) => customer.listId))]
  if (listIds.length === 0) return []
  const versions = await versionsOf(db, listIds)
  const now = new Map(listIds.flatMap((id) => {
    const running = inForceOn(versions.filter((version) => version.listId === id).map(versionFactsOf), today)
    return running ? [[running.id, id] as const] : []
  }))
  const entries = await db.priceListEntry.findMany({ where: { versionId: { in: [...now.keys()] }, styleId }, select: { versionId: true, colourwayId: true, validFrom: true, validTo: true, unitPrice: true } })
  return customers.flatMap((customer) => {
    const there = entries.filter((entry) => now.get(entry.versionId) === customer.listId)
    const whole = there.find((entry) => entry.colourwayId === null && entry.validFrom === null && entry.validTo === null)
    return there.length === 0 ? [] : [{ id: customer.id, name: customer.name, price: whole ? listPriceText(whole.unitPrice.toString()) : null, others: whole !== undefined && there.length > 1 }]
  })
}

/** Whether a customer who has its price finds the product today (portal-ordering readCatalogue): a draft, and one without a colour with sizes, not yet. */
export async function foundBy(db: Reader, style: { readonly id: string; readonly status: string; readonly sizes: readonly string[]; readonly brandPartyId: string | null }): Promise<'YES' | 'DRAFT' | 'NO_SIZES'> {
  if (style.status !== 'ACTIVE') return 'DRAFT'
  return (await db.variant.count({ where: { styleId: style.id, status: 'ACTIVE', size: { in: [...style.sizes] }, colourway: { status: 'ACTIVE', OR: [{ brandPartyId: null }, ...(style.brandPartyId ? [{ brandPartyId: style.brandPartyId }] : [])] } }, take: 1 })) > 0 ? 'YES' : 'NO_SIZES'
}

/** The products that have no price yet, the newest first: for every customer, or for this one (nothing in their own list, nothing agreed with them). */
async function withoutPrice(db: Reader, actor: Actor, company: Company, party: Party | null, today: BusinessDate): Promise<{ id: string; code: string; name: string }[]> {
  const priced = new Set<string>()
  if (party) {
    const listId = await priceListFor(db, party, company.id)
    const list = listId === null ? null : await db.priceList.findUnique({ where: { id: listId }, select: { kind: true, companyId: true } })
    // The standard list given by name is nobody's own: its prices are not theirs alone. Another company's list prices nothing here.
    const elsewhere = list?.companyId != null && list.companyId !== company.id
    const running = listId === null || list?.kind === 'BASE' || elsewhere ? null : inForceOn((await versionsOf(db, [listId])).map(versionFactsOf), today)
    for (const entry of running ? await db.priceListEntry.findMany({ where: { versionId: running.id }, select: { styleId: true } }) : []) priced.add(entry.styleId)
    for (const row of await db.agreedPrice.findMany({ where: { companyId: company.id, partyId: party.id }, select: { styleId: true }, distinct: ['styleId'] })) priced.add(row.styleId)
  } else {
    const chain = await priceChainOf(db, { companyId: company.id, currency: company.currency, partyListId: null, pinnedVersionId: null, day: today })
    for (const level of chain.levels) for (const entry of level.entries) priced.add(entry.styleId)
  }
  const rows = await db.style.findMany({
    where: { AND: [{ status: { not: 'ARCHIVED' }, OR: [{ companyId: null }, { companyId: company.id }] }, ...(party ? [{ OR: [{ brandPartyId: null }, { brandPartyId: party.id }] }] : []), styleBrandWhere(actor, PRICE_LISTS_VIEW)] },
    select: { id: true, code: true, name: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  return rows.filter((row) => !priced.has(row.id)).slice(0, PRODUCTS)
}

const seenList = async (db: Reader, actor: Actor, list: ListRow | null) =>
  list && (await db.priceList.findFirst({ where: { AND: [{ id: list.id }, priceListWall(actor)] }, select: { id: true, name: true } }))

const mayForEveryone = (actor: Actor, companyId: string): boolean => holds(actor, 'money.price') && mayWrite(actor, PRICE_LISTS_MANAGE, companyId) && keepsEveryList(actor, companyId)
/** `gives`: the customer has no list yet and gets one, which is a change of the customer. */
const mayForOne = (actor: Actor, companyId: string, party: Party, gives: boolean): boolean =>
  holds(actor, 'money.price') && can(actor, PRICE_LISTS_MANAGE, { companyId, partyId: party.id }) && (!gives || mayWriteParty(actor, PARTIES_MANAGE, party))

/**
 * Who types a price that this customer finds, where they have none: this person (`may`), or else somebody by name. A customer with a list that is theirs
 * alone gets it there. One without a list gets it with everybody, from who keeps the standard list, or alone, which makes them a list and is a change of
 * the customer. One on the standard list, or on a list others share, gets it from who keeps every list alone: the window writes for nobody else.
 */
export async function pricesFor(caller: CommandCaller, actor: Actor, row: { readonly companyId: string; readonly partyId: string }): Promise<{ readonly may: boolean; readonly who: string | null }> {
  const { companyId, partyId } = row
  const { party, is, held } = await caller.withClient(async (db) => {
    const found = await db.party.findUniqueOrThrow({ where: { id: partyId }, select: PARTY_COLUMNS })
    const { currency } = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { currency: true } })
    const from = await listOf(db, { id: companyId }, partyOf(found))
    return { party: found, is: found.currency === currency ? from.is : 'OTHER', held: from.list !== null && (await changeHeldOf(db, actor, from.list.id)) !== null }
  })
  const reads = can(actor, PRICE_LISTS_VIEW, { companyId, partyId }) && holds(actor, 'money.price')
  const alone = is !== 'OTHER' && can(actor, PRICE_LISTS_MANAGE, { companyId, partyId }) && (is === 'THEIRS' ? !held : mayWriteParty(actor, PARTIES_MANAGE, party))
  if (reads && (alone || (is !== 'THEIRS' && mayForEveryone(actor, companyId)))) return { may: true, who: null }
  const asked = { permission: PRICE_LISTS_MANAGE as Permission, roleFirst: 'finance', companyId }
  const also: readonly Permission[] = [PRICE_LISTS_VIEW, 'money.price']
  const everybody = is === 'THEIRS' ? null : await holderNamed(caller, { ...asked, also, partyId: null })
  if (everybody !== null || is === 'OTHER') return { may: false, who: everybody }
  return { may: false, who: await holderNamed(caller, { ...asked, also: is === 'THEIRS' ? also : [...also, PARTIES_MANAGE], partyId }) }
}

// ---- the read ------------------------------------------------------------------------------------------------------------

const PRODUCTS = 200
/** So many customers with a price of their own are named; the rest is a number. */
const OWN_SHOWN = 3

export interface FirstPriceQuery {
  readonly companyId: string
  readonly styleId?: string | undefined
  readonly partyId?: string | undefined
}

/**
 * GET /sales/first-price: what the product costs today, for every customer and for the one asked; without a product, the ones that have no price
 * (`partyId`: no price of this customer's own).
 */
export async function readFirstPrice(caller: CommandCaller, query: FirstPriceQuery) {
  const actor = actorOf(officeContextOf(caller))
  if (!can(actor, PRICE_LISTS_VIEW, { companyId: query.companyId })) throw new ForbiddenError()
  if (!holds(actor, 'money.price')) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  const company = await companyFor(caller, query.companyId)
  return caller.withClient(async (client) => {
    const today = await companyDay(client, company.id, serverClock.now()) // the day on which an order of this company looks for its price
    const viewOf = async (place: Place) => ({ no: place.no, price: asMoney('price', place.price), others: place.others, list: await seenList(client, actor, place.list), until: place.until })
    const product = query.styleId === undefined ? null : await styleFor(client, actor, company.id, query.styleId)
    if (query.styleId !== undefined && !product) throw new NotFoundError('Product not found.')
    const party = query.partyId === undefined ? null : await partyFor(client, actor, company.id, query.partyId)
    const everyone = product ? await placeForEveryone(client, company, product.id, today) : null
    const one = product && party ? await placeForOne(client, actor, company, party, product.id, today) : null
    const own = product && everyone ? await ownListsOf(client, actor, company, product.brandPartyId) : null
    const theirs = own && product ? await ownPricesOf(client, own, product.id, today) : []
    return {
      company: { id: company.id, name: company.name },
      currency: company.currency,
      product: product ? { id: product.id, code: product.code, name: product.name, open: product.status !== 'ARCHIVED', oneBrand: product.brandPartyId !== null, found: await foundBy(client, product) } : null,
      products: product ? [] : await withoutPrice(client, actor, company, party, today),
      closes: await closedByFirstList(client, { companyId: company.id, day: today, besides: product?.id ?? null, wall: styleBrandWhere(actor, PRICE_LISTS_VIEW) }),
      everyone: everyone ? await viewOf(everyone) : null,
      notReached: own ? notReached(own, everyone?.list?.id ?? null) : 0,
      own: theirs.slice(0, OWN_SHOWN).map((row) => ({ ...row, price: asMoney('price', row.price) })),
      ownMore: Math.max(0, theirs.length - OWN_SHOWN),
      customer: party ? { id: party.id, name: party.name, ...(await viewOf(one ?? { no: null, price: null, others: false, list: null, until: null })), may: mayForOne(actor, company.id, party, one?.list === null) } : null,
      may: { everyone: mayForEveryone(actor, company.id), customer: holds(actor, PRICE_LISTS_MANAGE) && mayWrite(actor, PRICE_LISTS_MANAGE, company.id) && holds(actor, PARTIES_MANAGE) },
    }
  })
}

// ---- the press -----------------------------------------------------------------------------------------------------------

export interface FirstPriceBody {
  readonly companyId: string
  readonly styleId: string
  readonly unitPrice?: string | undefined
  /** The one customer it is for; null: every customer. */
  readonly partyId?: string | null | undefined
  /** What a standard list that is made now is called, in the words of the person. */
  readonly listName?: string | undefined
}

async function freeCode(tx: CommandTx, wanted: string): Promise<string> {
  const stem = wanted.toUpperCase().replace(/[^A-Z0-9._-]+/g, '-').replace(/^[^A-Z0-9]+/, '').slice(0, PRICE_LIST_LIMITS.code - 4) || 'LIST'
  const taken = new Set((await tx.priceList.findMany({ where: { code: { startsWith: stem } }, select: { code: true } })).map((row) => row.code))
  if (!taken.has(stem)) return stem
  for (let number = 2; ; number += 1) if (!taken.has(`${stem}-${number}`)) return `${stem}-${number}`
}

async function makeList(tools: CommandTools, company: Company, list: { readonly kind: 'BASE' | 'CUSTOMER'; readonly code: string; readonly name: string; readonly baseListId: string | null }): Promise<ListRow> {
  const { tx, now } = tools
  const actorId = tools.context.audience === 'office' ? tools.context.actorId : null
  const id = newId()
  const versionId = newId()
  const code = await freeCode(tx, list.code)
  const name = list.name.trim().slice(0, PRICE_LIST_LIMITS.name)
  const stamp = { createdAt: now, updatedAt: now, createdById: actorId }
  await tx.priceList.create({ data: { id, companyId: company.id, code, name, kind: list.kind, currency: company.currency, baseListId: list.baseListId, note: null, ...stamp }, select: { id: true } })
  await tx.priceListVersion.create({ data: { id: versionId, listId: id, revision: 1, validFrom: null, validTo: null, ...stamp }, select: { id: true } })
  tools.audit({ action: 'priceLists.create', recordType: 'PriceList', recordId: id, companyId: company.id, after: { code, name, kind: list.kind, currency: company.currency, baseListId: list.baseListId, versionId, revision: 1, validFrom: null, validTo: null } })
  tools.emit({ type: 'price_list.changed', subject: id, companyId: company.id, payload: { listId: id, code, change: 'CREATED', fields: [], partyIds: [] } })
  return tx.priceList.findUniqueOrThrow({ where: { id }, select: LIST_COLUMNS })
}

/** The company's standard list, made when there is none; the lock of lockBase is held. */
async function standardList(tools: CommandTools, company: Company, name: string | undefined): Promise<ListRow> {
  const own = await ownBase(tools.tx, company)
  if (own) return own
  const ofAll = await tools.tx.priceList.findFirst({ where: { kind: 'BASE', status: 'ACTIVE', companyId: null, currency: company.currency }, select: { id: true } })
  return makeList(tools, company, { kind: 'BASE', code: 'STANDARD', name: name?.trim() || 'Standard prices', baseListId: ofAll?.id ?? null })
}

/** The price into the version in force (begun today when there is none) and into every version after it that has none for the product. */
async function join(tools: CommandTools, list: ListRow, styleId: string, price: string, today: BusinessDate): Promise<{ entryId: string; until: BusinessDate | null; entries: { id: string; versionId: string }[]; there: string[] }> {
  const { tx, now } = tools
  const actorId = tools.context.audience === 'office' ? tools.context.actorId : null
  const versions = await versionsOf(tx, [list.id])
  const facts = versions.map(versionFactsOf)
  const running = inForceOn(facts, today)
  const entries: { id: string; versionId: string }[] = []
  const put = async (version: { readonly id: string; readonly revision: number }) => {
    const id = newId()
    await tx.priceListEntry.create({ data: { id, versionId: version.id, styleId, colourwayId: null, unitPrice: price, createdAt: now, updatedAt: now, createdById: actorId }, select: { id: true } })
    if ((await tx.priceListEntry.count({ where: { versionId: version.id } })) > PRICE_LIST_LIMITS.entries) throw new ValidationError(`A version holds at most ${PRICE_LIST_LIMITS.entries} prices.`, [{ path: 'body/styleId', ...inWords(`A version holds at most ${PRICE_LIST_LIMITS.entries} prices.`, `Una versione ha al massimo ${PRICE_LIST_LIMITS.entries} prezzi.`) }])
    entries.push({ id, versionId: version.id })
    tools.emit({ type: 'price_list.version_changed', subject: list.id, companyId: list.companyId, payload: { listId: list.id, versionId: version.id, revision: version.revision, change: 'PRICES' } })
  }
  const next = nextStartAfter(facts, today)
  let first = running
  if (!first) {
    const draft = facts.find((version) => version.status === 'DRAFT')
    let target = draft
    if (!target) {
      target = { id: newId(), revision: Math.max(0, ...facts.map((version) => version.revision)) + 1, status: 'DRAFT', validFrom: null, validTo: null }
      await tx.priceListVersion.create({ data: { id: target.id, listId: list.id, revision: target.revision, validFrom: null, validTo: null, createdAt: now, updatedAt: now, createdById: actorId }, select: { id: true } })
      tools.emit({ type: 'price_list.version_changed', subject: list.id, companyId: list.companyId, payload: { listId: list.id, versionId: target.id, revision: target.revision, change: 'CREATED' } })
    }
    await put(target)
    const until = next ? addDays(next.validFrom!, -1) : null
    const plan = activationPlan([...facts.filter((version) => version.id !== target!.id), target], target.id, today, until, today)
    if (!plan.ok) throw new ValidationError('The price cannot be put in force.', plan.issues.map((issue) => ({ path: `body/${issue.path}`, message: issue.message })), 'Il prezzo non può entrare in vigore.')
    await tx.priceListVersion.update({ where: { id: target.id }, data: { status: 'ACTIVE', validFrom: dayValue(today), validTo: until === null ? null : dayValue(until), activatedAt: now, activatedById: actorId, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ action: 'priceLists.activate', recordType: 'PriceList', recordId: list.id, companyId: list.companyId, before: { versionId: target.id, revision: target.revision, status: 'DRAFT' }, after: { versionId: target.id, revision: target.revision, status: 'ACTIVE', validFrom: today, validTo: until, rows: 1 } })
    tools.emit({ type: 'price_list.version_activated', subject: list.id, companyId: list.companyId, payload: { listId: list.id, versionId: target.id, revision: target.revision, validFrom: today, validTo: until, endedVersionId: null } })
    first = target
  } else await put(first)
  const after = facts.filter((version) => version.id !== first.id && (version.status === 'DRAFT' || (version.validFrom !== null && version.validFrom > today)))
  // Every price it has in this list already, of a version whose days are over too: none of them came from this press.
  const there = await tx.priceListEntry.findMany({ where: { listVersion: { listId: list.id }, styleId, id: { notIn: entries.map((entry) => entry.id) } }, select: { id: true, versionId: true } })
  for (const version of after) if (!there.some((entry) => entry.versionId === version.id)) await put(version)
  return { entryId: entries[0]!.id, until: next ? null : (running?.validTo ?? null), entries, there: there.map((entry) => entry.id) }
}

/** POST /sales/first-price: the price, in force at once. */
export async function setFirstPrice(caller: CommandCaller, body: FirstPriceBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  assertMayChangeList(context, PRICE_LISTS_MANAGE, body.companyId)
  if (!holds(actor, 'money.price')) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  const partyId = body.partyId ?? null
  if (partyId === null && !keepsEveryList(actor, body.companyId)) throw new ForbiddenError(EVERY_PARTY_WORDS.en, EVERY_PARTY_WORDS.it)
  const typed = body.unitPrice
  if (typed === undefined || Number(typed) <= 0) throw new ValidationError('A price above 0.', [{ path: 'body/unitPrice', ...inWords('A price above 0.', 'Un prezzo sopra 0.') }])
  const price = listPriceText(typed)
  const company = await companyFor(caller, body.companyId)
  const { result } = await command(caller, { name: 'priceLists.firstPrice', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    const today = await companyDay(tx, company.id, now)
    await lockBase(tx, context.tenantId, { companyId: company.id, currency: company.currency })
    const wrong = await targetIssues(tx, actor, { companyId: company.id }, [{ styleId: body.styleId, colourwayId: null, unitPrice: price }], () => 'body')
    if (wrong.length > 0) throw new ValidationError(wrong[0]!.message, wrong)

    let list: ListRow
    let gives: Party | null = null
    if (partyId === null) {
      const place = await placeForEveryone(tx, company, body.styleId, today)
      if (place.no) throw refused(place.no)
      list = place.list ?? (await standardList(tools, company, body.listName))
    } else {
      const party = await partyFor(tx, actor, company.id, partyId)
      const place = await placeForOne(tx, actor, company, party, body.styleId, today)
      if (!mayForOne(actor, company.id, party, place.no === null && place.list === null)) throw new ForbiddenError()
      if (place.no) throw refused(place.no)
      if (place.list) list = place.list
      else {
        // Who keeps some customers alone makes no standard list; the customer's falls back to the one that is there.
        const below = keepsEveryList(actor, company.id) ? await standardList(tools, company, body.listName) : ((await ownBase(tx, company)) ?? (await tx.priceList.findFirst({ where: { kind: 'BASE', status: 'ACTIVE', companyId: null, currency: company.currency }, select: LIST_COLUMNS })))
        list = await makeList(tools, company, { kind: 'CUSTOMER', code: party.code, name: party.name, baseListId: below?.id ?? null })
        gives = party
      }
    }
    // Every write to a list takes its row first; what was read before the wait is read again.
    const locked = await lockList(tx, list.id)
    if (locked.status !== 'ACTIVE') throw refused('MEANWHILE')
    const again = await placeIn(tx, locked, body.styleId, today)
    if (again.no) throw refused(again.no)
    const made = await join(tools, locked, body.styleId, price, today)
    if (gives) {
      await tx.$queryRaw`SELECT id FROM "Party" WHERE id = ${gives.id}::uuid FOR UPDATE`
      const still = await tx.party.findUniqueOrThrow({ where: { id: gives.id }, select: { id: true, priceListId: true } })
      const theirs = await priceListFor(tx, still, company.id)
      // Their history keeps one list a day: one that was given and taken away today leaves no room for another, and their terms here take it.
      const hadToday = theirs === null && (await tx.partyPriceListAssignment.count({ where: { partyId: gives.id, validTo: { gte: dayValue(today) } }, take: 1 })) > 0
      if (theirs !== null) {
        // The list of another company stays theirs there; with this company the new one is in their terms.
        const elsewhere = await tx.priceList.findUnique({ where: { id: theirs }, select: { companyId: true } })
        if (!elsewhere?.companyId || elsewhere.companyId === company.id) throw refused('MEANWHILE')
      }
      if (theirs !== null || hadToday) {
        await setListAtCompanyInCommand(tools, gives, company.id, locked.id)
      } else {
        const codes = await listCodesOf(tx, (await tx.partyPriceListAssignment.findMany({ where: { partyId: gives.id }, select: { priceListId: true } })).map((row) => row.priceListId))
        await givePriceListInCommand(tools, gives, locked.id, (id) => (id === locked.id ? locked.code : (codes.get(id) ?? id)))
        await tx.party.update({ where: { id: gives.id }, data: { priceListId: locked.id, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
        tools.audit({ action: 'parties.setPriceList', recordType: 'Party', recordId: gives.id, companyId: gives.companyId, before: { listId: null }, after: { listId: locked.id } })
        tools.emit({ type: 'party.updated', subject: gives.id, companyId: gives.companyId, payload: { partyId: gives.id, code: gives.code, fields: ['priceListId'] } })
      }
      tools.emit({ type: 'price_list.changed', subject: locked.id, companyId: company.id, payload: { listId: locked.id, code: locked.code, change: 'CUSTOMERS', fields: [], partyIds: [gives.id] } })
    }
    tools.audit({ action: 'priceLists.firstPrice', recordType: 'PriceList', recordId: locked.id, companyId: company.id, after: { styleId: body.styleId, partyId, unitPrice: markMoney('price', price), entryIds: made.entries.map((entry) => entry.id), versionIds: made.entries.map((entry) => entry.versionId), thereIds: made.there } })
    return { entryId: made.entryId, list: { id: locked.id, name: locked.name }, until: made.until }
  })
  return result
}

// ---- the way back --------------------------------------------------------------------------------------------------------

/** How many orders, orders sent from the portal and quotations took the price since: they keep it, or their customer has read it. */
async function tookPrice(tx: CommandTx, price: { readonly companyId: string | null; readonly partyId: string | null; readonly styleId: string; readonly price: Prisma.Decimal; readonly since: Date }): Promise<number> {
  const { styleId, since } = price
  const of = { ...(price.companyId ? { companyId: price.companyId } : {}), ...(price.partyId ? { partyId: price.partyId } : {}) }
  // An order of before that got a line with this price since counts too: the order was changed since.
  const orders = await tx.salesOrder.count({ where: { ...of, updatedAt: { gte: since }, status: { not: 'CANCELLED' }, lines: { some: { styleId, takenOut: false, unitPrice: price.price } } } })
  const sent = await tx.portalOrderRequest.count({ where: { ...of, sentAt: { gte: since }, status: 'SENT', lines: { some: { styleId, unitPriceShown: price.price } } } })
  const quotes = await tx.quote.count({ where: { ...of, versions: { some: { lines: { some: { styleId, updatedAt: { gte: since }, unitPrice: price.price } } } } } })
  return orders + sent + quotes
}

/** POST /sales/first-price/:entryId/take-back: what that press wrote goes again, while it is new and nothing was built on it. */
export async function takeBackFirstPrice(caller: CommandCaller, entryId: string, idempotencyKey?: string): Promise<{ undone: true; took: number }> {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  if (!holds(actor, 'money.price')) throw new ForbiddenError(NOT_A_PRICE_HOLDER)
  const gone = (): NotFoundError => new NotFoundError('Price not found.')
  const found = isUuid(entryId) ? await caller.withClient((client) => client.priceListEntry.findUnique({ where: { id: entryId }, select: { listVersion: { select: { listId: true } } } })) : null
  if (!found) throw gone()
  const { listId } = found.listVersion
  return command(caller, { name: 'priceLists.firstPriceBack', idempotencyKey, input: { entryId } }, async (tools) => {
    const { tx, now } = tools
    const list = (await tx.priceList.findFirst({ where: { AND: [{ id: listId }, priceListWall(actor)] }, select: { id: true } })) ? await lockList(tx, listId) : null
    if (!list) throw gone()
    assertMayChangeList(context, PRICE_LISTS_MANAGE, list.companyId)
    if ((await changeHeldOf(tx, actor, listId)) !== null) throw new ForbiddenError()
    const press = (await tx.auditLog.findMany({ where: { recordType: 'PriceList', recordId: listId, action: 'priceLists.firstPrice' }, select: { at: true, after: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 200 })).find((row) => {
      const ids = ((row.after ?? {}) as { entryIds?: unknown }).entryIds
      return Array.isArray(ids) && ids.includes(entryId)
    })
    if (!press) throw gone()
    const { entryIds, thereIds, partyId } = press.after as { entryIds: string[]; thereIds: string[]; partyId: string | null }
    const rows = await tx.priceListEntry.findMany({ where: { id: { in: entryIds } }, select: { id: true, version: true, styleId: true, unitPrice: true, createdAt: true, listVersion: { select: { status: true } } } })
    const first = rows.find((row) => row.id === entryId)
    if (!first) throw new NothingChanged()
    if (now.getTime() - first.createdAt.getTime() > FIRST_PRICE_UNDO_MINUTES * 60_000) throw refused('TOO_LATE')
    // A version made since holds a copy of this price: taken out here alone, it would come back with that version. The rows say it, not the clock.
    if ((await tx.priceListEntry.count({ where: { styleId: first.styleId, listVersion: { listId }, id: { notIn: [...entryIds, ...thereIds] } }, take: 1 })) > 0) throw refused('MOVED_ON')
    // A draft's price that somebody changed since, or gave quantity steps, is theirs.
    const stepped = new Set((await tx.priceBreak.findMany({ where: { entryId: { in: rows.map((row) => row.id) } }, select: { entryId: true } })).map((row) => row.entryId))
    const mine = rows.filter((row) => row.version === 1 && !stepped.has(row.id))
    for (const row of mine) await tx.priceListEntry.delete({ where: { id: row.id }, select: { id: true } })
    tools.audit({ action: 'priceLists.firstPriceBack', recordType: 'PriceList', recordId: listId, companyId: list.companyId, before: { styleId: first.styleId, unitPrice: markMoney('price', listPriceText(first.unitPrice.toString())), entryIds: mine.map((row) => row.id) } })
    const versions = await tx.priceListVersion.findMany({ where: { listId, entries: { none: { styleId: first.styleId } } }, select: { id: true, revision: true, status: true }, orderBy: { revision: 'desc' }, take: 1 })
    for (const version of versions) tools.emit({ type: 'price_list.version_changed', subject: listId, companyId: list.companyId, payload: { listId, versionId: version.id, revision: version.revision, change: 'PRICES' } })
    return { undone: true as const, took: await tookPrice(tx, { companyId: list.companyId, partyId, styleId: first.styleId, price: first.unitPrice, since: first.createdAt }) }
  }).then(({ result }) => result, ifNothingChanged(() => ({ undone: true as const, took: 0 })))
}
