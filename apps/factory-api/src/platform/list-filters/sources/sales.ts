import type { Prisma } from '@nexus/factory-db'
import { anyOf, holds, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { SALES_INQUIRIES_VIEW } from '@nexus/factory-domain/sales/inquiries/permissions'
import { ORDERS_VIEW, ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions'
import { PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import { PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import { QUOTES_VIEW } from '@nexus/factory-domain/sales/quotes/permissions'
import { SALES_RETURNS_VIEW } from '@nexus/factory-domain/sales/returns/permissions'
import { RETURN_REASON_LIST } from '@nexus/factory-domain/sales/returns/rules'
import { SALES_SERVICE_VIEW } from '@nexus/factory-domain/sales/service/permissions'
import { CUSTOMER_FILTERS, INCOMING_FILTERS, ORDER_SHEET_FILTERS, PRICE_LIST_FILTERS, QUOTE_FILTERS, RETURNS_FILTERS, RIDER_FILTERS, SALES_ORDER_FILTERS, SERVICE_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales'
import { PARTY_SCOPE } from '../../../modules/parties/store'
import { incomingWalls } from '../../../modules/sales/incoming/incoming'
import { officeOf } from '../../../modules/sales/inquiries/store'
import { riderWall } from '../../../modules/sales/mtm/profiles'
import { officeOf as mtmOfficeOf } from '../../../modules/sales/mtm/store'
import { officeContextOf as ordersDoor, seenOrdersOf, seenRequestsOf } from '../../../modules/sales/orders/access'
import { ORDER_RECORD, ordersUserIsOn, REQUEST_RECORD, seesOwnOrdersOnly } from '../../../modules/sales/orders/on-the-order'
import { priceListCustomers } from '../../../modules/sales/pricelists/lists'
import { priceListWall } from '../../../modules/sales/pricelists/store'
import { quoteWall } from '../../../modules/sales/quotes/list-terms'
import { officeContextOf as quotesDoor } from '../../../modules/sales/quotes/store'
import { officeOf as returnsOfficeOf } from '../../../modules/sales/returns/access'
import { repairWall, returnedIn, returnWall } from '../../../modules/sales/returns/bar'
import { officeOf as serviceOfficeOf } from '../../../modules/sales/service/access'
import { caseWall } from '../../../modules/sales/service/list'
import { departmentNumbers } from '../departments'
import { choicesOf, filterSource, namedCodes, orderChoices, partyChoices, peopleOf, reasonChoices, siteChoices, styleChoices, userChoices, type ChoicesCaller, type ChoicesRead, type FilterChoice, type FilterSource } from '../source'

/** N33 — the choices of the filter bars of Sales, each through the list's own door and wall. s2-lines-tabs: an order's label, product and site never come from a line an order change took out (`takenOut`), as its cells and its filter read them. */

/** The customers of the Customers list: its two roles, inside the reader's reach. */
const customerWall = (actor: Actor): Prisma.PartyWhereInput => ({ AND: [scopeWhere(actor, PARTIES_VIEW, PARTY_SCOPE) as Prisma.PartyWhereInput, { roles: { hasSome: ['CUSTOMER', 'BRAND'] } }] })

/** On one customer's page: their rows only. */
const ofParty = (party: string | undefined) => (party ? { partyId: party } : {})

/** The sales orders this person sees in the list: orders.view's, and for a designer the orders they are on (the list's own wall). */
async function ordersOf({ db, actor, party }: ChoicesCaller): Promise<Prisma.SalesOrderWhereInput> {
  const own = seesOwnOrdersOnly(actor.grants) && actor.tenantId && actor.userId ? await ordersUserIsOn(db, { tenantId: actor.tenantId, userId: actor.userId }) : null
  return { AND: [seenOrdersOf(actor, own), ofParty(party)] }
}
const ofOrders =
  (read: (orders: Prisma.SalesOrderWhereInput) => ChoicesRead): ChoicesRead =>
  async (caller, ask) =>
    read(await ordersOf(caller))(caller, ask)

/** The rows of the Orders sheet this person sees: the orders, and the Draft, Sent and withdrawn orders beside them (an accepted one is its order's row). */
async function sheetRowsOf({ db, actor, party }: ChoicesCaller) {
  const own = seesOwnOrdersOnly(actor.grants) && actor.tenantId && actor.userId ? await ordersUserIsOn(db, { tenantId: actor.tenantId, userId: actor.userId }) : null
  const orders: Prisma.SalesOrderWhereInput = { AND: [seenOrdersOf(actor, own), ofParty(party)] }
  const sent: Prisma.PortalOrderRequestWhereInput = { AND: [seenRequestsOf(actor, own), ofParty(party)] }
  return { orders, requests: { AND: [sent, { status: { not: 'ACCEPTED' } }] } satisfies Prisma.PortalOrderRequestWhereInput }
}
const ofSheet =
  (read: (rows: Awaited<ReturnType<typeof sheetRowsOf>>) => ChoicesRead): ChoicesRead =>
  async (caller, ask) =>
    read(await sheetRowsOf(caller))(caller, ask)

/** Who is on one of the orders seen (on-the-order.ts, the ONE rule: they follow it or the Draft / Sent order it came from, or they are its customer's designer or backup): people of the office only. */
const FOLLOWER_PART = 500
const onTheOrders: ChoicesRead = async (caller, ask) => {
  const { db } = caller
  const { orders, requests } = await sheetRowsOf(caller)
  const [seen, open] = [await db.salesOrder.findMany({ where: orders, select: { id: true, partyId: true, portalOrderRequests: { select: { id: true } } } }), await db.portalOrderRequest.findMany({ where: requests, select: { id: true, partyId: true } })]
  // Only the followers of these records, asked in parts (an IN list of thousands is one long question).
  const followersOf = async (recordType: string, ids: readonly string[]): Promise<string[]> => {
    const users: string[] = []
    for (let at = 0; at < ids.length; at += FOLLOWER_PART)
      users.push(...(await db.recordFollower.findMany({ where: { recordType, recordId: { in: ids.slice(at, at + FOLLOWER_PART) } }, distinct: ['userId'], select: { userId: true } })).map((row) => row.userId))
    return users
  }
  const follows = [
    ...(await followersOf(ORDER_RECORD, seen.map((order) => order.id))),
    ...(await followersOf(REQUEST_RECORD, [...new Set([...seen.flatMap((order) => order.portalOrderRequests.map((request) => request.id)), ...open.map((request) => request.id)])])),
  ]
  const designers = await db.portalSettings.findMany({ where: { partyId: { in: [...new Set([...seen, ...open].map((row) => row.partyId))] } }, select: { factoryDesignerId: true, factoryDesignerBackupId: true } })
  const people = [...follows, ...designers.flatMap((row) => [row.factoryDesignerId, row.factoryDesignerBackupId])].filter((id): id is string => id !== null)
  return userChoices(() => ({ id: { in: [...new Set(people)] }, audience: 'OFFICE' }))(caller, ask)
}

/** The labels on the garments of the orders seen: only the brands whose orders this person may see, or the customer of an order they see (the Brand cell names no other), and our own collection. */
const labelChoices: ChoicesRead = async (caller, ask) => {
  const orders = await ordersOf(caller)
  const own: FilterChoice = { value: 'own', label: 'Own collection', names: { en: 'Own collection', it: 'Collezione propria' } }
  const needle = ask.q?.toLowerCase()
  const named = ask.picked.includes('own') || !needle || Object.values(own.names!).some((name) => name.toLowerCase().includes(needle))
  const ours = named && (await caller.db.salesOrder.findFirst({ where: { AND: [orders, { lines: { some: { takenOut: false, style: { brandPartyId: null } } } }] }, select: { id: true } })) !== null
  const brands = await partyChoices((actor) => ({ AND: [anyOf([scopeWhere(actor, ORDERS_VIEW, { party: 'id' }), { salesOrders: { some: orders } }]) as Prisma.PartyWhereInput, { brandStyles: { some: { salesOrderLines: { some: { takenOut: false, order: orders } } } } }] }))(caller, { ...ask, picked: ask.picked.filter((value) => value !== 'own') })
  return { ...brands, choices: [...(ours ? [own] : []), ...brands.choices] }
}

export const SALES_FILTERS: readonly FilterSource[] = [
  // Incoming: the customers of any of its three kinds of row, each through that kind's own right (a change request's through its order).
  filterSource(INCOMING_FILTERS, officeOf, SALES_INQUIRIES_VIEW, {
    customer: partyChoices((actor) => ({
      OR: [{ inquiries: { some: incomingWalls.request(actor) } }, { portalOrderRequests: { some: incomingWalls.catalogue(actor) } }, { salesOrders: { some: { changeRequests: { some: incomingWalls.change(actor) } } } }],
    })),
    owner: (caller, ask) => userChoices((actor) => ({ assignedInquiries: { some: { AND: [incomingWalls.request(actor), ofParty(caller.party)] } } }))(caller, ask),
  }),
  filterSource(QUOTE_FILTERS, quotesDoor, QUOTES_VIEW, {
    customer: partyChoices((actor) => ({ quotes: { some: quoteWall(actor) } })),
    madeBy: peopleOf(async ({ db, actor, party }) => (await db.quote.findMany({ where: { AND: [quoteWall(actor), ofParty(party)] }, distinct: ['createdById'], select: { createdById: true } })).map((quote) => quote.createdById)),
  }),
  filterSource(CUSTOMER_FILTERS, quotesDoor, PARTIES_VIEW, {
    country: namedCodes('region', async ({ db, actor }) => (await db.party.findMany({ where: customerWall(actor), distinct: ['country'], select: { country: true } })).map((row) => row.country)),
    language: namedCodes('language', async ({ db, actor }) => (await db.party.findMany({ where: customerWall(actor), distinct: ['language'], select: { language: true } })).map((row) => row.language)),
  }),
  filterSource(PRICE_LIST_FILTERS, quotesDoor, PRICE_LISTS_VIEW, {
    customer: partyChoices((actor) => ({ AND: [priceListCustomers(actor), { priceList: priceListWall(actor) }] })),
    currency: ({ db, actor }, ask) =>
      choicesOf(
        ask,
        async ({ search, ids }, take) =>
          (await db.priceList.findMany({ where: { AND: [priceListWall(actor), ids ? { currency: { in: [...ids] } } : {}, search ? { currency: { contains: search, mode: 'insensitive' } } : {}] }, distinct: ['currency'], orderBy: { currency: 'asc' }, take, select: { currency: true } })).map((row) => ({ id: row.currency })),
        (row) => row.id,
      ),
  }),
  filterSource(RIDER_FILTERS, mtmOfficeOf, SALES_MEASUREMENTS_VIEW, {
    customer: partyChoices((actor) => ({ measurementProfiles: { some: riderWall(actor) } })),
    // A garment type is its code, as the column says it; with the right to read the templates, their names beside it.
    garment: async ({ db, actor }, ask) => {
      const codes = (await db.measurementProfile.findMany({ where: riderWall(actor), distinct: ['garmentType'], select: { garmentType: true } })).map((row) => row.garmentType)
      const names = holds(actor, PRODUCT_STYLES_VIEW) ? new Map((await db.measurementTemplate.findMany({ where: { code: { in: codes } }, select: { code: true, name: true, nameI18n: true } })).map((row) => [row.code, row])) : null
      const needle = ask.q?.toLowerCase()
      const choices = codes
        .map((code): FilterChoice => {
          const template = names?.get(code)
          const other = Object.entries((template?.nameI18n ?? {}) as Record<string, unknown>).flatMap(([lang, name]) => (typeof name === 'string' ? [[lang, `${code} · ${name}`] as const] : []))
          return { value: code, label: template ? `${code} · ${template.name}` : code, ...(other.length > 0 ? { names: Object.fromEntries(other) } : {}) }
        })
        .filter((choice) => !needle || ask.picked.includes(choice.value) || [choice.label, ...Object.values(choice.names ?? {})].some((text) => text.toLowerCase().includes(needle)))
        .sort((a, b) => (a.value < b.value ? -1 : 1))
      return { choices, more: false }
    },
  }),
  filterSource(SALES_ORDER_FILTERS, ordersDoor, [ORDERS_VIEW, ORDERS_VIEW_OWN], {
    customer: ofOrders((orders) => partyChoices(() => ({ salesOrders: { some: orders } }))),
    brand: labelChoices,
    product: ofOrders((orders) => styleChoices(() => ({ salesOrderLines: { some: { takenOut: false, order: orders } } }))),
    site: ofOrders((orders) => siteChoices(() => ({ OR: [{ salesOrderLines: { some: { takenOut: false, order: orders } } }, { workOrders: { some: { kind: { not: 'REPAIR' }, status: { not: 'CANCELLED' }, sizes: { some: { salesOrderLine: { takenOut: false, order: orders } } } } } }] }))),
  }),
  // The Orders sheet names its customer to everybody who reads it (its Customer column), so the choice does too.
  filterSource(ORDER_SHEET_FILTERS, ordersDoor, [ORDERS_VIEW, ORDERS_VIEW_OWN], {
    customer: ofSheet(({ orders, requests }) => partyChoices(() => ({ OR: [{ salesOrders: { some: orders } }, { portalOrderRequests: { some: requests } }] }), 'shown')),
    department: departmentNumbers(ORDERS_VIEW),
    product: ofSheet(({ orders, requests }) => styleChoices(() => ({ OR: [{ salesOrderLines: { some: { takenOut: false, order: orders } } }, { portalRequestLines: { some: { removedAt: null, request: requests } } }] }))),
    person: onTheOrders,
  }),
  // The Returns sheet: the returns, and the repairs among them for who reads repairs (the wall of the others keeps none).
  filterSource(RETURNS_FILTERS, returnsOfficeOf, SALES_RETURNS_VIEW, {
    customer: partyChoices((actor) => ({ OR: [{ returnAuthorisations: { some: returnWall(actor) } }, { repairOrders: { some: repairWall(actor) } }] }), 'shown'),
    order: orderChoices((actor) => ({ OR: [{ returns: { some: returnWall(actor) } }, { lines: { some: returnedIn(returnWall(actor)) } }] }), (actor) => holds(actor, ORDERS_VIEW)),
    product: styleChoices((actor) => ({ OR: [{ salesOrderLines: { some: returnedIn(returnWall(actor)) } }, { repairOrders: { some: repairWall(actor) } }] })),
    reason: reasonChoices(RETURN_REASON_LIST, async ({ db, actor }) => (await db.returnLine.findMany({ where: { removedAt: null, rma: returnWall(actor) }, distinct: ['reasonCode'], select: { reasonCode: true } })).map((line) => line.reasonCode)),
    owner: peopleOf(async ({ db, actor }) => [
      ...(await db.returnAuthorisation.findMany({ where: returnWall(actor), distinct: ['ownerId'], select: { ownerId: true } })).map((row) => row.ownerId),
      ...(await db.repairOrder.findMany({ where: repairWall(actor), distinct: ['ownerId'], select: { ownerId: true } })).map((row) => row.ownerId),
    ]),
  }),
  filterSource(SERVICE_FILTERS, serviceOfficeOf, SALES_SERVICE_VIEW, {
    customer: partyChoices((actor) => ({ serviceCases: { some: caseWall(actor) } }), 'shown'),
    owner: peopleOf(async ({ db, actor }) => (await db.serviceCase.findMany({ where: caseWall(actor), distinct: ['ownerId'], select: { ownerId: true } })).map((row) => row.ownerId)),
    product: styleChoices((actor) => ({ serviceCases: { some: caseWall(actor) } })),
  }),
]
