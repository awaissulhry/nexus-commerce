import { inWords } from '../../core/errors'
import { foldWord, type RawCell } from '../../imports/cells'
import { normaliseHeader } from '../../imports/headers'
import type { FileSheet, ShapedSheet } from '../../imports/importer'
import type { SheetRow } from '../../imports/plan'
import { kindKept } from '../styles/protects-by-name'
import { listWords, sizeListsOf, type SizedFamily } from './size-lists'

/**
 * The files Nexus Commerce writes, made into the importer's own sheet before anything is judged. Pure; the shapes are the shop's own:
 *
 *   Products › Import & export › Export existing products ("Edit and re-import")   the file to bring. A workbook whose sheet "Products" has two
 *              header rows (words, then keys), an "Action" column beside every field, `parentSku`, the colour and the size of each SKU; more
 *              than 500 SKUs come as a ZIP of such workbooks, and a family can be cut between two of them.
 *   Bulk operations › Exports › Catalogue workbook    knows the parent, but neither colour nor size.
 *   Bulk operations › Exports › Products              neither parent nor colour nor size.
 * The last two are refused in words that name the first. A sheet a person wrote with our own columns goes through as it is.
 *
 * What it settles, as the shop means it: `family` beside `parentSku` is the shop's template, never the parent; "Brand" is the shop's own
 * label, never a customer we make for (a note says how many products have one, so that none of a customer becomes ours unseen); GTIN, EAN and UPC are one barcode, the first that is there; a value written as a list of one is that
 * value; a family's own row carries no colour, size or barcode; a colour that only the family names is each SKU's; where the shop says no
 * colour it is NO_COLOUR, where a product has no size at all it is ONE_SIZE, and a product without a parent is one of its own: none of them is
 * refused for it, and `notes` says once how many there are; the type is the shop's word when we know it, else the name's, else "other" (and where only the shop's word says that
 * it protects its rider, that word is kept); a parent SKU that is no style code
 * makes one, always the same.
 */

/** The colour of a SKU that has none in the shop, and the code that names it here. The person names it on the product. */
export const NO_COLOUR = '–'
export const NO_COLOUR_CODE = 'ONE'
/** The size of a product that has none in the shop: the factory's own "One size" (sales/other-products ONE_SIZE_SCALE). */
export const ONE_SIZE = 'ONE'
const ONE_SIZE_WORDS = /^(one ?size( fits (all|most))?|one|os|o\/s|taglia unica|unica|unico|tu|u|uni|unisize|einheitsgro(ss|ß)e|taille unique|talla unica|unic[oa]|free ?size)$/
/** The words for a file that cannot make products, and where the right one is. */
export const RIGHT_FILE =
  'In Nexus Commerce open Products, press “Import & export”, then “Export existing products”. Choose the product family (or paste the SKUs), keep “Edit and re-import”, press “Download export”, and bring that file here as it comes, also a ZIP.'

const COLUMN = { sku: 'SKU', parent: 'Parent SKU', name: 'Name', type: 'Product type', colour: 'Colour', colourCode: 'Colour code', size: 'Size', gtin: 'EAN / GTIN', season: 'Season', style: 'Style code', shopKind: 'Kind in the shop', sizeList: 'Sizes that belong together' } as const
type Part = keyof typeof COLUMN
/** What the shop says itself. */
type Said = Exclude<Part, 'style' | 'colourCode' | 'shopKind' | 'sizeList'>
/** The shop's names for each part, as `normaliseHeader` compares them; of several, the first that a row fills counts. */
const NAMES: Readonly<Record<Said, readonly string[]>> = {
  sku: ['sku'],
  parent: ['parent sku'],
  name: ['name', 'item name', 'title'],
  type: ['product type', 'type', 'category'],
  colour: ['color', 'colour', 'colore', 'color name', 'colour name', 'nome colore', 'colorname', 'farbe', 'couleur'],
  size: ['size', 'taglia', 'size name', 'misura', 'apparel size', 'taglia abbigliamento', 'grosse', 'taille'],
  gtin: ['gtin', 'ean', 'upc', 'barcode'],
  season: ['season', 'stagione'],
}
/** The shop's own label: read only to say that it is not taken. */
const BRAND: readonly string[] = ['brand', 'brand name', 'marca']
/** Headers only the shop writes: one of them says that a file is the shop's. */
const SHOP_MARKS = ['version', 'variation theme', 'hierarchy level', 'master sku', 'category ids', 'primary category id', 'base price', 'low stock threshold', 'asin']

const cellText = (value: RawCell | undefined): string => {
  if (value === null || value === undefined) return ''
  const text = value instanceof Date ? '' : String(value).trim()
  if (!/^\[.*\]$/s.test(text)) return text
  try {
    const list: unknown = JSON.parse(text)
    return Array.isArray(list) ? list.map(String).join(' / ').trim() : text
  } catch {
    return text
  }
}
const headerOf = (value: RawCell | undefined): string => normaliseHeader(cellText(value).replace(/@[^@]*$/, ''))
const isAction = (value: RawCell | undefined): boolean => /^action\b/i.test(cellText(value))

/** Four letters and digits that say a whole text, always the same. */
function mark(text: string): string {
  let hash = 0x811c9dc5
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0
  return hash.toString(36).toUpperCase().padStart(7, '0').slice(-4)
}
/** A style code from a parent SKU: itself where it is one (1 to 24 capital letters or digits, with . _ - inside), else a short one, always the same. */
export function styleCodeFrom(parent: string): string {
  const upper = parent.trim().toUpperCase()
  const clean = upper.replace(/[^A-Z0-9._-]+/g, '-').replace(/^[._-]+|[._-]+$/g, '')
  return clean === upper && clean.length <= 24 ? clean : `${clean.slice(0, 19).replace(/[._-]+$/, '')}-${mark(upper)}`
}

const refuse = (message: string, it: string): ShapedSheet => ({ headers: [], rows: [], issues: [{ path: 'file', ...inWords(message, it) }] })

/** `ownNames`: the headers that only our own sheet has (its style code, colour code, size scale, private label …): a person wrote it. */
export function shapeShopFile(sheet: FileSheet, kindOf: (text: string) => string | null, ownNames: ReadonlySet<string>): ShapedSheet {
  const first = sheet.headers.map(headerOf)
  // The words, then the keys: the second row names the columns exactly, the first only for people.
  const at = first.indexOf('sku')
  // Each workbook of a ZIP has its own row of keys, and may have a column that the first one has not.
  const isKeys = (row: SheetRow): boolean => at !== -1 && headerOf(row.cells[at]) === 'sku'
  const keyRows = sheet.rows.filter(isKeys)
  const keyed = keyRows.length > 0
  const nameOf = (value: RawCell | undefined): string => (isAction(value) ? '' : headerOf(value))
  const keys = sheet.headers.map((text, index) => (keyed ? (keyRows.map((row) => nameOf(row.cells[index])).find((key) => key !== '') ?? '') : nameOf(text)))
  if (keys.includes('field') && keys.includes('value') && keys.includes('entity')) return refuse(`This export is a list of values, not of products. ${RIGHT_FILE}`, 'Questo file è una lista di valori, non di prodotti. Esporta i prodotti dal negozio, uno SKU per riga, e carica quel file.')
  if (!keyed && (!keys.some((key) => SHOP_MARKS.includes(key)) || keys.some((key) => ownNames.has(key)))) return sheet

  const columns = Object.fromEntries(Object.entries(NAMES).map(([part, names]) => [part, names.flatMap((name) => keys.flatMap((key, index) => (key === name ? [index] : [])))])) as Record<Said, number[]>
  if (columns.sku.length === 0) return sheet
  if (columns.colour.length === 0 && columns.size.length === 0) {
    return refuse(`This file does not say the colour and the size of each SKU${columns.parent.length === 0 ? ', nor which SKUs belong together' : ''}: no product can be made from it. ${RIGHT_FILE}`, `Questo file non dice il colore e la taglia di ogni SKU${columns.parent.length === 0 ? ', né quali SKU stanno insieme' : ''}: non se ne può fare un prodotto. Esporta i prodotti dal negozio, uno SKU per riga, e carica quel file.`)
  }

  const brands = keys.flatMap((key, index) => (BRAND.includes(key) ? [index] : []))
  const read = sheet.rows.filter((row) => !isKeys(row)).map((row) => {
    const pick = (part: Said): string => columns[part].map((index) => cellText(row.cells[index])).find((text) => text !== '') ?? ''
    return { rowNumber: row.rowNumber, brand: brands.some((index) => cellText(row.cells[index]) !== ''), sku: pick('sku').toUpperCase(), parent: pick('parent').toUpperCase(), name: pick('name'), type: pick('type'), colour: pick('colour'), size: pick('size'), gtin: pick('gtin'), season: pick('season') }
  })
  const parents = new Map(read.filter((row) => row.parent === '').map((row) => [row.sku, row]))
  const children = new Map<string, typeof read>()
  for (const row of read) if (row.parent !== '') children.set(row.parent, [...(children.get(row.parent) ?? []), row])

  const typeOf = (type: string, name: string): string => (type === '' ? null : kindOf(type)) ?? kindOf(name) ?? 'OTHER'
  // "Race Pro" of the type "boots": the name does not say that it protects, and our types have no boots, so the shop's word is kept beside it.
  const kindToKeep = (type: string, name: string): string =>
    typeOf(type, name) === 'OTHER' ? kindKept(type, name) : ''
  const parts = Object.keys(COLUMN) as Part[]
  const without = { parent: new Set<string>(), colour: new Set<string>(), someColour: new Set<string>(), size: new Set<string>() }
  const sized = new Map<string, SizedFamily>()
  const begun = new Set<string>()
  const rows = read.map((row) => {
    const own = row.parent === '' && children.has(row.sku)
    const key = row.parent !== '' ? row.parent : row.sku
    const of = parents.get(key)
    const siblings = children.get(key) ?? []
    // A family says its type and season once, so its rows never contradict each other.
    const says = (part: 'type' | 'season') => of?.[part] || siblings.map((one) => one[part]).find((text) => text !== '') || row[part]
    const colour = own ? '' : row.colour || (of && row.parent !== '' ? of.colour : '') || NO_COLOUR
    // Some SKUs of the product have a size and this one has none: that is a question, not one size.
    const size = own ? '' : (ONE_SIZE_WORDS.test(foldWord(row.size)) ? ONE_SIZE : row.size) || (siblings.some((one) => one.size !== '') ? '' : ONE_SIZE)
    if (colour === NO_COLOUR) (siblings.some((one) => one.colour !== '') ? without.someColour : without.colour).add(key)
    if (size === ONE_SIZE && row.size === '') without.size.add(key)
    if (!own && row.parent === '') without.parent.add(key)
    const made: Record<Part, string> = {
      // A family is a style here, and its parent SKU no SKU: it goes by the style's code. A real SKU stays as the shop writes it.
      sku: own ? styleCodeFrom(row.sku) : row.sku,
      parent: row.parent === '' ? '' : styleCodeFrom(row.parent),
      name: row.name,
      type: typeOf(says('type'), of?.name || row.name),
      colour,
      colourCode: colour === NO_COLOUR ? NO_COLOUR_CODE : '',
      size,
      gtin: own ? '' : row.gtin,
      season: says('season').slice(0, 20),
      style: styleCodeFrom(key),
      shopKind: kindToKeep(says('type'), of?.name || row.name),
      sizeList: '',
    }
    if (!own && size !== '' && size !== ONE_SIZE) sized.set(made.style, { key: made.style, kind: says('type').split(/[>|/]/).at(-1)!.trim(), words: `${says('type')} ${of?.name || row.name}`, sizes: [...(sized.get(made.style)?.sizes ?? []), size] })
    // The whole range of the product stands on its first row.
    const first = !begun.has(made.style)
    begun.add(made.style)
    return { rowNumber: row.rowNumber, first, made }
  })
  const lists = sizeListsOf([...sized.values()])
  const cells = rows.map(({ rowNumber, first, made }) => {
    const list = first ? lists.get(made.style) : undefined
    return { rowNumber, cells: parts.map((part) => (part === 'sizeList' && list ? listWords(list) : made[part]) || null) }
  })
  const notes = (
    [
      ['PRODUCTS', new Set(read.map((row) => row.parent || row.sku))],
      ['BRAND', new Set(read.filter((row) => row.brand).map((row) => row.parent || row.sku))],
      ['NO_PARENT', without.parent],
      ['NO_COLOUR', without.colour],
      ['SKU_NO_COLOUR', without.someColour],
      ['ONE_SIZE', without.size],
    ] as const
  ).flatMap(([code, products]) => (products.size > 0 ? [{ code, count: products.size }] : []))
  return { headers: parts.map((part) => COLUMN[part]), rows: cells, notes }
}

/** "2XL" and "XXL" are one size; "Taglia 52" is 52. For comparing only: what a size list calls it stays its name. */
export function sameSizeKey(size: string): string {
  const bare = foldWord(size).toUpperCase().replace(/^(TAGLIA|TG\.?|SIZE|MISURA)\s*/, '').replace(/\s+/g, '')
  const many = /^([2-6])X([LS])$/.exec(bare)
  return many ? `${'X'.repeat(Number(many[1]))}${many[2]}` : bare
}
