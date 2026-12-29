/** The tabs of Stock over the pages it takes in: each a real address, so a copied link, a second window and every old bookmark still open. */
export const STOCK_TABS = [
  { id: 'now', path: '/warehouse/stock', permission: 'inventory.stock.view' },
  { id: 'deliveries', path: '/warehouse/receipts', permission: 'inventory.stock.view' },
  { id: 'counts', path: '/warehouse/counts', permission: 'inventory.counts.view' },
  { id: 'history', path: '/warehouse/moves', permission: 'inventory.stock.view' },
] as const
export type StockTab = (typeof STOCK_TABS)[number]['id']
export const stockTabsFor = (held: ReadonlySet<string>) => STOCK_TABS.filter((tab) => held.has(tab.permission))

/** What each tab answers itself; any other word in the address asks the long list that was there before. */
const OWN: Readonly<Record<StockTab, readonly string[]>> = { now: ['show', 'find', 'item', 'colour', 'at', 'buy'], deliveries: ['show', 'came', 'note', 'site'], counts: [], history: ['show', 'find', 'thing', 'of', 'at'] }
export function opensStockList(tab: StockTab, params: Pick<URLSearchParams, 'keys'> | null): boolean {
  return [...(params?.keys() ?? [])].some((key) => !OWN[tab].includes(key))
}

export interface StockRights {
  readonly receive: boolean
  /** Takes a delivery or a move back. */
  readonly reverse: boolean
  /** Writes to a supplier about an order. */
  readonly send: boolean
  readonly buyView: boolean
  /** Names the order of goods that came without one, or sends them back. */
  readonly decide: boolean
  readonly tasks: boolean
  readonly count: boolean
  /** Prints the labels of the places. */
  readonly labels: boolean
}
export function stockRights(permissions: readonly string[]): StockRights {
  const has = new Set(permissions)
  return { receive: has.has('inventory.receive'), reverse: has.has('inventory.reverse'), send: has.has('purchasing.send'), buyView: has.has('purchasing.view'), decide: has.has('inventory.unplanned.decide'), tasks: has.has('tasks.manage'), count: has.has('inventory.counts.manage'), labels: has.has('print.labels') && has.has('inventory.locations.view') }
}
