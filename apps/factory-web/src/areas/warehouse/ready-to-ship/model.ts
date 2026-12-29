import type { NewShipmentBody, ReadyOrder, ShipmentQuery, ShipmentRow } from '../shipments/api'
import { linesOf, MAX_ORDERS, piecesOf, titleOf } from '../../sales/orders/record/shipments/ways/model'
import { termOfAddress } from '../../../list-frame/filters/model' // N33

/**
 * owb-ss3 step 3.4 (design plan § 5n "Shipping › Ready to ship"; ship.js `officeShip`) — Warehouse › Ready to ship, pure: every order with
 * garments released and on no shipment (`GET /shipping/ready`), BY CUSTOMER, with tick boxes; **One shipment for the n orders** (the
 * orders of ONE customer: two customers never travel in one shipment — the button says why); **Add to SH-…** (the customer's DRAFT that
 * the ticked orders may join); and every shipment with the chips Open · On the way · Arrived · All. Planning needs shipping.plan OR
 * shipping.manage; without it the page reads only. The words are `ready-to-ship`.
 */

export interface Said {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

/** Who takes a box away: a courier by its name, our own driver, or the customer. */
export interface Bringer {
  readonly kind: 'COURIER' | 'OUR_DRIVER' | 'THEY_COLLECT'
  readonly name: string | null
}

export interface ReadyRow {
  readonly salesOrderId: string
  readonly number: string
  readonly customerRef: string | null
  /** owb-ss-lm1a (ship.js: "SEED-SO-0106 · Gloves reorder"): the order in a few words — its first style's name, "+N" with more styles. */
  readonly title: string
  /** Released garments on no shipment. */
  readonly pieces: number
  /** owb-ss-lm1a ("2 of 2 pieces ready"): every garment the order asks for; null: an older answer. */
  readonly ordered: number | null
  /** owb-ss-lm1a ("promised 02/12/2026"): the earliest promised day of its released garments (YYYY-MM-DD); null: none. */
  readonly promised: string | null
}

/**
 * owb-ss-lm1a (ship.js `officeShip`, each order's own button): **Ship…** when every garment of the order is ready, **Ship the ready
 * pieces…** when only some are, **Plan a shipment…** for a person who plans but does not pack and send; none without the plan right. Each
 * opens the window "Ship the whole order…" (it makes a DRAFT: the person packs and sends in Warehouse).
 */
export function rowActOf(row: Pick<ReadyRow, 'pieces' | 'ordered'>, rights: { readonly plan: boolean; readonly send: boolean }): Said | null {
  if (!rights.plan) return null
  if (!rights.send) return { key: 'act.plan' }
  return row.ordered !== null && row.pieces < row.ordered ? { key: 'act.shipReady' } : { key: 'act.ship' }
}

export interface CustomerGroup {
  readonly partyId: string
  readonly code: string
  readonly name: string
  readonly orders: readonly ReadyRow[]
  readonly pieces: number
}

/** The orders with something to ship, by customer (the customers by name, each customer's orders by number). */
export function byCustomer(orders: readonly ReadyOrder[]): CustomerGroup[] {
  const groups = new Map<string, { partyId: string; code: string; name: string; orders: ReadyRow[] }>()
  for (const order of orders) {
    const pieces = piecesOf(order)
    if (pieces <= 0) continue
    const group = groups.get(order.partyId) ?? { partyId: order.partyId, code: order.party.code, name: order.party.tradeName?.trim() || order.party.legalName, orders: [] }
    group.orders.push({ salesOrderId: order.salesOrderId, number: order.number, customerRef: order.customerRef, title: titleOf(order), pieces, ordered: order.ordered ?? null, promised: order.shipBy?.day ?? null })
    groups.set(order.partyId, group)
  }
  return [...groups.values()]
    .map((group) => ({ ...group, orders: [...group.orders].sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true })), pieces: group.orders.reduce((sum, row) => sum + row.pieces, 0) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en') || a.code.localeCompare(b.code, 'en'))
}

/** The ticked orders and the customers they belong to. */
export function selectionOf(groups: readonly CustomerGroup[], ticked: ReadonlySet<string>): { readonly customers: readonly CustomerGroup[]; readonly orderIds: readonly string[]; readonly pieces: number } {
  const customers = groups.filter((group) => group.orders.some((row) => ticked.has(row.salesOrderId)))
  const rows = groups.flatMap((group) => group.orders.filter((row) => ticked.has(row.salesOrderId)))
  return { customers, orderIds: rows.map((row) => row.salesOrderId), pieces: rows.reduce((sum, row) => sum + row.pieces, 0) }
}

/** A tick on one order. */
export function toggled(ticked: ReadonlySet<string>, salesOrderId: string): Set<string> {
  const next = new Set(ticked)
  if (next.has(salesOrderId)) next.delete(salesOrderId)
  else next.add(salesOrderId)
  return next
}

/** The box beside a customer: all its orders ticked, or (all already) none of them. */
export function toggledCustomer(ticked: ReadonlySet<string>, group: CustomerGroup): Set<string> {
  const next = new Set(ticked)
  const all = group.orders.every((row) => next.has(row.salesOrderId))
  for (const row of group.orders) {
    if (all) next.delete(row.salesOrderId)
    else next.add(row.salesOrderId)
  }
  return next
}

/** Why "One shipment for the n orders" waits (null: it may go). The right first, then the ONE-customer rule. */
export function oneShipmentHeld(input: { readonly plan: boolean; readonly selection: ReturnType<typeof selectionOf>; readonly busy: boolean }): Said | null {
  if (!input.plan) return { key: 'held.noRight' }
  if (input.selection.orderIds.length === 0) return { key: 'held.pick' }
  if (input.selection.customers.length > 1) return { key: 'held.twoCustomers', params: { count: input.selection.customers.length } }
  if (input.selection.orderIds.length > MAX_ORDERS) return { key: 'held.tooMany', params: { max: MAX_ORDERS } }
  if (input.busy) return { key: 'held.busy' }
  return null
}

/** The button's words: "Create a shipment…" for one order, "One shipment for the n orders…" for several (ship.js bulk bar). */
export const oneShipmentWords = (count: number): Said => (count > 1 ? { key: 'act.oneShipment', params: { count } } : { key: 'act.makeShipment' })

/** The ticked orders of ONE customer in ONE DRAFT (today's create: the first order first, `salesOrderIds` when several). */
export function oneShipmentBody(orders: readonly ReadyOrder[], orderIds: readonly string[]): NewShipmentBody | null {
  const chosen = orderIds.flatMap((id) => orders.filter((order) => order.salesOrderId === id)).slice(0, MAX_ORDERS)
  const first = chosen[0]
  if (!first) return null
  return {
    salesOrderId: first.salesOrderId,
    ...(chosen.length > 1 ? { salesOrderIds: chosen.map((order) => order.salesOrderId) } : {}),
    destination: { kind: 'CUSTOMER' },
    lines: chosen.flatMap((order) => linesOf(order.cells)),
  }
}

/** The lines the ticked orders add to a DRAFT of their customer ("Add to SH-…"). */
export function addLinesOf(orders: readonly ReadyOrder[], orderIds: readonly string[]): { workOrderSizeId: string; quantity: number }[] {
  return orderIds.flatMap((id) => orders.filter((order) => order.salesOrderId === id)).flatMap((order) => linesOf(order.cells))
}

// ---- the shipments part ----------------------------------------------------------------------------------------------------------

export const SHIPMENT_CHIPS = ['open', 'onTheWay', 'arrived', 'all'] as const
export type ShipmentChip = (typeof SHIPMENT_CHIPS)[number]

/** The list's filter of each chip: Open = DRAFT + PACKED · On the way = SHIPPED · Arrived = DELIVERED · All. */
export function chipQuery(chip: ShipmentChip): ShipmentQuery {
  switch (chip) {
    case 'open':
      return { open: true }
    case 'onTheWay':
      return { status: 'SHIPPED' }
    case 'arrived':
      return { status: 'DELIVERED' }
    case 'all':
      return {}
  }
}

/** A chip from the address (`?shipments=`), else Open. */
export const chipOf = (value: string | null | undefined): ShipmentChip => (SHIPMENT_CHIPS as readonly string[]).includes(value ?? '') ? (value as ShipmentChip) : 'open'

/**
 * The page's five tabs (`?tab=`): what is to send (the packages customers ask for, what is ready, what is packed) · what is on its way ·
 * what waits in our warehouse · what arrived · everything. An address of before (`?shipments=onTheWay|arrived|all`) opens its tab.
 */
export const SHIPPING_TABS = ['send', 'way', 'warehouse', 'arrived', 'all'] as const
export type ShippingTab = (typeof SHIPPING_TABS)[number]
const OF_CHIP: Readonly<Record<ShipmentChip, ShippingTab>> = { open: 'send', onTheWay: 'way', arrived: 'arrived', all: 'all' }
export const CHIP_OF: Readonly<Partial<Record<ShippingTab, ShipmentChip>>> = { send: 'open', way: 'onTheWay', arrived: 'arrived', all: 'all' }
export const tabOf = (tab: string | null | undefined, chip: string | null | undefined, usual: ShippingTab = 'send'): ShippingTab =>
  (SHIPPING_TABS as readonly string[]).includes(tab ?? '') ? (tab as ShippingTab) : chip ? OF_CHIP[chipOf(chip)] : usual

/** N33: the page's address: the filter bar's term over every part, the tab, and what was typed into Find. */
export interface ReadyAddress {
  readonly f: string
  readonly tab: ShippingTab
  readonly q: string
}
export const addressOf = (params: { get(name: string): string | null } | null, usual: ShippingTab = 'send'): ReadyAddress => ({ f: termOfAddress(params), tab: tabOf(params?.get('tab'), params?.get('shipments'), usual), q: params?.get('q')?.trim() ?? '' })
export function addressText(path: string, address: ReadyAddress): string {
  const query = new URLSearchParams()
  if (address.f) query.set('f', address.f)
  if (address.tab !== 'send') query.set('tab', address.tab)
  if (address.q) query.set('q', address.q)
  const text = query.toString()
  return text ? `${path}?${text}` : path
}

/** A shipment row in a few words: where it stands, its garments and parcels, the orders it carries. */
export interface ShipmentLine {
  readonly id: string
  /** Where it stands and whose it is: what leaves with one press stands at one place. */
  readonly siteId: string
  readonly partyId: string
  readonly number: string
  readonly status: ShipmentRow['status']
  readonly customer: string
  readonly orders: readonly string[]
  readonly garments: number
  readonly parcels: number
  readonly carrier: string | null
  /** Who brings it: the ones of one kind leave with one press (null: a courier nobody named). */
  readonly by: Bringer
  /** The day it left (SHIPPED, DELIVERED) or was made. */
  readonly at: string
  /** The customer's package it carries ("Package 6"); null: the office planned it. */
  readonly pack: { readonly id: string; readonly seq: number | null } | null
  /** Its delivery note: there, still to make, or none travels. */
  readonly paper: 'THERE' | 'MISSING' | 'NONE'
  /** The number of its note, and whether a courier made a label of it: what opening the box again takes back. */
  readonly note: string | null
  readonly labelled: boolean
  /** Kilograms of all its boxes; null: not all weighed. */
  readonly weightKg: string | null
  readonly packedAt: string | null
  readonly version: number
  /**
   * owr-s3-fin2 (finish audit row 25; ship.js:56 destWord): where it goes — our warehouse, straight to the brand's customer, or the
   * customer (by its short name).
   */
  readonly to: { readonly kind: 'warehouse' | 'direct' | 'customer'; readonly name: string }
  /** owb-ss-lm1a (ship.js `shRow`): when it left, its tracking numbers. */
  readonly leftAt: string | null
  readonly tracking: readonly string[]
  /** The courier's own page of it (https), when one is known. */
  readonly trackingLink: string | null
  /** owr-s3-fin2 (ship.js:136-140): a hold in force; the leg to our warehouse (null: none); the days it is expected, arrived, delivered. */
  readonly held: boolean
  /** On hold for the credit limit alone, by the system: "It left" on its row asks for the yes, or says who said no. */
  readonly waitsForCredit?: boolean
  readonly leg: 'ON_THE_WAY' | 'AT_OUR_WAREHOUSE' | 'SENT_ON' | null
  /** Its pieces left our warehouse on their own: each arrives by itself. */
  readonly apart?: boolean
  /** Sent on from our warehouse: the boxes whose new label, with the customer's address, did not come out. */
  readonly newLabelsMissing: readonly number[]
  readonly expectedAt: string | null
  readonly arrivedAt: string | null
  readonly deliveredAt: string | null
  /** Its invoice travels with it: once it left it is not taken back. */
  readonly noWayBack: boolean
  /** The day its note says, when it is packed and that is not today. */
  readonly noteDay: string | null
  readonly arrived: boolean
  /** The customer fetches it. */
  readonly fetched: boolean
}

export function shipmentLinesOf(rows: readonly ShipmentRow[]): ShipmentLine[] {
  return rows.map((row) => ({
    id: row.id,
    siteId: row.siteId,
    partyId: row.partyId,
    number: row.number,
    status: row.status,
    customer: row.partyTradeName ?? row.partyName,
    orders: (row.salesOrders ?? [{ id: row.salesOrderId, number: row.salesOrderNumber, customerRef: null }]).map((order) => order.number),
    garments: row.garments,
    parcels: row.parcels,
    carrier: row.carrierName ?? row.carrierCode,
    by: row.transportBy === 'SENDER' ? { kind: 'OUR_DRIVER', name: null } : row.transportBy === 'RECIPIENT' ? { kind: 'THEY_COLLECT', name: row.partyTradeName ?? row.partyName } : { kind: 'COURIER', name: row.carrierName ?? row.carrierCode },
    at: row.shippedAt ?? row.createdAt,
    pack: row.package ?? null,
    note: row.ddt?.number ?? null,
    labelled: (row.labelled ?? 0) > 0,
    paper: row.ddt ? 'THERE' : row.ddtRequired === false ? 'NONE' : 'MISSING',
    weightKg: row.grossWeightKg ?? null,
    packedAt: row.packedAt ?? null,
    version: row.version ?? 1,
    to: row.leg ? { kind: 'warehouse', name: row.leg.warehouseName } : row.deliverDirectly && row.shipTo?.name ? { kind: 'direct', name: row.shipTo.name } : { kind: 'customer', name: row.partyTradeName ?? row.partyName },
    leftAt: row.shippedAt ?? null,
    tracking: [...(row.trackingNumbers ?? []), ...(row.typedTrackingNumbers ?? [])],
    trackingLink: row.trackingLink ?? null,
    held: row.held === true,
    waitsForCredit: row.waitsForCredit === true,
    leg: row.leg?.state ?? null,
    ...(row.leg?.apart ? { apart: true } : {}),
    newLabelsMissing: row.newLabelsMissing ?? [],
    expectedAt: row.expectedDeliveryAt ?? null,
    arrivedAt: row.leg?.arrivedAt ?? null,
    deliveredAt: row.deliveredAt ?? null,
    noWayBack: row.invoiceTravels === true,
    noteDay: row.noteDay ?? null,
    arrived: row.status === 'DELIVERED',
    fetched: row.transportBy === 'RECIPIENT',
  }))
}

/** owb-ss-lm1a (ship.js: every chip counts, "Open 0 · Shipped 0 · Arrived 2 · All 2"): a chip's count from its first page ("100+" beyond). */
export interface ChipCount {
  readonly n: number
  readonly more: boolean
}
export const CHIP_PAGE = 100
export const chipCountOf = (page: { readonly shipments: readonly unknown[]; readonly nextCursor: string | null }): ChipCount => ({ n: page.shipments.length, more: page.nextCursor !== null })
export const chipCountWords = (count: ChipCount | undefined): string | undefined => (count ? `${count.n}${count.more ? '+' : ''}` : undefined)


// ---- what stands under "To send" and "On the way" ----------------------------------------------------------------------------------

/** The rows of To send under what is ready: started (somebody packs or will pack) and packed (waits for the driver). A package's own card shows it while it is open. */
export function toSendRows(rows: readonly ShipmentLine[]): { readonly started: readonly ShipmentLine[]; readonly packed: readonly ShipmentLine[] } {
  return { started: rows.filter((row) => row.status === 'DRAFT' && row.pack === null), packed: rows.filter((row) => row.status === 'PACKED') }
}
/** On its way: not what already lies in our warehouse (that has its own tab). */
export const onTheWayRows = (rows: readonly ShipmentLine[]): ShipmentLine[] => rows.filter((row) => row.leg !== 'AT_OUR_WAREHOUSE')

/** On hold for nothing but the credit limit, and ready otherwise: its own button is there and says where the yes is; the press for many leaves it out. */
export const asksForCredit = (row: Pick<ShipmentLine, 'status' | 'held' | 'waitsForCredit' | 'paper'>): boolean => row.status === 'PACKED' && row.held && row.waitsForCredit === true && row.paper !== 'MISSING'
/** A packed row leaves with one press once its paper is there; a held one waits. */
export const mayLeave = (row: Pick<ShipmentLine, 'status' | 'held' | 'paper'>): boolean => row.status === 'PACKED' && !row.held && row.paper !== 'MISSING'

/**
 * "All 6 with DHL left": those that wait for the same one leave with one press, a truck each; a single one has its own button on its row.
 * Goods customers fetch go one customer at a time: each comes on their own, also two of one name. One truck stands at one site: the boxes of
 * another site are another press, and `siteId` is said only when there are several.
 */
export function leaveTogether(rows: readonly ShipmentLine[]): readonly { readonly key: string; readonly by: Bringer; readonly siteId: string | null; readonly rows: readonly ShipmentLine[] }[] {
  const sites = new Set(rows.map((row) => row.siteId))
  const groups = new Map<string, { by: Bringer; rows: ShipmentLine[] }>()
  for (const row of rows.filter(mayLeave)) {
    const key = [row.siteId, row.by.kind, row.by.kind === 'THEY_COLLECT' ? row.partyId : (row.by.name ?? '').trim().toLowerCase()].join('|')
    const group = groups.get(key) ?? { by: row.by, rows: [] }
    group.rows.push(row)
    groups.set(key, group)
  }
  return [...groups].filter(([, group]) => group.rows.length > 1).map(([key, group]) => ({ key, ...group, siteId: sites.size > 1 ? group.rows[0]!.siteId : null }))
}

/** What was typed into Find, in the orders: a number, a customer, a title. */
export function foundIn(groups: readonly CustomerGroup[], q: string): CustomerGroup[] {
  const text = q.trim().toLowerCase()
  if (text === '') return [...groups]
  const has = (...values: (string | null)[]): boolean => values.some((value) => value?.toLowerCase().includes(text))
  return groups.flatMap((group) => {
    const orders = has(group.name, group.code) ? group.orders : group.orders.filter((row) => has(row.number, row.customerRef, row.title))
    return orders.length > 0 ? [{ ...group, orders, pieces: orders.reduce((sum, row) => sum + row.pieces, 0) }] : []
  })
}

/** The ticked orders of ONE customer for the window "Pack…". */
export const packOrdersOf = (orders: readonly ReadyOrder[], orderIds: readonly string[]): { readonly id: string; readonly number: string; readonly partyId: string; readonly lines: { workOrderSizeId: string; quantity: number }[] }[] =>
  orderIds.flatMap((id) => orders.filter((order) => order.salesOrderId === id)).slice(0, MAX_ORDERS).map((order) => ({ id: order.salesOrderId, number: order.number, partyId: order.partyId, lines: [...linesOf(order.cells)] }))

/** A customer who has something to send. */
export interface HasGoods {
  readonly partyId: string
  readonly name: string
  readonly companyId: string
}
/** Who "New package…" may be for: everybody with ready pieces at the factory, or with goods in one of our warehouses. Each once, by name. */
export function hasGoods(ready: readonly HasGoods[], sites: readonly { readonly companyId?: string | undefined; readonly atWarehouse: readonly { readonly customer: { readonly partyId: string; readonly name: string } }[] }[], company: string): HasGoods[] {
  const there = sites.flatMap((site) => site.atWarehouse.map(({ customer }) => ({ partyId: customer.partyId, name: customer.name, companyId: site.companyId ?? company })))
  const all = [...ready, ...there]
  return all.filter((one, index) => all.findIndex((other) => other.partyId === one.partyId) === index).sort((a, b) => a.name.localeCompare(b.name))
}
