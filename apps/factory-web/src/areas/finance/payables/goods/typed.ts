import { z } from 'zod'
import { paidPerBase } from '@nexus/factory-domain/costing/ppv/rules'
import { lineAmount } from '@nexus/factory-domain/purchasing/orders'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import type { ApiClient } from '../../../../lib/api/client'
import { formatBareMoney } from '../../../../lib/i18n/format'
import type { PriceFacts, Said } from '../../../purchasing/buying/price-after/model'
import { amountOf, type GoodsPicked } from '../model'

/**
 * "Is it for these goods?" in the window that types an invoice in: what came from this supplier and has no invoice yet (`GET /payables/goods-here`),
 * what is ticked of it, and what the invoice's lines and the goods' prices are then. Pure, but for the one read.
 */

const delivery = z.object({
  receipt: z.object({ id: z.string(), number: z.string() }),
  cameOn: z.string(),
  order: z.object({ id: z.string(), number: z.string() }).nullable(),
  currency: z.string(),
  waitsForPrice: z.boolean(),
  lines: z.array(
    z.object({
      id: z.string(),
      orderLineId: z.string().nullable(),
      priceLineId: z.string().nullable(),
      thing: z.object({ code: z.string(), name: z.string(), kind: z.string(), colour: z.string().nullable() }),
      quantity: z.string(),
      uom: z.enum(UOMS),
      unitPrice: z.string().nullable().optional(),
    }),
  ),
})
export type Delivery = z.infer<typeof delivery>
export const readGoodsHere = (api: ApiClient, companyId: string, supplierId: string): Promise<Delivery[]> =>
  api.get('/payables/goods-here', { query: { companyId, supplierId }, schema: z.object({ deliveries: z.array(delivery) }) }).then((answer) => answer.deliveries)

export const NO_GOODS: GoodsPicked = Object.freeze({ on: [], amounts: {} })

export const pickedOf = (deliveries: readonly Delivery[], picked: GoodsPicked): Delivery[] => deliveries.filter((one) => picked.on.includes(one.receipt.id))
export const linesOf = (deliveries: readonly Delivery[], picked: GoodsPicked): Delivery['lines'] => pickedOf(deliveries, picked).flatMap((one) => one.lines)

/** What the order says it costs, for the field, as the person writes amounts. */
function asOrdered(line: Delivery['lines'][number], currency: string, comma: boolean): string {
  if (!line.unitPrice) return ''
  try {
    return formatBareMoney(lineAmount(line.quantity, line.unitPrice, currency) / 100, comma ? 'it' : 'en')
  } catch {
    return ''
  }
}
/** Ticked: what is known of its price stands there already; taken off, what was typed goes with it. */
export function ticked(deliveries: readonly Delivery[], picked: GoodsPicked, receiptId: string, comma: boolean): GoodsPicked {
  const one = deliveries.find((entry) => entry.receipt.id === receiptId)
  if (!one) return picked
  const others = Object.fromEntries(Object.entries(picked.amounts).filter(([id]) => !one.lines.some((line) => line.id === id)))
  if (picked.on.includes(receiptId)) return { on: picked.on.filter((id) => id !== receiptId), amounts: others }
  return { on: [...picked.on, receiptId], amounts: { ...others, ...Object.fromEntries(one.lines.map((line) => [line.id, asOrdered(line, one.currency, comma)])) } }
}

/** The invoice's net: what its goods cost together; null while one amount is missing. */
export function goodsNet(deliveries: readonly Delivery[], picked: GoodsPicked): number | null {
  const amounts = linesOf(deliveries, picked).map((line) => amountOf(picked.amounts[line.id] ?? ''))
  return amounts.length > 0 && amounts.every((amount) => amount !== null) ? amounts.reduce<number>((sum, amount) => sum + amount!, 0) : null
}

/** Its currency is not the one these goods were ordered in: they are another invoice's. */
export const otherCurrency = (deliveries: readonly Delivery[], picked: GoodsPicked, currency: string): string | null => pickedOf(deliveries, picked).find((one) => one.currency !== currency)?.currency ?? null

const nameOf = (line: Delivery['lines'][number]): string => [line.thing.name, line.thing.colour].filter(Boolean).join(', ')
export { nameOf as thingName }

/** The invoice's lines: one for each thing, on its order line when it has one. */
export const goodsLines = (deliveries: readonly Delivery[], picked: GoodsPicked, currency: string, vat: { readonly vatRatePct: string; readonly vatNature: string | null }) =>
  linesOf(deliveries, picked).map((line) => {
    const netAmount = amountOf(picked.amounts[line.id] ?? '')!
    return {
      kind: 'GOODS' as const,
      description: nameOf(line),
      itemCode: line.thing.code,
      quantity: line.quantity,
      uom: line.uom,
      unitPrice: paidPerBase(netAmount, currency, line.quantity),
      netAmount,
      ...vat,
      ...(line.orderLineId ? { purchaseOrderLineId: line.orderLineId } : {}),
    }
  })

/** What the invoice says these goods cost, for the lines that wait for a price; null: not every one of them stands in the invoice, so a person looks. */
export function pricesSaid(facts: Pick<PriceFacts, 'lines' | 'currency'>, one: Delivery, picked: GoodsPicked): Said[] | null {
  const said = facts.lines.map((fact) => {
    const line = one.lines.find((entry) => entry.priceLineId === fact.id)
    const amount = line ? amountOf(picked.amounts[line.id] ?? '') : null
    const unitPrice = amount === null || line?.uom !== fact.uom ? null : paidPerBase(amount, facts.currency, fact.quantity)
    return unitPrice === null ? null : { id: fact.id, unitPrice }
  })
  return said.length > 0 && said.every((entry) => entry !== null) ? (said as Said[]) : null
}
