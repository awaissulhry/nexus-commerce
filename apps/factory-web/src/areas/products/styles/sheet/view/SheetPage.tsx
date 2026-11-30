'use client'

import { useProductWords } from '../../record/product-words'
import type { ProductSheet, SheetValue } from '../sheet-model'
import { ProductSheetPage } from '../../../../../lib/product-sheet/ProductSheetPage'

/**
 * owb-pd4 step 4.2 + owb-pd-lm2 (look match A7; prototype prod.js prodSheetSvg: "ONE A4 page, for the screen and for the PDF. Never a
 * price") — the A4 page the Overview's Design section shows (owb-pd-lm18: drawn by the shared `lib/product-sheet` part, the customer's
 * product page draws the same), with the office's words: name, "CODE · product sheet", the pictures front and back, the facts, the foot.
 * owr-s4-15b (look SP-4): the facts function's parts in the page's language (sheet-model, the PDF's own rows), both picture slots (an
 * empty one "No picture", as the PDF's tile), the PDF's foot "<company> · no price on this page". It draws one model (sheet-model.ts, no
 * money in it) and fetches nothing. owr-s4-18 (A7): the print view that wrapped it (`?sheet=1&print=1`) is gone — the sheet is the PDF
 * the band's "Product sheet (PDF)" downloads.
 */
export function SheetPage({ model }: { model: ProductSheet }) {
  const { t, say: words } = useProductWords()
  const say = (value: SheetValue) => ('all' in value ? value.all.map(words).join(' · ') : words(value))
  return (
    <ProductSheetPage
      heading="h3"
      page={{
        label: t('sheet.label', { name: model.name }),
        name: model.name,
        subtitle: t('sheet.subtitle', { code: model.code }),
        facts: model.facts.map((fact) => ({ label: t(fact.label), value: say(fact.value) })),
        pictures: model.pictures.map((picture) => ({ src: picture.src, caption: picture.caption ?? t(picture.side === 'front' ? 'sheet.front' : 'sheet.back') })),
        noPicture: t('sheet.noPicture'),
        note: words(model.foot),
      }}
    />
  )
}
