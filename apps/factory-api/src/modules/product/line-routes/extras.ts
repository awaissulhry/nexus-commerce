import type { FactoryClient } from '@nexus/factory-db'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { mainPictureThumbnails } from '../images/main-picture'
import type { PresignFile } from '../images/small-pictures'
// owr-s5-f2 (FLOOR finish audit row 6): the floor's route change of each basket — its route now, why, who (behind the PERFORMANCE gate).
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { workerGateFor } from '../../people/privacy/worker-gate'
import { basketNameOfCode } from '../../production/baskets/name'
import { departmentLooks, operationsOf, readEdits, stepDepartmentsOf } from '../../production/baskets/store'
import { workerNames } from '../../production/scans/store'

/**
 * owb-pd-lm11s (LOOK MATCH; prototype prod.js `lineRoutesSec`): what each line of "Route of each line" shows beside its route —
 *
 *   picture        the line's product main picture (modules/product/images/main-picture.ts: the style's one main picture,
 *                  AVAILABLE, a browser type), its file only with files.read over the file's company (the office reads' rule,
 *                  mainPictureThumbnails), and only for a style of the order's own customer's label or of our own collection
 *                  (Style.brandPartyId null or the order's party: an order holds no other, sales line checks; held here too, so
 *                  no customer's picture reaches another customer's order). The caller presigns its SMALL preview after the
 *                  read (small-pictures smallAddresses: one presign per distinct file), never the original.
 *   floorChanged   a BasketRouteEdit (S5's table, read only) of a basket made for the line: basket (Bundle) → its cell
 *                  (WorkOrderSize.salesOrderLineId) → the line.
 *   floorChanges   owr-s5-f2 (FLOOR finish audit row 6; P fsteps.js:196-197 floorStepsNote, prod.js:284): what the floor changed, per
 *                  line — each changed basket's NAME and its route NOW (the floor's own read: production/baskets basketRoute over its
 *                  operations with every route edit, a skipped step left out; each step its department's short name), the newest
 *                  edit's reason, and who made it: a team leader's name only where the site's PERFORMANCE gate is open
 *                  (people/privacy/worker-gate: else `byHidden`, no name).
 *
 * Reads only, with the request's client, after the order was found (the brand wall: sales/orders/access assertSees). Office only.
 */

export interface LineExtras {
  /** The main picture's file of each style, as the presign needs it. */
  readonly pictures: ReadonlyMap<string, PresignFile>
  /** The lines a basket of which the floor changed the route of. */
  readonly floorChanged: ReadonlySet<string>
  /** owr-s5-f2: per line, the floor's route change (see the head). */
  readonly floorChanges: ReadonlyMap<string, FloorChange>
}

/** owr-s5-f2: "Changed on the floor: B-0405 Pattern → Cutting → … · why: work again · Tilde" (P fsteps.js:197). */
export interface FloorChange {
  // plain lists, as the route contract (line-route-contracts.ts lineRouteView.floorChange) types them
  readonly baskets: { name: string; steps: string[] }[]
  readonly why: 'NOT_NEEDED' | 'REDO' | 'CUSTOMER' | 'OTHER'
  readonly by: string | null
  readonly byHidden: boolean
}

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

export async function lineExtras(client: FactoryClient, actor: Actor, order: { readonly partyId: string }, lines: readonly { readonly lineId: string; readonly styleId: string }[]): Promise<LineExtras> {
  const pictures = new Map<string, PresignFile>()
  const styleIds = unique(lines.map((line) => line.styleId))
  const shown = styleIds.length === 0 ? [] : await client.style.findMany({ where: { id: { in: styleIds }, OR: [{ brandPartyId: null }, { brandPartyId: order.partyId }] }, select: { id: true } })
  const thumbnails = await mainPictureThumbnails(client, actor, shown.map((style) => style.id))
  const fileIds = unique([...thumbnails.values()].map((thumbnail) => thumbnail.fileId))
  const files = fileIds.length === 0 ? [] : await client.storedFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true } })
  const fileOf = new Map(files.map((file) => [file.id, file]))
  for (const [styleId, thumbnail] of thumbnails) {
    const file = fileOf.get(thumbnail.fileId)
    if (file) pictures.set(styleId, file)
  }

  const lineIds = unique(lines.map((line) => line.lineId))
  const cells = lineIds.length === 0 ? [] : await client.workOrderSize.findMany({ where: { salesOrderLineId: { in: lineIds } }, select: { id: true, salesOrderLineId: true } })
  const baskets = cells.length === 0 ? [] : await client.bundle.findMany({ where: { workOrderSizeId: { in: cells.map((cell) => cell.id) } }, select: { id: true, workOrderSizeId: true, code: true, workOrderId: true } })
  const edited = baskets.length === 0 ? [] : await client.basketRouteEdit.findMany({ where: { bundleId: { in: baskets.map((basket) => basket.id) } }, select: { bundleId: true }, distinct: ['bundleId'] })
  const lineOfCell = new Map(cells.map((cell) => [cell.id, cell.salesOrderLineId]))
  const cellOfBasket = new Map(baskets.map((basket) => [basket.id, basket.workOrderSizeId]))
  const floorChanged = new Set<string>()
  for (const { bundleId } of edited) {
    const lineId = lineOfCell.get(cellOfBasket.get(bundleId) ?? '')
    if (lineId) floorChanged.add(lineId)
  }
  const floorChanges = await floorChangesOf(client, baskets.filter((basket) => edited.some((row) => row.bundleId === basket.id)), lineOfCell)
  return { pictures, floorChanged, floorChanges }
}

/** owr-s5-f2: the floor's route changes of these (changed) baskets, by line, in the baskets' name order. */
async function floorChangesOf(client: FactoryClient, baskets: readonly { readonly id: string; readonly code: string; readonly workOrderId: string; readonly workOrderSizeId: string }[], lineOfCell: ReadonlyMap<string, string | null>): Promise<Map<string, FloorChange>> {
  const out = new Map<string, FloorChange>()
  if (baskets.length === 0) return out
  const bundleIds = baskets.map((basket) => basket.id)
  const workOrderIds = unique(baskets.map((basket) => basket.workOrderId))
  const newest = new Map<string, { readonly reason: FloorChange['why']; readonly workerId: string | null; readonly siteId: string }>()
  for (const row of await client.basketRouteEdit.findMany({ where: { bundleId: { in: bundleIds } }, select: { bundleId: true, reason: true, workerId: true, siteId: true }, orderBy: [{ serverTime: 'desc' }, { id: 'desc' }] }))
    if (!newest.has(row.bundleId)) newest.set(row.bundleId, row)
  const operations = await operationsOf(client, workOrderIds)
  const stepDepartment = await stepDepartmentsOf(client, workOrderIds, [...operations.values()].flat(), await departmentLooks(client))
  const edits = await readEdits(client, bundleIds)
  const open = new Map<string, boolean>()
  for (const siteId of unique([...newest.values()].map((row) => row.siteId))) open.set(siteId, (await workerGateFor(client, siteId)).open)
  const shown = [...newest.values()].flatMap((row) => (row.workerId && open.get(row.siteId) ? [row.workerId] : []))
  const names = shown.length === 0 ? new Map<string, string>() : await workerNames(client, shown)
  for (const basket of [...baskets].sort((a, b) => a.code.localeCompare(b.code))) {
    const lineId = lineOfCell.get(basket.workOrderSizeId)
    const last = newest.get(basket.id)
    if (!lineId || !last) continue
    const steps = basketRoute(operations.get(basket.workOrderId) ?? [], edits.get(basket.id) ?? [])
      .filter((step) => !step.skipped)
      .map((step) => stepDepartment.get(step.id)?.shortName ?? step.name)
    const entry = { name: basketNameOfCode(basket.code), steps }
    const now = out.get(lineId)
    if (now) out.set(lineId, { ...now, baskets: [...now.baskets, entry] })
    else {
      const gateOpen = open.get(last.siteId) === true
      out.set(lineId, { baskets: [entry], why: last.reason, by: gateOpen && last.workerId ? (names.get(last.workerId) ?? null) : null, byHidden: !gateOpen && last.workerId !== null })
    }
  }
  return out
}
