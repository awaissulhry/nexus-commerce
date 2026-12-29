/**
 * What the search window (Ctrl+K) shows for the typed words. Pure.
 *
 * Commands are looked for here, by their name and words. What the server found is shown as it came: it searches in more than the line
 * says (an e-mail address, a SKU inside a parcel), and until 25 December 2026 the window threw such hits away again and said
 * "No commands found".
 */

/** The parts of the window, from top to bottom. A part that is not here cannot be given to a command. */
export const PALETTE_GROUPS = [
  'On this page',
  // Orders that wait stand above parcels: a new order that nobody packed yet is the usual "where is it".
  'Pending orders', 'Shipments', 'Products', 'Listings',
  'Recent', 'Action', 'Catalog', 'Navigation', 'Replenishment', 'Marketing', 'System',
  // Last: the same words in a whole list, for what the window itself does not read (an old order, a return, an order to a supplier).
  'In the lists',
] as const
export type PaletteGroup = (typeof PALETTE_GROUPS)[number]

interface Line { label: string; keywords?: string; group: PaletteGroup }
export interface PaletteFound<C> { groups: Array<{ group: PaletteGroup; lines: C[] }>; /** In the order on the screen, for the arrow keys. */ flat: C[] }

/**
 * Every typed word has to stand in the name or the words of a command, in any order: "create product" finds "Create new product". Nothing
 * found: the same words without the s of the plural, so "refunds" finds "refund".
 */
export function paletteFound<C extends Line>(commands: readonly C[], hits: readonly C[], typed: string): PaletteFound<C> {
  const words = typed.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const holding = (list: readonly string[]) => commands.filter((c) => { const text = `${c.label} ${c.keywords ?? ''}`.toLowerCase(); return list.every((word) => text.includes(word)) })
  const exact = holding(words), mine = exact.length ? exact : holding(words.map((word) => (word.length > 4 ? word.replace(/s$/, '') : word)))
  const all = [...hits, ...mine]
  const groups = PALETTE_GROUPS.map((group) => ({ group, lines: all.filter((c) => c.group === group) })).filter((part) => part.lines.length > 0)
  return { groups, flat: groups.flatMap((part) => part.lines) }
}

/** Where the typed words can be looked for further, each a list with its own search. Three letters at least: "to" stands in every order. */
export function lookFurther(typed: string): Array<{ id: string; label: string; href: string; permission: string; group: PaletteGroup }> {
  const words = typed.trim()
  if (words.length < 3) return []
  const q = encodeURIComponent(words)
  return [
    { id: 'look-orders', label: `Look for “${words}” in all orders`, href: `/orders/all?search=${q}`, permission: 'orders.view', group: 'In the lists' },
    { id: 'look-returns', label: `Look for “${words}” in all returns`, href: `/fulfillment/returns/all?search=${q}`, permission: 'returns.view', group: 'In the lists' },
    { id: 'look-pos', label: `Look for “${words}” in all orders to suppliers`, href: `/fulfillment/replenishment/purchase-orders?view=all&q=${q}`, permission: 'po.view', group: 'In the lists' },
  ]
}
