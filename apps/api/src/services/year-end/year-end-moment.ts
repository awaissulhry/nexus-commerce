/**
 * Everything the accountant needs of the last moment of a year, read in ONE view of the database (REPEATABLE READ): what each
 * product costs, the pieces per place, the open cost layers, the goods between our own warehouses and on the way to Amazon, the
 * goods at Amazon, and the check of the layers against the shelves. A sale that is booked while Nexus reads is in none of them.
 *
 * It only reads. year-end-snapshot.service.ts keeps it beside the sum (`YearEndSnapshot.files`), year-end-files.ts makes the
 * download of it, any day later. What is not known is null here and an empty field in a file, never 0.
 *
 * Kept late (the server was off at midnight)? The pieces per place are counted back to the end of the year from the movements
 * (`since`), as Stock › Valuation › "As of a date" does. The cost layers cannot be counted back: `movedSince` says how many
 * movements were booked in between, and 0 means that nothing changed.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { presentCostCents } from '../numbers/products.js'
import { brandOf, PARENT_WORDS_SELECT, VARIANT_WORDS_SELECT, variantWords } from '../stock/variant-words.js'
import { pieceCents, readAmazonRows, readYearEndCheck, yearEndNotes, type AmazonGoods, type LayerCheck } from '../year-end-check.js'
import type { AmazonOwn } from './amazon-own-rows.js'
import { computeYearEndValuation, type YearEndValuation } from './year-end-sum.js'

type Tx = Prisma.TransactionClient

/** Shipments whose pieces left us and are not all counted in by Amazon. */
const ON_THE_WAY = ['SHIPPED', 'IN_TRANSIT', 'RECEIVING'] as const

export interface KeptPlace { code: string; name: string; type: 'WAREHOUSE' | 'AMAZON_FBA' }
export interface KeptProduct {
  sku: string
  name: string
  variant: string | null
  brand: string | null
  deleted: boolean
  parent: boolean
  /** The one cost Nexus keeps for a product: typed by a person, else the average of the goods received, else what the last delivery cost. null = nobody knows it. */
  costCents: number | null
  costFrom: 'TYPED' | 'AVERAGE' | 'NEWEST' | null
  /** What one piece is worth in the lists of goods at Amazon and on the way: the average of its open layers, else the cost above. */
  pieceCents: number | null
}
/** `units`: at the moment it was kept; `since`: booked after the end of the year; `explained`: the movements of all time add up to the number. */
export interface KeptPieces { sku: string; place: string; units: number; since: number; explained: boolean }
export interface KeptLayer {
  sku: string
  place: string | null
  receivedAt: string
  units: number
  /** The price of one piece in euro, with four decimals as it is kept. */
  unitEur: number
  /** Transport, customs, insurance and broker of one piece: not in the value. */
  onTopCents: number
  currency: string
  rate: number | null
  /** 0.22 = 22 %; null = not noted. */
  vatRate: number | null
  vatExcluded: boolean
  unsure: string | null
}
export interface KeptMoving { number: string; from: string; to: string; sku: string; units: number; shippedAt: string | null }
export interface KeptToAmazon { shipment: string; status: string; centre: string; sku: string; sent: number; received: number; units: number; shippedAt: string | null }

export interface YearEndFiles {
  v: 1
  /** By the clock of the database. */
  keptAt: string
  /** The first moment after the year, where the business is. */
  yearEnds: string
  timeZone: string
  /** Movements of our own stock booked between the end of the year and `keptAt`; null = the year was not over. */
  movedSince: number | null
  business: string
  places: KeptPlace[]
  products: KeptProduct[]
  pieces: KeptPieces[]
  layers: KeptLayer[]
  moving: KeptMoving[]
  toAmazon: KeptToAmazon[]
  /** When Nexus last read the FBA stock at Amazon before this moment; null = never, or nobody kept it. */
  amazonReadAt: string | null
  /** Amazon's own numbers, asked some minutes later (amazon-own.ts); absent = not asked yet, or nobody answered. */
  amazonOwn?: AmazonOwn | null
}

export interface YearEndMoment { valuation: YearEndValuation; layerCheck: LayerCheck; amazonFba: AmazonGoods; files: YearEndFiles }
export interface YearEdge { yearEnds: Date; timeZone: string }

const at = (d: Date | null | undefined) => d?.toISOString() ?? null
const number = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))
const chunks = <T,>(list: readonly T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

/** `edge`: when the year ends where the business is. */
export function readYearEndMoment(year: number, edge: YearEdge, asOf: Date): Promise<YearEndMoment> {
  return prisma.$transaction((tx) => readAll(tx, year, edge, asOf), { isolationLevel: 'RepeatableRead', maxWait: 10_000, timeout: 60_000 })
}

async function readAll(tx: Tx, year: number, edge: YearEdge, asOf: Date): Promise<YearEndMoment> {
  const [{ now }] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`
  const keptAt = now.toISOString()
  const valuation = await computeYearEndValuation({ year, asOf }, tx)
  const rows = await readYearEndCheck(tx)
  const { layerCheck, amazonFba } = yearEndNotes(rows, await readAmazonRows(tx), keptAt)

  const locations = await tx.stockLocation.findMany({ where: { type: { in: ['WAREHOUSE', 'AMAZON_FBA'] } }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, type: true, warehouseId: true } })
  const code = new Map(locations.map((l) => [l.id, l.code]))
  const own = locations.filter((l) => l.type === 'WAREHOUSE').map((l) => l.id)
  const ids = locations.map((l) => l.id)
  const byWarehouse = new Map(locations.flatMap((l) => (l.warehouseId ? [[l.warehouseId, l.id] as const] : [])))

  // A place, a product and its size: what lies there, all its movements, and those after the end of the year.
  const levels = await tx.stockLevel.findMany({ where: { locationId: { in: ids } }, select: { productId: true, variationId: true, locationId: true, quantity: true } })
  const sums = async (where: Prisma.StockMovementWhereInput) => {
    const now = await tx.stockMovement.groupBy({ by: ['productId', 'variationId', 'locationId'], where: { locationId: { in: ids }, ...where }, _sum: { change: true } })
    // Movements from before 2026 name the warehouse and no place.
    const old = byWarehouse.size === 0 ? [] : await tx.stockMovement.groupBy({ by: ['productId', 'variationId', 'warehouseId'], where: { locationId: null, warehouseId: { in: [...byWarehouse.keys()] }, ...where }, _sum: { change: true } })
    return [...now.map((r) => ({ ...r, locationId: r.locationId! })), ...old.map((r) => ({ ...r, locationId: byWarehouse.get(r.warehouseId!)! }))]
  }
  interface Cell { productId: string; locationId: string; units: number; all: number; since: number }
  const cells = new Map<string, Cell>()
  const cell = (r: { productId: string; variationId: string | null; locationId: string }): Cell => {
    const key = `${r.productId}|${r.variationId ?? ''}|${r.locationId}`
    const found = cells.get(key) ?? { productId: r.productId, locationId: r.locationId, units: 0, all: 0, since: 0 }
    cells.set(key, found)
    return found
  }
  for (const l of levels) cell(l).units += l.quantity
  for (const m of await sums({})) cell(m).all += m._sum.change ?? 0
  for (const m of await sums({ createdAt: { gte: edge.yearEnds } })) cell(m).since += m._sum.change ?? 0
  const movedSince = now < edge.yearEnds ? null : await tx.stockMovement.count({
    where: { createdAt: { gte: edge.yearEnds }, change: { not: 0 }, OR: [{ locationId: { in: own } }, { locationId: null }] },
  })

  const layers = await tx.stockCostLayer.findMany({
    where: { unitsRemaining: { gt: 0 } }, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
    select: {
      productId: true, receivedAt: true, unitsRemaining: true, unitCost: true, freightCents: true, dutyCents: true, insuranceCents: true, brokerCents: true,
      costCurrency: true, exchangeRateOnReceive: true, vatRate: true, unitCostVatExcluded: true, costUnsure: true, location: { select: { code: true } },
    },
  })
  const transfers = await tx.stockTransferLine.findMany({
    where: { transfer: { status: { in: ['IN_TRANSIT', 'PARTLY_RECEIVED'] } } }, orderBy: [{ transferId: 'asc' }, { id: 'asc' }],
    select: { productId: true, quantityShipped: true, quantityReceived: true, quantityLost: true, transfer: { select: { number: true, shippedAt: true, sourceLocation: { select: { code: true } }, destinationLocation: { select: { code: true } } } } },
  })
  const sent = await tx.fBAShipmentItem.findMany({
    where: { shipment: { status: { in: [...ON_THE_WAY] } } }, orderBy: [{ shipmentId: 'asc' }, { id: 'asc' }],
    select: { productId: true, quantitySent: true, quantityReceived: true, shipment: { select: { shipmentId: true, status: true, destinationFC: true, shippedAt: true } } },
  })

  const wanted = [...new Set([...levels, ...layers, ...transfers, ...sent].map((r) => r.productId))]
  const products: Array<{ id: string } & KeptProduct> = []
  const checked = new Map(rows.map((r) => [r.productId, r]))
  for (const part of chunks(wanted, 5_000)) {
    const found = await tx.product.findMany({
      where: { id: { in: part } },
      select: { id: true, sku: true, name: true, isParent: true, deletedAt: true, costPrice: true, weightedAvgCostCents: true, ...VARIANT_WORDS_SELECT, parent: { select: PARENT_WORDS_SELECT } },
    })
    for (const p of found) {
      const check = checked.get(p.id), kept = presentCostCents(p), costCents = kept ?? check?.newestCents ?? null
      products.push({
        id: p.id, sku: p.sku, name: p.name, variant: variantWords(p, p.parent), brand: brandOf(p, p.parent), deleted: p.deletedAt !== null, parent: p.isParent,
        costCents, costFrom: costCents === null ? null : kept === null ? 'NEWEST' : Number(p.costPrice ?? 0) > 0 ? 'TYPED' : 'AVERAGE',
        pieceCents: (check ? pieceCents(check) : null) ?? costCents,
      })
    }
  }
  products.sort((a, b) => a.sku.localeCompare(b.sku))
  const skuOf = new Map(products.map((p) => [p.id, p.sku]))
  const sku = (productId: string) => skuOf.get(productId) ?? productId

  const perPlace = new Map<string, KeptPieces>()
  for (const c of cells.values()) {
    const key = `${c.productId}|${c.locationId}`
    const row = perPlace.get(key) ?? { sku: sku(c.productId), place: code.get(c.locationId)!, units: 0, since: 0, explained: true }
    row.units += c.units
    row.since += c.since
    row.explained &&= c.units === c.all
    perPlace.set(key, row)
  }
  const pieces = [...perPlace.values()].filter((r) => r.units !== 0 || r.since !== 0 || !r.explained)
    .sort((a, b) => a.sku.localeCompare(b.sku) || a.place.localeCompare(b.place))

  const [business, amazonRead] = [
    await tx.workspace.findUnique({ where: { id: workspaceIdForQuery() }, select: { name: true } }),
    await tx.cronRun.findFirst({ where: { jobName: 'amazon-inventory-sync', status: 'SUCCESS' }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } }),
  ]
  return {
    valuation, layerCheck, amazonFba,
    files: {
      v: 1, keptAt, yearEnds: edge.yearEnds.toISOString(), timeZone: edge.timeZone, movedSince, business: business?.name ?? '',
      places: locations.map((l) => ({ code: l.code, name: l.name, type: l.type as KeptPlace['type'] })),
      products: products.map(({ id: _id, ...p }) => p),
      pieces,
      layers: layers.map((l) => ({
        sku: sku(l.productId), place: l.location?.code ?? null, receivedAt: l.receivedAt.toISOString(), units: l.unitsRemaining, unitEur: Number(l.unitCost),
        onTopCents: (l.freightCents ?? 0) + (l.dutyCents ?? 0) + (l.insuranceCents ?? 0) + (l.brokerCents ?? 0),
        currency: l.costCurrency, rate: number(l.exchangeRateOnReceive), vatRate: number(l.vatRate), vatExcluded: l.unitCostVatExcluded, unsure: l.costUnsure,
      })),
      moving: transfers.flatMap((t) => {
        const units = t.quantityShipped - t.quantityReceived - t.quantityLost
        return units > 0 ? [{ number: t.transfer.number, from: t.transfer.sourceLocation.code, to: t.transfer.destinationLocation.code, sku: sku(t.productId), units, shippedAt: at(t.transfer.shippedAt) }] : []
      }),
      toAmazon: sent.flatMap((s) => {
        const units = s.quantitySent - s.quantityReceived
        return units > 0 ? [{ shipment: s.shipment.shipmentId, status: s.shipment.status, centre: s.shipment.destinationFC, sku: sku(s.productId), sent: s.quantitySent, received: s.quantityReceived, units, shippedAt: at(s.shipment.shippedAt) }] : []
      }),
      amazonReadAt: at(amazonRead?.startedAt),
    },
  }
}
