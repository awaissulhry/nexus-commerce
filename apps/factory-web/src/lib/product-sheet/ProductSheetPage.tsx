'use client'

import { StoreImage } from '../store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { ImageOff } from 'lucide-react'
import './product-sheet.css'

/**
 * owb-pd-lm18 (look match A4, A7, A9; prototype prod.js prodSheetSvg: "ONE A4 page, for the screen and for the PDF. Never a price") —
 * the Product sheet page, drawn by both doors from words they resolved: the office (Overview's Design section) and
 * the customer's product page (no code, no revision). Name, the line under it, a rule, the pictures front and back with their captions
 * (or one quiet line when there is none), the facts in a column (small-capital labels), the foot. It fetches nothing and holds no money
 * field: what a door passes is all it shows.
 */
export interface ProductSheetPageModel {
  /** The page's accessible name ("Product sheet of …"). */
  label: string
  name: string
  /** "CODE · product sheet" (office) or "Product sheet" (customer). */
  subtitle: string
  facts: ReadonlyArray<{ label: string; value: string }>
  /**
   * The pictures with their captions. owr-s4-15b (look SP-4; design prod.js:143 Front + Back, the PDF's empty tile "No picture"): a slot
   * whose src is null is an empty tile that says `noPicture` under its caption — the office passes both slots always.
   */
  pictures: ReadonlyArray<{ src: string | null; caption: string }>
  /** Said when there is no picture yet (the whole row, or an empty slot). */
  noPicture: string
  /** The foot ("This sheet never shows a price."). */
  note: string
}

export function ProductSheetPage({ page, heading }: { page: ProductSheetPageModel; heading: 'h1' | 'h2' | 'h3' }) {
  const Title = heading
  return (
    <article className="fw-pd-sheet" aria-label={page.label}>
      <header className="fw-pd-sheet-head">
        <Title className="fw-pd-sheet-title">{page.name}</Title>
        <p className="fw-pd-sheet-sub">{page.subtitle}</p>
      </header>
      <div className="fw-pd-sheet-top">
        <div className="fw-pd-sheet-pics">
          {page.pictures.length === 0 ? (
            <p className="fw-pd-sheet-none">
              <ImageOff size={16} aria-hidden /> {page.noPicture}
            </p>
          ) : (
            page.pictures.map((picture, index) =>
              picture.src ? (
                <figure key={`${index}:${picture.src}`} className="fw-pd-sheet-pic">
                  <StoreImage src={picture.src} alt={picture.caption} />
                  <figcaption>{picture.caption}</figcaption>
                </figure>
              ) : (
                <figure key={`${index}:none`} className="fw-pd-sheet-pic">
                  <span className="fw-pd-sheet-empty">
                    <ImageOff size={20} aria-hidden />
                    <span>{page.noPicture}</span>
                  </span>
                  <figcaption>{picture.caption}</figcaption>
                </figure>
              ),
            )
          )}
        </div>
        <dl className="fw-pd-sheet-facts">
          {page.facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="fw-pd-sheet-note">{page.note}</p>
    </article>
  )
}
