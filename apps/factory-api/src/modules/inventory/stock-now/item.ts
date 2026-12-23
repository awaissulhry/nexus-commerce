import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { can, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { INVENTORY_COUNTS_MANAGE } from '@nexus/factory-domain/inventory/counts/permissions'
import { ISSUABLE_STATUSES } from '@nexus/factory-domain/inventory/issue/rules'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_ISSUE, INVENTORY_ISSUE_OVER, INVENTORY_STOCK_VIEW, INVENTORY_TRANSFER } from '@nexus/factory-domain/inventory/permissions'
import { alwaysOf } from '@nexus/factory-domain/planning/settings/always'
import { AWAY_PLACES } from '@nexus/factory-domain/inventory/stock-now/rows'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { Prisma } from '@nexus/factory-db'
import { areasOf } from '../locations-depth/areas'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { uncountedItems } from '../../planning/counted'
import { coversOf } from '../../planning/readiness/cover'
import { coverView } from '../../planning/readiness/cover-contract'
import { missingFor, stockNeedsOf } from '../../planning/readiness/missing'
import { livePlanOf } from '../../planning/readiness/service'
import { ITEM_PLANNING_SELECT, itemPlanningValuesOf } from '../../planning/settings/store'
import { SITE_COLUMNS } from '../../planning/store'
import { onBuyersList } from '../../purchasing/requests/listed'
import { workOrderWhere } from '../../production/work-orders/scope'
import { assertWholeWarehouse, officeContextOf, placeOf, siteFor } from '../ledger/access'
import { readAtWorkOrder } from '../issue/store'
import { PARTY_SELECT, partyName } from '../stock/read-kit'
import { materialActs } from './acts'
import { inRollsOf, lyingAt, oldestFirst } from './lying'
import { freeHere, reservedOf } from './now'

/**
 * ONE MATERIAL (and colour) OF THE STOCK, for the side panel and its windows: where it lies, lot by lot; how much the open orders need, what is
 * missing and when it comes; which orders may get some now ("Give to an order…"); and what happened with it last, each with its way back.
 * inventory.stock.view, a person who reaches every customer. No price, no value.
 */

const ACTS = 6
const NEEDS = 40
const unique = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.filter((value): value is string => Boolean(value)))]

export async function stockItem(caller: CommandCaller, query: { readonly siteId: string; readonly itemId: string; readonly itemColourId?: string | undefined }) {
  const context = officeContextOf(caller)
  const place = await siteFor(caller, query.siteId, INVENTORY_STOCK_VIEW, 'query/siteId')
  assertWholeWarehouse(context, INVENTORY_STOCK_VIEW, placeOf(place))
  const actor = actorOf(context)
  const at = { companyId: place.companyId, siteId: place.id }
  const colourId = query.itemColourId ?? null
  return caller.withClient(async (client) => {
    const item = await client.item.findUnique({ where: { id: query.itemId }, select: { id: true, companyId: true, code: true, name: true, kind: true, baseUom: true, tracking: true, minOrderQty: true, purchaseUom: true, defaultSupplier: { select: { ...PARTY_SELECT, leadTimeDays: true } } } })
    if (!item || (item.companyId !== null && item.companyId !== place.companyId)) throw new NotFoundError('Material not found.')
    const colour = colourId ? await client.itemColour.findFirst({ where: { id: colourId, itemId: item.id }, select: { id: true, code: true, name: true } }) : null
    if (colourId && !colour) throw new NotFoundError('Material not found.')
    const site = await client.site.findUniqueOrThrow({ where: { id: place.id }, select: SITE_COLUMNS })
    const lying = (await lyingAt(client, site.id, { itemId: item.id, itemColourId: colourId })).sort(oldestFirst)
    const areas = await areasOf(client, lying.map((part) => part.place.id))
    const parties = new Map((await client.party.findMany({ where: { id: { in: unique(lying.flatMap((part) => [part.lot?.ownerPartyId, part.lot?.supplierId])) } }, select: PARTY_SELECT })).map((row) => [row.id, partyName(row)?.name ?? '']))
    const sum = (parts: typeof lying): Decimal => parts.reduce<Decimal>((total, part) => total.plus(part.balance.onHand), ZERO)
    const here = lying.filter((part) => !part.place.away)
    const own = here.filter((part) => part.hold === null && part.lot?.ownerPartyId == null)
    const away = lying.filter((part) => part.place.away)

    const finished = item.kind === 'FINISHED'
    const live = finished ? null : await livePlanOf(client, site)
    // Sewing thread, tape by the metre: no order counts it.
    const counted = finished || !(await uncountedItems(client, site.id, [item.id])).has(item.id)
    const need = live ? stockNeedsOf(live).get(`${item.id}|${colourId ?? ''}`) : undefined
    const cover = live && need ? coversOf(live, lying).get(`${item.id}|${colourId ?? ''}`) : undefined
    const free = freeHere(need?.free ?? null, sum(own), need ? ZERO : ((await reservedOf(client, site.id)).get(`${item.id}|${colourId ?? ''}`) ?? ZERO))
    // The first order that is short, with everything it misses of this: when it comes, and the step it is needed at.
    const [short] = live && need?.firstShort ? await missingFor(client, site, { orderIds: [need.firstShort.orderId] }, live) : []
    const missing = short?.materials.find((row) => row.itemId === item.id && row.itemColourId === colourId) ?? null
    const needs = finished ? [] : await ordersThatNeed(client, actor, site.id, item.id, colourId)
    const planning = finished ? [] : await client.itemPlanning.findMany({ where: { siteId: site.id, itemId: item.id }, select: ITEM_PLANNING_SELECT })
    const rule = planning.find((row) => (row.itemColour?.id ?? null) === colourId) ?? planning.find((row) => row.itemColour === null)
    const rolls = await client.fabricRoll.findMany({ where: { siteId: site.id, lotId: { in: unique(lying.map((part) => part.lot?.id)) }, locationId: { not: null } }, select: { lotId: true } })
    const last = await client.purchaseOrderLine.findFirst({ where: { itemId: item.id, itemColourId: colourId, siteId: site.id, cancelledAt: null, purchaseOrder: { status: { notIn: ['DRAFT', 'PENDING_APPROVAL', 'CANCELLED'] } } }, orderBy: { createdAt: 'desc' }, select: { quantity: true, uom: true } })
    const { acts } = await materialActs(client, context, site.id, item.id, colourId, ACTS)
    return {
      asOf: toUtcIso(serverClock.now()),
      site: { id: site.id, companyId: site.companyId, code: site.code, name: site.name },
      item: { id: item.id, code: item.code, name: item.name, kind: item.kind as string, baseUom: item.baseUom as Uom, tracking: item.tracking },
      colour,
      supplier: item.defaultSupplier && !finished ? { id: item.defaultSupplier.id, name: partyName(item.defaultSupplier)!.name, usualDays: item.defaultSupplier.leadTimeDays } : null,
      usualOrder: last ? { quantity: quantityText(last.quantity.toString()), uom: last.uom as Uom } : null,
      always: rule ? (alwaysOf(itemPlanningValuesOf(rule))?.always ?? null) : null,
      numbers: {
        there: quantityText(sum(own)),
        onHold: quantityText(sum(here.filter((part) => part.hold !== null))),
        ofCustomers: quantityText(sum(here.filter((part) => part.hold === null && part.lot?.ownerPartyId != null))),
        away: quantityText(sum(away)),
        forOrders: finished || !counted ? null : (need?.forOrders ?? quantityText(ZERO)),
        missing: need && new Dec(need.missing).gt(0) ? need.missing : null,
        free: finished ? null : free,
        inRolls: quantityText([...(await inRollsOf(client, here.filter((part) => part.hold === null && !part.place.blocked), item.baseUom)).values()].reduce<Decimal>((all, value) => all.plus(value), ZERO)),
      },
      cover: cover ? { ...coverView(cover), buyer: (await onBuyersList(client, site.id, [item.id])).get(`${item.id}|${colourId ?? ''}`) ?? null } : null,
      short: need?.firstShort
        ? {
            orderId: need.firstShort.orderId,
            orderNumber: need.firstShort.orderNumber,
            day: need.firstShort.day,
            step: await stepOf(client, need.firstShort.workOrderId, need.firstShort.orderId, item.id),
            missing: missing?.missing ?? need.missing,
            comesOn: missing?.comesOn ?? null,
            arrivals: (missing?.arrivals ?? []).map((row) => ({ purchaseOrderNumber: row.purchaseOrderNumber, day: row.day, quantity: row.quantity, overdue: row.overdue, draft: row.draft })),
          }
        : null,
      lying: lying.map((part) => ({
        place: { id: part.place.id, code: part.place.code, name: part.place.name, blocked: part.place.blocked, away: part.place.away, forHold: areas.get(part.place.id)?.hold === true },
        lot: part.lot ? { id: part.lot.id, code: part.lot.code, receivedAt: part.lot.receivedAt, supplier: part.lot.supplierId ? (parties.get(part.lot.supplierId) ?? null) : null } : null,
        hide: part.hide,
        owner: part.lot?.ownerPartyId ? (parties.get(part.lot.ownerPartyId) ?? '') : null,
        hold: part.hold,
        inRolls: part.lot !== null && rolls.some((roll) => roll.lotId === part.lot!.id),
        quantity: quantityText(part.balance.onHand),
      })),
      needs,
      acts,
      may: { give: !finished && can(actor, INVENTORY_ISSUE, at), over: can(actor, INVENTORY_ISSUE_OVER, at), move: can(actor, INVENTORY_TRANSFER, at), count: can(actor, INVENTORY_COUNTS_MANAGE, at) },
    }
  })
}

/** The orders whose open work still needs some of it, the first due first: what "Give to an order…" offers. */
async function ordersThatNeed(client: Parameters<Parameters<CommandCaller['withClient']>[0]>[0], actor: ReturnType<typeof actorOf>, siteId: string, itemId: string, itemColourId: string | null) {
  const work = await client.workOrder.findMany({
    where: { AND: [workOrderWhere(actor, INVENTORY_ISSUE) as Prisma.WorkOrderWhereInput, { siteId, status: { in: [...ISSUABLE_STATUSES] }, materials: { some: { itemId, itemColourId } } }] },
    orderBy: [{ priority: 'desc' }, { dueDate: { sort: 'asc', nulls: 'last' } }, { number: 'asc' }],
    take: 200,
    select: { id: true, number: true, dueDate: true, party: { select: PARTY_SELECT }, sizes: { select: { salesOrderLine: { select: { order: { select: { id: true, number: true } } } } } } },
  })
  if (work.length === 0) return []
  const planned = await client.workOrderMaterial.groupBy({ by: ['workOrderId'], where: { workOrderId: { in: work.map((row) => row.id) }, itemId, itemColourId }, _sum: { baseQuantity: true } })
  const groups = new Map<string, { orderId: string | null; workOrderId: string | null; number: string; customer: string | null; needs: Decimal; day: string | null; workOrders: string[] }>()
  for (const row of work) {
    const given = (await readAtWorkOrder(client, siteId, row.id, { itemId, itemColourId })).reduce<Decimal>((total, entry) => total.plus(entry.quantity), ZERO)
    const open = new Dec(planned.find((entry) => entry.workOrderId === row.id)?._sum.baseQuantity?.toString() ?? '0').minus(given)
    const orders = [...new Map(row.sizes.flatMap((cell) => (cell.salesOrderLine ? [[cell.salesOrderLine.order.id, cell.salesOrderLine.order] as const] : []))).values()]
    // Work for one order goes by the order; work for several orders (or for none) by its own number.
    const one = orders.length === 1 ? orders[0]! : null
    const key = one ? `order:${one.id}` : `work:${row.id}`
    const day = row.dueDate ? row.dueDate.toISOString().slice(0, 10) : null
    const known = groups.get(key) ?? { orderId: one?.id ?? null, workOrderId: one ? null : row.id, number: one?.number ?? row.number, customer: partyName(row.party)?.name ?? null, needs: ZERO, day, workOrders: [] }
    known.needs = known.needs.plus(open.gt(0) ? open : ZERO)
    known.workOrders.push(row.number)
    groups.set(key, known)
  }
  // What still needs some first; work that has all it needs stays below, for a second cut.
  return [...groups.values()].sort((a, b) => Number(b.needs.gt(0)) - Number(a.needs.gt(0))).slice(0, NEEDS).map((row) => ({ ...row, needs: quantityText(row.needs) }))
}

/** The step of the work that takes the material, when its list of materials names one. */
async function stepOf(client: Parameters<Parameters<CommandCaller['withClient']>[0]>[0], workOrderId: string | null, orderId: string, itemId: string): Promise<string | null> {
  const row = await client.workOrderMaterial.findFirst({
    where: { itemId, bomLine: { is: { routingSeq: { not: null } } }, ...(workOrderId ? { workOrderId } : { workOrderSize: { is: { salesOrderLine: { is: { orderId } } } } }) },
    select: { workOrderId: true, bomLine: { select: { routingSeq: true } } },
  })
  if (!row?.bomLine.routingSeq) return null
  return (await client.workOrderOperation.findFirst({ where: { workOrderId: row.workOrderId, routingSeq: row.bomLine.routingSeq }, select: { name: true } }))?.name ?? null
}

/** The places stock may be moved to ("Move…" and "Count…" offer them): in use, never a workshop, a van or a customer's place. */
export async function stockPlaces(caller: CommandCaller, query: { readonly siteId: string }) {
  const context = officeContextOf(caller)
  const site = await siteFor(caller, query.siteId, INVENTORY_STOCK_VIEW, 'query/siteId')
  assertWholeWarehouse(context, INVENTORY_STOCK_VIEW, placeOf(site))
  const rows = await caller.withClient((client) =>
    client.location.findMany({ where: { AND: [scopeWhere(actorOf(context), INVENTORY_STOCK_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.LocationWhereInput, { siteId: site.id, status: 'ACTIVE', kind: { notIn: [...AWAY_PLACES] as Prisma.EnumLocationKindFilter['notIn'] } }] }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, kind: true, labelCode: true, blockedAt: true, blockedUntil: true } }),
  )
  const areas = await caller.withClient((client) => areasOf(client, rows.map((row) => row.id)))
  const now = serverClock.now().getTime()
  return {
    places: rows.map((row) => ({ id: row.id, code: row.code, name: row.name, label: row.labelCode, forHold: areas.get(row.id)?.hold === true, forFinished: row.kind === 'FINISHED_GOODS', blocked: row.blockedAt !== null && (row.blockedUntil === null || row.blockedUntil.getTime() + 86_400_000 > now) })),
  }
}
