/**
 * What an order says about its material before it is printed: ONE answer for every place that says it (the order's page, the print window). The
 * print's checks know THAT something is short, a second read knows WHICH and how much, and a product may have no list at all: said side by side
 * they contradict each other.
 *
 *   SHORT     these materials are short, by name (`count` of them)
 *   SOME      something is short; which is not read (yet)
 *   NO_LIST   no product of the order has a list of materials: nobody can say what is short, so never "nothing is missing"
 *   null      nothing to say here (also when the product's own point says that its list is missing)
 */
export type MaterialSaid = { readonly kind: 'SHORT'; readonly count: number } | { readonly kind: 'SOME' } | { readonly kind: 'NO_LIST' } | null

/** The checks that say it of a product themselves: it has no list, or its list does not cover the order. */
const LIST_POINTS: readonly string[] = ['NO_LINES', 'BOM', 'BOM_GAP']

export function materialSaidOf(facts: { readonly codes: readonly string[]; /** Materials short by name; null: not read. */ readonly missing: number | null; /** false: no product has a list. */ readonly planned: boolean | null }): MaterialSaid {
  if ((facts.missing ?? 0) > 0) return { kind: 'SHORT', count: facts.missing! }
  if (facts.codes.includes('MATERIAL')) return { kind: 'SOME' }
  return facts.planned === false && !facts.codes.some((code) => LIST_POINTS.includes(code)) ? { kind: 'NO_LIST' } : null
}
