import type { StylePicturesView } from '@nexus/factory-domain/product/images/contracts'
import type { StyleView } from '../api'
import { pictureSrc } from '../record/gallery/gallery-model'
import { madeForOf, mainPicturesOf } from '../record/product-model'
import { draftOf, releasedOf } from '../model'
import { revisionWords } from '../list/list-model'

/**
 * owb-pd4 step 4.2 + owb-pd-lm1/lm2 (look match A4 + A7, prototype prod.js prodSheetSvg) — the Product sheet: ONE landscape A4 page of a
 * product, the same page in the Overview's Design section and in the print view (the browser prints it or saves it as PDF): its name,
 * "CODE · product sheet", the design pictures front and back, and six facts — type, family, sizes, material, protection, revision.
 * Built only from reads that carry no money (the product, its pictures, the main material's name): the sheet has no price, cost or
 * margin key, whoever opens it.
 */

/** A key of the products-overview catalogue (or of the products one, by its first part: useProductWords' `say`) and its params. */
export interface SheetWords {
  key: string
  params?: Record<string, string | number>
}

/** A fact's value: words, a plain text, or several words joined by " · " (the revisions: "Rev 1 released · Rev 2 draft"). */
export type SheetValue = SheetWords | { text: string } | { all: SheetWords[] }

export interface ProductSheet {
  name: string
  code: string
  facts: Array<{ label: string; value: SheetValue }>
  pictures: Array<{ src: string; caption: string | null }>
}

export interface SheetInput {
  style: StyleView
  gallery: StylePicturesView | null
  /** The main material's name (the BOM's main line), or null: none marked, or the person does not read the BOM. */
  material: string | null
  locale: 'it' | 'en'
}

export function productSheetOf(input: SheetInput): ProductSheet {
  const { style, locale } = input
  const sizes: SheetWords | { text: string } =
    style.sizes.length > 0 ? { text: style.sizes.join(' · ') } : style.mtmAllowed ? { key: 'sheet.mtm' } : { key: 'sheet.noSizes' }
  const protection: SheetWords | { text: string } =
    style.ppeCategory === 'NOT_PPE'
      ? { key: 'sheet.notPpe' }
      : style.ppeClass
        ? { key: style.ppeStandard ? 'sheet.ceClassStandard' : 'sheet.ceClass', params: { class: style.ppeClass, standard: style.ppeStandard ?? '' } }
        : { key: 'sheet.noClass' }
  const released = releasedOf(style.revisions)?.revision ?? null
  const draft = draftOf(style.revisions)?.revision ?? null
  const revision = revisionWords({ releasedRevision: released, draftRevision: draft })
  return {
    name: style.nameI18n?.[locale]?.trim() || style.name,
    code: style.code,
    facts: [
      { label: 'sheet.type', value: { key: `productType.${style.productType}` } },
      { label: 'sheet.family', value: madeForOf(style) },
      { label: 'sheet.sizes', value: sizes },
      ...(input.material ? [{ label: 'sheet.material', value: { text: input.material } }] : []),
      { label: 'sheet.protection', value: protection },
      ...(revision.length > 0 ? [{ label: 'sheet.revisionLabel', value: { all: revision } }] : []),
    ],
    pictures: mainPicturesOf(input.gallery).flatMap((picture) => {
      const src = pictureSrc(picture)
      return src ? [{ src, caption: picture.caption }] : []
    }),
  }
}
