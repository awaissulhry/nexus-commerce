/**
 * What one piece of an order line is worth, on papers and labels.
 *
 * `OrderItem.price` is the price of ONE piece on every channel but eBay: an eBay line holds the price of ALL its pieces
 * (`lineItemCost` = unit price x quantity, eBay Fulfillment API, LineItem). Invoices, the electronic invoice, customs papers
 * and labels multiplied it by the quantity again until 24 December 2026, so two gloves for 40.00 stood there as 80.00.
 */
export interface PricedLine { price: unknown; quantity: number }
export interface PricedOrder { channel: string }

/** Does each line of this order hold the price of all its pieces? */
export const holdsWholeLines = (order: PricedOrder): boolean => order.channel === 'EBAY'

/**
 * A numbered paper keeps the sums it went out with: `FiscalInvoice` and the credit note store no sum, the paper is worked out
 * again at each download. A paper numbered before this moment is therefore still worked out the old way; the accountant
 * corrects it, not Nexus.
 */
export const LINE_WORTH_SINCE = new Date('2026-12-24T12:00:00.000Z')
export const issuedWithOldSums = (issuedAt: Date | null | undefined): boolean => !!issuedAt && issuedAt < LINE_WORTH_SINCE

/** The price of one piece of `line`, not rounded: `piece * quantity` gives the line. Give it a line as the ORDER holds it. */
export const pieceWorth = (order: PricedOrder, line: PricedLine): number =>
  holdsWholeLines(order) && line.quantity > 0 ? Number(line.price) / line.quantity : Number(line.price)

/** The same for the lines of one parcel, whose quantity may be a part of the order's: looked up by the line's id. */
export function pieceWorthById(order: PricedOrder & { items: ReadonlyArray<PricedLine & { id: string }> }): (line: { id: string }) => number {
  const by = new Map(order.items.map((line) => [line.id, pieceWorth(order, line)]))
  return (line) => by.get(line.id) ?? 0
}
