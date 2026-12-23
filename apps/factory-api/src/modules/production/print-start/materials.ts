import { PRINT_START_ORDER_STATUSES } from '@nexus/factory-domain/production/print-start/prints'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import type { CommandCaller } from '../../../core/command'
import type { Reader } from '../scans/store'
import { missingFor, type MissingRow } from '../../planning/readiness/missing'
import { SITE_COLUMNS } from '../../planning/store'
import { leathersNotInList } from '../../product/leathers/in-list'
import { leatherStateOf } from '../../product/leathers/leathers'
import { draftGroupsOf, goodsLinesOf, printOrder, workOrdersOf, type PrintLine } from './store'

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
    const lines = await goodsLinesOf(client, order.id)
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

/** The lines whose picked leather their list does not follow (product/leathers/in-list), each leather of a product once. */
async function leathersOfOrder(db: Reader, lines: readonly PrintLine[]) {
  const picks = await db.salesOrderLineOption.findMany({ where: { lineId: { in: lines.map((line) => line.id) } }, select: { lineId: true, valueId: true } })
  if (picks.length === 0) return []
  const valuesOf = (of: readonly PrintLine[]): Set<string> => new Set(picks.filter((pick) => of.some((line) => line.id === pick.lineId)).map((pick) => pick.valueId))
  const inUse = new Map((await db.styleRevision.findMany({ where: { styleId: { in: lines.map((line) => line.styleId) }, status: 'RELEASED' }, select: { id: true, styleId: true } })).map((row) => [row.styleId, row.id]))
  // One product in one version is asked once, however many lines it has.
  const asked = new Map<string, PrintLine[]>()
  for (const line of lines) {
    const revisionId = line.styleRevisionId ?? inUse.get(line.styleId)
    if (revisionId && valuesOf([line]).size > 0) asked.set(revisionId, [...(asked.get(revisionId) ?? []), line])
  }
  const found: { styleId: string; name: string; nameI18n: Record<string, string> | null; cut: string[]; lines: number[] }[] = []
  for (const [revisionId, own] of asked) {
    const state = await leatherStateOf(db, own[0]!.styleId, revisionId)
    for (const leather of await leathersNotInList(db, state, valuesOf(own)))
      found.push({ styleId: own[0]!.styleId, name: leather.name, nameI18n: leather.nameI18n ? { ...leather.nameI18n } : null, cut: [...leather.cut], lines: own.filter((line) => picks.some((pick) => pick.lineId === line.id && pick.valueId === leather.valueId)).map((line) => line.seq) })
  }
  return found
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
