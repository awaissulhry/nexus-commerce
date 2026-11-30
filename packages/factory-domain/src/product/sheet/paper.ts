import type { PpeCategory, ProductType } from '../styles/rules'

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
 *              MATERIAL (the leathers "Kangaroo · Cowhide", else the main line's material, else "Not chosen yet" for a protective
 *              kind and "Fabric" for another) · PROTECTION (protective kinds only: "CE class AA · EN 17092", else "Not chosen
 *              yet") · REVISION (office only: "Rev 2 released · Rev 3 draft")
 *   foot       "<company> · no price on this page"
 *   fileName   "<Name>-product-sheet.pdf" (letters and digits, the rest one "-")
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
  revision: 'Revision',
  ourRange: 'Our range',
  factoryRange: 'The factory’s range',
  yourDesign: 'Your design',
  madeToMeasure: 'Made to measure',
  notChosen: 'Not chosen yet',
  fabric: 'Fabric',
  noRevision: 'No revision yet',
  noPrice: 'no price on this page',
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

export function protectionWord(facts: Pick<SheetFacts, 'ppeClass' | 'ppeStandard'>): string {
  const ppeClass = facts.ppeClass?.trim() ?? ''
  if (ppeClass === '') return SHEET_WORDS.notChosen
  const standard = standardWord(facts.ppeStandard)
  return standard === null ? `CE class ${ppeClass}` : `CE class ${ppeClass} · ${standard}`
}

export function revisionWord(facts: Pick<SheetFacts, 'released' | 'draft'>): string {
  const parts = [facts.released !== null ? `Rev ${facts.released} released` : '', facts.draft !== null ? `Rev ${facts.draft} draft` : ''].filter((part) => part !== '')
  return parts.length === 0 ? SHEET_WORDS.noRevision : parts.join(' · ')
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

export function sheetPaper(facts: SheetFacts, door: SheetDoor): SheetPaper {
  const portal = door === 'portal'
  const protective = isProtective(facts)
  const family = facts.customerName !== null ? (portal ? SHEET_WORDS.yourDesign : `Made for ${facts.customerName}`) : portal ? SHEET_WORDS.factoryRange : SHEET_WORDS.ourRange
  const sizes = facts.madeToMeasure ? SHEET_WORDS.madeToMeasure : facts.sizes.length > 0 ? facts.sizes.join(' · ') : SHEET_WORDS.notChosen
  const material = facts.materials.length > 0 ? facts.materials.join(' · ') : protective ? SHEET_WORDS.notChosen : SHEET_WORDS.fabric
  const rows: SheetRow[] = [
    { label: SHEET_WORDS.type, value: facts.typeName ?? TYPE_WORDS[facts.productType] },
    { label: SHEET_WORDS.family, value: family },
    { label: SHEET_WORDS.sizes, value: sizes },
    { label: SHEET_WORDS.material, value: material },
    ...(protective ? [{ label: SHEET_WORDS.protection, value: protectionWord(facts) }] : []),
    ...(portal ? [] : [{ label: SHEET_WORDS.revision, value: revisionWord(facts) }]),
  ]
  const noPrice = SHEET_WORDS.noPrice
  return {
    title: facts.name,
    subtitle: portal ? SHEET_WORDS.portalSubtitle : `${facts.code} · ${SHEET_WORDS.sheet}`,
    front: SHEET_WORDS.front,
    back: SHEET_WORDS.back,
    noPicture: SHEET_WORDS.noPicture,
    rows,
    foot: facts.companyName ? `${facts.companyName} · ${noPrice}` : `${noPrice.charAt(0).toUpperCase()}${noPrice.slice(1)}`,
    fileName: sheetFileName(facts.name),
  }
}

/** Every word the paper prints (the wall test reads these: never a "€", never a figure with decimals). */
export const paperTexts = (paper: SheetPaper): string[] => [paper.title, paper.subtitle, paper.front, paper.back, paper.noPicture, ...paper.rows.flatMap((row) => [row.label.toUpperCase(), row.value]), paper.foot]
