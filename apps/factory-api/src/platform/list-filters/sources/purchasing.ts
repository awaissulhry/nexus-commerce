import type { Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { OPEN_BALANCE_FILTERS, PURCHASE_ORDER_FILTERS, REQUEST_FILTERS, SAMPLE_ORDER_FILTERS, SUBCONTRACT_FILTERS, SUPPLIER_CLAIM_FILTERS, SUPPLIER_FILTERS, WORKSHOP_STOCK_FILTERS } from '@nexus/factory-domain/views/filters/lists/purchasing'
import { CLAIM_REASON_LIST } from '@nexus/factory-domain/purchasing/claims/rules'
import { contextOf as partiesDoor, PARTY_SCOPE } from '../../../modules/parties/store'
import { claimWall } from '../../../modules/purchasing/claims/claims'
import { orderWall } from '../../../modules/purchasing/orders'
import { everyRequest, supplierNameOf } from '../../../modules/purchasing/requests/queue'
import { sampleWall } from '../../../modules/purchasing/sample-orders/list'
import { officeContextOf } from '../../../modules/purchasing/store'
import { balanceWall } from '../../../modules/purchasing/subcontract-depth/ageing'
import { subcontractWall } from '../../../modules/purchasing/subcontracting/orders'
import { workshopBalances } from '../../../modules/purchasing/subcontracting/stock'
import { choicesOf, filterSource, lotChoices, materialChoices, namedCodes, operationChoices, partyChoices, peopleOf, reasonChoices, rowChoices, siteChoices, styleChoices, workOrderChoices, type ChoicesCaller, type FilterSource } from '../source'

/** The ids our stock at the workshops names now (a lot that came back is no choice any more). */
const atWorkshops = async ({ db, actor }: ChoicesCaller, read: (found: Awaited<ReturnType<typeof workshopBalances>>) => (string | null)[]): Promise<string[]> => [...new Set(read(await workshopBalances(db, actor)).filter((id): id is string => id !== null))]

const has = (search: string) => ({ contains: search, mode: 'insensitive' as const })

/** The suppliers a person reaches (the Suppliers page's own roles). */
const supplierWall = (actor: Actor): Prisma.PartyWhereInput => ({ AND: [scopeWhere(actor, PARTIES_VIEW, PARTY_SCOPE) as Prisma.PartyWhereInput, { roles: { hasSome: ['SUPPLIER', 'SUBCONTRACTOR', 'CARRIER'] } }] })

/** N33 — the choices of the filter bars of buying, each through the list's own door and wall. */
export const PURCHASING_FILTERS: readonly FilterSource[] = [
  filterSource(PURCHASE_ORDER_FILTERS, officeContextOf, PURCHASING_VIEW, {
    supplier: partyChoices((actor) => ({ purchaseOrders: { some: orderWall(actor) } }), 'shown'),
    material: materialChoices((actor) => ({ purchaseOrderLines: { some: { cancelledAt: null, purchaseOrder: { is: orderWall(actor) } } } })),
    site: siteChoices((actor) => ({ purchaseOrders: { some: orderWall(actor) } })),
    madeBy: peopleOf(async ({ db, actor }) => (await db.purchaseOrder.findMany({ where: orderWall(actor), distinct: ['createdById'], select: { createdById: true } })).map((order) => order.createdById)),
  }),
  // The queue is worked out from three sources, so its choices are what its rows say (the supplier of a plan line may come from a source, not from a column).
  filterSource(REQUEST_FILTERS, officeContextOf, PURCHASING_VIEW, {
    supplier: rowChoices(async ({ db, actor }) => (await everyRequest(db, actor)).map(({ supplier }) => supplier && { value: supplier.id, label: supplierNameOf(supplier) })),
    material: rowChoices(async ({ db, actor }) => (await everyRequest(db, actor)).map(({ item }) => ({ value: item.id, label: `${item.code} · ${item.name}` }))),
    site: rowChoices(async ({ db, actor }) => (await everyRequest(db, actor)).map(({ siteId, site }) => ({ value: siteId, label: `${site.code} · ${site.name}` }))),
    askedBy: rowChoices(async ({ db, actor }) => (await everyRequest(db, actor)).map(({ asked }) => asked && { value: asked.requestedBy.id, label: asked.requestedBy.name })),
  }),
  filterSource(SUBCONTRACT_FILTERS, officeContextOf, PURCHASING_VIEW, {
    workshop: partyChoices((actor) => ({ subcontractOrders: { some: subcontractWall(actor) } }), 'shown'),
    service: operationChoices((actor) => ({ subcontractOperations: { some: { subcontractOrder: { is: subcontractWall(actor) } } } })),
    workOrder: workOrderChoices((actor) => ({ subcontractOrders: { some: subcontractWall(actor) } })),
    product: styleChoices((actor) => ({ workOrders: { some: { subcontractOrders: { some: subcontractWall(actor) } } } })),
    site: siteChoices((actor) => ({ subcontractOrders: { some: subcontractWall(actor) } })),
  }),
  filterSource(WORKSHOP_STOCK_FILTERS, officeContextOf, PURCHASING_VIEW, {
    workshop: async (caller, ask) => {
      const ids = await atWorkshops(caller, ({ locations, balances }) => locations.filter((location) => balances.some((balance) => balance.locationId === location.id)).map((location) => location.partyId))
      return partyChoices(() => ({ id: { in: ids } }), 'shown')(caller, ask)
    },
    material: async (caller, ask) => {
      const ids = await atWorkshops(caller, ({ balances }) => balances.map((balance) => balance.itemId))
      return materialChoices(() => ({ id: { in: ids } }))(caller, ask)
    },
    lot: async (caller, ask) => {
      const ids = await atWorkshops(caller, ({ balances }) => balances.map((balance) => balance.lotId))
      return lotChoices(() => ({ id: { in: ids } }))(caller, ask)
    },
  }),
  filterSource(OPEN_BALANCE_FILTERS, officeContextOf, PURCHASING_VIEW, {
    workshop: partyChoices((actor) => ({ subcontractOrders: { some: balanceWall(actor) } }), 'shown'),
    workOrder: workOrderChoices((actor) => ({ subcontractOrders: { some: balanceWall(actor) } })),
  }),
  filterSource(SUPPLIER_CLAIM_FILTERS, officeContextOf, PURCHASING_VIEW, {
    supplier: partyChoices((actor) => ({ supplierClaims: { some: claimWall(actor) } }), 'shown'),
    reason: reasonChoices(CLAIM_REASON_LIST, async ({ db, actor }) => (await db.supplierClaim.findMany({ where: claimWall(actor), distinct: ['reasonCode'], select: { reasonCode: true } })).flatMap((claim) => claim.reasonCode ?? [])),
    material: materialChoices((actor) => ({ supplierClaimLines: { some: { claim: { is: claimWall(actor) } } } })),
    lot: lotChoices((actor) => ({ claimLines: { some: { claim: { is: claimWall(actor) } } } })),
    site: siteChoices((actor) => ({ supplierClaims: { some: claimWall(actor) } })),
  }),
  filterSource(SAMPLE_ORDER_FILTERS, officeContextOf, PURCHASING_VIEW, {
    supplier: partyChoices((actor) => ({ purchaseOrders: { some: sampleWall(actor) } }), 'shown'),
    product: styleChoices((actor) => ({ samplePurchaseOrders: { some: sampleWall(actor) } })),
    round: ({ db, actor }, ask) =>
      choicesOf(
        ask,
        ({ search, ids }, take) =>
          db.sampleRound.findMany({
            where: { AND: [{ purchaseOrders: { some: sampleWall(actor) } }, ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ number: has(search) }, { style: { code: has(search) } }] } : {}] },
            orderBy: { id: 'desc' },
            take,
            select: { id: true, number: true, style: { select: { code: true } } },
          }),
        (row) => `${row.number} · ${row.style.code}`,
      ),
  }),
  filterSource(SUPPLIER_FILTERS, partiesDoor, PARTIES_VIEW, {
    country: namedCodes('region', async ({ db, actor }) => (await db.party.findMany({ where: supplierWall(actor), distinct: ['country'], select: { country: true } })).map((row) => row.country)),
    language: namedCodes('language', async ({ db, actor }) => (await db.party.findMany({ where: supplierWall(actor), distinct: ['language'], select: { language: true } })).map((row) => row.language)),
  }),
]
