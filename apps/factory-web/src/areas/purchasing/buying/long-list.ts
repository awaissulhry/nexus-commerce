/** What the two tabs answer themselves; any other word in the address asks the long list. */
const OWN: Readonly<Record<'toBuy' | 'ordered', readonly string[]>> = { toBuy: [], ordered: ['show', 'came', 'price', 'invoice', 'until'] }

/** Whether an address of Buying asks for the long list (a filter, a saved view, one record, everything) and not for the tab. */
export function opensLongList(tab: 'toBuy' | 'ordered', params: Pick<URLSearchParams, 'keys'> | null): boolean {
  return [...(params?.keys() ?? [])].some((key) => !OWN[tab].includes(key))
}
