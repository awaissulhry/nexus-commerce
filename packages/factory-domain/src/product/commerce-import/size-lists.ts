import { foldWord } from '../../imports/cells'
import { MAX_SCALE_SIZES, SCALE_CODE } from '../sizes/rules'
import { protectorAt } from '../styles/protects-by-name'

/**
 * The lists of sizes a shop's file needs and the factory has not: women's 40 to 46, jeans 30 to 38, boots 36 to 47, belts in centimetres. No
 * product is refused because nobody typed such a list before; the import makes it from the file's own sizes, once for all products it fits.
 *
 *   a size       is shown as the shop writes it ("39-42", "S/M", "W32 L34", "6-8 anni", "85 cm": the size's label) and kept by a short safe code
 *                (39_42, S_M): a SKU and a label are cut at "-" and "/", so a code never has them
 *   one list     for sizes that belong together: of the same kind (letters, numbers, pairs, a unit), for the same part of the body of the same
 *                people (men, women, children, or nobody said it), one inside the other. A "US 44" is never a 44
 *   in doubt     two lists: behind a list stand the measures of a body, and they are printed on the label of a garment that protects
 *   the order    small to large: letters by letter, numbers by number, "W32 L34" by both; other words as the file has them
 *   the measures of the body stay empty: nobody said them, so the label of a garment that protects still asks for them
 *
 * Pure. The whole sheet is needed to make the lists, so they are made while the file is read (./shop-file) and go with each product as words
 * ("Boots 36 to 47: 36, 37, …"): each part of the import then makes or finds the same list.
 */

/** Small letters without accents, one blank between the words. */
const wordsOf = (text: string): string => foldWord(text).replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim()

const LETTERS = /^(\d{1,2}X|X*)([SL])$|^(M)$/
const letterRank = (word: string): number | null => {
  const found = LETTERS.exec(word)
  if (!found) return null
  if (found[3]) return 0
  const many = /^\d/.test(found[1]!) ? Number.parseInt(found[1]!, 10) : found[1]!.length
  return found[2] === 'S' ? -1 - many : 1 + many
}
const YEARS = /^(ANNI|ANNO|A|YEARS?|YRS?|Y|ANS|ANOS|JAHRE?)$/

interface Read {
  /** L letters · N numbers · W waist and leg · U:<unit> · C:<country> · X words. A pair ("39-42") is a kind of its own. */
  readonly kind: string
  readonly rank: readonly [number, number]
  /** What follows a number and belongs to the size: the R of 48R. */
  readonly tail: string
}
/** "38,5" is 38.5; any other comma only parts words ("W32, L34"). */
const noComma = (size: string): string => size.replace(/(\d),(\d)/g, '$1.$2').replace(/,/g, ' ').trim().replace(/\s+/g, ' ')
const plain = (size: string): string =>
  noComma(foldWord(size))
    .toUpperCase()
    .replace(/½/g, '.5')
    .replace(/^(TAGLIA|TG\.?|SIZE|MISURA|GR\.?|GROSSE|TAILLE|TALLA)\s+/, '')
    // Only ours: a US 44 is another body than our 44, so every other country stays in the code.
    .replace(/^(EU|EUR)\s*(?=\d)/, '')
    .trim()
const splitPair = (text: string): string[] => text.split(/\s*[-–/]\s*/).filter((part) => part !== '')

function read(size: string): Read {
  const text = plain(size)
  const waist = /^W\s*(\d{2})\s*[-/ X]?\s*L\s*(\d{2})$/.exec(text)
  if (waist) return { kind: 'W', rank: [Number(waist[1]), Number(waist[2])], tail: '' }
  const letters = splitPair(text).map(letterRank)
  if (letters.length > 0 && letters.length <= 2 && letters.every((rank) => rank !== null)) return { kind: letters.length === 2 ? 'L2' : 'L', rank: [letters[0]!, letters[1] ?? 0], tail: '' }
  const country = /^(IT|UK|GB|USA?|FR|DE|ES|JP|AU)\s*(?=\d)/.exec(text)
  const numbers = /^(\d+(?:\.\d+)?)(?:\s*[-–/]\s*(\d+(?:\.\d+)?))?\s*([A-Z"]*)\.?$/.exec(country ? text.slice(country[0].length) : text)
  if (numbers && country) return { kind: `C:${country[1]}${numbers[2] === undefined ? '' : '2'}`, rank: [Number(numbers[1]), Number(numbers[2] ?? 0)], tail: numbers[3]! }
  if (numbers) {
    const word = numbers[3]!
    const unit = YEARS.test(word) ? 'Y' : word
    const pair = numbers[2] === undefined ? '' : '2'
    // One letter behind a clothes size is its fit (48R), not a unit.
    const fit = /^[RSLKC]$/.test(unit) && pair === '' && Number(numbers[1]) >= 34
    return { kind: `${unit === '' || fit ? 'N' : `U:${unit}`}${pair}`, rank: [Number(numbers[1]), Number(numbers[2] ?? 0)], tail: fit ? unit : '' }
  }
  return { kind: 'X', rank: [0, 0], tail: text }
}

/** Four letters and digits that say a whole text, always the same. */
function mark(text: string): string {
  let hash = 0x811c9dc5
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0
  return hash.toString(36).toUpperCase().padStart(7, '0').slice(-4)
}
/** "2XL" and "XXL" are one size of one list. */
const sameSize = (size: string): string | null => {
  const code = sizeCodeOf(size)
  const rank = code === null ? null : letterRank(code)
  return rank === null ? code : `L${rank}`
}
const CODE = 10
/** "Made to measure" is no size: an order asks for it by itself, and its code must never stand in a list. */
const TO_MEASURE = /\b(mtm|su misura|made to measure|to measure|nach mass|massgeschneidert|massanfertigung|sur mesure|a medida|bespoke|custom( made)?|tailor made)\b/
export const saysToMeasure = (size: string): boolean => TO_MEASURE.test(wordsOf(size))
/** The longest size that is still a size and no sentence. */
export const SIZE_WORDS_MAX = 24

/** The safe code of a size as the shop writes it: "39-42" → 39_42, "W32 L34" → W32_L34, "6-8 anni" → 6_8Y; null: it says no size. */
export function sizeCodeOf(size: string): string | null {
  const text = plain(size)
  if (!/[A-Z0-9]/.test(text) || size.trim().length > SIZE_WORDS_MAX || saysToMeasure(size)) return null
  const years = text.replace(/\s*\b(ANNI|ANNO|YEARS?|YRS?|ANS|ANOS|JAHRE?)\b\.?/, 'Y').replace(/(\d)\s+(CM|MM|ML|L|KG|Y|IN)\b/, '$1$2')
  const code = years.replace(/[^A-Z0-9.]+/g, '_').replace(/^[._]+|[._]+$/g, '')
  return code.length <= CODE ? code : `${code.replace(/_/g, '').slice(0, CODE - 5)}_${mark(text)}`
}

/** The part of the body: sizes for feet never share a list with sizes for the chest. The first word that says one counts: a "jacket with gloves" is a jacket. */
const PARTS: readonly (readonly [string, RegExp])[] = [
  ['', /\b(giacc|giubb|jacket|blouson|parka|chaquet|cazador|pantal|trouser|pants?\b|jeans?\b|tut[ae]\b|suits?\b|combinais|gilet|vests?\b|chalec|felp|hoodie|sweat|magli|shirts?\b|camic|gonn|skirt|leggings?\b)|jacken?\b|hosen?\b|kombi\b|weste\b/],
  ['Shoes', /\b(stival|boots?\b|scarp|shoes?\b|sneaker|calz[ae]|socks?\b|calzin|ciabatt|slipper|zapat|botas?\b|botin|bottes?\b|bottine|chauss|baskets)|stiefel|schuh|socken/],
  ['Gloves', /\b(guant|gloves?\b|gants?\b|sottoguant)|handschuh/],
  ['Helmets', /\b(casc(o|hi|os)\b|helmets?\b|casques?\b|cappell|berrett|caps?\b|hats?\b|beanie|sottocasc|gorr)|helme?\b|mutze/],
  ['Belts', /\b(cintur|belts?\b|ceintur|cinturon)|gurtel|gurt\b/],
  ['Protectors', /panzer|schoner|niere|\b(corazz|pettorin|corpett|plastron|peto\b|armou?r\b|dorsal|fasci[ae] lomb|lombar|lumbar|kidney|renal)/],
]
function partOf(text: string): string {
  const words = wordsOf(text)
  // What the question of safety calls a protector is one here too: its S is no S of a jacket.
  const found = [...PARTS.map(([part, pattern]) => ({ part, at: words.search(pattern) })), { part: 'Protectors', at: protectorAt(words) ?? -1 }].filter(({ at }) => at >= 0)
  return found.sort((a, b) => a.at - b.at)[0]?.part ?? ''
}

export type Person = 'CHILD' | 'WOMAN' | 'MAN' | ''
const PEOPLE: Readonly<Record<Exclude<Person, ''>, RegExp>> = {
  CHILD: /\b(bambin[oaie]|bimb[oaie]|ragazz[oaie]|neonat[oaie]|kids?|child|childrens?|children|juniors?|jr|youth|boys?|girls?|toddlers?|baby|kinder\w*|jungen|madchen|enfants?|garcons?|filles?|fillettes?|nin[oa]s?|infantil(es)?)\b/,
  WOMAN: /\b(donn[ae]|wom[ae]ns?|wmns?|lady|ladys|ladies|females?|signor[ae]|dames?|damen\w*|frau|frauen\w*|femmes?|femin\w*|femmin\w*|femenin\w*|fur sie|lei|lds|mujer(es)?|senoras?|gonn[ae]|skirts?|jupes?|faldas?)\b|\bw$/,
  MAN: /\b(uomo|uomini|(?<!of )man|mens?|males?|gents?|herren\w*|manner\w*|hommes?|hombres?|maschil\w*|masculin\w*)\b/,
}
/** Whose body: '' where nobody says it, or it is for all. */
export function personOf(text: string, sizes: readonly string[] = []): Person {
  const words = wordsOf(text)
  if (PEOPLE.CHILD.test(words) || (sizes.length > 0 && sizes.every((size) => /^U:Y/.test(read(size).kind)))) return 'CHILD'
  const [woman, man] = [PEOPLE.WOMAN.test(words), PEOPLE.MAN.test(words)]
  return woman === man ? '' : woman ? 'WOMAN' : 'MAN'
}
const FOR: Readonly<Record<Person, string>> = { CHILD: ', children', WOMAN: ', women', MAN: ', men', '': '' }

export interface SizedFamily {
  readonly key: string
  /** What the shop calls it and its name: which part of the body it is for. */
  readonly words: string
  /** What the shop calls it ("boots"): the list is named by it, when all its products are of that kind. */
  readonly kind: string
  readonly sizes: readonly string[]
}
export interface SizeList {
  readonly name: string
  readonly sizes: readonly string[]
}

interface Group {
  readonly part: string
  readonly person: Person
  readonly kind: string
  /** By `sameSize`: the size as the first product writes it, in the file's order. */
  readonly sizes: Map<string, string>
  readonly families: SizedFamily[]
}
const kindOfAll = (sizes: readonly string[]): string => {
  const kinds = [...new Set(sizes.map((size) => read(size).kind))]
  return kinds.length === 1 ? kinds[0]! : kinds.every((kind) => kind.startsWith('L')) ? 'L*' : 'X'
}
/** The smallest step between two sizes of a list by number: 38, 40, 42 are clothes, 38, 39, 40 are shoes or shirts. */
function stepOf(sizes: Iterable<string>): number | null {
  const ranks = [...new Set([...sizes].map((size) => read(size).rank[0]))].sort((a, b) => a - b)
  const steps = ranks.slice(1).map((rank, index) => rank - ranks[index]!)
  return steps.length === 0 ? null : Math.min(...steps)
}
/** 38, 40, 42 and 38, 39, 40 are not the same bodies, unless both are for feet or hands. One size alone does not say which. */
function sameSteps(part: string, a: Iterable<string>, b: Iterable<string>): boolean {
  if (part !== '') return true
  const [one, two] = [stepOf(a), stepOf(b)]
  if (one === null || two === null) return (one ?? two ?? 2) > 1
  return one <= 1 === two <= 1
}
const inside = (small: ReadonlyMap<string, string>, large: ReadonlyMap<string, string>): boolean => [...small.keys()].every((code) => large.has(code))

/** Whether two groups are one list. */
function together(a: Group, b: Group): boolean {
  // A shirt 37 to 44 and a boot 37 to 44 are two lists: the measures of the body behind them are others.
  if (a.kind !== b.kind || a.part !== b.part || a.person !== b.person) return false
  if (new Set([...a.sizes.keys(), ...b.sizes.keys()]).size > MAX_SCALE_SIZES) return false
  if (a.kind === 'L') return true
  if (inside(a.sizes, b.sizes) || inside(b.sizes, a.sizes)) return a.kind !== 'N' || sameSteps(a.part, a.sizes.values(), b.sizes.values())
  // Boots 36 to 41 and 40 to 47 are one list; jackets 38 to 46 and 44 to 58 may be two kinds of bodies.
  return a.kind !== 'X' && (a.part !== '' || a.kind !== 'N') && [...a.sizes.keys()].some((code) => b.sizes.has(code)) && stepOf(a.sizes.values()) === stepOf(b.sizes.values())
}

const titled = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1).toLowerCase()

function listOf(group: Group): SizeList {
  const sizes = [...group.sizes.values()]
  const ranked = sizes.map((size, at) => ({ size, at, ...read(size) }))
  if (group.kind !== 'X') ranked.sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.tail.localeCompare(b.tail) || a.at - b.at)
  const ordered = ranked.map((entry) => noComma(entry.size))
  const [first, last] = [ordered[0]!, ordered.at(-1)!]
  // "75 to 115 cm", not "75 cm to 115 cm".
  const unit = /^[\d.\s/-]+(\s*[^\d\s]+)$/.exec(last)?.[1]
  const from = unit !== undefined && group.kind.startsWith('U:') && first.endsWith(unit) ? first.slice(0, -unit.length).trim() : first
  const range = ordered.length === 1 ? first : `${from} to ${last}`
  const kinds = [...new Set(group.families.map((family) => foldWord(family.kind)))]
  const word = kinds.length === 1 && /^[a-z ]{3,20}$/.test(kinds[0]!) && group.part !== '' && partOf(kinds[0]!) === group.part ? titled(kinds[0]!) : group.part
  // "4 to 10 anni" says by itself that it is for children.
  const whom = group.kind.startsWith('U:Y') ? '' : FOR[group.person]
  return { name: `${word === '' ? '' : `${word} `}${range}${whom}`, sizes: ordered }
}

/** The list each product's sizes belong to, by the product's key: the fewest lists that fit. */
export function sizeListsOf(families: readonly SizedFamily[]): Map<string, SizeList> {
  const groups: Group[] = []
  // The longest first: a short range then finds the list that holds it.
  for (const family of [...families].filter((one) => one.sizes.length > 0).sort((a, b) => b.sizes.length - a.sizes.length)) {
    const sizes = new Map<string, string>()
    for (const size of family.sizes) {
      const same = sameSize(size)
      if (same !== null && !sizes.has(same)) sizes.set(same, size)
    }
    if (sizes.size === 0 || sizes.size > MAX_SCALE_SIZES) continue
    const own: Group = { part: partOf(family.words), person: personOf(family.words, [...sizes.values()]), kind: kindOfAll([...sizes.values()]), sizes, families: [family] }
    const home = groups.find((group) => together(own, group))
    if (!home) groups.push(own)
    else {
      for (const [code, size] of sizes) if (!home.sizes.has(code)) home.sizes.set(code, size)
      home.families.push(family)
    }
  }
  return new Map(groups.flatMap((group) => {
    const made = listOf(group)
    return group.families.map((family) => [family.key, made] as const)
  }))
}

// ---- a list that is there already --------------------------------------------------------------------------------------------------------------

const RANGE_WORDS = /^(\d.*|to|al?|alle|bis|von|vom|da|di|de|per|for|fur|pour|para|the|from|shop|x*s|m|x*l|cm|mm|ml|kg|anni|years?|jahre|ans|sizes?|tagli[ae]|misur[ae]|groessen?|grossen?|tailles?|tallas?|eu|eur|europe|europa|lists?|scale|scala|s|and|e)$/
/** What the list's name says beside a range, whom it is for and the part of the body. */
const saysMore = (name: string): string[] => wordsOf(name).split(' ').filter((word) => word !== '' && !RANGE_WORDS.test(word) && partOf(word) === '' && !Object.values(PEOPLE).some((pattern) => pattern.test(word)))

/**
 * Whether a list that is there already is for the body of this product: the same part of the same people, and its name says nothing that the
 * product does not say. `words`: the list the file proposes, or what the product is called. `men`: its measures are the usual ones for men.
 * `measured`: it has measures of a body. Where neither the list nor the product says whose, that may be another body: never taken.
 */
export function sameBody(list: { readonly name: string; readonly sizes: readonly string[]; readonly men?: boolean; readonly measured?: boolean }, words: string, sizes: readonly string[], said: string = words): boolean {
  const part = partOf(words)
  const known = wordsOf(`${words} ${said}`).split(' ')
  const person = personOf(words, sizes)
  if (person === '' && list.measured) return false
  return (
    partOf(list.name) === part &&
    (list.men ? 'MAN' : personOf(list.name, list.sizes)) === person &&
    (kindOfAll(sizes) !== 'N' || sameSteps(part, sizes, list.sizes)) &&
    // "Jackets" for a jacket.
    saysMore(list.name).every((word) => known.some((own) => own === word || (own.length > 3 && word.length > 3 && (own.startsWith(word) || word.startsWith(own)))))
  )
}

// ---- the list as words, on the product's first row -----------------------------------------------------------------------------------------

export const listWords = (sizes: SizeList): string => `${sizes.name}: ${sizes.sizes.join(', ')}`
export function listFromWords(words: string): SizeList | null {
  const cut = words.indexOf(': ')
  if (cut < 1) return null
  const sizes = words.slice(cut + 2).split(',').map((size) => size.trim()).filter((size) => size !== '')
  return sizes.length > 0 && sizes.every((size) => sizeCodeOf(size) !== null) ? { name: words.slice(0, cut).trim(), sizes } : null
}
/** A short code for the list ("BOOTS-36-47"); `taken` ones are given a number behind. */
export function listCode(made: SizeList, taken: ReadonlySet<string> = new Set()): string {
  const clean = foldWord(made.name).toUpperCase().replace(/\bTO\b/g, ' ').replace(/[^A-Z0-9.]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 34).replace(/[-.]+$/, '')
  const base = SCALE_CODE.test(clean) ? clean : 'SIZES'
  for (let next = 1; ; next += 1) {
    const code = next === 1 ? base : `${base}-${next}`
    if (!taken.has(code)) return code
  }
}
