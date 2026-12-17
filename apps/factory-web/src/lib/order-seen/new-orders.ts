/**
 * N15 / N32 — the orders this person's lists drew with "New order" since the page was loaded: the message card of one of them says "New"
 * when it is opened (the order's own read does not carry it: opening it is what marks it read). This browser tab only, nothing kept.
 */
const NEW = new Set<string>()

export function rememberNewOrders(rows: readonly { readonly id: string; readonly isNew: boolean }[]): void {
  for (const row of rows) {
    if (row.isNew) NEW.add(row.id)
    else NEW.delete(row.id)
  }
}
export const wasNewOrder = (id: string): boolean => NEW.has(id)
