/**
 * The order's ⋯, pure: which rows stand in the band (the order's own acts, the same on every tab, at most eight) and which open from Order facts.
 * A row in neither list has its home where its thing is: a line's ⋯ (work orders, close or reopen a line), the Shipments tab (a shipment, one made
 * elsewhere), Production (ready, who supervises, ask for an update), the chat (who answers).
 */
export const BAND_ROWS = ['promise', 'lines', 'stop', 'split', 'copyQuote', 'step', 'takeBack'] as const
export const FACTS_ROWS = ['customerRef', 'shipTo', 'depth-priority', 'depth-season', 'portal', 'planning', 'quote', 'copy', 'mark'] as const

interface Row {
  readonly id: string
}
const inOrder = <T extends Row>(rows: readonly T[], ids: readonly string[]): T[] => ids.flatMap((id) => rows.filter((row) => row.id === id).slice(0, 1))

/** The band's rows in their fixed order; last Cancel the order…, or Close the order… once everything is shipped. */
export function bandMenuOf<T extends Row>(rows: readonly T[], danger: readonly T[]): T[] {
  const last = danger.length > 0 ? danger.slice(0, 1) : inOrder(rows, ['close'])
  return [...inOrder(rows, BAND_ROWS), ...last]
}

export const factsMenuOf = <T extends Row>(rows: readonly T[]): T[] => inOrder(rows, FACTS_ROWS)

/**
 * "Take back…": while the order goes on, for who changes it or starts its print; on an ended order it takes the cancel or the close back, so it asks
 * the right of that act. The server decides in the end, and says what stands on it.
 */
export const offersTakeBack = (order: { readonly status: string }, can: { readonly manage: boolean; readonly close: boolean; readonly printStart?: boolean | undefined }): boolean =>
  order.status === 'CANCELLED' ? can.manage : order.status === 'CLOSED' ? can.manage || can.close : can.manage || can.printStart === true
