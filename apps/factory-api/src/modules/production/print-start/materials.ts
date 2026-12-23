import { PRINT_START_ORDER_STATUSES } from '@nexus/factory-domain/production/print-start/prints'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import type { CommandCaller } from '../../../core/command'
import { missingFor, type MissingRow } from '../../planning/readiness/missing'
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
      const [answer] = await missingFor(client, site, { orderIds: [order.id] })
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
      missing.push(...short.map((row) => shown(row, counted.has(row.item.id), linesOf(row.item.id))))
    }
    return { orderId: order.id, planned: lists > 0, missing, notCounted: [...notCounted].map(([id, name]) => ({ id, name })), leathers: await leathersOfOrder(client, lines) }
  })
}

const shown = (row: MissingRow, counted: boolean, lines: number[]) => ({
  itemId: row.item.id,
  itemColourId: row.colour?.id ?? null,
  name: row.item.name,
  colour: row.colour?.name ?? null,
  uom: row.uom as string,
  needed: row.needed,
  there: new Dec(row.given).plus(row.there).toFixed(4),
  missing: row.missing,
  toOrder: row.toOrder,
  comesOn: row.comesOn,
  counted,
  lines,
})
