import { piecesByKey, priceKeyOf } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price'
import type { AgreedSheet } from '../../../lib/agreed-grid/schema'
import type { ApiClient } from '../../../lib/api/client'
import { setCell } from '../../finance/agreed-prices/api'
import type { Order, OrderLine } from './api'
import { goodsLines } from './record/lines-draft'

/**
 * Session 2 PR 4 (D6) — "Keep as the agreed price": where the price typed on a line is kept, and its writing. One way for the Lines tab's
 * "Review and save" and for the Confirm window of the new lines a customer asked for.
 */

type PricedOrder = Pick<Order, 'lines' | 'priceBasis' | 'currency'>

/** Where "Keep as the agreed price" writes: the customer's sheet of the year, its step for the pieces of this product and material in the order. */
export interface KeepTarget {
  readonly styleId: string
  readonly materialValueId: string
  readonly year: number
  readonly stepId: string
  readonly from: number
  readonly upTo: number | null
  readonly price: string | null
  readonly state: 'AGREED' | 'OFFER' | null
  readonly version: number | null
}

/**
 * The agreed price a typed price may become (D6); null: no tick on this line. A product whose material is only words has no agreed price (its
 * key is product + material), a price with the tax in it is no agreed price (those are net), and the sheets are in euro.
 */
export function keepTargetOf(order: PricedOrder, line: OrderLine | null, sheet: AgreedSheet | null): KeepTarget | null {
  if (!line || !sheet || line.kind === 'FEE' || order.priceBasis === 'GROSS' || order.currency !== sheet.currency) return null
  const materialValueId = line.material?.valueId
  if (!materialValueId || !sheet.choices.concat(sheet.rows.map((row) => ({ styleId: row.styleId, materialValueId: row.materialValueId, product: row.product.name, material: row.material }))).some((choice) => choice.styleId === line.styleId && choice.materialValueId === materialValueId)) return null
  const pieces = piecesByKey(goodsLines(order).filter((entry) => !entry.takenOut).map((entry) => ({ styleId: entry.styleId, materialValueId: entry.material?.valueId ?? null, pieces: entry.quantity }))).get(priceKeyOf(line.styleId, materialValueId)) ?? line.quantity
  const steps = [...sheet.steps].sort((a, b) => a.from - b.from)
  const step = steps.filter((entry) => entry.from <= pieces).at(-1) ?? steps[0]
  if (!step) return null
  const cell = sheet.rows.find((row) => row.styleId === line.styleId && row.materialValueId === materialValueId)?.cells.find((entry) => entry.stepId === step.id) ?? null
  return { styleId: line.styleId, materialValueId, year: sheet.year, stepId: step.id, from: step.from, upTo: step.upTo, price: cell?.price ?? null, state: cell?.state ?? null, version: cell?.version ?? null }
}

/**
 * Writes each price into the customer's sheet, one after the other (a step or a price may have moved with the one before): today's route,
 * and the customer is asked for a yes there, on their own page. The lines are in the order already, so a price that does not go undoes
 * nothing: the ids of those lines are answered.
 */
export async function keepAgreedPrices(api: ApiClient, order: PricedOrder, sheet: AgreedSheet | null, prices: readonly { readonly lineId: string; readonly price: string }[]): Promise<string[]> {
  let now = sheet
  const left: string[] = []
  for (const { lineId, price } of prices) {
    const at = keepTargetOf(order, order.lines.find((line) => line.id === lineId) ?? null, now)
    if (!at || !now) {
      left.push(lineId)
      continue
    }
    try {
      now = (await setCell(api, { partyId: now.party.id, year: at.year, ref: { styleId: at.styleId, materialValueId: at.materialValueId }, stepId: at.stepId, price, version: at.version })).sheet
    } catch {
      left.push(lineId)
    }
  }
  return left
}
