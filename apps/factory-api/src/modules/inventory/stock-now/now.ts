import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { reachesEveryParty, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { quantityText, type ItemTracking } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import type { MissingCover } from '@nexus/factory-domain/planning/readiness/missing'
import { openOf } from '@nexus/factory-domain/inventory/reservations/rules'
import { stockGroupOf, type HoldWhy, type StockGroup } from '@nexus/factory-domain/inventory/stock-now/rows'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { uncountedItems } from '../../planning/counted'
import { coversOf } from '../../planning/readiness/cover'
import { coverView } from '../../planning/readiness/cover-contract'
import { stockNeedsOf } from '../../planning/readiness/missing'
import { livePlanOf } from '../../planning/readiness/service'
import { SITE_COLUMNS, type SiteRow } from '../../planning/store'
import { onBuyersList, type OnBuyersList } from '../../purchasing/requests/listed'
import { assertWholeWarehouseList, officeContextOf } from '../ledger/access'
import { demandOpen, readDemands, RESERVATION_COLUMNS } from '../reservations/store'
import { PARTY_SELECT, partyName } from '../stock/read-kit'
import { findBeyond } from './find'
import { lyingAt, type Lying } from './lying'

/**
 * STOCK › NOW (inventory.stock.view, a person who reaches every customer: the warehouse is one stock for all of them): one row for each
 * material and colour a site holds or its orders miss, WHERE it lies first, then how much there is, how much the open orders need, and what
 * is missing or free. The needs come from the site's plan computed now (planning/readiness: the one count every page uses). What waits for a
 * test or a decision is a row of its own, never inside a number somebody could give out; a customer's own material too. Finished pieces with
 * the orders they were made for. What is missing says what stands behind it (planning/readiness/cover) and whether the buyer has it on the list:
 * nobody buys it a second time. No value, no price: nothing here needs the cost right, and nothing of it is sent.
 */

/** What stands behind a missing thing, and what the buyer has of it already. */
export type Cover = Omit<MissingCover, 'orders'> & { readonly orders: MissingCover['orders'][number][]; readonly buyer: OnBuyersList | null }

export interface StockNowRow {
  readonly key: string
  readonly siteId: string
  readonly siteCode: string
  readonly item: { readonly id: string; readonly code: string; readonly name: string; readonly kind: string; readonly baseUom: Uom; readonly tracking: ItemTracking }
  readonly colour: { readonly id: string; readonly name: string } | null
  readonly group: StockGroup
  readonly supplier: string | null
  /** A customer's own material: only its orders get it. */
  readonly owner: string | null
  readonly hold: { readonly why: HoldWhy; readonly words: { readonly it: string; readonly en: string } | null; readonly note: string | null } | null
  /** Where most of it lies; null: none is here. */
  readonly place: { readonly id: string; readonly code: string; readonly name: string } | null
  readonly places: number
  readonly there: string
  /** Ours too, but outside the house (at a workshop, on a lorry): in no number a person could give out. */
  readonly away: string | null
  readonly hides: number | null
  readonly lots: number
  readonly lot: { readonly id: string; readonly code: string } | null
  readonly forOrders: string | null
  readonly missing: string | null
  readonly cover: Cover | null
  readonly free: string | null
  readonly firstShort: { readonly orderId: string; readonly orderNumber: string; readonly day: BusinessDate } | null
  readonly madeFor: { readonly orderId: string; readonly number: string; readonly customer: string }[]
}

type ItemFacts = Prisma.ItemGetPayload<{ select: typeof ITEM }>
const ITEM = { id: true, code: true, name: true, kind: true, baseUom: true, tracking: true, supplierArticleCode: true, defaultSupplier: { select: PARTY_SELECT } } as const satisfies Prisma.ItemSelect
const unique = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.filter((value): value is string => Boolean(value)))]
const materialKey = (row: { readonly itemId: string; readonly itemColourId: string | null }): string => `${row.itemId}|${row.itemColourId ?? ''}`

/** The sites the reader keeps stock at (one asked: that one). */
async function sitesOf(client: FactoryClient, actor: ReturnType<typeof actorOf>, siteId: string | undefined, companyId: string | undefined): Promise<SiteRow[]> {
  return client.site.findMany({ where: { AND: [scopeWhere(actor, INVENTORY_STOCK_VIEW, { company: 'companyId', site: 'id' }) as Prisma.SiteWhereInput, { status: 'ACTIVE' }, siteId ? { id: siteId } : companyId ? { companyId } : {}] }, select: SITE_COLUMNS, orderBy: { code: 'asc' }, take: 20 })
}

/** What open reservations hold of a site's materials the plan has no need of (the plan counts its own). */
export async function reservedOf(client: FactoryClient, siteId: string): Promise<Map<string, Decimal>> {
  const rows = await client.reservation.findMany({ where: { siteId, status: 'ACTIVE' }, select: RESERVATION_COLUMNS })
  const demands = await readDemands(client, rows, { withOrders: true })
  const held = new Map<string, Decimal>()
  for (const row of rows) if (demandOpen(row, demands)) held.set(materialKey(row), (held.get(materialKey(row)) ?? ZERO).plus(openOf({ quantity: row.quantity.toString(), issuedQuantity: row.issuedQuantity.toString() })))
  return held
}

/** The orders finished pieces were made for: what came in of each work order less what left with a shipment. */
async function madeForOf(client: FactoryClient, siteId: string, itemIds: readonly string[]): Promise<Map<string, { orderId: string; number: string; customer: string }[]>> {
  const out = new Map<string, { orderId: string; number: string; customer: string }[]>()
  if (itemIds.length === 0) return out
  const where = { siteId, itemId: { in: [...itemIds] }, workOrderId: { not: null } }
  const into = await client.stockMove.groupBy({ by: ['itemId', 'workOrderId'], where: { ...where, fromLocationId: null, toLocationId: { not: null } }, _sum: { baseQuantity: true } })
  const outOf = await client.stockMove.groupBy({ by: ['itemId', 'workOrderId'], where: { ...where, toLocationId: null, fromLocationId: { not: null } }, _sum: { baseQuantity: true } })
  const left = into.filter((row) => new Dec(row._sum.baseQuantity?.toString() ?? '0').gt(outOf.find((entry) => entry.itemId === row.itemId && entry.workOrderId === row.workOrderId)?._sum.baseQuantity?.toString() ?? '0'))
  const cells = await client.workOrderSize.findMany({
    where: { workOrderId: { in: unique(left.map((row) => row.workOrderId)) }, salesOrderLineId: { not: null } },
    select: { workOrderId: true, salesOrderLine: { select: { order: { select: { id: true, number: true, party: { select: PARTY_SELECT } } } } } },
    distinct: ['workOrderId', 'salesOrderLineId'],
  })
  for (const row of left) {
    const orders = cells.filter((cell) => cell.workOrderId === row.workOrderId).flatMap((cell) => (cell.salesOrderLine ? [cell.salesOrderLine.order] : []))
    const known = out.get(row.itemId) ?? []
    for (const order of orders) if (!known.some((entry) => entry.orderId === order.id)) known.push({ orderId: order.id, number: order.number, customer: partyName(order.party)?.name ?? '' })
    out.set(row.itemId, known)
  }
  return out
}

/**
 * What of it can be taken: the plan's own number (what lies outside the house, or belongs to a customer, is not in it), never more than
 * lies here; what the plan does not know is free but for its reservations.
 */
export function freeHere(planned: string | null, there: Decimal, reserved: Decimal): string {
  const free = planned === null ? there.minus(reserved) : Dec.min(new Dec(planned), there)
  return quantityText(free.gt(0) ? free : ZERO)
}

/** Rows of one key (usable stock, one hold reason, one owner) with where most of it lies. */
function placeOfMost(parts: readonly Lying[]): { place: StockNowRow['place']; places: number; there: Decimal } {
  const sums = new Map<string, { place: Lying['place']; onHand: Decimal }>()
  for (const part of parts) {
    const entry = sums.get(part.place.id) ?? { place: part.place, onHand: ZERO }
    entry.onHand = entry.onHand.plus(part.balance.onHand)
    sums.set(part.place.id, entry)
  }
  const most = [...sums.values()].sort((a, b) => b.onHand.comparedTo(a.onHand) || a.place.code.localeCompare(b.place.code))[0]
  return { place: most ? { id: most.place.id, code: most.place.code, name: most.place.name } : null, places: sums.size, there: parts.reduce<Decimal>((sum, part) => sum.plus(part.balance.onHand), ZERO) }
}

async function rowsOfSite(client: FactoryClient, site: SiteRow): Promise<{ rows: StockNowRow[]; found: Map<string, string> }> {
  const live = await livePlanOf(client, site)
  const needs = stockNeedsOf(live)
  const lying = await lyingAt(client, site.id)
  const covers = coversOf(live, lying)
  const reserved = await reservedOf(client, site.id)
  const wanted = [...needs].filter(([, need]) => new Dec(need.forOrders).gt(0)).map(([key]) => key)
  const items = new Map((await client.item.findMany({ where: { id: { in: unique([...lying.map((part) => part.balance.itemId), ...wanted.map((key) => key.split('|')[0])]) } }, select: ITEM })).map((row) => [row.id, row]))
  const colours = new Map((await client.itemColour.findMany({ where: { id: { in: unique([...lying.map((part) => part.balance.itemColourId), ...wanted.map((key) => key.split('|')[1])]) } }, select: { id: true, code: true, name: true } })).map((row) => [row.id, row]))
  const parties = new Map((await client.party.findMany({ where: { id: { in: unique(lying.flatMap((part) => [part.lot?.supplierId, part.lot?.ownerPartyId])) } }, select: PARTY_SELECT })).map((row) => [row.id, row]))
  const madeFor = await madeForOf(client, site.id, unique(lying.filter((part) => items.get(part.balance.itemId)?.kind === 'FINISHED').map((part) => part.balance.itemId)))

  const uncounted = await uncountedItems(client, site.id, [...items.keys()])
  const listed = await onBuyersList(client, site.id, wanted.map((key) => key.split('|')[0]!))
  const groups = new Map<string, Lying[]>()
  for (const part of lying) {
    const key = [materialKey(part.balance), part.hold?.why ?? '', part.lot?.ownerPartyId ?? ''].join('|')
    groups.set(key, [...(groups.get(key) ?? []), part])
  }
  for (const key of wanted) if (!groups.has(`${key}||`)) groups.set(`${key}||`, [])

  const found = new Map<string, string>()
  const rows = [...groups].flatMap(([key, parts]): StockNowRow[] => {
    const [itemId = '', colourId = '', , ownerId = ''] = key.split('|')
    const item: ItemFacts | undefined = items.get(itemId)
    if (!item) return []
    const hold = parts[0]?.hold ?? null
    const own = hold === null && ownerId === ''
    const need = own ? needs.get(`${itemId}|${colourId}`) : undefined
    const cover = need ? covers.get(`${itemId}|${colourId}`) : undefined
    const here = parts.filter((part) => !part.place.away)
    const { place, places, there } = placeOfMost(here)
    const away = placeOfMost(parts.filter((part) => part.place.away)).there
    const lots = unique(here.map((part) => part.lot?.id))
    const hides = here.filter((part) => part.hide !== null).length
    const orders = item.kind === 'FINISHED' ? (madeFor.get(itemId) ?? []) : []
    const suppliers = unique(parts.map((part) => part.lot?.supplierId))
    const colour = colours.get(colourId)
    const row: StockNowRow = {
      key: `${site.id}|${key}`,
      siteId: site.id,
      siteCode: site.code,
      item: { id: item.id, code: item.code, name: item.name, kind: item.kind, baseUom: item.baseUom as Uom, tracking: item.tracking },
      colour: colour ? { id: colour.id, name: colour.name } : null,
      group: stockGroupOf(item.kind),
      supplier: item.kind === 'FINISHED' ? null : ((partyName(item.defaultSupplier) ?? (suppliers.length === 1 ? partyName(parties.get(suppliers[0]!)) : null))?.name ?? null),
      owner: ownerId ? (partyName(parties.get(ownerId))?.name ?? null) : null,
      hold,
      place,
      places,
      there: quantityText(there),
      away: away.gt(0) ? quantityText(away) : null,
      hides: item.tracking === 'HIDE' ? hides : null,
      lots: lots.length,
      lot: lots.length === 1 ? { id: lots[0]!, code: here.find((part) => part.lot)!.lot!.code } : null,
      forOrders: own && item.kind !== 'FINISHED' && !uncounted.has(itemId) ? (need?.forOrders ?? quantityText(ZERO)) : null,
      missing: need && new Dec(need.missing).gt(0) ? need.missing : null,
      cover: cover ? { ...coverView(cover), buyer: listed.get(`${itemId}|${colourId}`) ?? null } : null,
      free: own && item.kind !== 'FINISHED' ? freeHere(need?.free ?? null, there, reserved.get(`${itemId}|${colourId}`) ?? ZERO) : null,
      firstShort: need?.firstShort ? { orderId: need.firstShort.orderId, orderNumber: need.firstShort.orderNumber, day: need.firstShort.day } : null,
      madeFor: orders,
    }
    // Everything a person may type or scan to find this row, besides what it shows.
    found.set(row.key, [item.code, item.supplierArticleCode, colour?.code, ...parts.flatMap((part) => [part.place.code, part.place.name, part.lot?.code, part.hide?.code]), ...suppliers.map((id) => partyName(parties.get(id))?.name), ...orders.flatMap((order) => [order.number, order.customer])].filter(Boolean).join('\n').toLowerCase())
    return [row]
  })
  return { rows, found }
}

const ORDER: Readonly<Record<StockGroup, number>> = { TRIMS: 0, LEATHER: 1, FABRIC: 2, FINISHED: 3 }

export async function stockNow(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly q?: string | undefined }) {
  const context = officeContextOf(caller)
  await assertWholeWarehouseList(caller, context, INVENTORY_STOCK_VIEW, query.siteId)
  const actor = actorOf(context)
  const term = query.q?.trim().toLowerCase() ?? ''
  const found = await caller.withClient(async (client) => {
    const sites = (await sitesOf(client, actor, query.siteId, context.companyId)).filter((site) => reachesEveryParty(actor, INVENTORY_STOCK_VIEW, { companyId: site.companyId, siteId: site.id }))
    const all: StockNowRow[] = []
    for (const site of sites) {
      const { rows, found } = await rowsOfSite(client, site)
      all.push(...(term === '' ? rows : rows.filter((row) => [row.item.name, row.colour?.name, row.supplier, row.owner].some((text) => text?.toLowerCase().includes(term)) || found.get(row.key)!.includes(term))))
    }
    all.sort(
      (a, b) =>
        ORDER[a.group] - ORDER[b.group] ||
        // What is missing stands first in its group, then by name; what is on hold after the same material's usable row.
        Number(b.missing !== null) - Number(a.missing !== null) ||
        a.item.name.localeCompare(b.item.name) ||
        (a.colour?.name ?? '').localeCompare(b.colour?.name ?? '') ||
        Number(a.hold !== null) - Number(b.hold !== null) ||
        a.siteCode.localeCompare(b.siteCode),
    )
    return {
      asOf: toUtcIso(serverClock.now()),
      sites: sites.map((site) => ({ id: site.id, code: site.code, name: site.name })),
      rows: all,
      counts: { missing: all.filter((row) => row.missing !== null).length, hold: all.filter((row) => row.hold !== null).length },
    }
  })
  return { ...found, beyond: term.length >= 2 ? await findBeyond(caller, { term: query.q!.trim(), siteId: query.siteId }) : [] }
}
