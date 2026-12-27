/** The list of Amazon's product types and eBay's categories: what is found, what a row says. Pure. */
import type { ListboxOption } from '@/design-system/components'

export interface ProductTypeListItem { productType: string; displayName: string; /** From the short list inside Nexus: the channel did not answer. */ bundled: boolean; /** eBay: how sure it is, 0 to 100. */ matchPercentage?: number }

export const EBAY_MIN = 2
/** More rows than this are not drawn: 1,900 names in one list make every letter slow. */
export const ROWS = 100

export const found = (items: readonly ProductTypeListItem[], text: string): ProductTypeListItem[] => {
  const q = text.trim().toLowerCase()
  return q ? items.filter((one) => one.productType.toLowerCase().includes(q) || one.displayName.toLowerCase().includes(q)) : [...items]
}
export const choicesOf = (items: readonly ProductTypeListItem[]): ListboxOption[] => items.slice(0, ROWS).map((one) => ({
  value: one.productType, label: one.displayName, title: `${one.displayName} (${one.productType})`,
  trailing: [one.displayName === one.productType ? '' : one.productType, one.matchPercentage === undefined ? '' : `${Math.round(one.matchPercentage)} % sure`, one.bundled ? 'from the short list of Nexus' : ''].filter(Boolean).join(' · ') || undefined,
}))
export function listNote(shown: number, all: number, ebay: boolean): string | undefined {
  if (!shown) return undefined
  if (shown > ROWS) return `The first ${ROWS} of ${shown.toLocaleString('en-GB')}. Type to find more.`
  return ebay || shown === all ? undefined : `${shown} of ${all.toLocaleString('en-GB')}`
}
