'use client'

import { Skeleton } from '@nexus/ui/primitives'
import { WithMessages } from '../../../../../record-panels/i18n'
import { PRODUCT_NS, useProductWords } from '../../record/product-words'
import type { ProductSheet, SheetValue } from '../sheet-model'
import { ProductSheetPage } from '../../../../../lib/product-sheet/ProductSheetPage'

/**
 * owb-pd4 step 4.2 + owb-pd-lm2 (look match A7; prototype prod.js prodSheetSvg: "ONE A4 page, for the screen and for the PDF. Never a
 * price") — the Product sheet in the Office's print view (`?sheet=1&print=1`, a new tab from the band's "Product sheet (PDF)"): the
 * shell's paper head names the company and who printed it when; the page is the one the Overview's Design section shows. The browser
 * prints it or saves it as PDF. It draws one model (sheet-model.ts, no money in it) and fetches nothing.
 */
export function ProductSheetView({ model }: { model: ProductSheet | null }) {
  return (
    <WithMessages namespaces={['products', PRODUCT_NS]}>
      {model ? (
        <div className="fw-pd-print">
          <SheetPage model={model} heading="h1" />
        </div>
      ) : (
        <div className="fw-pd-sheet" aria-busy="true">
          <Skeleton width={320} height={28} />
          <Skeleton height={260} />
        </div>
      )}
    </WithMessages>
  )
}

/**
 * The A4 page itself (owb-pd-lm18: drawn by the shared `lib/product-sheet` part, the customer's product page draws the same): the office's
 * words — name, "CODE · product sheet", the pictures front and back, the facts, the foot. owr-s4-15b (look SP-4): the facts function's parts
 * in the page's language (sheet-model, the PDF's own rows), both picture slots (an empty one "No picture", as the PDF's tile), the PDF's
 * foot "<company> · no price on this page".
 */
export function SheetPage({ model, heading }: { model: ProductSheet; heading: 'h1' | 'h3' }) {
  const { t, say: words } = useProductWords()
  const say = (value: SheetValue) => ('all' in value ? value.all.map(words).join(' · ') : words(value))
  return (
    <ProductSheetPage
      heading={heading}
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
