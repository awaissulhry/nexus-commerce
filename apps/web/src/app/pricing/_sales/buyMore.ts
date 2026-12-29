/** "Buy more, pay less" on eBay: what each step leaves. Pure: `buyMore.vitest.test.ts`. */
import { FLOOR_MARGIN, keepOf } from '@nexus/shared/price-keep'
import { typedNumber } from '../_lib/words'
import type { PartsRow, PriceRow, PriceSize, Tier } from '../_lib/answers'

export interface StepPrice { minQty: number; priceCents: number; keepCents: number | null; margin: number | null }
export interface MoreLine { row: PriceRow; sizes: PriceSize[]; nowCents: number; steps: StepPrice[]; /** The deepest step leaves less than the floor. */ low: boolean; words: string | null }

/** eBay knows 2, 3 and 4 pieces, and each step must give more than the one before. */
export function tiersOf(percents: readonly string[]): { tiers: Tier[]; problem: string | null } {
  const tiers = percents.map((p, i): Tier => ({ minQty: i + 2, percentOff: typedNumber(p) ?? Number.NaN }))
  const wrong = tiers.find((t) => !Number.isFinite(t.percentOff) || t.percentOff <= 0 || t.percentOff >= 100)
  if (wrong) return { tiers, problem: `Type a percent for ${wrong.minQty} pieces` }
  const flat = tiers.findIndex((t, i) => i > 0 && t.percentOff <= tiers[i - 1].percentOff)
  return { tiers, problem: flat > 0 ? `${tiers[flat].minQty} pieces must give more than ${tiers[flat].minQty - 1}` : null }
}
/** One line for each product and price; a size that is not on this eBay market is left out by its caller. */
export function moreLines(picked: ReadonlyArray<{ row: PriceRow; size: PriceSize }>, key: string, tiers: readonly Tier[], parts: readonly PartsRow[]): MoreLine[] {
  const groups = new Map<string, MoreLine>()
  for (const { row, size } of picked) {
    const cell = size.cells[key]
    if (!cell?.priceCents) continue
    const own = cell.parts === null ? null : parts[cell.parts]
    const steps = tiers.map((t): StepPrice => { const priceCents = Math.round(cell.priceCents! * (1 - t.percentOff / 100)); const k = own ? keepOf(priceCents, own) : null; return { minQty: t.minQty, priceCents, keepCents: k?.keepCents ?? null, margin: k?.margin ?? null } })
    const id = `${row.key}|${cell.priceCents}|${steps.map((s) => s.keepCents).join()}`
    const last = steps.at(-1)
    const wall = cell.floorCents !== null && cell.floorHow !== 'COSTS' && !!last && last.priceCents < cell.floorCents
    const low = wall || (!!last && last.margin !== null && last.margin < FLOOR_MARGIN)
    const have = groups.get(id)
    if (have) have.sizes.push(size)
    else groups.set(id, { row, sizes: [size], nowCents: cell.priceCents, steps, low, words: !low ? null : wall ? 'Under the floor of this product' : `Leaves ${Math.round(last!.margin!)} % with ${last!.minQty} pieces` })
  }
  return [...groups.values()]
}
