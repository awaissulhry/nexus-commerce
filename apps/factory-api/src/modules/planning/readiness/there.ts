import { usabilityOf } from '@nexus/factory-domain/planning/usable'
import { Dec, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { lyingAt } from '../../inventory/stock-now/lying'
import { withQualityHolds } from '../inputs'
import { lotFactsOf, readLots, readStock, type Reader } from '../store'
import { waitingOf } from './cover'

/** What a site has of a material and colour: good to use now, or (`waits`) only its test or its check is missing. */
export interface There {
  readonly itemId: string
  readonly itemColourId: string | null
  /** Its lot; null: goods without a lot, or a sum of what waits. */
  readonly lotId: string | null
  readonly quantity: Decimal
  readonly waits: boolean
}

/**
 * What is THERE of these materials, for every page that asks "do we have enough" (what to buy, low stock, consumables, certified protectors): the good and what
 * waits for its check. What was put aside, what is bad and what lies on the hold shelf is not there, as the plan counts it (../inputs).
 */
export async function thereAt(db: Reader, siteId: string, itemIds: readonly string[]): Promise<There[]> {
  if (itemIds.length === 0) return []
  const read = await readStock(db, siteId, itemIds)
  const facts = (await readLots(db, read.flatMap((entry) => (entry.lotId ? [entry.lotId] : [])))).map(lotFactsOf)
  const { stock, lots: known } = await withQualityHolds(db, siteId, read, facts)
  const lots = new Map(known.map((lot) => [lot.id, lot]))
  const good = stock.flatMap((entry): There[] => {
    const lot = entry.lotId ? lots.get(entry.lotId) : null
    // A lot without facts stands for goods on hold (../inputs withQualityHolds).
    return lot === undefined || !usabilityOf(lot).usable ? [] : [{ itemId: entry.itemId, itemColourId: entry.itemColourId, lotId: entry.lotId, quantity: new Dec(String(entry.quantity)), waits: false }]
  })
  const waiting = [...waitingOf(await lyingAt(db, siteId, { itemId: { in: [...itemIds] } }))].map(([key, quantity]): There => {
    const [itemId, colour] = key.split('|')
    return { itemId: itemId!, itemColourId: colour ? colour : null, lotId: null, quantity, waits: true }
  })
  return [...good, ...waiting]
}
