import { saidAlways } from '../../core/errors'
import type { PpeCategory, ProductType } from '../styles/rules'
import { sizeShown } from '../sizes/shown'

/**
 * owr-s4-5 step 3 (S4; brief owr-s4-server-B.md § 3 = C4; design prototype prod.js:140-143 `prodSheetSvg`, :180 the file name) —
 * the product sheet, pure: ONE A4 landscape page, for the office and for the customer's portal. Never a price, a cost or a margin
 * (no money comes in: the facts below hold none).
 *
 *   title      the product's name (bold)
 *   subtitle   office "<CODE> · product sheet"; portal "Product sheet" (no code)
 *   pictures   "Front" and "Back" (sheetPicturesOf below: the FRONT / BACK views, else the main picture and the next one; none or not
 *              JPEG/PNG: an empty tile "No picture")
 *   rows       TYPE (its product type's name, else the kind's word) · FAMILY (office "Our range" / "Made for <customer>"; portal "The
 *              factory’s range" / "Your design") · SIZES ("Made to measure", else the range "50 · 52 · 54", else "Not chosen yet") ·
 *              MATERIAL (the leathers "Kangaroo · Cowhide", else the main line's material, else "Not chosen yet",
 *              never a guess) · PROTECTION (protective kinds only: "CE class AA · EN 17092", else "Not chosen
 *              yet") · REVISION (office only: "Version 2 released · Version 3 draft")
 *   foot       "<company> · no price on this page"
 *   fileName   "<Name>-product-sheet.pdf" (letters and digits, the rest one "-")
 *
 * owr-s4-15b (look round 3 SP-4 "the page's sheet and the PDF are not the same paper"; design prod.js:142-143 ONE paper): the rows come
 * from ONE facts function, `sheetFactsOf` — the PDF says its parts in English (`sheetPaper`), the office page's preview says the SAME
 * parts in the page's language (web sheet-model). And the MATERIAL and the leather check read ONE rule, `mainMaterialNamesOf` (below).
 */

export type SheetDoor = 'office' | 'portal'

/** The kinds the design calls protective (prod.js PROTECTIVE: suit, jacket, gloves); a style made as PPE is one too. */
export const PROTECTIVE_TYPES: readonly ProductType[] = ['SUIT', 'JACKET', 'GLOVES']

/** The kind's word when the product has no product type of its own (design core.js KIND_WORD). */
export const TYPE_WORDS: Readonly<Record<ProductType, string>> = Object.freeze({ JACKET: 'Jacket', TROUSERS: 'Trousers', SUIT: 'Race suit', GLOVES: 'Gloves', VEST: 'Vest', OTHER: 'Other' })

export const SHEET_WORDS = Object.freeze({
  sheet: 'product sheet',
  portalSubtitle: 'Product sheet',
  front: 'Front',
  back: 'Back',
  noPicture: 'No picture',
  type: 'Type',
  family: 'Family',
  sizes: 'Sizes',
  material: 'Material',
  protection: 'Protection',
  revision: 'Version',
  ourRange: 'Our range',
  factoryRange: 'The factory’s range',
  yourDesign: 'Your design',
  madeToMeasure: 'Made to measure',
  oneSize: 'One size',
  notChosen: 'Not chosen yet',
  noRevision: 'No version yet',
  noPrice: 'no price on this page',
})

/** The paper in the reader's language: the words the product's page says (products, products-overview), so that page and paper are one. */
export type SheetLanguage = 'it' | 'en'
type WordPart = Exclude<SheetPart, { readonly text: string }>
interface PaperWords {
  readonly kinds: Readonly<Record<ProductType, string>>
  readonly labels: Readonly<Record<'type' | 'family' | 'sizes' | 'material' | 'protection' | 'revision', string>>
  readonly sheet: string
  readonly portalSubtitle: string
  readonly front: string
  readonly back: string
  readonly noPicture: string
  readonly noPrice: string
  readonly part: (part: WordPart) => string
}
const ITALIAN: PaperWords = Object.freeze({
  kinds: { JACKET: 'Giacca', TROUSERS: 'Pantaloni', SUIT: 'Tuta', GLOVES: 'Guanti', VEST: 'Gilet', OTHER: 'Altro' },
  labels: { type: 'Tipo', family: 'Famiglia', sizes: 'Taglie', material: 'Materiale', protection: 'Protezione', revision: 'Versione' },
  sheet: 'scheda prodotto',
  portalSubtitle: 'Scheda prodotto',
  front: 'Davanti',
  back: 'Dietro',
  noPicture: 'Nessuna immagine',
  noPrice: 'nessun prezzo in questa pagina',
  part: (part: WordPart) => {
    switch (part.word) {
      case 'kind':
        return ITALIAN.kinds[part.kind]
      case 'madeFor':
        return `Fatto per ${part.customer}`
      case 'ceClass':
        return `Classe CE ${part.ppeClass}`
      case 'released':
        return `Versione ${part.revision} rilasciata`
      case 'draft':
        return `Versione ${part.revision} bozza`
      case 'ourRange':
        return 'La nostra gamma'
      case 'factoryRange':
        return 'La gamma della fabbrica'
      case 'yourDesign':
        return 'Il vostro modello'
      case 'madeToMeasure':
        return 'Su misura'
      case 'oneSize':
        return 'Taglia unica'
      case 'noSizes':
        return 'Non ancora scelte'
      case 'noMaterial':
        return 'Non ancora scelto'
      case 'noClass':
        return 'Non ancora scelta'
      case 'noRevision':
        return 'Ancora nessuna versione'
    }
  },
})
const ENGLISH: PaperWords = Object.freeze({
  kinds: TYPE_WORDS,
  labels: { type: SHEET_WORDS.type, family: SHEET_WORDS.family, sizes: SHEET_WORDS.sizes, material: SHEET_WORDS.material, protection: SHEET_WORDS.protection, revision: SHEET_WORDS.revision },
  sheet: SHEET_WORDS.sheet,
  portalSubtitle: SHEET_WORDS.portalSubtitle,
  front: SHEET_WORDS.front,
  back: SHEET_WORDS.back,
  noPicture: SHEET_WORDS.noPicture,
  noPrice: SHEET_WORDS.noPrice,
  part: (part: WordPart) => englishPart(part),
})

export interface SheetFacts {
  readonly name: string
  readonly code: string
  readonly productType: ProductType
  /** Its product type's name ("Touring jacket"); null: none. */
  readonly typeName: string | null
  /** The customer the product is made for (its brand party's name); null: our range. */
  readonly customerName: string | null
  readonly sizes: readonly string[]
  /** Made to measure with no range (as the portal's Sizes say). */
  readonly madeToMeasure: boolean
  /** The leathers' names (the main one first), else the main line's material; empty: none. */
  readonly materials: readonly string[]
  readonly ppeCategory: PpeCategory | null
  readonly ppeStandard: string | null
  readonly ppeClass: string | null
  /** The newest released and the newest draft revision numbers (office only). */
  readonly released: number | null
  readonly draft: number | null
  /** The company's name for the foot (the trade name, else the legal name); null: none. */
  readonly companyName: string | null
}

export interface SheetRow {
  readonly label: string
  readonly value: string
}

export interface SheetPaper {
  readonly language: SheetLanguage
  /** "Product sheet", what the paper is. */
  readonly kind: string
  readonly title: string
  readonly subtitle: string
  readonly front: string
  readonly back: string
  readonly noPicture: string
  readonly rows: readonly SheetRow[]
  readonly foot: string
  readonly fileName: string
}

export const isProtective = (facts: Pick<SheetFacts, 'productType' | 'ppeCategory'>): boolean =>
  PROTECTIVE_TYPES.includes(facts.productType) || (facts.ppeCategory !== null && facts.ppeCategory !== 'NOT_PPE')

/** "EN 17092-4:2020" → "EN 17092" (the design names the standard, not its part and edition). */
export function standardWord(standard: string | null): string | null {
  const match = standard === null ? null : /^\s*(EN\s*(?:ISO\s*)?\d+)/i.exec(standard)
  return match ? match[1]!.replace(/\s+/g, ' ').toUpperCase() : standard === null || standard.trim() === '' ? null : standard.trim()
}

/** A picture the sheet may take: its view (FRONT · BACK · DETAIL; none: a picture of no view) and whether it is the main one. */
export interface SheetPictureFacts {
  readonly id: string
  readonly view?: 'FRONT' | 'BACK' | 'DETAIL' | null
  readonly isMain: boolean
}

/**
 * owr-s4-14b (look SP-4: the PDF drew "No picture" in both tiles while the page's Design card showed the front picture — the PDF took only
 * pictures marked FRONT / BACK, the page the main picture; design prod.js:143 Front + Back): the sheet's two pictures, ONE rule for the
 * page's preview and the PDF. `pictures` come in the caller's order (the gallery's order; the PDF puts the revision's own first):
 *   front  the first FRONT picture, else the main picture, else the first picture (never a BACK or a DETAIL one)
 *   back   the first BACK picture, else the next picture of no view (never the front again, never a DETAIL one)
 * Null: none.
 */
export function sheetPicturesOf<P extends SheetPictureFacts>(pictures: readonly P[]): { front: P | null; back: P | null } {
  const plain = (picture: P) => picture.view !== 'BACK' && picture.view !== 'DETAIL'
  const front = pictures.find((picture) => picture.view === 'FRONT') ?? pictures.find((picture) => picture.isMain && plain(picture)) ?? pictures.find(plain) ?? null
  const back = pictures.find((picture) => picture.view === 'BACK' && picture.id !== front?.id) ?? pictures.find((picture) => (picture.view ?? null) === null && picture.id !== front?.id) ?? null
  return { front, back }
}

/** "Race suit 2027, blue" → "Race-suit-2027-blue-product-sheet.pdf" (design prod.js:180). */
export function sheetFileName(name: string): string {
  const stem = name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return stem === '' ? 'product-sheet.pdf' : `${stem}-product-sheet.pdf`
}

// ---- owr-s4-15b: ONE facts function for the page and the PDF ------------------------------------------------------------------------

/** One part of a row's value: a plain text (a name, the sizes, the standard), or one of the sheet's words — each reader says it. */
export type SheetPart =
  | { readonly text: string }
  | { readonly word: 'kind'; readonly kind: ProductType }
  | { readonly word: 'madeFor'; readonly customer: string }
  | { readonly word: 'ceClass'; readonly ppeClass: string }
  | { readonly word: 'released' | 'draft'; readonly revision: number }
  | { readonly word: 'ourRange' | 'factoryRange' | 'yourDesign' | 'madeToMeasure' | 'oneSize' | 'noSizes' | 'noMaterial' | 'noClass' | 'noRevision' }

export const SHEET_LABELS = ['type', 'family', 'sizes', 'material', 'protection', 'revision'] as const
export type SheetLabel = (typeof SHEET_LABELS)[number]

/** A row of the sheet: its label and its parts, joined by " · " ("CE class AA · EN 17092", "Version 1 released · Version 2 draft"). */
export interface SheetFact {
  readonly label: SheetLabel
  readonly parts: readonly SheetPart[]
}

/**
 * THE rows of the sheet (see the file's head), for both readers — values as the design (prod.js:142): TYPE the product type's name, else
 * the kind (C4: the list, the Overview, the sheet, the PDF and the Tech pack cover say the same — `typeWordOf`); SIZES "50 · 52 · 54";
 * MATERIAL the main material's names (`mainMaterialNamesOf`); PROTECTION "CE class AA · EN 17092" (the standard without its part and
 * edition, `standardWord`); REVISION "Version 1 released · Version 2 draft".
 */
export function sheetFactsOf(facts: SheetFacts, door: SheetDoor): SheetFact[] {
  const portal = door === 'portal'
  // Nobody said yet if it protects its rider: the paper says nothing about it, whatever its type.
  const protective = facts.ppeCategory !== null && isProtective(facts)
  const family: SheetPart =
    facts.customerName !== null ? (portal ? { word: 'yourDesign' } : { word: 'madeFor', customer: facts.customerName }) : portal ? { word: 'factoryRange' } : { word: 'ourRange' }
  const sizes: SheetPart = facts.madeToMeasure
    ? { word: 'madeToMeasure' }
    : facts.sizes.length === 1 && isOneSize(facts.sizes[0]!)
      ? { word: 'oneSize' }
      : facts.sizes.length > 0
        ? { text: sizeShown(facts.sizes.join(' · ')) }
        : { word: 'noSizes' }
  const material: SheetPart = facts.materials.length > 0 ? { text: facts.materials.join(' · ') } : { word: 'noMaterial' }
  const ppeClass = facts.ppeClass?.trim() ?? ''
  const standard = standardWord(facts.ppeStandard)
  const protection: SheetPart[] = ppeClass === '' ? [{ word: 'noClass' }] : [{ word: 'ceClass', ppeClass }, ...(standard === null ? [] : [{ text: standard }])]
  const revisions: SheetPart[] = [
    ...(facts.released !== null ? [{ word: 'released' as const, revision: facts.released }] : []),
    ...(facts.draft !== null ? [{ word: 'draft' as const, revision: facts.draft }] : []),
  ]
  return [
    { label: 'type', parts: [typeWordOf(facts)] },
    { label: 'family', parts: [family] },
    { label: 'sizes', parts: [sizes] },
    { label: 'material', parts: [material] },
    ...(protective ? [{ label: 'protection' as const, parts: protection }] : []),
    ...(portal ? [] : [{ label: 'revision' as const, parts: revisions.length > 0 ? revisions : [{ word: 'noRevision' as const }] }]),
  ]
}

/**
 * C4 (owr-s4-15b; design prod.js:243 PROD_SIZES.part = ['One size'], prodList "One size"): the codes a one-size scale names its only size
 * with ("ONE", "OS", "One size") — every screen and the PDF say the design's words "One size" for it, never the code.
 */
export const ONE_SIZE = /^(one|one ?size|os)$/i
export const isOneSize = (code: string): boolean => ONE_SIZE.test(code.trim())

/** C4 (owr-s4-15b): THE type word of a product — its product type's name ("Molded part"), else its kind (design core.js KIND_WORD). */
export const typeWordOf = (facts: Pick<SheetFacts, 'productType' | 'typeName'>): SheetPart => (facts.typeName?.trim() ? { text: facts.typeName.trim() } : { word: 'kind', kind: facts.productType })

/** A part in the PDF's English words. */
export function englishPart(part: SheetPart): string {
  if ('text' in part) return part.text
  switch (part.word) {
    case 'kind':
      return TYPE_WORDS[part.kind]
    case 'madeFor':
      return `Made for ${part.customer}`
    case 'ceClass':
      return `CE class ${part.ppeClass}`
    case 'released':
      return `Version ${part.revision} released`
    case 'draft':
      return `Version ${part.revision} draft`
    case 'ourRange':
      return SHEET_WORDS.ourRange
    case 'factoryRange':
      return SHEET_WORDS.factoryRange
    case 'yourDesign':
      return SHEET_WORDS.yourDesign
    case 'madeToMeasure':
      return SHEET_WORDS.madeToMeasure
    case 'oneSize':
      return SHEET_WORDS.oneSize
    case 'noRevision':
      return SHEET_WORDS.noRevision
    case 'noSizes':
    case 'noMaterial':
    case 'noClass':
      return SHEET_WORDS.notChosen
  }
}

// ---- owr-s4-15b: THE main material, and the leather check ---------------------------------------------------------------------------

/** A material line of the revision as the main-material rule reads it: its material's name and kind, and the main mark. */
export interface MainMaterialLine {
  readonly name: string
  readonly kind: string
  readonly isMain: boolean
}

/**
 * owr-s4-15b (look round 3 SP-7 / W80 / C4: "Ready for release" on the band while Materials said "No leather is chosen yet"; the Overview
 * and the sheet "Not chosen yet" while the Tech pack cover named "Seed cowhide 1.2 mm") — THE product's main material by name, ONE rule for
 * every place that names it or counts it: the release gate's leather check (`lacksLeather`), Materials (its head and Main material), the
 * Overview's Product facts, the page's sheet and its PDF, the portal's Sizes, the Tech pack cover and care label (design prod.js:81, :142,
 * techpack.js:79-80 read ONE `p.leathers`):
 *   1. the product's leathers — the rows of its leather group (the names the customer picks from on an order line, the main one first)
 *   2. else the main line's material (the line the customer's leather hangs on, whatever its kind)
 *   3. else the leather lines of the material list, in its order — a leather line names its leather (the design's main line of a
 *      protective product IS its leather line, mat.js:20 `main: i === 0 && PROTECTIVE && /leather/`)
 * Each name once, trimmed. Empty: no material is chosen.
 */
export function mainMaterialNamesOf(leathers: readonly { readonly name: string }[], lines: readonly MainMaterialLine[]): string[] {
  const once = (names: readonly string[]): string[] => [...new Set(names.map((name) => name.trim()).filter((name) => name !== ''))]
  const rows = once(leathers.map((leather) => leather.name))
  if (rows.length > 0) return rows
  const main = once(lines.filter((line) => line.isMain).map((line) => line.name))
  if (main.length > 0) return main.slice(0, 1)
  return once(lines.filter((line) => line.kind === 'LEATHER').map((line) => line.name))
}

/** The release gate's own words for the leather check (the screens say it in their words: "No material is chosen", mat.js:49). */
export const NO_LEATHER_MESSAGE = saidAlways('No leather is chosen yet: the product cannot be released. Put its leather in the material list, or choose it in Materials › Main material.', 'La pelle non è ancora scelta: il prodotto non si può rilasciare. Mettila nella lista dei materiali, o sceglila in Materiali › Materiale principale.')

/**
 * The leather check (design prod.js:35 prodGaps "No material is chosen" for a PROTECTIVE kind; mat.js:49 "No leather is chosen yet: the
 * product cannot be released."): a protective product (isProtective: suit, jacket, gloves, or a style made as PPE — the same test that
 * makes the sheet say "Not chosen yet") whose main material (`mainMaterialNamesOf`) is not chosen. The release gate
 * holds a draft with it (one "thing before release" on the list, the band and the Overview); Materials says it on a draft.
 */
export const lacksLeather = (facts: Pick<SheetFacts, 'productType' | 'ppeCategory'>, names: readonly string[]): boolean => isProtective(facts) && names.length === 0

export function sheetPaper(facts: SheetFacts, door: SheetDoor, language: SheetLanguage = 'en'): SheetPaper {
  const portal = door === 'portal'
  const w = language === 'it' ? ITALIAN : ENGLISH
  const rows: SheetRow[] = sheetFactsOf(facts, door).map((fact) => ({ label: w.labels[fact.label], value: fact.parts.map((part) => ('text' in part ? part.text : w.part(part))).join(' · ') }))
  const { noPrice } = w
  return {
    language,
    kind: w.portalSubtitle,
    title: facts.name,
    subtitle: portal ? w.portalSubtitle : `${facts.code} · ${w.sheet}`,
    front: w.front,
    back: w.back,
    noPicture: w.noPicture,
    rows,
    foot: facts.companyName ? `${facts.companyName} · ${noPrice}` : `${noPrice.charAt(0).toUpperCase()}${noPrice.slice(1)}`,
    fileName: sheetFileName(facts.name),
  }
}

/** Every word the paper prints (the wall test reads these: never a "€", never a figure with decimals). */
export const paperTexts = (paper: SheetPaper): string[] => [paper.title, paper.subtitle, paper.front, paper.back, paper.noPicture, ...paper.rows.flatMap((row) => [row.label.toUpperCase(), row.value]), paper.foot]
