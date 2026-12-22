import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { WarningCode } from '@nexus/factory-domain/planning/explode'
import { missingOf, stockNeedOf, type MissingMaterial, type StockNeed } from '@nexus/factory-domain/planning/readiness/missing'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import type { Reader, SiteRow } from '../store'
import { livePlanOf, purchaseFactsOf, type LivePlan } from './service'

/**
 * WHAT IS MISSING FOR AN ORDER: THE one read of it (factory-domain planning/readiness/missing says what each number means). Every page that
 * says "needs 9 m², there is 5.5, comes Monday" asks here, so nobody counts twice: Stock, Production, Print and start.
 *
 *   missingFor(db, site, { orderIds, workOrderIds }, live?)   one answer for each id asked, its materials the missing ones first
 *   stockNeedsOf(live)                                        the same plan by material: for orders, missing, free (the rows of Stock)
 *
 * Computed now from the site's live plan (./service livePlanOf: a reservation, a delivery or a purchase order of a minute ago counts), read
 * only. Pass your own client, and the live plan when you hold one: it is one netting of the site, however many orders are asked. No permission
 * is checked here and no customer is named; the caller asks for orders its reader reaches. `planned: false`: the plan knows no need of it (its
 * garments have no released list of materials, or it is a repair): say that, never "nothing is missing". `leftOut` not empty: a part of it is
 * not in the numbers (one of its garments has no list, a list names no material for this colour or size): `enough` is never true then.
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
  readonly materials: readonly MissingRow[]
}

/** The plan's warnings that say "this is not in the numbers" (no day, a late day, two suppliers: the need itself is counted). */
const LEFT_OUT = ['NO_SITE', 'NO_RELEASED_BOM', 'NO_SIZE', 'SIZE_NOT_IN_BOM', 'COLOURWAY_NOT_IN_BOM', 'UNCONVERTIBLE_UNIT', 'SUB_ASSEMBLY'] as const satisfies readonly WarningCode[]
/** FROM_CUSTOMER: material the customer sends for it that has not come (all of it). It is never in the numbers: we do not buy it. */
export type LeftOutCode = (typeof LEFT_OUT)[number] | 'FROM_CUSTOMER'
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

/** What customers send themselves for these orders and work orders, and has not all come. */
async function fromCustomers(db: Reader, wanted: readonly { readonly orderId: string | null; readonly workOrderId: string | null }[], cells: readonly { readonly workOrderId: string; readonly orderLineId: string }[]) {
  const orderIds = wanted.flatMap((entry) => (entry.orderId ? [entry.orderId] : []))
  const lineIds = [...new Set(cells.filter((cell) => wanted.some((entry) => entry.workOrderId === cell.workOrderId)).map((cell) => cell.orderLineId))]
  const rows = await db.customerMaterial.findMany({ where: { OR: [{ orderId: { in: orderIds } }, { orderLineId: { in: lineIds } }] }, select: { orderId: true, orderLineId: true, expectedQuantity: true, receivedQuantity: true, item: { select: { id: true, code: true, name: true } } }, orderBy: { id: 'asc' } })
  return rows.filter((row) => row.receivedQuantity.lt(row.expectedQuantity))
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
  const theirs = await fromCustomers(db, wanted, cells)
  const leftOutOf = (orderId: string | null, workOrderId: string | null): LeftOut[] => [
    ...theirs.flatMap((row) => ((workOrderId === null ? row.orderId === orderId : cells.some((cell) => cell.workOrderId === workOrderId && cell.orderLineId === row.orderLineId)) ? [{ code: 'FROM_CUSTOMER' as const, orderLineId: row.orderLineId, item: row.item, size: null }] : [])),
    ...warnings
      .filter((warning) => {
        const lineId = warning.orderLineId
        if (workOrderId === null) return (warning.orderId ?? (lineId ? orderOfLine.get(lineId) : undefined)) === orderId
        return cells.some((cell) => cell.workOrderId === workOrderId && cell.orderLineId === lineId && (warning.size === undefined || warning.size === cell.size))
      })
      .map((warning) => {
        const item = warning.itemId ? itemOf.get(warning.itemId) : undefined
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
    const short = materials.filter((material) => !gone(material.missing))
    return {
      orderId,
      workOrderId,
      planned: materials.length > 0,
      enough: materials.length > 0 && short.length === 0 && leftOut.length === 0,
      comesOn: leftOut.length === 0 && short.length > 0 && short.every((material) => material.comesOn !== null) ? short.map((material) => material.comesOn!).sort().at(-1)! : null,
      leftOut,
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
