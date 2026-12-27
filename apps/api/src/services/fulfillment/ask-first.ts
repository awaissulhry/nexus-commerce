/**
 * Why a person must look at an order before its parcel goes, for the lists of Outbound: order id → the reason in words. The rule itself is
 * `askFirst` in orders/order-facts.ts; here is only the one read for all rows of a page. A row without a reason is not in the answer.
 *
 * Nothing is refused because of it: the page shows the reason, and its button for many leaves the order out until a person takes it along.
 */
export async function asksOf(orderIds: ReadonlyArray<string | null | undefined>): Promise<Map<string, string>> {
  const ids = [...new Set(orderIds.filter((id): id is string => !!id))]
  if (ids.length === 0) return new Map()
  // Read when it is needed: order-facts.ts itself reads the Ship queue's own files.
  const { askFirst } = await import('../orders/order-facts.js')
  return askFirst(ids)
}
/** The reason as a field of a row; nothing on a row that can go. */
export const askField = (asks: ReadonlyMap<string, string>, orderId: string | null | undefined): { askFirst?: string } => {
  const why = orderId ? asks.get(orderId) : undefined
  return why ? { askFirst: why } : {}
}
