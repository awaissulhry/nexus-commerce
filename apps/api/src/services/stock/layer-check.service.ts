/**
 * "Nexus says / the layers say": the products whose cost layers hold another number of pieces than their shelves, and the way
 * for a person to put them right (Stock › Valuation).
 *
 * They come from before 2026-12-25, when a receipt taken back, a count or a returned piece left the layers alone. Nothing here
 * runs by itself: a person sees old → new for each product, ticks, and presses.
 *
 *   too many    the layers of receipts that were taken back get smaller first, then the oldest open ones
 *   missing     one new layer at the average of what lies here, else the typed cost, else what the newest one cost; with no cost
 *               at all it stands at 0 and says NO_COST
 *
 * The number of pieces on the shelf never changes, so nothing goes to a channel. Each product is one transaction under its
 * stock lock and is refused when it moved since the person looked. It leaves a line in the ledger (0 pieces) and one in the
 * audit log with every layer before and after; Undo puts exactly those back, once, while nobody used them.
 *
 * The euro here is the full cost of a piece (price and what came on top), as margins count it; the year-end sum counts the price.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { layerCents, LAYER_COST, receiveLayerInTx, recomputeWacInTx } from '../cost-layers.service.js'
import { lockProductStock } from '../stock-lock.js'
import { readYearEndCheck, type CheckRow } from '../year-end-check.js'
import { costWithoutReceipt, planTakeBack, type LayerPieces } from './stock-follow.js'

type Tx = Prisma.TransactionClient
/** The entity of the audit row and the reference of the ledger line. */
export const LAYER_MATCH = 'CostLayers'
/** One press; more would run too long for one request. */
export const MATCH_MAX = 200

export interface LayerCheckRow {
  productId: string
  sku: string
  name: string
  deleted: boolean
  /** On our shelves, on the way between two of them, and in the layers. */
  shelf: number
  way: number
  layers: number
  /** layers − shelf − way: above 0 = too many in the layers. */
  difference: number
  layersValueCents: number
  afterValueCents: number
  /** Pieces are missing and nobody knows what one costs: they are valued 0 and marked. */
  withoutCost: boolean
}

interface Layer extends LayerPieces { cents: number }
const LAYER_SELECT = { id: true, productId: true, stockMovementId: true, unitsReceived: true, unitsRemaining: true, ...LAYER_COST } as const

/** The layers that hold pieces or could be a receipt taken back, oldest first, per product. */
async function layersOf(db: Tx | typeof prisma, productIds: readonly string[]): Promise<Map<string, Layer[]>> {
  const rows = await db.stockCostLayer.findMany({
    where: { productId: { in: [...productIds] }, OR: [{ unitsRemaining: { gt: 0 } }, { stockMovementId: { not: null }, unitsReceived: { gt: 0 } }] },
    orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }], select: LAYER_SELECT,
  })
  const by = new Map<string, Layer[]>()
  for (const r of rows) {
    const list = by.get(r.productId) ?? []
    list.push({ id: r.id, stockMovementId: r.stockMovementId, unitsReceived: r.unitsReceived, unitsRemaining: r.unitsRemaining, cents: layerCents(r) })
    by.set(r.productId, list)
  }
  return by
}

const movementsOf = (layers: readonly Layer[]) => layers.map((l) => l.stockMovementId).filter((id): id is string => id !== null)

/** The movements of receipts that were taken back later: by the Undo of Receive (key `undo:<receipt id>`) or of Change history. */
async function takenBack(db: Tx | typeof prisma, movementIds: readonly string[]): Promise<Set<string>> {
  if (movementIds.length === 0) return new Set()
  const rows = await db.$queryRaw<Array<{ id: string }>>`
    SELECT r."stockMovementId" AS id FROM "InboundReceipt" r JOIN "InboundReceipt" u ON u."idempotencyKey" = 'undo:' || r.id
    WHERE r."stockMovementId" = ANY(${[...movementIds]}::text[]) AND u.quantity < 0
    UNION
    SELECT m."referenceId" AS id FROM "StockMovement" m
    WHERE m."referenceType" = 'Undo' AND m.change < 0 AND m."referenceId" = ANY(${[...movementIds]}::text[])`
  return new Set(rows.map((r) => r.id))
}

const valueOf = (layers: readonly Layer[]) => layers.reduce((sum, l) => sum + l.unitsRemaining * l.cents, 0)
const differenceOf = (r: Pick<CheckRow, 'shelf' | 'way' | 'layers'>) => r.layers - r.shelf - r.way

/** The layers with `units` pieces fewer; of the receipts that were taken back, the newest gives first. */
function shrunk(layers: readonly Layer[], units: number, back: ReadonlySet<string>): { changed: LayerPieces[]; valueCents: number } {
  const { changed } = planTakeBack(layers, units, movementsOf(layers).filter((id) => back.has(id)).reverse())
  const left = new Map(changed.map((c) => [c.id, c.unitsRemaining] as const))
  return { changed, valueCents: layers.reduce((sum, l) => sum + (left.get(l.id) ?? l.unitsRemaining) * l.cents, 0) }
}

/** Every product where the two differ, the biggest difference in euro first; and how many products agree. */
export async function readLayerCheck(): Promise<{ rows: LayerCheckRow[]; agreeing: number }> {
  const own = (await readYearEndCheck()).filter((r) => r.shelf !== 0 || r.way !== 0 || r.layers !== 0)
  const apart = own.filter((r) => differenceOf(r) !== 0)
  const layers = await layersOf(prisma, apart.map((r) => r.productId))
  const back = await takenBack(prisma, movementsOf([...layers.values()].flat()))
  const rows = apart.map((r): LayerCheckRow => {
    const mine = layers.get(r.productId) ?? []
    const difference = differenceOf(r)
    const now = valueOf(mine)
    const piece = r.layers > 0 ? Math.round(now / r.layers) : r.typedCents ?? r.newestCents
    return {
      productId: r.productId, sku: r.sku, name: r.name, deleted: r.deleted, shelf: r.shelf, way: r.way, layers: r.layers, difference,
      layersValueCents: now,
      afterValueCents: difference > 0 ? shrunk(mine, difference, back).valueCents : now - difference * (piece ?? 0),
      withoutCost: difference < 0 && piece === null,
    }
  })
  const euro = (r: LayerCheckRow) => Math.abs(r.afterValueCents - r.layersValueCents)
  rows.sort((a, b) => euro(b) - euro(a) || a.sku.localeCompare(b.sku))
  return { rows, agreeing: own.length - apart.length }
}

/** What the person saw when they ticked the product. */
export interface MatchAsk { productId: string; shelf: number; way: number; layers: number }
export type MatchResult =
  | { productId: string; ok: true; repairId: string; sku: string; piecesBefore: number; piecesAfter: number; beforeValueCents: number; afterValueCents: number }
  | { productId: string; ok: false; code: 'MOVED' | 'AGREES' | 'GONE' | 'FAILED'; error: string }

interface Kept { id: string; unitsReceived: number; unitsRemaining: number }
const keptOf = ({ id, unitsReceived, unitsRemaining }: Kept): Kept => ({ id, unitsReceived, unitsRemaining })

interface Place { locationId: string; quantity: number }
/** Where most of its pieces lie: the ledger line and a new layer stand there. */
const placeOf = (tx: Tx, productId: string): Promise<Place | null> => tx.stockLevel.findFirst({
  where: { productId, location: { type: 'WAREHOUSE' } }, orderBy: [{ quantity: 'desc' }, { id: 'asc' }], select: { locationId: true, quantity: true },
})

/** The ledger says that somebody was here. No piece moves, and no euro stands in it: people without the right to costs read the ledger. */
async function ledgerLine(tx: Tx, a: { productId: string; place: Place | null; actor: string | null; referenceId: string; notes: string }) {
  const quantity = a.place?.quantity ?? 0
  await tx.stockMovement.create({
    data: {
      productId: a.productId, variationId: null, warehouseId: null, locationId: a.place?.locationId ?? null, change: 0, balanceAfter: quantity, quantityBefore: quantity,
      reason: 'MANUAL_ADJUSTMENT', referenceType: LAYER_MATCH, referenceId: a.referenceId, notes: a.notes, actor: a.actor,
    },
  })
}

async function matchOne(ask: MatchAsk, actor: string | null): Promise<MatchResult> {
  const { productId } = ask
  return prisma.$transaction(async (tx): Promise<MatchResult> => {
    await lockProductStock(tx, [productId])
    const [row] = await readYearEndCheck(tx, productId)
    if (!row) return { productId, ok: false, code: 'GONE', error: 'This product has no pieces and no cost layers any more.' }
    if (row.shelf !== ask.shelf || row.way !== ask.way || row.layers !== ask.layers) {
      return { productId, ok: false, code: 'MOVED', error: 'Its stock changed since you looked. Nothing was saved.' }
    }
    const difference = differenceOf(row)
    if (difference === 0) return { productId, ok: false, code: 'AGREES', error: 'Its cost layers are right already.' }

    const before = (await layersOf(tx, [productId])).get(productId) ?? []
    const place = await placeOf(tx, productId)
    const { weightedAvgCostCents: averageBefore } = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { weightedAvgCostCents: true } })
    let changed: LayerPieces[] = []
    let made: { id: string; units: number } | null = null
    if (difference > 0) {
      changed = shrunk(before, difference, await takenBack(tx, movementsOf(before))).changed
      for (const l of changed) await tx.stockCostLayer.update({ where: { id: l.id }, data: { unitsReceived: l.unitsReceived, unitsRemaining: l.unitsRemaining } })
    } else {
      const cost = await costWithoutReceipt(tx, productId)
      const { layerId } = await receiveLayerInTx(tx, {
        productId, locationId: place?.locationId, unitsReceived: -difference, unitCostCents: cost.cents, costUnsure: cost.unsure ?? undefined,
        notes: 'Put right by hand: these pieces were in no layer',
      })
      made = { id: layerId, units: -difference }
    }
    const averageAfter = await recomputeWacInTx(tx, productId)
    const beforeValueCents = valueOf(before)
    const afterValueCents = valueOf((await layersOf(tx, [productId])).get(productId) ?? [])
    const piecesAfter = row.shelf + row.way

    const audit = await tx.auditLog.create({
      data: {
        userId: actor, entityType: LAYER_MATCH, entityId: productId, action: 'match',
        before: { pieces: row.layers, valueCents: beforeValueCents, averageCents: averageBefore, layers: changed.map((c) => keptOf(before.find((l) => l.id === c.id)!)) } as unknown as Prisma.InputJsonValue,
        after: { pieces: piecesAfter, valueCents: afterValueCents, averageCents: averageAfter, layers: changed.map(keptOf), made } as unknown as Prisma.InputJsonValue,
        metadata: { sku: row.sku, shelf: row.shelf, way: row.way },
      },
      select: { id: true },
    })
    await ledgerLine(tx, { productId, place, actor, referenceId: audit.id, notes: `Cost layers put right: ${row.layers} → ${piecesAfter} pieces` })
    return { productId, ok: true, repairId: audit.id, sku: row.sku, piecesBefore: row.layers, piecesAfter, beforeValueCents, afterValueCents }
  })
}

/** Each product by itself: one that is refused stops no other, and the answer says what happened to each. */
export async function matchLayers(asks: readonly MatchAsk[], actor: string | null, words: (error: unknown) => string): Promise<MatchResult[]> {
  const out: MatchResult[] = []
  for (const ask of asks) {
    try { out.push(await matchOne(ask, actor)) }
    catch (error) { out.push({ productId: ask.productId, ok: false, code: 'FAILED', error: words(error) }) }
  }
  return out
}

export type UndoMatchResult =
  | { repairId: string; ok: true; productId: string }
  | { repairId: string; ok: false; code: 'NOT_FOUND' | 'DONE' | 'USED' | 'FAILED'; error: string }

async function undoOne(repairId: string, actor: string | null): Promise<UndoMatchResult> {
  const row = await prisma.auditLog.findUnique({ where: { id: repairId } })
  if (!row || row.entityType !== LAYER_MATCH || row.action !== 'match') return { repairId, ok: false, code: 'NOT_FOUND', error: 'This step does not exist.' }
  const productId = row.entityId
  const was = row.before as unknown as { pieces: number; layers: Kept[] }
  const left = row.after as unknown as { pieces: number; layers: Kept[]; made: { id: string; units: number } | null }
  return prisma.$transaction(async (tx): Promise<UndoMatchResult> => {
    await lockProductStock(tx, [productId])
    if (await tx.auditLog.count({ where: { entityType: 'Undo', entityId: repairId } })) return { repairId, ok: false, code: 'DONE', error: 'This step was taken back already.' }
    // As the step left them: a layer that a sale used, or a receipt filled, since then is not put back.
    const expected: Kept[] = [...left.layers, ...(left.made ? [{ id: left.made.id, unitsReceived: left.made.units, unitsRemaining: left.made.units }] : [])]
    const now = await tx.stockCostLayer.findMany({ where: { id: { in: expected.map((l) => l.id) } }, select: { id: true, unitsReceived: true, unitsRemaining: true } })
    if (!expected.every((l) => now.some((n) => n.id === l.id && n.unitsReceived === l.unitsReceived && n.unitsRemaining === l.unitsRemaining))) {
      return { repairId, ok: false, code: 'USED', error: 'Pieces of it were sold or received since then. It stays as it is.' }
    }
    for (const l of was.layers) await tx.stockCostLayer.update({ where: { id: l.id }, data: { unitsReceived: l.unitsReceived, unitsRemaining: l.unitsRemaining } })
    if (left.made) await tx.stockCostLayer.update({ where: { id: left.made.id }, data: { unitsReceived: 0, unitsRemaining: 0, costUnsure: null } })
    await recomputeWacInTx(tx, productId)
    await tx.auditLog.create({ data: { userId: actor, entityType: 'Undo', entityId: repairId, action: 'undo', metadata: { words: `The cost layers hold ${was.pieces} pieces again.` } } })
    await ledgerLine(tx, { productId, place: await placeOf(tx, productId), actor, referenceId: repairId, notes: `Cost layers taken back: ${left.pieces} → ${was.pieces} pieces` })
    return { repairId, ok: true, productId }
  })
}

export async function undoMatches(repairIds: readonly string[], actor: string | null, words: (error: unknown) => string): Promise<UndoMatchResult[]> {
  const out: UndoMatchResult[] = []
  for (const id of repairIds) {
    try { out.push(await undoOne(id, actor)) }
    catch (error) { out.push({ repairId: id, ok: false, code: 'FAILED', error: words(error) }) }
  }
  return out
}
