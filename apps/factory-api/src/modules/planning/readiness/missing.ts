import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { WarningCode } from '@nexus/factory-domain/planning/explode'
import { coverOf, missingOf, stockNeedOf, type MissingCover, type MissingMaterial, type StockNeed } from '@nexus/factory-domain/planning/readiness/missing'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { usabilityOf } from '@nexus/factory-domain/planning/usable'
import { expectedOfOrder } from '../../sales/customer-materials/store'
import { LOT_COLUMNS, lotFactsOf, readStock, type Reader, type SiteRow } from '../store'
import { livePlanOf, purchaseFactsOf, type LivePlan } from './service'

/**
 * WHAT IS MISSING FOR AN ORDER: THE one read of it (factory-domain planning/readiness/missing says what each number means). Every page that
 * says "needs 9 m², there is 5.5, comes Monday" asks here, so nobody counts twice: Stock, Production, Print and start.
 *
 *   missingFor(db, site, { orderIds, workOrderIds }, live?)   one answer for each id asked, its materials the missing ones first
 *   stockNeedsOf(live)                                        the same plan by material: for orders, missing, free (the rows of Stock)
 *   stockCoverOf(live, key, missing)                          of a row's missing: on hold here, ordered and coming, still to buy
 *
 * Computed now from the site's live plan (./service livePlanOf: a reservation, a delivery or a purchase order of a minute ago counts), read
 * only. Pass your own client, and the live plan when you hold one: it is one netting of the site, however many orders are asked. No permission
 * is checked here and no customer is named; the caller asks for orders its reader reaches. `planned: false`: the plan knows no need of it (its
 * garments have no released list of materials, or it is a repair): say that, never "nothing is missing". `leftOut` not empty: a part of it is
 * not in the numbers (one of its garments has no list, a list names no material for this colour or size, its customer's own material is not here,
 * another plant makes a line of it): `enough` is never true then.
 */

export interface MissingRow extends MissingMaterial {
  readonly item: { readonly id: string; readonly code: string; readonly name: string; readonly kind: string }
  readonly colour: { readonly id: string; readonly code: string; readonly name: string } | null
}
/** Something of the order the plan could not count, and why: a garment without a list, a material without this colour or size, … */
export interface LeftOut {
  readonly code: LeftOutCode
  readonly orderLineId: string | null
  readonly item: { readonly id: string; readonly code: string; readonly name: string } | null
  readonly size: string | null
}
export interface MissingAnswer {
  readonly orderId: string | null
  readonly workOrderId: string | null
  readonly planned: boolean
  /** Nothing is missing: all of it is given or lies here, and nothing was left out of the count. */
  readonly enough: boolean
  /** The day everything missing is here; null: nothing is missing, something of it is not ordered, or something was left out. */
  readonly comesOn: BusinessDate | null
  /** What the numbers do not hold. Not empty: never say "all is here", whatever the materials say. */
  readonly leftOut: readonly LeftOut[]
  /** What is on its list and is not counted (./counted: sewing thread, tape by the metre), by name: nobody knows whether it is short. */
  readonly notCounted: readonly { readonly id: string; readonly name: string }[]
  readonly materials: readonly MissingRow[]
}

/** The plan's warnings that say "this is not in the numbers" (no day, a late day, two suppliers: the need itself is counted). */
const LEFT_OUT = ['NO_SITE', 'NO_RELEASED_BOM', 'NO_SIZE', 'SIZE_NOT_IN_BOM', 'COLOURWAY_NOT_IN_BOM', 'UNCONVERTIBLE_UNIT', 'SUB_ASSEMBLY'] as const satisfies readonly WarningCode[]
/**
 * FROM_CUSTOMER: material the customer sends for it that is not here to use (not come, sent back, on hold). It is never in the numbers: we do
 * not buy it. OTHER_PLANT: a line of the order that another plant makes: ask there, this answer knows nothing of it.
 */
export type LeftOutCode = (typeof LEFT_OUT)[number] | 'FROM_CUSTOMER' | 'OTHER_PLANT'
const isLeftOut = (code: WarningCode): code is (typeof LEFT_OUT)[number] => (LEFT_OUT as readonly WarningCode[]).includes(code)

const add = (a: string, b: string): string => new Dec(a).plus(b).toFixed(4)
const more = (a: string, b: string): string => (new Dec(a).gte(b) ? a : b)
const gone = (value: string): boolean => !new Dec(value).gt(0)

/** One material the plan nets on two lines (a part of it for one order alone) is one material to a person. */
function merged(a: MissingMaterial, b: MissingMaterial): MissingMaterial {
  const [one, two] = gone(a.missing) ? [b, a] : [a, b]
  return {
    ...one,
    needed: add(a.needed, b.needed),
    given: add(a.given, b.given),
    there: add(a.there, b.there),
    missing: add(a.missing, b.missing),
    onTheWay: add(a.onTheWay, b.onTheWay),
    toOrder: add(a.toOrder, b.toOrder),
    free: more(a.free, b.free),
    onHold: more(a.onHold, b.onHold),
    neededOn: [a.neededOn, b.neededOn].filter((day): day is BusinessDate => day !== null).sort()[0] ?? null,
    comesOn: gone(two.missing) ? one.comesOn : one.comesOn !== null && two.comesOn !== null ? (one.comesOn > two.comesOn ? one.comesOn : two.comesOn) : null,
    arrivals: [...a.arrivals, ...b.arrivals].sort((x, y) => (x.day ?? '9999-12-31').localeCompare(y.day ?? '9999-12-31')),
  }
}

const pileOf = (row: { readonly itemId: string; readonly itemColourId: string | null }, partyId: string): string => `${partyId}|${row.itemId}|${row.itemColourId ?? ''}`

/**
 * What customers send themselves for these order lines and is not here to use, from the lists of materials themselves: a line nobody planned yet
 * (../../sales/customer-materials keeps the rows from the first receipt on) is missing whole. Here = received, less sent back, less what lies on
 * hold; a hold hits the customer's newest order first, as what comes goes to its oldest. "That is all" (said by a person) asks for no more than
 * came. What the plan knows nothing of is said, never guessed: a line whose list cannot be read has the plan's own warning.
 */
async function fromCustomers(db: Reader, site: SiteRow, lines: readonly { readonly id: string; readonly orderId: string; readonly order: { readonly id: string; readonly companyId: string; readonly partyId: string } }[]) {
  const partyIds = [...new Set(lines.map((line) => line.order.partyId))]
  const sending = new Set((partyIds.length === 0 ? [] : await db.bomLine.findMany({ where: { customerSuppliedByPartyId: { in: partyIds } }, select: { customerSuppliedByPartyId: true }, distinct: ['customerSuppliedByPartyId'] })).map((row) => row.customerSuppliedByPartyId!))
  const asked = lines.filter((line) => sending.has(line.order.partyId))
  const kept = lines.length === 0 ? [] : await db.customerMaterial.findMany({ where: { orderLineId: { in: lines.map((line) => line.id) } }, select: { orderLineId: true, bomLineId: true, itemId: true, itemColourId: true } })
  if (asked.length === 0 && kept.length === 0) return []
  // A line whose list says it: that. A line whose list cannot be read, or names none of theirs any more: what was planned for it.
  const unreadable = new Set(lines.filter((line) => !asked.includes(line)).map((line) => line.id))
  const wanted: { readonly orderLineId: string; readonly bomLineId: string; readonly itemId: string; readonly itemColourId: string | null; readonly partyId: string; readonly expected: string | null }[] = []
  for (const order of new Map(asked.map((line) => [line.orderId, line.order])).values()) {
    const { rows, unread } = await expectedOfOrder(db, order, asked.filter((line) => line.orderId === order.id).map((line) => line.id))
    for (const id of unread) unreadable.add(id)
    for (const row of rows) wanted.push({ orderLineId: row.orderLineId, bomLineId: row.bomLineId, itemId: row.itemId, itemColourId: row.itemColourId, partyId: order.partyId, expected: row.expectedQuantity })
  }
  const partyOf = new Map(lines.map((line) => [line.id, line.order.partyId]))
  const keyOf = (row: { readonly orderLineId: string; readonly bomLineId: string; readonly itemColourId: string | null }): string => `${row.orderLineId}|${row.bomLineId}|${row.itemColourId ?? ''}`
  for (const row of kept) if (unreadable.has(row.orderLineId)) wanted.push({ ...row, partyId: partyOf.get(row.orderLineId)!, expected: null })
  if (wanted.length === 0) return []
  const itemIds = [...new Set(wanted.map((row) => row.itemId))]
  const parties = [...new Set(wanted.map((row) => row.partyId))]
  // Every row of these customers and materials: a hold is shared over all their orders, not over the ones asked.
  const rows = await db.customerMaterial.findMany({
    where: { partyId: { in: parties }, itemId: { in: itemIds } },
    select: { orderLineId: true, bomLineId: true, partyId: true, itemId: true, itemColourId: true, expectedQuantity: true, receivedQuantity: true, usedQuantity: true, returnedQuantity: true, saidAllAt: true },
    orderBy: [{ order: { createdAt: 'desc' } }, { id: 'desc' }],
  })
  const held = new Map<string, Decimal>()
  for (const partyId of parties) {
    const theirs = await db.lot.findMany({ where: { siteId: site.id, ownerPartyId: partyId, itemId: { in: itemIds } }, select: LOT_COLUMNS })
    const bad = new Set(theirs.filter((lot) => !usabilityOf(lotFactsOf(lot)).usable).map((lot) => lot.id))
    if (bad.size === 0) continue
    for (const stock of await readStock(db, site.id, itemIds, partyId)) if (stock.lotId && bad.has(stock.lotId)) held.set(pileOf(stock, partyId), (held.get(pileOf(stock, partyId)) ?? ZERO).plus(stock.quantity))
  }
  const here = new Map<string, { readonly good: Decimal; readonly came: Decimal; readonly planned: Decimal; readonly saidAll: boolean }>()
  for (const row of rows) {
    const pile = pileOf(row, row.partyId)
    const came = new Dec(row.receivedQuantity.toString())
    const lying = Dec.max(ZERO, came.minus(row.returnedQuantity.toString()).minus(row.usedQuantity.toString()))
    const onHold = Dec.min(lying, held.get(pile) ?? ZERO)
    if (onHold.gt(0)) held.set(pile, held.get(pile)!.minus(onHold))
    here.set(keyOf(row), { good: came.minus(row.returnedQuantity.toString()).minus(onHold), came, planned: new Dec(row.expectedQuantity.toString()), saidAll: row.saidAllAt !== null })
  }
  const open = wanted.filter((row) => {
    const lies = here.get(keyOf(row))
    const expected = row.expected === null ? (lies?.planned ?? ZERO) : new Dec(row.expected)
    if (!lies) return expected.gt(0)
    return lies.good.lt(lies.saidAll ? Dec.min(expected, lies.came) : expected)
  })
  const items = new Map((open.length === 0 ? [] : await db.item.findMany({ where: { id: { in: [...new Set(open.map((row) => row.itemId))] } }, select: { id: true, code: true, name: true } })).map((item) => [item.id, item]))
  // Two lines of a list may ask for the same material: to a person it is one thing.
  const once = [...new Map(open.map((row) => [`${row.orderLineId}|${row.itemId}`, row])).values()]
  return once.map((row) => ({ orderLineId: row.orderLineId, item: items.get(row.itemId) ?? null })).sort((a, b) => (a.item?.code ?? '').localeCompare(b.item?.code ?? '') || a.orderLineId.localeCompare(b.orderLineId))
}

export async function missingFor(db: Reader, site: SiteRow, ask: { readonly orderIds?: readonly string[]; readonly workOrderIds?: readonly string[] }, live?: LivePlan): Promise<MissingAnswer[]> {
  const wanted = [...(ask.orderIds ?? []).map((id) => ({ orderId: id, workOrderId: null })), ...(ask.workOrderIds ?? []).map((id) => ({ orderId: null, workOrderId: id }))]
  if (wanted.length === 0) return []
  const plan = live ?? (await livePlanOf(db, site))
  const purchaseOf = purchaseFactsOf(plan)
  const itemOf = new Map(plan.inputs.items.map((item) => [item.id, item]))
  const colourIds = [...new Set(plan.plan.requirements.flatMap((line) => (line.itemColourId ? [line.itemColourId] : [])))]
  const colours = new Map((colourIds.length === 0 ? [] : await db.itemColour.findMany({ where: { id: { in: colourIds } }, select: { id: true, code: true, name: true } })).map((row) => [row.id, row]))
  const warnings = [...plan.inputs.demand.unplaced, ...plan.plan.warnings].flatMap((warning) => (isLeftOut(warning.code) ? [{ ...warning, code: warning.code }] : []))
  const cells = plan.inputs.input.workOrderCells
  const orderOfLine = new Map(plan.inputs.input.orderLines.map((line) => [line.orderLineId, line.orderId]))
  // The lines asked for: the orders' own, and those the work orders make.
  const workOrders = new Set(wanted.flatMap((entry) => (entry.workOrderId ? [entry.workOrderId] : [])))
  const made = new Set(cells.filter((cell) => workOrders.has(cell.workOrderId)).map((cell) => cell.orderLineId))
  const lines = await db.salesOrderLine.findMany({
    where: { takenOut: false, OR: [{ orderId: { in: wanted.flatMap((entry) => (entry.orderId ? [entry.orderId] : [])) } }, { id: { in: [...made] } }] },
    select: { id: true, orderId: true, siteId: true, order: { select: { id: true, companyId: true, partyId: true } } },
    orderBy: [{ seq: 'asc' }, { id: 'asc' }],
  })
  const theirs = await fromCustomers(db, site, lines.filter((line) => line.siteId === null || line.siteId === site.id || made.has(line.id)))
  // The plan does not read what is not counted: its names are read here.
  const unread = [...new Set([...plan.plan.uncounted, ...warnings].flatMap((entry) => (entry.itemId && !itemOf.has(entry.itemId) ? [entry.itemId] : [])))]
  const beside = new Map((unread.length === 0 ? [] : await db.item.findMany({ where: { id: { in: unread } }, select: { id: true, code: true, name: true } })).map((item) => [item.id, item]))
  const leftOutOf = (orderId: string | null, workOrderId: string | null): LeftOut[] => [
    ...(workOrderId === null ? lines.filter((line) => line.orderId === orderId && line.siteId !== null && line.siteId !== site.id).map((line) => ({ code: 'OTHER_PLANT' as const, orderLineId: line.id, item: null, size: null })) : []),
    ...theirs.flatMap((row) => ((workOrderId === null ? lines.some((line) => line.id === row.orderLineId && line.orderId === orderId) : cells.some((cell) => cell.workOrderId === workOrderId && cell.orderLineId === row.orderLineId)) ? [{ code: 'FROM_CUSTOMER' as const, orderLineId: row.orderLineId, item: row.item, size: null }] : [])),
    ...warnings
      .filter((warning) => {
        const lineId = warning.orderLineId
        if (workOrderId === null) return (warning.orderId ?? (lineId ? orderOfLine.get(lineId) : undefined)) === orderId
        return cells.some((cell) => cell.workOrderId === workOrderId && cell.orderLineId === lineId && (warning.size === undefined || warning.size === cell.size))
      })
      .map((warning) => {
        const item = warning.itemId ? (itemOf.get(warning.itemId) ?? beside.get(warning.itemId)) : undefined
        return { code: warning.code, orderLineId: warning.orderLineId ?? null, item: item ? { id: item.id, code: item.code, name: item.name } : null, size: warning.size ?? null }
      }),
  ]
  return wanted.map(({ orderId, workOrderId }) => {
    const found = new Map<string, MissingMaterial>()
    for (const [index, line] of plan.plan.requirements.entries()) {
      const material = missingOf({ itemId: line.itemId, itemColourId: line.itemColourId, uom: line.uom, pegging: plan.plan.netting[index]!.pegging }, (part) => (workOrderId ? part.workOrderId === workOrderId : part.orderId === orderId && part.sample === undefined), purchaseOf, plan.today)
      if (!material) continue
      const key = `${line.itemId}|${line.itemColourId ?? ''}`
      const known = found.get(key)
      found.set(key, known ? merged(known, material) : material)
    }
    const materials = [...found.values()].flatMap((material): MissingRow[] => {
      const item = itemOf.get(material.itemId)
      return item ? [{ ...material, item: { id: item.id, code: item.code, name: item.name, kind: item.kind }, colour: material.itemColourId ? (colours.get(material.itemColourId) ?? null) : null }] : []
    })
    materials.sort((a, b) => Number(gone(a.missing)) - Number(gone(b.missing)) || a.item.name.localeCompare(b.item.name))
    const leftOut = leftOutOf(orderId, workOrderId)
    // An order of things that are not counted (sewing thread) is planned all the same: it needs nothing that could be missing.
    const uncounted = plan.plan.uncounted.filter((entry) => (workOrderId === null ? orderOfLine.get(entry.orderLineId) === orderId : cells.some((cell) => cell.workOrderId === workOrderId && cell.orderLineId === entry.orderLineId)))
    const planned = materials.length > 0 || uncounted.length > 0
    const short = materials.filter((material) => !gone(material.missing))
    return {
      orderId,
      workOrderId,
      planned,
      enough: planned && short.length === 0 && leftOut.length === 0,
      comesOn: leftOut.length === 0 && short.length > 0 && short.every((material) => material.comesOn !== null) ? short.map((material) => material.comesOn!).sort().at(-1)! : null,
      leftOut,
      notCounted: [...new Set(uncounted.map((entry) => entry.itemId))].map((id) => ({ id, name: (itemOf.get(id) ?? beside.get(id))?.name ?? '' })).sort((a, b) => a.name.localeCompare(b.name)),
      materials,
    }
  })
}

/** Each material of the site's plan, by `<item>|<colour or nothing>`: what orders need, what is missing, what is free. */
export function stockNeedsOf(live: LivePlan): Map<string, StockNeed> {
  const needs = new Map<string, StockNeed>()
  for (const [index, line] of live.plan.requirements.entries()) {
    const need = stockNeedOf(live.plan.netting[index]!.pegging)
    const key = `${line.itemId}|${line.itemColourId ?? ''}`
    const known = needs.get(key)
    needs.set(key, known ? { forOrders: add(known.forOrders, need.forOrders), missing: add(known.missing, need.missing), free: more(known.free, need.free), firstShort: known.firstShort && (!need.firstShort || known.firstShort.day <= need.firstShort.day) ? known.firstShort : need.firstShort } : need)
  }
  return needs
}

/** What stands behind the missing of one row (`stockNeedsOf`'s key): nobody is told to buy what is here on hold or on its way. */
export function stockCoverOf(live: LivePlan, key: string, missing: string): MissingCover | null {
  const purchaseOf = purchaseFactsOf(live)
  const all = live.plan.requirements.flatMap((line, index) => {
    if (`${line.itemId}|${line.itemColourId ?? ''}` !== key) return []
    const found = missingOf({ itemId: line.itemId, itemColourId: line.itemColourId, uom: line.uom, pegging: live.plan.netting[index]!.pegging }, () => true, purchaseOf, live.today)
    return found ? [found] : []
  })
  return coverOf(missing, all.length === 0 ? null : all.reduce(merged))
}
