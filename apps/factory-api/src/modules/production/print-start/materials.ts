import { PRINT_START_ORDER_STATUSES } from '@nexus/factory-domain/production/print-start/prints'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import type { CommandCaller } from '../../../core/command'
import { lyingAt, type Lying } from '../../inventory/stock-now/lying'
import { coversOf, waitsHere, whoseTurn } from '../../planning/readiness/cover'
import { missingFor, type MissingRow } from '../../planning/readiness/missing'
import { livePlanOf } from '../../planning/readiness/service'
import { SITE_COLUMNS } from '../../planning/store'
import { leathersOfOrder } from './leathers'
import { draftGroupsOf, goodsLinesOf, printOrder, workOrdersOf } from './store'

/**
 * GET /production/orders/:orderId/print-start/materials (production.print.start): what of the material is missing for this order, by name,
 * before the start: how much it needs, how much lies here for it, when the rest comes, and the lines it is for. Read apart from the print's
 * checks (it reads the plan of the site), so the window opens at once and the names come after.
 *
 *   planned    false: none of its products has a list of materials in use, so nobody can say what is short. Never "nothing is missing"
 *   counted    false: nobody ever counted this material at the site. It may lie there: the app cannot know ("0 left" is another thing)
 *   comesOn    the day all of it is here; null: something of it is not ordered
 *   waits      of what is missing: it lies here for this order and only its check is missing (`waitsIn`: the lots), as Stock and "To buy" say it
 *   notCounted sewing thread, tape by the metre: no order counts it, so nobody says here that it is short
 *   leathers   ordered in a leather its list of materials does not follow: the list's own leather is cut, and only this line says it
 *
 * An order made at two sites is asked at each. No money, no supplier and no customer is named.
 */
export async function materialsAtPrint(caller: CommandCaller, orderId: string) {
  const { order } = await printOrder(caller, orderId)
  return caller.withClient(async (client) => {
    if (!PRINT_START_ORDER_STATUSES.includes(order.status)) return { orderId: order.id, planned: true, missing: [], notCounted: [], leathers: [] }
    const lines = await goodsLinesOf(client, order.id, true)
    const siteIds = [...new Set([...(await workOrdersOf(client, lines.map((line) => line.id))).map((workOrder) => workOrder.siteId), ...(await draftGroupsOf(client, order, lines)).flatMap((group) => (group.siteId ? [group.siteId] : []))])]
    const sites = await client.site.findMany({ where: { id: { in: siteIds } }, select: SITE_COLUMNS, orderBy: { code: 'asc' } })
    const lists = await client.bomLine.count({
      where: { OR: [{ revisionId: { in: lines.flatMap((line) => (line.styleRevisionId ? [line.styleRevisionId] : [])) } }, { revision: { status: 'RELEASED' }, styleId: { in: lines.map((line) => line.styleId) } }] },
    })
    const missing: ReturnType<typeof shown>[] = []
    const notCounted = new Map<string, string>()
    for (const site of sites) {
      const live = await livePlanOf(client, site)
      const [answer] = await missingFor(client, site, { orderIds: [order.id] }, live)
      if (!answer?.planned) continue
      for (const thing of answer.notCounted) notCounted.set(thing.id, thing.name)
      const short = answer.materials.filter((row) => new Dec(row.missing).gt(0))
      if (short.length === 0) continue
      const itemIds = [...new Set(short.map((row) => row.item.id))]
      const counted = new Set((await client.stockMove.groupBy({ by: ['itemId'], where: { siteId: site.id, itemId: { in: itemIds } } })).map((row) => row.itemId))
      const revisions = [...new Set(lines.flatMap((line) => (line.styleRevisionId ? [line.styleRevisionId] : [])))]
      const uses = await client.bomLine.findMany({ where: { itemId: { in: itemIds }, OR: [{ revisionId: { in: revisions } }, { revision: { status: 'RELEASED' }, styleId: { in: lines.filter((line) => !line.styleRevisionId).map((line) => line.styleId) } }] }, select: { itemId: true, styleId: true, revisionId: true, colourwayId: true } })
      const linesOf = (itemId: string): number[] =>
        lines.filter((line) => uses.some((use) => use.itemId === itemId && (line.styleRevisionId ? use.revisionId === line.styleRevisionId : use.styleId === line.styleId) && (use.colourwayId === null || use.colourwayId === line.colourwayId))).map((line) => line.seq)
      const lying = await lyingAt(client, site.id, { itemId: { in: itemIds } })
      const turns = whoseTurn(live, coversOf(live, lying))
      const waitingOf = (row: MissingRow): Waiting => {
        const shares = (turns.get(keyOf(row.itemId, row.itemColourId)) ?? []).filter((share) => share.orderId === order.id && !share.sample)
        const sum = (of: 'waits' | 'written' | 'toBuy') => shares.reduce((total, share) => total.plus(share[of]), new Dec(0))
        const waits = sum('waits')
        const lots = waits.gt(0) ? lying.filter((part) => waitsHere(part) && part.lot && keyOf(part.balance.itemId, part.balance.itemColourId) === keyOf(row.itemId, row.itemColourId)).map((part) => part.lot!) : []
        return { waits: waits.toFixed(4), waitsIn: oldestFirst(lots), open: sum('written').plus(sum('toBuy')).gt(0) }
      }
      missing.push(...short.map((row) => shown(row, counted.has(row.item.id), linesOf(row.item.id), waitingOf(row))))
    }
    return { orderId: order.id, planned: lists > 0, missing, notCounted: [...notCounted].map(([id, name]) => ({ id, name })), leathers: await leathersOfOrder(client, lines) }
  })
}

interface Waiting {
  readonly waits: string
  readonly waitsIn: { readonly id: string; readonly code: string }[]
  /** Something of it is still to buy, or stands on an order that did not go. */
  readonly open: boolean
}
const keyOf = (itemId: string, itemColourId: string | null): string => `${itemId}|${itemColourId ?? ''}`
const oldestFirst = (lots: readonly NonNullable<Lying['lot']>[]): Waiting['waitsIn'] =>
  [...new Map(lots.map((lot) => [lot.id, lot])).values()].sort((a, b) => (a.receivedAt ?? '').localeCompare(b.receivedAt ?? '') || a.code.localeCompare(b.code)).map(({ id, code }) => ({ id, code }))

/** The day the rest of it is here: what waits for its check came already, so the plan (which does not count it) has no day for the whole. */
const restComesOn = (row: MissingRow, waiting: Waiting): string | null => {
  if (!new Dec(waiting.waits).gt(0)) return row.comesOn
  const days = row.arrivals.map((arrival) => arrival.day)
  return waiting.open || days.length === 0 || days.includes(null) ? null : (days as string[]).sort().at(-1)!
}

const shown = (row: MissingRow, counted: boolean, lines: number[], waiting: Waiting) => ({
  itemId: row.item.id,
  itemColourId: row.colour?.id ?? null,
  name: row.item.name,
  colour: row.colour?.name ?? null,
  uom: row.uom as string,
  needed: row.needed,
  there: new Dec(row.given).plus(row.there).toFixed(4),
  missing: row.missing,
  toOrder: row.toOrder,
  comesOn: restComesOn(row, waiting),
  counted,
  lines,
  waits: waiting.waits,
  waitsIn: waiting.waitsIn,
})
