/**
 * What stands beside the year-end sum: is it right, and what lies at Amazon.
 *
 * The sum (year-end-snapshot.service.ts) adds up the cost layers. They can hold pieces that are gone from the shelf (a receipt
 * that was taken back) and miss pieces that lie there (counted or typed in by hand). Nobody can work that out afterwards,
 * because the job can only read the state of the moment. So the moment is kept, product by product, beside the sum. The sum
 * itself is not touched.
 *
 *   layerCheck   the layers against our own shelves and the transfers under way: pieces and euro, too many and missing
 *   amazonFba    the goods at Amazon: a line of its own, not in the sum. Nexus uses up their layers when they are sent, so they
 *                have no layers any more. `units` is what Amazon can sell now, the only number Nexus keeps as stock there.
 *                Damaged, reserved and inbound pieces stand in `amazonSays`, as Amazon gave them and not added up: the same
 *                piece can stand under several countries
 *
 * One statement reads the products: every number is of the same moment. It only reads: it waits for nobody and nobody for it.
 * The euro of a difference is in the same measure as the sum. What came on top of the price (transport, duty) stands apart.
 */
import { Prisma } from '@prisma/client'
import { logger } from '../utils/logger.js'
import prisma from '../db.js'

/** Does the year-end sum count what came on top of the price (transport, duty, insurance, broker)? */
const SUM_HAS_ON_TOP = false

export interface CheckRow {
  productId: string
  name: string
  sku: string
  deleted: boolean
  /** On our own shelves, and between two of them. */
  shelf: number
  way: number
  amazon: number
  /** Pieces and euro cents the layers still hold: the price, and what came on top. */
  layers: number
  priceCents: number
  onTopCents: number
  /** The cost somebody typed for the product, and what the newest layer cost; null = not known. */
  typedCents: number | null
  newestCents: number | null
}

interface Line { products: number; units: number; valueEurCents: number }
export interface LayerCheck {
  savedAt: string
  /** The layers at this moment, in the measure of the sum. It differs from the sum only when something moved in between. */
  layers: { units: number; valueEurCents: number }
  onTopEurCents: number
  /** In the layers, not on a shelf. */
  tooMany: Line
  /** On a shelf, in no layer. `withoutCost`: pieces nobody knows a cost of; they are not in the euro. */
  missing: Line & { withoutCost: { products: number; units: number } }
  products: Array<Omit<CheckRow, 'amazon' | 'productId' | 'name'>>
}
export interface AmazonGoods {
  savedAt: string
  units: number
  valueEurCents: number
  withoutCost: { products: number; units: number }
  products: Array<{ sku: string; units: number; unitCents: number | null }>
  amazonSays: AmazonRow[]
}
/** One of Amazon's own numbers for a seller SKU: where, in which condition, and when Nexus read it. */
export interface AmazonRow { sku: string; marketplaceId: string; centre: string; condition: string; units: number; readAt: string }

/** Every product with a piece somewhere or a layer that is still open; `productId`: this one only. */
export async function readYearEndCheck(db: Prisma.TransactionClient | typeof prisma = prisma, productId?: string): Promise<CheckRow[]> {
  const only = productId ? Prisma.sql`AND p.id = ${productId}` : Prisma.empty
  return db.$queryRaw<CheckRow[]>`
    WITH hand AS (
      SELECT l."productId",
             COALESCE(SUM(l.quantity) FILTER (WHERE s.type = 'WAREHOUSE'), 0) AS shelf,
             COALESCE(SUM(l.quantity) FILTER (WHERE s.type = 'AMAZON_FBA'), 0) AS amazon
      FROM "StockLevel" l JOIN "StockLocation" s ON s.id = l."locationId"
      GROUP BY 1),
    way AS (
      SELECT t."productId", SUM(GREATEST(t."quantityShipped" - t."quantityReceived" - t."quantityLost", 0)) AS units
      FROM "StockTransferLine" t JOIN "StockTransfer" h ON h.id = t."transferId"
      WHERE h.status IN ('IN_TRANSIT', 'PARTLY_RECEIVED')
      GROUP BY 1),
    layer AS (
      SELECT "productId", SUM("unitsRemaining") AS units,
             SUM(ROUND("unitCost" * "unitsRemaining" * 100)) AS price,
             SUM("unitsRemaining" * (COALESCE("freightCents", 0) + COALESCE("dutyCents", 0) + COALESCE("insuranceCents", 0) + COALESCE("brokerCents", 0))) AS on_top
      FROM "StockCostLayer" WHERE "unitsRemaining" > 0
      GROUP BY 1),
    newest AS (
      SELECT DISTINCT ON ("productId") "productId", ROUND("unitCost" * 100) AS cents
      FROM "StockCostLayer" WHERE "unitCost" > 0
      ORDER BY "productId", "receivedAt" DESC, id DESC)
    SELECT p.id AS "productId", p.name, p.sku, (p."deletedAt" IS NOT NULL) AS deleted,
           COALESCE(h.shelf, 0)::int AS shelf, COALESCE(w.units, 0)::int AS way, COALESCE(h.amazon, 0)::int AS amazon,
           COALESCE(y.units, 0)::int AS layers, COALESCE(y.price, 0)::float8 AS "priceCents", COALESCE(y.on_top, 0)::float8 AS "onTopCents",
           NULLIF(ROUND(p."costPrice" * 100), 0)::float8 AS "typedCents", n.cents::float8 AS "newestCents"
    FROM "Product" p
    LEFT JOIN hand h ON h."productId" = p.id
    LEFT JOIN way w ON w."productId" = p.id
    LEFT JOIN layer y ON y."productId" = p.id
    LEFT JOIN newest n ON n."productId" = p.id
    WHERE (COALESCE(h.shelf, 0) <> 0 OR COALESCE(h.amazon, 0) <> 0 OR COALESCE(w.units, 0) <> 0 OR COALESCE(y.units, 0) <> 0) ${only}
    ORDER BY p.sku`
}

/** The two notes without their long lists: what the page shows. An older snapshot has none. */
export interface YearEndSummary {
  layerCheck: Omit<LayerCheck, 'products'> | null
  amazonFba: (Omit<AmazonGoods, 'products' | 'amazonSays'> & { otherConditions: Array<{ condition: string; units: number }> }) | null
}
export function yearEndSummary(notes: { layerCheck: LayerCheck | null; amazonFba: AmazonGoods | null }): YearEndSummary {
  const { layerCheck, amazonFba } = notes
  const others = new Map<string, number>()
  for (const r of amazonFba?.amazonSays ?? []) if (r.condition !== 'SELLABLE') others.set(r.condition, (others.get(r.condition) ?? 0) + r.units)
  return {
    layerCheck: layerCheck && { savedAt: layerCheck.savedAt, layers: layerCheck.layers, onTopEurCents: layerCheck.onTopEurCents, tooMany: layerCheck.tooMany, missing: layerCheck.missing },
    amazonFba: amazonFba && {
      savedAt: amazonFba.savedAt, units: amazonFba.units, valueEurCents: amazonFba.valueEurCents, withoutCost: amazonFba.withoutCost,
      otherConditions: [...others].map(([condition, units]) => ({ condition, units })),
    },
  }
}

/** The same for this moment, for the year that is not saved yet. */
export async function yearEndSummaryNow(): Promise<YearEndSummary> {
  return yearEndSummary(yearEndNotes(await readYearEndCheck(), await readAmazonRows(), new Date().toISOString()))
}

export async function readAmazonRows(): Promise<AmazonRow[]> {
  const rows = await prisma.fbaInventoryDetail.findMany({
    where: { quantity: { not: 0 } }, orderBy: [{ sku: 'asc' }, { marketplaceId: 'asc' }, { fulfillmentCenterId: 'asc' }, { condition: 'asc' }],
    select: { sku: true, marketplaceId: true, fulfillmentCenterId: true, condition: true, quantity: true, lastSyncedAt: true },
  })
  return rows.map((r) => ({ sku: r.sku, marketplaceId: r.marketplaceId, centre: r.fulfillmentCenterId, condition: r.condition, units: r.quantity, readAt: r.lastSyncedAt.toISOString() }))
}

const sumCents = (r: CheckRow) => r.priceCents + (SUM_HAS_ON_TOP ? r.onTopCents : 0)
/** What one piece costs: the average of its open layers, else the typed cost, else what the newest one cost; null = nobody knows. */
const pieceCents = (r: CheckRow): number | null => (r.layers > 0 ? sumCents(r) / r.layers : r.typedCents ?? r.newestCents)

/** Pure. The two notes beside the sum, from the rows of one moment. */
export function yearEndNotes(rows: readonly CheckRow[], amazonSays: AmazonRow[], savedAt: string): { layerCheck: LayerCheck; amazonFba: AmazonGoods } {
  const layerCheck: LayerCheck = {
    savedAt, layers: { units: 0, valueEurCents: 0 }, onTopEurCents: 0,
    tooMany: { products: 0, units: 0, valueEurCents: 0 },
    missing: { products: 0, units: 0, valueEurCents: 0, withoutCost: { products: 0, units: 0 } },
    products: [],
  }
  const amazonFba: AmazonGoods = { savedAt, units: 0, valueEurCents: 0, withoutCost: { products: 0, units: 0 }, products: [], amazonSays }
  for (const r of rows) {
    const piece = pieceCents(r)
    if (r.shelf !== 0 || r.way !== 0 || r.layers !== 0) {
      const { amazon: _amazon, productId: _id, name: _name, ...own } = r
      layerCheck.products.push(own)
      layerCheck.layers.units += r.layers
      layerCheck.layers.valueEurCents += sumCents(r)
      layerCheck.onTopEurCents += r.onTopCents
      const apart = r.layers - r.shelf - r.way
      if (apart !== 0) {
        const line = apart > 0 ? layerCheck.tooMany : layerCheck.missing
        const units = Math.abs(apart)
        line.products += 1
        line.units += units
        if (piece !== null) line.valueEurCents += Math.round(units * piece)
        else { layerCheck.missing.withoutCost.products += 1; layerCheck.missing.withoutCost.units += units }
      }
    }
    if (r.amazon !== 0) {
      amazonFba.products.push({ sku: r.sku, units: r.amazon, unitCents: piece === null ? null : Math.round(piece) })
      amazonFba.units += r.amazon
      if (piece !== null) amazonFba.valueEurCents += Math.round(r.amazon * piece)
      else { amazonFba.withoutCost.products += 1; amazonFba.withoutCost.units += r.amazon }
    }
  }
  return { layerCheck, amazonFba }
}

/**
 * Writes both notes beside the sum of `year` that was just saved. Never throws: the sum stands without them. When it fails, the
 * notes of an earlier save are taken away, because they would belong to another sum.
 */
export async function saveYearEndNotes(year: number): Promise<boolean> {
  try {
    const { layerCheck, amazonFba } = yearEndNotes(await readYearEndCheck(), await readAmazonRows(), new Date().toISOString())
    await prisma.$executeRaw`UPDATE "YearEndSnapshot" SET "layerCheck" = ${JSON.stringify(layerCheck)}::jsonb, "amazonFba" = ${JSON.stringify(amazonFba)}::jsonb WHERE "year" = ${year}`
    logger.info('year-end: the check beside the sum is saved', {
      year, tooMany: layerCheck.tooMany.units, missing: layerCheck.missing.units, amazon: amazonFba.units, products: layerCheck.products.length,
    })
    return true
  } catch (err) {
    logger.error('year-end: the sum is saved, but not the check beside it (layers against shelves, goods at Amazon)', { year, error: err instanceof Error ? err.message : String(err) })
    try {
      await prisma.$executeRaw`UPDATE "YearEndSnapshot" SET "layerCheck" = NULL, "amazonFba" = NULL WHERE "year" = ${year}`
    } catch { /* the columns are not there, or the database is away: the line above says it */ }
    return false
  }
}
