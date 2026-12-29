/**
 * Amazon's sale is one thing in three cells — price, start, end — and Amazon takes it only whole. Typed one after the
 * other, each cell was refused because of the two that were still empty: the price asked for the dates, a date asked for
 * the price, and nobody could make a sale by typing (2026-12-24). So a part that was refused goes along again with the
 * next part typed on its row, and the last one stores all three.
 */
export const SALE_PARTS: readonly string[] = ['value_with_tax', 'start_at', 'end_at'].map(part => `purchasable_offer__discounted_price__${part}`)

/** The other sale cells of the row that wait, refused, for the one edited now. */
export function saleCellsWaitingFor(colId: string, stateOf: (colId: string) => string | undefined): string[] {
  return SALE_PARTS.includes(colId) ? SALE_PARTS.filter(part => part !== colId && stateOf(part) === 'refused') : []
}
