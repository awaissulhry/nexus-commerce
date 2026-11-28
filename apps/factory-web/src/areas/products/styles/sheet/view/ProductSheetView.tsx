'use client'

import { ImageOff } from 'lucide-react'
import { Skeleton } from '@nexus/ui/primitives'
import { WithMessages } from '../../../../../record-panels/i18n'
import { PRODUCT_NS, useProductWords } from '../../record/product-words'
import type { ProductSheet, SheetValue } from '../sheet-model'
import '../sheet.css'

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
 * The A4 page itself (landscape): name, "CODE · product sheet", a rule, the pictures front and back with their captions, the facts in
 * a column (small capitals labels), the foot "This sheet never shows a price." The Design section draws it at its width; print at A4.
 */
export function SheetPage({ model, heading }: { model: ProductSheet; heading: 'h1' | 'h3' }) {
  const { t, say: words } = useProductWords()
  const say = (value: SheetValue) => ('all' in value ? value.all.map(words).join(' · ') : words(value))
  const Title = heading
  return (
    <article className="fw-pd-sheet" aria-label={t('sheet.label', { name: model.name })}>
      <header className="fw-pd-sheet-head">
        <Title className="fw-pd-sheet-title">{model.name}</Title>
        <p className="fw-pd-sheet-sub">{t('sheet.subtitle', { code: model.code })}</p>
      </header>
      <div className="fw-pd-sheet-top">
        <div className="fw-pd-sheet-pics">
          {model.pictures.length === 0 ? (
            <p className="fw-pd-sheet-none">
              <ImageOff size={16} aria-hidden /> {t('sheet.noPicture')}
            </p>
          ) : (
            model.pictures.map((picture, index) => (
              <figure key={picture.src} className="fw-pd-sheet-pic">
                <img src={picture.src} alt={picture.caption ?? t(index === 0 ? 'sheet.front' : 'sheet.back')} />
                <figcaption>{picture.caption ?? t(index === 0 ? 'sheet.front' : 'sheet.back')}</figcaption>
              </figure>
            ))
          )}
        </div>
        <dl className="fw-pd-sheet-facts">
          {model.facts.map((fact) => (
            <div key={fact.label}>
              <dt>{t(fact.label)}</dt>
              <dd>{say(fact.value)}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="fw-pd-sheet-note">{t('sheet.noPrice')}</p>
    </article>
  )
}
