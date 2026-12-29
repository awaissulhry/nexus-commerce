import type { Prisma } from '@nexus/factory-db'
import { DELIVERY_NOT_GOOD } from '../receipts/record'
import { can, reachesEveryParty, scopeWhere, type Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { INVENTORY_COUNTS_VIEW } from '@nexus/factory-domain/inventory/counts/permissions'
import { OPEN_COUNT_STATUSES } from '@nexus/factory-domain/inventory/counts/rules'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_RECEIVE, INVENTORY_REVERSE, INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { isAreaUnit } from '@nexus/factory-domain/inventory/receipts/rules'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { PRODUCT_MATERIALS_COST } from '@nexus/factory-domain/product/materials/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { workerGatesFor, workersAmong } from '../../people/privacy/worker-gate'
import { blocksOf, workLinesOf } from '../../purchasing/expediting/lines'
import { officeContextOf } from '../ledger/access'
import { receiptsOf } from '../receipts/filters'
import { byId, ids, type Reader } from '../receipts/store'
import { receivingOrderWhere } from '../../purchasing/receiving'
import type { CAME_STATES } from './contract'
import { dayToSay, groupToday } from '../../../core/today'
import { ordersAfterwards } from '../../purchasing/price-after/goods'
import { withoutPrice } from './price'

/**
 * The tab "Deliveries" (inventory.stock.view): what comes, what is late and who waits for it, and what came. Everything is read from what is
 * there already: purchase orders with something still due (their day is the supplier's word, else the day we wanted), the supplier's own
 * notice that it is on the way, what customers give for their orders, and the receipts of the last days. "Our order … waits" comes from the
 * latest plan's own pegging, never a guess, and only for a person who reaches every customer. No price anywhere.
 */

const COMING = 200
const CAME = 100
const FIRST = 3
type CameState = (typeof CAME_STATES)[number]
const NOT_GOOD_KINDS = ['DAMAGED', 'WRONG_ITEM', 'WRONG_COLOUR', 'OTHER'] as const

const dayOf = (value: Date | null): string | null => (value === null ? null : businessDate(value, 'UTC'))
const has = (q: string) => ({ contains: q, mode: 'insensitive' as const })
/** One plant, else every plant of the company the screen works in: never another company's. */
const ownPlants = (context: { readonly companyId?: string }, siteId: string | undefined) => (siteId ? { siteId } : context.companyId ? { companyId: context.companyId } : {})

export async function listDeliveries(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly q?: string | undefined; readonly days: number }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const now = serverClock.now()
  const site = ownPlants(context, query.siteId)
  return caller.withClient(async (client) => {
    const days = await groupToday(client, now)
    // ---- what comes ----
    const words: Prisma.PurchaseOrderWhereInput = query.q
      ? { OR: [{ number: has(query.q) }, { party: { is: { OR: [{ legalName: has(query.q) }, { tradeName: has(query.q) }] } } }, { lines: { some: { item: { is: { OR: [{ name: has(query.q) }, { code: has(query.q) }] } } } } }] }
      : {}
    const orders = await client.purchaseOrder.findMany({
      where: { AND: [scopeWhere(actor, INVENTORY_STOCK_VIEW, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.PurchaseOrderWhereInput, receivingOrderWhere(), site, words] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: COMING + 1,
      select: {
        id: true,
        number: true,
        version: true,
        status: true,
        companyId: true,
        siteId: true,
        partyId: true,
        site: { select: { id: true, code: true, name: true } },
        party: { select: { legalName: true, tradeName: true } },
        lines: { select: { id: true, quantity: true, uom: true, baseQuantity: true, estimatedHides: true, item: { select: { name: true, kind: true, tracking: true, baseUom: true } }, itemColour: { select: { name: true } } } },
      },
    })
    const page = orders.slice(0, COMING)
    const waiting = page.length === 0 ? [] : (await workLinesOf(client, [{ id: { in: page.map((order) => order.id) } }], days, now)).lines
    const every = new Set(page.filter((order) => reachesEveryParty(actor, INVENTORY_STOCK_VIEW, { companyId: order.companyId, siteId: order.siteId })).map((order) => order.id))
    const { blocks } = await blocksOf(client, waiting.filter((line) => every.has(line.purchaseOrderId)).map((line) => ({ id: line.lineId, siteId: line.order.siteId, expectedDate: line.expectedDate })))
    const notices = page.length === 0 ? [] : await client.shipNotice.findMany({ where: { purchaseOrderId: { in: page.map((order) => order.id) }, status: 'SENT' }, orderBy: [{ expectedDate: 'asc' }, { id: 'asc' }], select: { purchaseOrderId: true, parcels: true, note: true, carrier: true, expectedDate: true } })
    const coming = page.flatMap((order) => {
      const open = waiting.filter((line) => line.purchaseOrderId === order.id).sort((a, b) => a.expectedDate.localeCompare(b.expectedDate) || a.seq - b.seq)
      if (open.length === 0) return []
      const notice = notices.find((entry) => entry.purchaseOrderId === order.id) ?? null
      const next = open[0]!
      const first = open.slice(0, FIRST).map((line) => {
        const row = order.lines.find((entry) => entry.id === line.lineId)!
        const base = new Dec(row.baseQuantity.toString())
        // What is left of hides an order counts is a number of hides; an area only where a delivery said no number of them.
        const inUnit = base.gt(0) ? new Dec(line.outstandingBase).times(row.quantity.toString()).dividedBy(base).toDecimalPlaces(3) : new Dec(line.outstandingBase)
        const measured = row.item.tracking === 'HIDE' && !isAreaUnit(row.uom) && !inUnit.isInteger()
        const left = measured ? new Dec(line.outstandingBase) : inUnit
        return { name: row.item.name, kind: row.item.kind, colour: row.itemColour?.name ?? null, quantity: quantityText(left), uom: measured ? row.item.baseUom : row.uom, hides: measured ? null : row.uom === 'HIDE' ? left.toNumber() : row.estimatedHides }
      })
      return [
        {
          purchaseOrderId: order.id,
          number: order.number,
          version: order.version,
          companyId: order.companyId,
          site: order.site,
          supplier: { id: order.partyId, name: order.party.tradeName ?? order.party.legalName },
          things: open.length,
          first,
          day: next.expectedDate,
          dayFrom: next.confirmedDate ? ('THEY_SAID' as const) : ('WANTED' as const),
          daysLate: next.daysLate,
          partly: order.status === 'PARTLY_RECEIVED',
          waiting: every.has(order.id) ? [...new Set(open.flatMap((line) => (blocks.get(line.lineId) ?? []).flatMap((entry) => (entry.salesOrder ? [entry.salesOrder.number] : []))))].sort() : null,
          onTheWay: notice ? { parcels: notice.parcels, note: notice.note, carrier: notice.carrier, expected: dayOf(notice.expectedDate) } : null,
          mayReceive: can(actor, INVENTORY_RECEIVE, { companyId: order.companyId, siteId: order.siteId, partyId: order.partyId }),
        },
      ]
    })
    coming.sort((a, b) => b.daysLate - a.daysLate || a.day.localeCompare(b.day) || a.number.localeCompare(b.number))
    return {
      asOf: toUtcIso(now),
      today: dayToSay(days, context.companyId),
      coming,
      moreComing: orders.length > COMING,
      fromCustomers: await fromCustomers(client, actor, { ...query, companyId: context.companyId }),
      came: await cameLately(client, actor, { ...query, companyId: context.companyId }, now),
    }
  })
}

type Actor = ReturnType<typeof actorOf>

/** The materials customers give for their own orders, still to come. */
async function fromCustomers(client: Reader, actor: Actor, query: { readonly companyId: string | undefined; readonly siteId?: string | undefined; readonly q?: string | undefined }) {
  const rows = await client.customerMaterial.findMany({
    where: {
      AND: [
        scopeWhere(actor, INVENTORY_STOCK_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.CustomerMaterialWhereInput,
        { order: { is: { status: { in: ['CONFIRMED', 'IN_PRODUCTION'] } } } },
        query.companyId ? { companyId: query.companyId } : {},
        query.siteId ? { orderLine: { is: { OR: [{ siteId: query.siteId }, { siteId: null }] } } } : {},
        query.q ? { OR: [{ order: { is: { number: has(query.q) } } }, { item: { is: { OR: [{ name: has(query.q) }, { code: has(query.q) }] } } }] } : {},
      ],
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 500,
    select: { orderId: true, companyId: true, partyId: true, orderLine: { select: { siteId: true } }, expectedQuantity: true, receivedQuantity: true, saidAllAt: true, saidAllById: true, uom: true, item: { select: { name: true, kind: true } }, itemColour: { select: { name: true } }, order: { select: { number: true, promiseDate: true } } },
  })
  // Where it is made: the line's plant, or (not chosen yet) any plant of the company. Only what a plant of the reader makes is shown.
  const plants = await client.site.findMany({ where: { companyId: { in: ids(rows.map((row) => row.companyId)) }, kind: 'PLANT', status: 'ACTIVE' }, select: { id: true, companyId: true } })
  const mayAtPlantOf = (permission: Permission, row: (typeof rows)[number]): boolean =>
    (row.orderLine.siteId ? [row.orderLine.siteId] : query.siteId ? [query.siteId] : plants.filter((plant) => plant.companyId === row.companyId).map((plant) => plant.id)).some((siteId) => can(actor, permission, { companyId: row.companyId, siteId, partyId: row.partyId }))
  const open = rows.filter((row) => row.expectedQuantity.gt(row.receivedQuantity) && mayAtPlantOf(INVENTORY_STOCK_VIEW, row))
  const names = byId(await client.party.findMany({ where: { id: { in: ids(open.map((row) => row.partyId)) } }, select: { id: true, legalName: true, tradeName: true } }))
  const people = byId(await client.user.findMany({ where: { id: { in: ids(open.map((row) => row.saidAllById)) } }, select: { id: true, displayName: true } }))
  // An order whose rest somebody said nothing more comes of stands last, with who and when: there it is taken back.
  const orderIds = [...new Set(open.map((row) => row.orderId))].sort((a, b) => Number(!open.some((row) => row.orderId === a && !row.saidAllAt)) - Number(!open.some((row) => row.orderId === b && !row.saidAllAt)))
  return orderIds.map((orderId) => {
    const all = open.filter((row) => row.orderId === orderId)
    const waits = all.filter((row) => !row.saidAllAt)
    const own = waits.length > 0 ? waits : all
    const ended = all.filter((row) => row.saidAllAt)
    const said = ended.length === 0 ? null : ended.reduce((latest, row) => (row.saidAllAt! > latest.saidAllAt! ? row : latest))
    const { companyId, partyId, order } = own[0]!
    const party = names.get(partyId)
    return {
      orderId,
      number: order.number,
      companyId,
      customer: { id: partyId, name: party?.tradeName ?? party?.legalName ?? '' },
      things: own.length,
      first: own.slice(0, FIRST).map((row) => ({ name: row.item.name, kind: row.item.kind, colour: row.itemColour?.name ?? null, quantity: quantityText(row.expectedQuantity.minus(row.receivedQuantity).toString()), uom: row.uom, hides: null })),
      wantedBy: dayOf(order.promiseDate),
      saidAll: said ? { at: toUtcIso(said.saidAllAt!), by: said.saidAllById ? (people.get(said.saidAllById)?.displayName ?? null) : null } : null,
      waits: waits.length > 0,
      mayReceive: own.some((row) => mayAtPlantOf(INVENTORY_RECEIVE, row)),
    }
  })
}

/** The deliveries of the last days, and older ones that still wait (for a yes, or for the buyer to name their order). */
async function cameLately(client: Reader, actor: Actor, query: { readonly companyId: string | undefined; readonly siteId?: string | undefined; readonly q?: string | undefined; readonly days: number }, now: Date) {
  const since = new Date(now.getTime() - query.days * 86_400_000)
  const receipts = await client.goodsReceipt.findMany({
    where: {
      AND: [
        receiptsOf(actor),
        ownPlants({ companyId: query.companyId }, query.siteId),
        { OR: [{ status: 'POSTED', postedAt: { gte: since } }, { status: 'OPEN' }] },
        query.q ? { OR: [{ number: has(query.q) }, { supplierDdtNumber: has(query.q) }, { purchaseOrder: { is: { number: has(query.q) } } }, { lines: { some: { item: { is: { OR: [{ name: has(query.q) }, { code: has(query.q) }] } } } } }] } : {},
      ],
    },
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    take: CAME,
    select: { id: true, number: true, version: true, status: true, kind: true, companyId: true, siteId: true, supplierId: true, purchaseOrderId: true, receivedAt: true, postedById: true, createdById: true, site: { select: { id: true, code: true, name: true } } },
  })
  const receiptIds = receipts.map((row) => row.id)
  const lines = await client.goodsReceiptLine.findMany({ where: { receiptId: { in: receiptIds } }, orderBy: { seq: 'asc' }, select: { id: true, receiptId: true, itemId: true, itemColourId: true, quantity: true, uom: true, hideCount: true } })
  const items = byId(await client.item.findMany({ where: { id: { in: ids(lines.map((line) => line.itemId)) } }, select: { id: true, name: true, kind: true } }))
  const colours = byId(await client.itemColour.findMany({ where: { id: { in: ids(lines.map((line) => line.itemColourId)) } }, select: { id: true, name: true } }))
  const lots = await client.lot.findMany({ where: { receiptLineId: { in: lines.map((line) => line.id) } }, select: { receiptLineId: true, qualityStatus: true, qualityNote: true } })
  const moves = await client.stockMove.findMany({ where: { reason: 'RECEIPT', reversalOfId: null, receiptLineId: { in: lines.map((line) => line.id) } }, select: { receiptLineId: true, toLocationId: true, reasonCode: true }, distinct: ['receiptLineId', 'toLocationId', 'reasonCode'] })
  const places = byId(await client.location.findMany({ where: { id: { in: ids(moves.map((move) => move.toLocationId)) } }, select: { id: true, code: true } }))
  const parties = byId(await client.party.findMany({ where: { id: { in: ids(receipts.map((row) => row.supplierId)) } }, select: { id: true, legalName: true, tradeName: true } }))
  const orders = byId(await client.purchaseOrder.findMany({ where: { id: { in: ids(receipts.map((row) => row.purchaseOrderId)) } }, select: { id: true, number: true } }))
  const afterwards = await ordersAfterwards(client, receipts)
  const faults = await client.receiptDiscrepancy.findMany({ where: { receiptId: { in: receiptIds }, kind: { in: [...NOT_GOOD_KINDS] } }, select: { receiptId: true, receiptLineId: true, status: true } })
  // A mark with no fault beside it: the office may have deleted the fault as a mistake (its history says so); then nothing is wrong any more.
  const alone = lines.filter((line) => moves.some((move) => move.receiptLineId === line.id && move.reasonCode === DELIVERY_NOT_GOOD) && !faults.some((fault) => fault.receiptLineId === line.id))
  const deleted = alone.length === 0 ? [] : await client.auditLog.findMany({ where: { recordType: 'ReceiptDiscrepancy', action: 'inventory.discrepancyRemoved', OR: alone.map((line) => ({ before: { path: ['receiptLineId'], equals: line.id } })) }, select: { before: true } })
  const marked = new Set(alone.map((line) => line.id).filter((id) => !deleted.some((entry) => (entry.before as { receiptLineId?: string } | null)?.receiptLineId === id)))
  const claims = await client.supplierClaim.findMany({ where: { goodsReceiptId: { in: receiptIds }, status: { not: 'CANCELLED' } }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true, status: true, goodsReceiptId: true } })
  const authors = receipts.map((row) => row.postedById ?? row.createdById)
  const workers = await workersAmong(client, authors)
  const gates = await workerGatesFor(client, receipts.map((row) => row.siteId))
  const people = new Map([
    ...(await client.user.findMany({ where: { id: { in: ids(authors) } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName] as const),
    ...(workers.size === 0 ? [] : (await client.worker.findMany({ where: { id: { in: [...workers] } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName] as const)),
  ])
  const asks = await withoutPrice(client, receipts.filter((row) => can(actor, PRODUCT_MATERIALS_COST, { companyId: row.companyId })).map((row) => row.id))
  return receipts.map((row, index) => {
    const own = lines.filter((line) => line.receiptId === row.id)
    const ownLots = lots.filter((lot) => own.some((line) => line.id === lot.receiptLineId))
    const held = new Set(ownLots.filter((lot) => ['QUARANTINE', 'BLOCKED'].includes(lot.qualityStatus) && lot.qualityNote !== null).map((lot) => lot.receiptLineId!))
    for (const fault of faults) if (fault.receiptId === row.id && fault.status !== 'CLOSED') held.add(fault.receiptLineId ?? row.id)
    // A thing without lots carries the app's own mark on its move to the hold place. It counts while nobody wrote the fault apart (the
    // warehouse's phone writes it a moment after the receipt); once it is written, the fault says when it is settled.
    for (const line of own) if (marked.has(line.id)) held.add(line.id)
    const claim = claims.find((entry) => entry.goodsReceiptId === row.id) ?? null
    const state: CameState =
      row.status === 'OPEN' ? (row.kind === 'UNPLANNED' ? 'NO_ORDER' : 'WAITS_YES') : held.size > 0 ? 'NOT_GOOD' : ownLots.some((lot) => lot.qualityStatus === 'QUARANTINE') ? 'WAITS_CHECK' : 'IN_STOCK'
    const author = gates.at(row.siteId).author(authors[index], workers.has(authors[index] ?? ''))
    const party = parties.get(row.supplierId)
    return {
      receiptId: row.id,
      number: row.number,
      version: row.version,
      companyId: row.companyId,
      site: row.site,
      from: { id: row.supplierId, name: party?.tradeName ?? party?.legalName ?? '' },
      fromCustomer: row.kind === 'CUSTOMER_SUPPLIED',
      order: row.purchaseOrderId && orders.has(row.purchaseOrderId) ? { id: row.purchaseOrderId, number: orders.get(row.purchaseOrderId)!.number, takenBack: afterwards.get(row.id)! } : null,
      things: own.length,
      first: own.slice(0, FIRST).map((line) => ({ name: items.get(line.itemId)?.name ?? '', kind: items.get(line.itemId)?.kind ?? '', colour: line.itemColourId ? (colours.get(line.itemColourId)?.name ?? null) : null, quantity: quantityText(line.quantity.toString()), uom: line.uom, hides: line.hideCount })),
      at: toUtcIso(row.receivedAt),
      by: author.id ? (people.get(author.id) ?? null) : null,
      places: [...new Set(moves.filter((move) => own.some((line) => line.id === move.receiptLineId)).flatMap((move) => (move.toLocationId ? [places.get(move.toLocationId)?.code ?? ''] : [])))].filter(Boolean).sort(),
      state,
      notGood: held.size,
      badDelivery: claim && can(actor, PURCHASING_VIEW, { companyId: row.companyId, siteId: row.siteId, partyId: row.supplierId }) ? { id: claim.id, number: claim.number, status: claim.status } : null,
      mayTakeBack: row.status === 'POSTED' && can(actor, INVENTORY_REVERSE, { companyId: row.companyId, siteId: row.siteId, partyId: row.supplierId }),
      asksWorth: asks.has(row.id),
    }
  })
}

/** The numbers on the tabs of Stock: what comes today or is late and what waits for its order; the counts that are open. */
export async function stockTabCounts(caller: CommandCaller, query: { readonly siteId?: string | undefined }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const now = serverClock.now()
  const site = ownPlants(context, query.siteId)
  return caller.withClient(async (client) => {
    const days = await groupToday(client, now)
    const orders = await client.purchaseOrder.findMany({ where: { AND: [scopeWhere(actor, INVENTORY_STOCK_VIEW, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.PurchaseOrderWhereInput, receivingOrderWhere(), site] }, orderBy: { id: 'desc' }, take: COMING, select: { id: true } })
    const lines = orders.length === 0 ? [] : (await workLinesOf(client, [{ id: { in: orders.map((order) => order.id) } }], days, now)).lines
    const due = new Set(lines.filter((line) => line.expectedDate <= days.of(line.order.companyId)).map((line) => line.purchaseOrderId)).size
    const loose = await client.goodsReceipt.count({ where: { AND: [receiptsOf(actor), site, { kind: 'UNPLANNED', status: 'OPEN' }] } })
    // As the list of the counts itself: for who reaches every customer.
    const counts = !reachesEveryParty(actor, INVENTORY_COUNTS_VIEW) ? 0 : await client.stockCount.count({ where: { AND: [scopeWhere(actor, INVENTORY_COUNTS_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.StockCountWhereInput, site, { status: { in: [...OPEN_COUNT_STATUSES] } }] } })
    return { deliveries: due + loose, counts }
  })
}
