import type { StylePicturesView } from '@nexus/factory-domain/product/images/contracts'
import { sheetFactsOf, sheetPicturesOf, type SheetFacts, type SheetPart } from '@nexus/factory-domain/product/sheet/paper'
import type { StyleView } from '../api'
import { ordered, pictureSrc } from '../record/gallery/gallery-model'
import { draftOf, releasedOf } from '../model'

/**
 * owb-pd4 step 4.2 + owb-pd-lm1/lm2 (look match A4 + A7, prototype prod.js prodSheetSvg) — the Product sheet: ONE landscape A4 page of a
 * product, the same page in the Overview's Design section and in the print view (the browser prints it or saves it as PDF): its name,
 * "CODE · product sheet", the design pictures front and back, and six facts — type, family, sizes, material, protection, revision.
 * Built only from reads that carry no money (the product, its pictures, the main material's name): the sheet has no price, cost or
 * margin key, whoever opens it.
 *
 * owr-s4-15b (look round 3 SP-4: TYPE "Jacket" vs "Seed touring jacket", "EN 17092-3:2020" vs "EN 17092", an empty Back slot only in the
 * PDF, other foot words; design prod.js:142-143 ONE paper): the facts are factory-domain product/sheet/paper `sheetFactsOf` — the SAME
 * function the PDF prints (api product/sheet) — said here in the page's language; the two picture slots Front and Back always (an empty
 * one says "No picture", as the PDF's tile); the foot "<company> · no price on this page", as the PDF's.
 */

/** A key of the products-overview catalogue (or of the products one, by its first part: useProductWords' `say`) and its params. */
export interface SheetWords {
  key: string
  params?: Record<string, string | number>
}

/** A fact's value: words, a plain text, or several words joined by " · " ("CE class AA · EN 17092", "Rev 1 released · Rev 2 draft"). */
export type SheetValue = SheetWords | { text: string } | { all: Array<SheetWords | { text: string }> }

export interface ProductSheet {
  name: string
  code: string
  facts: Array<{ label: string; value: SheetValue }>
  /** Always the two slots, Front then Back; src null: no picture (an empty tile). */
  pictures: Array<{ src: string | null; caption: string | null; side: 'front' | 'back' }>
  /** The foot: "<company> · no price on this page" (the PDF's words), or "No price on this page" with no company known. */
  foot: SheetWords
}

export interface SheetInput {
  style: StyleView
  gallery: StylePicturesView | null
  /**
   * owr-s4-14b → owr-s4-15b (look SP-4 / SP-7 / C4): the main material by name as the PDF names it — the leathers read's `mainMaterial`
   * (the ONE rule, factory-domain sheet/paper mainMaterialNamesOf); empty or null: none known (the row then says "Not chosen yet", or
   * "Fabric" for a product that is not protective, as the PDF).
   */
  materials: readonly string[] | null
  /** The factory that makes it, for the foot (areas/products/styles/maker factoryNameOf — the PDF's company); null: none known. */
  company: string | null
  locale: 'it' | 'en'
}

/** The page's labels of the facts function's rows (products-overview `sheet.*`). */
const LABEL: Readonly<Record<string, string>> = { type: 'sheet.type', family: 'sheet.family', sizes: 'sheet.sizes', material: 'sheet.material', protection: 'sheet.protection', revision: 'sheet.revisionLabel' }

/** One part of the facts function in the page's words (the PDF says the same part in English, sheet/paper englishPart). */
export function sheetPartWords(part: SheetPart): SheetWords | { text: string } {
  if ('text' in part) return { text: part.text }
  switch (part.word) {
    case 'kind':
      return { key: `productType.${part.kind}` }
    case 'madeFor':
      return { key: 'family.madeFor', params: { customer: part.customer } }
    case 'ceClass':
      return { key: 'sheet.ceClass', params: { class: part.ppeClass } }
    case 'released':
      return { key: 'list.rev.released', params: { revision: part.revision } }
    case 'draft':
      return { key: 'list.rev.draft', params: { revision: part.revision } }
    case 'ourRange':
      return { key: 'family.ourRange' }
    case 'factoryRange':
      return { key: 'sheet.factoryRange' }
    case 'yourDesign':
      return { key: 'sheet.yourDesign' }
    case 'madeToMeasure':
      return { key: 'sheet.mtm' }
    case 'oneSize':
      return { key: 'list.oneSize' }
    case 'noSizes':
      return { key: 'sheet.noSizes' }
    case 'noMaterial':
      return { key: 'sheet.noMaterial' }
    case 'fabric':
      return { key: 'sheet.fabric' }
    case 'noClass':
      return { key: 'sheet.noProtection' }
    case 'noRevision':
      return { key: 'sheet.noRevision' }
  }
}

/** The facts the domain's sheet reads, from the page's reads (the same fields the API's sheet reads from the database). */
export function sheetFactsInput(input: Pick<SheetInput, 'style' | 'materials' | 'company'>): SheetFacts {
  const { style } = input
  return {
    name: style.name,
    code: style.code,
    productType: style.productType,
    typeName: style.typeName ?? null,
    customerName: style.brand?.name ?? null,
    sizes: [...style.sizes],
    madeToMeasure: style.mtmAllowed && style.sizes.length === 0,
    materials: [...(input.materials ?? [])],
    ppeCategory: style.ppeCategory,
    ppeStandard: style.ppeStandard,
    ppeClass: style.ppeClass,
    released: releasedOf(style.revisions)?.revision ?? null,
    draft: draftOf(style.revisions)?.revision ?? null,
    companyName: input.company,
  }
}

export function productSheetOf(input: SheetInput): ProductSheet {
  const { style, locale } = input
  const facts = sheetFactsOf(sheetFactsInput(input), 'office')
  const { front, back } = picturesOf(input.gallery)
  return {
    name: style.nameI18n?.[locale]?.trim() || style.name,
    code: style.code,
    facts: facts.map((fact) => ({ label: LABEL[fact.label]!, value: fact.parts.length === 1 ? sheetPartWords(fact.parts[0]!) : { all: fact.parts.map(sheetPartWords) } })),
    // owr-s4-14b (look SP-4): the front and the back by the domain's ONE rule (product/sheet/paper sheetPicturesOf) — the PDF takes the same.
    // owr-s4-15b (look SP-4; design prod.js:143 Front + Back): both slots always, an empty one is the PDF's "No picture" tile.
    pictures: [
      { side: 'front' as const, src: front ? pictureSrc(front) : null, caption: front?.caption ?? null },
      { side: 'back' as const, src: back ? pictureSrc(back) : null, caption: back?.caption ?? null },
    ],
    foot: input.company ? { key: 'sheet.foot', params: { company: input.company } } : { key: 'sheet.noPrice' },
  }
}

/** The sheet's front and back pictures (only pictures with an address), in the gallery's order, by the domain's ONE rule. */
function picturesOf(view: StylePicturesView | null): { front: StylePicturesView['pictures'][number] | null; back: StylePicturesView['pictures'][number] | null } {
  if (!view) return { front: null, back: null }
  return sheetPicturesOf(ordered(view).filter((picture) => picture.look !== null && pictureSrc(picture) !== null))
}
