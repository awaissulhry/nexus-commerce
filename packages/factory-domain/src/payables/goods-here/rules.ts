import { decimalOf } from '../../product/units/units'

/**
 * "Is it for these goods?": an invoice that is typed in from its paper, beside what came from that supplier and has no invoice yet. What is ticked
 * becomes the invoice's lines: one for each thing, so the invoice finds its order, or gives the goods their price. Pure.
 */

/** What an order line brought in one delivery, in the order's own unit. */
export interface CameLine {
  readonly id: string
  readonly orderLineId: string
  readonly quantity: string
}

/**
 * How much of each delivery nobody has billed yet: what the supplier's invoices bill of an order line already belongs to what came first. By the
 * delivery's line; one that is billed whole is not in it. `came` in the order it arrived.
 */
export function stillToBill(came: readonly CameLine[], billed: ReadonlyMap<string, string>): ReadonlyMap<string, string> {
  const left = new Map([...billed].map(([id, quantity]) => [id, decimalOf(quantity)] as const))
  const open = new Map<string, string>()
  for (const line of came) {
    const here = decimalOf(line.quantity)
    const taken = left.get(line.orderLineId)
    const uses = taken && taken.gt(0) ? (taken.gt(here) ? here : taken) : decimalOf('0')
    if (taken) left.set(line.orderLineId, taken.minus(uses))
    const rest = here.minus(uses)
    if (rest.gt(0)) open.set(line.id, rest.toFixed(4))
  }
  return open
}
