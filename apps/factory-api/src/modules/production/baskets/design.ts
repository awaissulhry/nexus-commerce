import { NotFoundError, saidAlways } from '@nexus/factory-domain/core/errors'
import { basketMaterialOf } from '@nexus/factory-domain/production/baskets/label'
import type { Prisma } from '@nexus/factory-db'
import type { CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { smallAddresses } from '../../product/images/small-pictures'
import { floorOf, systemView } from '../scans/access'
import type { Reader } from '../scans/store'
import { bundleCard } from '../scans/views'
import type { BasketDesign } from './contract'
import { centimetresOf, designFileOk, designImageOf, type DesignImageRow } from './design-sheet'
import { assertNeedsToKnow } from './need-to-know'
import { basketPicturesOf, pictureViews } from './pictures'
import { toMeasureOf } from './to-measure'
import { codeOf, readingRight } from './read'
import { asUnknownBasket, basketWordsFor, NOT_A_BASKET_WORDS } from './store'

/**
 * GET /production/baskets/:bundleId/design (owr-s5-20 step 7; look/S5.md W-82 (3) c; prototype P/fplus.js:117 "See the design" and
 * P/floor.js:62 "Design page" → P/office.js:172 the floor's window, P/ui.js:297 designSheetHTML): the basket's DESIGN SHEET for the phone
 * — Front · Back pictures, Measurements (cm), Details (Product · Material · Size · Pieces) — and nothing else the sheet does not hold.
 *
 *   who      the floor with production.scan at its device's site — the basket read's own right (./read readingRight); the card
 *            (scans/views bundleCard) is CALLED with it: an unknown basket, another site's or another customer's answers not found (404),
 *            in the basket's words, by its id, its card code or its name (./read codeOf) — the brand wall, as readBasket
 *   need     a restricted order (SalesOrder.floorRestricted, "need to know") shows its design only to the team leader (floor.lead) and
 *            to the person given the basket by name (a DispatchAssignment): anyone else is refused (403) before anything is read
 *   what     read as the floor (its own site's rows; the floor role reads the style, its pictures' rows, the revision's measurement spec,
 *            its values and points of measure: packages/factory-db ownership sizes-depth.json, styles-depth.json):
 *              product       the work order's style's name; `label` what the basket is (the product and the part it carries)
 *              design        what this basket is made from: the design of its own line, else the order's picture, else the product's
 *                            (./pictures.ts), shared with the floor of the site; a PDF whole, its pages counted by the phone
 *              front, back   the style's picture marked FRONT / BACK (StyleImage.view, owr-b-1) of the work order's revision or the
 *                            style's, of the cell's colourway or none — never another colourway's or revision's; the colourway's own
 *                            first, then the revision's, the main one, its place (./design-sheet designImageOf). Its file WITHOUT the
 *                            floor's FLOOR mark — owr-s5-21, the Owner's "1" (LF2/OWNER-YES.md, addendum 2026-11-30 22:30: "the floor
 *                            may read these 2 pictures without the mark … Only its own colour version. Only for a worker who may open
 *                            that basket. Never a file with a price. Never another company's picture"): of the floor's tenant, of no
 *                            company or of the work order's company, AVAILABLE and the CURRENT version (never superseded), never
 *                            priced, never body data or a voice (designFileWhere here, designFileOk the last word) — as
 *                            instructions/media serves an OFFICE file of the site's company to the floor. Nothing is stamped, no
 *                            route or list of files is added: these two pictures reach the floor only through this read, after the
 *                            card and need-to-know checks above. Every OTHER floor file keeps the FLOOR mark (the order's picture:
 *                            read.ts pictureOf, sales/orders/floor-picture). The file row and its small address are read through the
 *                            tenant's system view (the presign needs the store's columns; read.ts pictureOf does the same)
 *              measurements  the APPROVED measurement spec of the work order's style revision for the cell's size, point by point in
 *                            the spec's order, in centimetres (a point in MM ÷ 10); none approved: an empty list (the sheet says so)
 *              details       the product, the cell's material (its colourway's name: basketMaterialOf, as the basket page says it), the
 *                            size, the ORDER LINE's pieces (owr-s5-20 step 16, P `it.qty`: read with the restriction through the system view)
 *   walls    no price, no cost, no customer (the sheet names none — not even the code), no person; nothing is written
 */

/** The words of a refused restricted basket (need to know). */
export const DESIGN_NEED_TO_KNOW_WORDS = saidAlways('This order is need to know: ask your team leader for its design.', 'Quest’ordine è solo per le persone indicate: chiedi il disegno al tuo capo squadra.')

/**
 * owr-s5-21 — the files of the style's FRONT / BACK pictures the sheet may show, by the Owner's "1" (see the file's head): of the floor's
 * tenant, of no company or of the work order's company, AVAILABLE, the current version, never priced — no FLOOR mark asked, for these
 * two pictures of this read only (./design-sheet designFileOk is the same rule and the last word).
 */
const designFileWhere = (fileIds: readonly string[], workOrder: { readonly tenantId: string; readonly companyId: string }): Prisma.StoredFileWhereInput => ({
  id: { in: [...fileIds] },
  tenantId: workOrder.tenantId,
  OR: [{ companyId: null }, { companyId: workOrder.companyId }],
  status: 'AVAILABLE',
  supersededAt: null,
  priced: false,
})

const asWords = (value: Prisma.JsonValue | null): Record<string, string> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).flatMap(([key, word]) => (typeof word === 'string' ? [[key, word]] : []))) : {}

/** The measurements of one size: the revision's APPROVED spec, its points in the spec's order (a draft spec is never shown). */
async function sizeMeasurements(db: Reader, revisionId: string, size: string): Promise<BasketDesign['measurements']> {
  const spec = await db.measurementSpec.findFirst({ where: { revisionId, status: 'APPROVED' }, select: { id: true } })
  if (!spec) return []
  const values = await db.measurementSpecValue.findMany({ where: { specId: spec.id, size }, select: { pointOfMeasureId: true, seq: true, nominal: true }, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
  const ids = [...new Set(values.map((value) => value.pointOfMeasureId))]
  const points = new Map((ids.length === 0 ? [] : await db.pointOfMeasure.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true, nameI18n: true, uom: true } })).map((row) => [row.id, row]))
  return values.flatMap((value) => {
    const point = points.get(value.pointOfMeasureId)
    return point ? [{ code: point.code, name: point.name, nameI18n: asWords(point.nameI18n), cm: centimetresOf(value.nominal.toString(), point.uom) }] : []
  })
}

/**
 * The basket's order line as the sheet needs it (read through the system view: the floor role reads no order): whether its order is
 * restricted on the floor, and — owr-s5-20 step 16 (P/ui.js:297 designSheetHTML Details · Pieces `it.qty`) — the line's quantity, a
 * number only (no price); null with no order line.
 */
async function orderLineOf(db: Reader, workOrderSizeId: string): Promise<{ readonly restricted: boolean; readonly pieces: number | null }> {
  const cell = await db.workOrderSize.findUnique({ where: { id: workOrderSizeId }, select: { salesOrderLineId: true } })
  const line = cell?.salesOrderLineId ? await db.salesOrderLine.findUnique({ where: { id: cell.salesOrderLineId }, select: { orderId: true, quantity: true } }) : null
  const order = line ? await db.salesOrder.findUnique({ where: { id: line.orderId }, select: { floorRestricted: true } }) : null
  return { restricted: order?.floorRestricted ?? false, pieces: line?.quantity ?? null }
}

/** A basket of a restricted order shows its design, sizes and materials to the team leader and to who was given it by name today. */
export async function assertDesignOpen(caller: CommandCaller, floor: FloorContext, basket: { readonly bundleId: string; readonly workOrderId: string }, words: string = DESIGN_NEED_TO_KNOW_WORDS, alsoAt?: Parameters<typeof assertNeedsToKnow>[4]): Promise<void> {
  const restricted = await systemView(caller).withClient(async (db: Reader) => {
    const bundle = await db.bundle.findUnique({ where: { id: basket.bundleId }, select: { workOrderSizeId: true } })
    return bundle !== null && (await orderLineOf(db, bundle.workOrderSizeId)).restricted
  })
  if (restricted) await assertNeedsToKnow(caller, floor, basket, words, alsoAt)
}

/** GET /production/baskets/:bundleId/design (see the file's head). */
export async function readBasketDesign(caller: CommandCaller, bundleIdOrCode: string): Promise<BasketDesign> {
  const floor = floorOf(caller)
  const right = readingRight(floor)
  // The card answers another site's or customer's basket as not found: in the basket's words, as an unknown one (the brand wall).
  const card = await asUnknownBasket(NOT_A_BASKET_WORDS, async () => bundleCard(caller, { code: await codeOf(caller, bundleIdOrCode, floor.siteId) }, right))
  const bundleId = card.bundle.id
  const workOrderId = card.workOrder.id

  // Need to know, before anything of the design is read: the team leader, or the person given this basket by name.
  const line = await systemView(caller).withClient((db: Reader) => orderLineOf(db, card.bundle.workOrderSizeId))
  const toMeasure = (await systemView(caller).withClient((db: Reader) => toMeasureOf(db, [card.bundle.workOrderSizeId]))).get(card.bundle.workOrderSizeId) ?? null
  if (line.restricted) await assertNeedsToKnow(caller, floor, { bundleId, workOrderId }, DESIGN_NEED_TO_KNOW_WORDS)

  const facts = await caller.withClient(async (db: Reader) => {
    const header = await db.workOrder.findUnique({ where: { id: workOrderId }, select: { styleId: true, styleRevisionId: true, companyId: true } })
    const cell = await db.workOrderSize.findUnique({ where: { id: card.bundle.workOrderSizeId }, select: { colourwayId: true, size: true } })
    if (!header || !cell) throw new NotFoundError(NOT_A_BASKET_WORDS)
    const style = await db.style.findUnique({ where: { id: header.styleId }, select: { name: true } })
    const label = (await basketWordsFor(db, [{ id: bundleId, workOrderId, quantity: card.bundle.quantity, part: card.bundle.part }])).get(bundleId)?.label ?? null
    // owr-s5-21: only the style's FRONT / BACK of the work order's revision (or none) and of the cell's colourway (or none) are read at all;
    // designImageOf keeps the same filter and chooses.
    const images: DesignImageRow[] = await db.styleImage.findMany({
      where: { styleId: header.styleId, view: { in: ['FRONT', 'BACK'] }, AND: [{ OR: [{ revisionId: null }, { revisionId: header.styleRevisionId }] }, { OR: [{ colourwayId: null }, { colourwayId: cell.colourwayId }] }] },
      select: { fileId: true, view: true, revisionId: true, colourwayId: true, isMain: true, seq: true, createdAt: true },
    })
    // Made to measure: the table of the size its pattern starts from is not this garment's, and would be cut from.
    const measurements = header.styleRevisionId && toMeasure === null ? await sizeMeasurements(db, header.styleRevisionId, cell.size) : []
    return { header, cell, style, label, images, measurements }
  })

  // The pictures (owr-s5-21, the Owner's "1"): the style's own FRONT / BACK files by designFileWhere + designFileOk — no FLOOR mark asked —
  // their small address through the system view (read.ts pictureOf).
  const system = systemView(caller)
  const workOrder = { tenantId: floor.tenantId, companyId: facts.header.companyId }
  const fileIds = [...new Set(facts.images.map((image) => image.fileId))]
  const files =
    fileIds.length === 0
      ? []
      : await system.withClient((db: Reader) =>
          db.storedFile.findMany({
            where: designFileWhere(fileIds, workOrder),
            select: { id: true, tenantId: true, companyId: true, status: true, supersededAt: true, priced: true, kind: true, category: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true },
          }),
        )
  const shown = new Map(files.filter((file) => designFileOk(file, workOrder)).map((file) => [file.id, file]))
  const at = { revisionId: facts.header.styleRevisionId, colourwayId: facts.cell.colourwayId }
  const frontId = designImageOf(facts.images, 'FRONT', at, new Set(shown.keys()))
  const backId = designImageOf(facts.images, 'BACK', at, new Set(shown.keys()))
  const chosen = [frontId, backId].flatMap((id) => (id && shown.has(id) ? [shown.get(id)!] : []))
  const addresses = chosen.length === 0 ? new Map<string, { url: string; expiresAt: string }>() : await smallAddresses(system, chosen)
  const pictureOf = (fileId: string | null): BasketDesign['front'] => {
    const address = fileId ? addresses.get(fileId) : undefined
    return fileId && address ? { fileId, src: address.url, expiresAt: address.expiresAt } : null
  }

  // The design to make it from: the picture every screen shows of this basket (./pictures.ts), whole.
  const cellId = card.bundle.workOrderSizeId
  const shownDesign = (await pictureViews(system, await system.withClient((db: Reader) => basketPicturesOf(db, [cellId], 'floor')), { whole: true })).get(cellId) ?? null

  const product = facts.style?.name ?? (card.workOrder.style.name || null)
  return {
    bundleId,
    code: card.bundle.code,
    product,
    label: facts.label,
    design: shownDesign,
    front: pictureOf(frontId),
    back: pictureOf(backId),
    toMeasure,
    measurements: facts.measurements,
    details: { product, material: basketMaterialOf(card.bundle.colourwayName), size: card.bundle.size || facts.cell.size || null, pieces: line.pieces },
  }
}
