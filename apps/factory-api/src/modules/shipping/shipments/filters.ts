import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { earliestDay } from '@nexus/factory-domain/shipping/queue/risk'
import type { ShipmentStatus } from '@nexus/factory-domain/shipping/shipments'
import { CARRIER_KEYS, SHIPMENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping'
import { dayPasses, rowTest, type Ask, type DayAsk } from '@nexus/factory-domain/views/filters/spec'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { type GroupToday, onItsClock, sitesToday, testOnItsDay } from '../../../core/today'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import type { ChoicesRead } from '../../../platform/list-filters/source'
import { officeContextOf } from '../access'
import { shipByLookup } from '../queue/promise'
import { shipmentsOfOrdersWhere } from './orders-of'

/**
 * N33 — the filter bar of Shipments (factory-domain views/filters/lists/shipping), one for every grid of the page: the states, the
 * search and the open problems ask the database (`shipmentBarWhere`); Ship today and At risk, whose ship-by day and risk are worked
 * out in code, ask the database the columns (`shipmentColumnsWhere`, before the read is cut) and test the rows (`queueTest`). Always beside the list's wall.
 */

/** The shipments of the list: shipping.view over its companies, sites and customers. */
export const shipmentsOf = (actor: Actor): Prisma.ShipmentWhereInput => scopeWhere(actor, SHIPPING_VIEW, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.ShipmentWhereInput

const NOT_LEFT = { status: { in: ['DRAFT', 'PACKED'] } } satisfies Prisma.ShipmentWhereInput

const carriedBy = (key: string): Prisma.ShipmentWhereInput => (key === 'SENDER' || key === 'RECIPIENT' ? { transportBy: key } : { transportBy: 'CARRIER', carrierCode: key === 'none' ? null : key })

/** The shipments that have not left whose ship-by day (the earliest promise of their garments) is one the bar asks for. */
async function dueIds(db: FactoryClient, actor: Actor, ask: DayAsk, clock: GroupToday): Promise<string[]> {
  const rows = await db.shipment.findMany({ where: { AND: [shipmentsOf(actor), NOT_LEFT] }, select: { id: true, siteId: true, lines: { select: { salesOrderLineId: true, size: true } } } })
  const shipBy = await shipByLookup(db, rows.flatMap((row) => row.lines))
  return rows.filter((row) => dayPasses(ask, earliestDay(row.lines.map((line) => shipBy(line.salesOrderLineId, line.size))), clock.of(row.siteId))).map((row) => row.id)
}

/** The bar's fields that are columns, as one where. The ship-by day is worked out, so each read asks it its own way (`dueIds`, `queueTest`). */
export const shipmentColumnsWhere = (asks: ReadonlyMap<string, Ask>, /** Each shipment on the clock of its plant. */ clock: GroupToday): Prisma.ShipmentWhereInput =>
  filterWhere<typeof SHIPMENT_FILTERS, Prisma.ShipmentWhereInput>(SHIPMENT_FILTERS, asks, {
    customer: (ask) => ({ partyId: { in: [...ask.values] } }),
    status: (ask) => ({ status: { in: [...ask.values] as ShipmentStatus[] } }),
    carrier: (ask) => ({ OR: ask.values.map(carriedBy) }),
    // B-OP-041: the shipments made for the order and those that carry its garments.
    order: (ask) => shipmentsOfOrdersWhere(ask.values),
    site: (ask) => ({ siteId: { in: [...ask.values] } }),
    shipBy: null,
    shipped: (ask) => onItsClock<Prisma.ShipmentWhereInput>(clock, (today, zone) => dayWhere<Prisma.ShipmentWhereInput>(ask, { today, column: (range) => ({ shippedAt: range }), zone })),
  })

/** What the bar asks, as one where beside the list's wall. */
export async function shipmentBarWhere(caller: CommandCaller, term: string | undefined): Promise<Prisma.ShipmentWhereInput> {
  const actor = actorOf(officeContextOf(caller))
  const asks = asksOf(actor, SHIPMENT_FILTERS, term)
  const clock = await caller.withClient((client) => sitesToday(client, serverClock.now()))
  const due = asks.get('shipBy') as DayAsk | undefined
  const ids = due ? await caller.withClient((client) => dueIds(client, actor, due, clock)) : null
  return { AND: [shipmentColumnsWhere(asks, clock), ids ? { id: { in: ids } } : {}] }
}

interface QueueShipment {
  readonly partyId: string
  readonly status: string
  readonly carrierKey: string
  readonly salesOrders: readonly { readonly id: string }[]
  readonly siteId: string
  readonly shipBy: string | null
}

/** The bar's test of a row of Ship today or At risk (nothing of it has left, so `shipped` finds none). */
export const queueTest = (asks: ReadonlyMap<string, Ask>, clock: GroupToday): ((row: QueueShipment) => boolean) =>
  testOnItsDay(clock, (today) => rowTest<typeof SHIPMENT_FILTERS, QueueShipment>(
    SHIPMENT_FILTERS,
    asks,
    { customer: (row) => row.partyId, status: (row) => row.status, carrier: (row) => row.carrierKey, order: (row) => row.salesOrders.map((order) => order.id), site: (row) => row.siteId, shipBy: (row) => row.shipBy, shipped: () => null },
    today,
  ), (row) => row.siteId)

interface PlannableOrder {
  readonly partyId: string
  readonly salesOrderId: string
  readonly shipBy: { readonly day: string; readonly siteId: string } | null
}
/** The same bar over the orders on no shipment yet: they have no status, no carrier and no day they left, so those fields find none. */
export const notPlannedTest = (asks: ReadonlyMap<string, Ask>, clock: GroupToday): ((order: PlannableOrder) => boolean) =>
  testOnItsDay(clock, (today) => rowTest<typeof SHIPMENT_FILTERS, PlannableOrder>(
    SHIPMENT_FILTERS,
    asks,
    { customer: (order) => order.partyId, status: () => null, carrier: () => null, order: (order) => order.salesOrderId, site: (order) => order.shipBy?.siteId, shipBy: (order) => order.shipBy?.day, shipped: () => null },
    today,
  ), (order) => order.shipBy?.siteId ?? null)

const KEY_WORDS: Readonly<Record<(typeof CARRIER_KEYS)[number], { readonly en: string; readonly it: string }>> = {
  SENDER: { en: 'Own van', it: 'Nostro furgone' },
  RECIPIENT: { en: 'Customer collects', it: 'Ritira il cliente' },
  none: { en: 'No carrier chosen', it: 'Nessun corriere scelto' },
}

/** Who carries the list's shipments: the carriers by the name on the shipments, and our own van, the customer, none when some are so. */
export const carrierChoices =
  (wall: (actor: Actor) => Prisma.ShipmentWhereInput): ChoicesRead =>
  async ({ db, actor }, { q, picked, take }) => {
    const rows = await db.shipment.groupBy({ by: ['transportBy', 'carrierCode', 'carrierName'], where: wall(actor), orderBy: { carrierName: 'asc' } })
    const codes = new Map<string, string>()
    const keys = new Set<string>()
    for (const row of rows) {
      if (row.transportBy !== 'CARRIER') keys.add(row.transportBy)
      else if (row.carrierCode === null) keys.add('none')
      else codes.set(row.carrierCode, row.carrierName ?? codes.get(row.carrierCode) ?? row.carrierCode)
    }
    const all: { value: string; label: string; names?: Readonly<Record<string, string>> }[] = [
      ...[...codes].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
      ...CARRIER_KEYS.filter((key) => keys.has(key)).map((key) => ({ value: key as string, label: KEY_WORDS[key].en, names: KEY_WORDS[key] })),
    ]
    const needle = q?.toLowerCase()
    const found = needle ? all.filter((choice) => [choice.value, choice.label, ...Object.values(choice.names ?? {})].some((text) => text.toLowerCase().includes(needle))) : all
    const first = found.slice(0, take)
    return { choices: [...first, ...all.filter((choice) => picked.includes(choice.value) && !first.includes(choice))], more: found.length > take }
  }
