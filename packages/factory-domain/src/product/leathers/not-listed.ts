/**
 * The leather picked on an order's line and the list of materials of its product have to agree: the works buy and cut what the LIST says. A leather
 * that is offered on the product and that nothing brings into its list is ordered, printed on the paper, and never made. Pure.
 */
export interface PickedLeather {
  readonly valueId: string
  readonly code: string
  /** Its name, and the same in the other languages. */
  readonly names: readonly string[]
  /** The material it stands for in the library, by its code; null or absent: it is only a name. */
  readonly itemCode?: string | null | undefined
  /** The leather the product is made in when nobody picks one. */
  readonly isDefault?: boolean | undefined
}
export interface ListedMaterial {
  readonly code: string
  readonly names: readonly string[]
  readonly kind: string
  readonly isMain: boolean
  /** The line is there only when this value is picked. */
  readonly optionValueId: string | null
}

/** Words of a name that say what it is: no numbers, no units, no words every leather has. */
const PLAIN = new Set(['mm', 'leather', 'pelle', 'cuoio', 'di', 'in', 'the', 'full', 'grain', 'pieno', 'fiore'])
const wordsIn = (name: string): string[] => name.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en').split(/[^\p{L}]+/u).filter((word) => word.length > 1 && !PLAIN.has(word))
const saysIt = (one: string, other: string): boolean => {
  const [a, b] = [wordsIn(one), wordsIn(other)]
  return a.length > 0 && b.length > 0 && (a.every((word) => b.includes(word)) || b.every((word) => a.includes(word)))
}

/**
 * What the list says in its place, by name (empty: the list names no leather at all); null: the list holds the leather, the pick puts it in (`puts`:
 * the values that add a leather to this list or take the place of a material of it), it is the leather the product is made in anyway and names no
 * material, or there is no list yet (the product's page says that by itself).
 */
export function listSaysInstead(picked: PickedLeather, list: readonly ListedMaterial[], puts: ReadonlySet<string>): readonly string[] | null {
  if (list.length === 0 || puts.has(picked.valueId) || list.some((line) => line.optionValueId === picked.valueId)) return null
  const leathers = list.filter((line) => (line.isMain || line.kind === 'LEATHER') && line.optionValueId === null)
  if (list.some((line) => line.code === picked.code || (picked.itemCode != null && line.code === picked.itemCode) || line.names.some((name) => picked.names.some((one) => saysIt(one, name))))) return null
  if (picked.isDefault && picked.itemCode == null) return null
  return [...new Set(leathers.map((line) => line.names[0]!))]
}
