'use client'

import { useRef, type CSSProperties, type ReactElement } from 'react'
import { Printer, X } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Spinner } from '@nexus/ui/primitives'
import { BasketCardPrint } from '../../card/BasketCardPrint'
import { formatDate } from '../../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../../lib/i18n/provider'
import { codeBoxOf, codePlaceOf, frameOf, type PercentBox, type SheetCardModel, type SheetPageModel } from '../model'
import { CodeBox } from '../../view/CodeBox'
import { usePaperScale } from '../paper-scale'
import '../print-sheet.css'

/**
 * owb-ss4 step 4.2 — the ONE print sheet, drawn over the page (its container puts it in a portal on <body>): a bar on screen (what
 * prints, Print, Close; hidden on paper), then one A4 page per design page — the mockup page whole, the QR of the work order number at
 * its place, from print 2 on "Print N · date" in its foot — and the basket cards, 2 × 4 per A4 sheet: QR of the BN code, the basket
 * number big, the picture, the customer CODE, the due date, the steps (number, English, Urdu shaped by the browser inside <bdi>) each with
 * a box for a pen tick. On paper it is black on white (print-sheet.css `@media print`). Draws its model; fetches nothing.
 */

export interface PrintSheetViewModel {
  readonly state: 'reading' | 'failed' | 'ready'
  /** Why it could not be read (a `shipments` word: problem.read.*). */
  readonly problem: string | null
  readonly title: { readonly key: string; readonly params: Readonly<Record<string, string>> } | null
  /** owb-ss-lm2d: the customer's CODE (never the name), at the head of each page, as the prototype's printed page. */
  readonly customerCode: string
  /** owb-ss4b: `pageMm` — the design page's own size, once drawn (the code is placed in it, as Place the scan code places it). */
  readonly pages: readonly (SheetPageModel & { readonly src: string | null; readonly pageMm: { readonly widthMm: number; readonly heightMm: number } | null; readonly failed: boolean; readonly qrSrc: string | null })[]
  readonly cardSheets: readonly (readonly (SheetCardModel & { readonly pictureSrc: string | null; readonly qrSrc: string | null })[])[]
  /** Pictures and codes still drawing (Print waits for them). */
  readonly drawing: boolean
}

export interface PrintSheetViewActions {
  readonly onPrint?: () => void
  readonly onClose?: () => void
}

const pct = (box: PercentBox): CSSProperties => ({ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` })

export function PrintSheetView({ model, actions = {} }: { model: PrintSheetViewModel; actions?: PrintSheetViewActions }): ReactElement {
  const t = useT('print-start')
  const s = useT('shipments')
  const list = useRef<HTMLDivElement>(null)
  const scale = usePaperScale(list, model.state === 'ready')
  const cards = model.cardSheets.reduce((sum, sheet) => sum + sheet.length, 0)
  return (
    <div className="fw-psheet" role="dialog" aria-modal="true" aria-label={model.title ? t(model.title.key, model.title.params) : t('sheet.title')}>
      <div className="fw-psheet-bar">
        <span className="fw-psheet-bar-t">
          <b>{model.title ? t(model.title.key, model.title.params) : t('sheet.title')}</b>
          {model.state === 'ready' ? <span className="fw-psheet-mu">{[t('sheet.pages', { count: model.pages.length }), t('sheet.cards', { count: cards })].join(' · ')}</span> : null}
        </span>
        {model.drawing && model.state === 'ready' ? (
          <span className="fw-psheet-mu" role="status">
            <Spinner size={14} /> {t('sheet.drawing')}
          </span>
        ) : null}
        <Button size="sm" variant="primary" heldReason={model.state !== 'ready' ? t('sheet.waitRead') : model.drawing ? t('sheet.drawing') : null} onClick={() => actions.onPrint?.()}>
          <Printer size={14} aria-hidden /> {t('sheet.print')}
        </Button>
        <Button size="sm" onClick={() => actions.onClose?.()} aria-keyshortcuts="Escape">
          <X size={14} aria-hidden /> {t('sheet.close')}
        </Button>
      </div>
      {model.state === 'reading' ? (
        <p className="fw-psheet-mu fw-psheet-pad" role="status">
          <Spinner size={14} /> {t('sheet.reading')}
        </p>
      ) : null}
      {model.state === 'failed' ? (
        <div className="fw-psheet-pad">
          <Banner tone="danger" title={t('sheet.failed')}>
            {model.problem ? s(model.problem) : null}
          </Banner>
        </div>
      ) : null}
      {model.state === 'ready' ? (
        <div ref={list} className="fw-psheet-paper-list" style={{ '--fw-psheet-scale': scale } as CSSProperties}>
          {model.pages.map((page) => (
            <DesignPage key={page.key} page={page} customerCode={model.customerCode} />
          ))}
          {model.cardSheets.map((sheet, index) => (
            <section key={`cards-${index}`} className="fw-psheet-paper fw-psheet-cards" aria-label={t('sheet.cardSheet', { n: index + 1 })}>
              {sheet.map((card) => (
                <BasketCard key={card.bundleId} card={card} />
              ))}
            </section>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function DesignPage({ page, customerCode }: { page: PrintSheetViewModel['pages'][number]; customerCode: string }): ReactElement {
  const t = useT('print-start')
  const locale = useLocale()
  // owb-ss4b: the design page whole and centred on the paper (its own shape), the code at its place in the page's own millimetres.
  const pageMm = page.pageMm
  // owb-ss-f1d (fix list 1): the line's measurement page is drawn the same way and named so.
  const name = page.measurements ? t('sheet.measurementsOf', { label: page.label }) : t('sheet.pageOf', { label: page.label, page: page.page })
  return (
    <section className="fw-psheet-paper fw-psheet-page" aria-label={name}>
      {page.src && pageMm ? (
        <div className="fw-psheet-frame" style={pct(frameOf(pageMm))}>
          <img className="fw-psheet-mockup" src={page.src} alt={name} />
          {/* owr-s3-25 (25A; prototype ui.js:220 qrLayer): the code in the design's box, its number (its basket's name, else the work order's) under it. */}
          {page.qrSrc ? (
            <CodeBox box={codeBoxOf(codePlaceOf(page.placement, pageMm, page.measurements ? 'MEASUREMENTS' : 'DESIGN'), pageMm)} number={page.codeWords} paper>
              <img className="fw-psheet-qr" src={page.qrSrc} alt={t('sheet.qrOf', { code: page.codeWords })} />
            </CodeBox>
          ) : null}
        </div>
      ) : null}
      {/* The customer's code and the piece at the head of a design page. A page of measures is the customer's own and begins at the top with its title: there they stand at the foot. */}
      {page.measurements ? null : (
        <span className="fw-psheet-head">
          <b>{customerCode}</b>
          <span>{page.label}</span>
        </span>
      )}
      {!page.src && !page.failed ? <span className="fw-psheet-wait">{t('sheet.drawing')}</span> : null}
      {page.failed ? <span className="fw-psheet-wait">{t('sheet.pageFailed')}</span> : null}
      <span className="fw-psheet-foot">
        <span>
          {/* A long foot is cut at its end: what finds the work stands first. */}
          {page.measurements ? [page.workOrderNumber, page.styleCode, page.label, customerCode, t('sheet.measurementPage')].join(' · ') : `${page.styleCode} · ${page.workOrderNumber}`}
        </span>
        {page.mark ? <b>{t('sheet.mark', { n: page.mark.printNo, day: formatDate(page.mark.at, { locale }) })}</b> : null}
      </span>
    </section>
  )
}

/** owb-ss-lm2d (prototype ui.js basketCardPrint): the ONE basket card part, at its paper size. */
function BasketCard({ card }: { card: PrintSheetViewModel['cardSheets'][number][number] }): ReactElement {
  const t = useT('print-start')
  const locale = useLocale()
  return (
    <article className="fw-psheet-card" aria-label={card.basketNo}>
      <BasketCardPrint
        paper
        code={card.qrSrc ? <img src={card.qrSrc} alt={t('sheet.qrOf', { code: card.code })} /> : null}
        basketNo={card.basketNo}
        label={[card.label, ...(card.toMeasure ? [t('sheet.toMeasure')] : []), ...(card.pieces > 1 ? [t('sheet.pieces', { count: card.pieces })] : [])].join(' · ')}
        customerCode={card.customerCode}
        due={card.dueDate ? t('sheet.due', { day: formatDate(card.dueDate, { locale }) }) : null}
        mark={card.mark ? t('sheet.mark', { n: card.mark.printNo, day: formatDate(card.mark.at, { locale }) }) : null}
        picture={card.pictureSrc ? <img src={card.pictureSrc} alt="" /> : null}
        steps={card.steps}
        routeLabel={t('start.card.route')}
      />
    </article>
  )
}
