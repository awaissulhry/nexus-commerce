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
  /** The customer's own words for it, not a name of ours: "kangaroo please, in black". */
  readonly inWords?: boolean | undefined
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
/** "1.2 mm", "1,2 mm", "1.2", "12/10": the thickness a name says; null: none. */
const thickness = (name: string): number | null => {
  const tenths = /(?<![\d.,])(\d{1,2})\s*\/\s*10(?!\d)/.exec(name)
  if (tenths) return Number(tenths[1]) / 10
  const found = /(\d+(?:[.,]\d+)?)\s*mm/i.exec(name) ?? /(?<![\d.,])(\d[.,]\d{1,2})(?![\d.,])/.exec(name)
  return found ? Number(found[1]!.replace(',', '.')) : null
}
/** Everything the picked name says, the list's name says too: "Kangaroo" is "Kangaroo 1.0 mm", "Kangaroo perforated" is not, nor is 1.2 mm 1.0 mm. */
const saysIt = (picked: string, listed: string): boolean => {
  const [words, there] = [wordsIn(picked), wordsIn(listed)]
  const [mm, theirs] = [thickness(picked), thickness(listed)]
  return words.length > 0 && words.every((word) => there.includes(word)) && (mm === null || theirs === null || mm === theirs)
}
/** Words beside a leather that change nothing of it: how one asks, what is made of it, its colour. */
const HARMLESS = new Set(
  ('please thanks thank you for and with my our per favore piacere grazie con per una uno un il la lo colour color colore dark light scuro scura chiaro chiara '
    + 'race racing suit suits jacket jackets gloves glove trousers one two piece tuta tute giacca giacche guanti pantaloni gara corsa '
    + 'black white red blue green yellow orange grey gray brown pink purple nero nera bianco bianca rosso rossa blu azzurro azzurra verde giallo gialla arancione grigio grigia marrone rosa viola').split(' '),
)
/**
 * A customer's own words ("kangaroo please, in black") agree with a material of the list when they name all of it and say nothing else but harmless
 * things; words that name no leather at all ("in black") have nothing to compare. Any other word is said to a person: "perforated kangaroo", "not kangaroo", "kangaroo or cowhide" hold the name and mean another thing.
 */
const wordsSayIt = (words: string, listed: string): boolean => {
  const [said, there] = [wordsIn(words), wordsIn(listed)]
  const [mm, theirs] = [thickness(words), thickness(listed)]
  if (said.every((word) => HARMLESS.has(word)) && mm === null) return true
  return there.length > 0 && there.every((word) => said.includes(word)) && said.every((word) => there.includes(word) || HARMLESS.has(word)) && (mm === null || theirs === null || mm === theirs)
}

/** What a garment of this list is cut from: its main material; no line is marked so: its leathers; it has none: whatever is no thread. */
export function cutFrom<T extends Pick<ListedMaterial, 'kind' | 'isMain' | 'optionValueId'>>(list: readonly T[]): { readonly lines: readonly T[]; readonly leather: boolean } {
  const always = list.filter((line) => line.optionValueId === null)
  const main = always.filter((line) => line.isMain)
  const leathers = main.length > 0 ? main : always.filter((line) => line.kind === 'LEATHER')
  return leathers.length > 0 ? { lines: leathers, leather: true } : { lines: always.filter((line) => line.kind !== 'THREAD'), leather: false }
}

/**
 * What the list cuts in place of the picked leather, by name (empty: it names no leather at all); null: they agree, the pick puts it in (`puts`: the
 * values that take the place of what is cut, or add a leather to a list that has none), it is the leather the product is made in anyway and names no
 * material, or there is no list yet (the product's page says that by itself).
 *
 * The thickness and the kind of a leather are what the protection hangs on. So a picked leather that stands for a material is compared by that
 * material alone, and with what the garment is cut from: a small part or a thread of the same name is no yes. Only one that is just a name is
 * compared by its name.
 */
export function listSaysInstead(picked: PickedLeather, list: readonly ListedMaterial[], puts: ReadonlySet<string>): readonly string[] | null {
  if (list.length === 0 || puts.has(picked.valueId) || list.some((line) => line.optionValueId === picked.valueId)) return null
  const { lines, leather } = cutFrom(list)
  const itemCode = picked.itemCode ?? null
  if (lines.some((line) => line.code === (itemCode ?? picked.code))) return null
  if (itemCode === null && lines.some((line) => line.names.some((name) => picked.names.some((one) => (picked.inWords ? wordsSayIt : saysIt)(one, name))))) return null
  if (itemCode === null && picked.isDefault) return null
  return leather ? [...new Set(lines.map((line) => line.names[0]!))] : []
}
