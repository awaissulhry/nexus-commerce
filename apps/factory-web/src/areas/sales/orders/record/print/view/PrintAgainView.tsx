'use client'

import type { ReactElement, ReactNode } from 'react'
import { AlertTriangle, ArrowLeftRight, Check, CheckCheck, Info, Plus, Printer, ScanLine, Search, X } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { FilterChip, Input, Pill } from '@nexus/ui/primitives'
import type { AgainReason, PrintPreview, SheetCard } from '../api'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { PartReading } from '../../../../../../lib/record-sections/Kit'
import { WindowShell } from '../../../../../../lib/window-shell/view/WindowShell'
import { A4_UPRIGHT, AGAIN_REASON_KEYS, againPiecesOf, codeWordsOf, NOTE_MAX, type AgainForm, type AgainPage, type Said } from '../model'
import type { PageMm, Place } from '../place/model'
import { PageThumb } from './PageThumb'
import '../print.css'

/**
 * owb-ss4 step 4.3, owb-ss-lm2b (look match; prototype reprint.js `reprintModal`; design plan § 5zj B; settle L7) — the window "Print
 * again", drawn with the ONE window frame as the prototype draws it: "**Nothing starts, and no basket moves.** The scan codes stay the
 * same. …" · "Why do you print again? One tap." Lost · Damaged · A small change · One more copy · for a small change the words (needed,
 * ≤ 140) and what the floor sees · "The pages" with "2 of 2 ticked · tap a page to tick it", one block a piece ("1 basket on the floor")
 * with a tile a page (the page drawn with its code; a tap ticks it; "prints as print 2" / "printed once · stays as it is"; Print · Move
 * the code) · "The basket cards" (All · None; one chip a card, "printed 2 times", "page lost") · "Printed again before" · at the foot's
 * left what is still missing, and the ONE act "Print again · 2 pages, 1 card". Draws its model; fetches nothing.
 */

/** A page of a piece as drawn: its picture and size (null while it draws), the place of its code, how many times it printed. */
export interface AgainPageView extends AgainPage {
  readonly drawn: ({ readonly src: string } & PageMm) | null
  readonly drawFailed: boolean
  readonly saved: Place | null
  /** How many times this page printed (1: only at the start). */
  readonly printNo: number
}

export interface PrintAgainViewModel {
  readonly open: boolean
  /** owr-s2-30 (M-118): `notPrinted` — the order was never printed (the preview's printedAt is null): the design's words only. */
  readonly state: 'reading' | 'failed' | 'notPrinted' | 'ready'
  /** Why it could not be read (a `shipments` word: problem.read.*). */
  readonly readProblem: string | null
  readonly pages: readonly AgainPageView[]
  readonly cards: readonly SheetCard[]
  /** The cards could not be read (the pages still print). */
  readonly cardsMissing: boolean
  readonly form: AgainForm
  readonly held: Said | null
  readonly busy: boolean
  /** A refused print, in the Warehouse's refusal words (`shipments`: problem.write.*), with the API's sentence. */
  readonly writeProblem: { readonly key: string; readonly detail: string | null } | null
  /** owb-ss-lm2b: "Printed again before" (newest first). */
  readonly before: PrintPreview['printedAgain']
  /** owb-ss-lm2b: "Move the code" opens Place the scan code (production.print.start). */
  readonly mayPlace: boolean
}

export interface PrintAgainViewActions {
  readonly onClose: () => void
  readonly onForm?: (form: AgainForm) => void
  readonly onTickPage?: (key: string) => void
  readonly onTickCard?: (bundleId: string) => void
  readonly onAllCards?: (all: boolean) => void
  readonly onPrint?: () => void
  /** owb-ss-lm2b: Place the scan code, at this piece. */
  /** Move the code: Place the scan code at this piece, on this page (owr-s3-6: its design page or its measurement page). */
  readonly onPlace?: (salesOrderLineId: string, kind: 'DESIGN' | 'MEASUREMENTS') => void
}

const NO_ACTIONS: PrintAgainViewActions = Object.freeze({ onClose: () => undefined })

const REASON_ICON: Readonly<Record<AgainReason, ReactNode>> = Object.freeze({
  LOST: <Search size={14} aria-hidden />,
  DAMAGED: <AlertTriangle size={14} aria-hidden />,
  SMALL_CHANGE: <ArrowLeftRight size={14} aria-hidden />,
  ONE_MORE_COPY: <Plus size={14} aria-hidden />,
})

export function PrintAgainView({ model, actions = NO_ACTIONS }: { model: PrintAgainViewModel; actions?: PrintAgainViewActions }): ReactElement {
  const t = useT('print-start')
  const s = useT('shipments')
  const { form } = model
  const act =
    model.state === 'ready'
      ? {
          words: t('again.actCount', { pages: t('again.n.pages', { count: form.pages.size }), cards: t('again.n.cards', { count: form.cards.size }) }),
          icon: <Printer size={14} aria-hidden />,
          onAct: () => actions.onPrint?.(),
          held: model.held ? t(model.held.key, model.held.params) : null,
          busy: model.busy,
        }
      : null
  // At the foot's left, what is still missing (the act holds with the same words).
  const missing =
    model.state === 'ready' && model.held && model.held.key.startsWith('again.held.') ? (
      <span className="fw-print-foot-hint">
        <Info size={14} aria-hidden /> {t(model.held.key, model.held.params)}
      </span>
    ) : undefined
  return (
    <WindowShell open={model.open} onClose={actions.onClose} title={t('again.title')} act={act} more={missing} size="xl" width={860 /* owr-s2-24: P/reprint.js:37 modalShell(…, true) `.modal.wide` */} icon={Printer} tone="violet">
      <div className="fw-pwin">
        {model.state === 'reading' ? <PartReading rows={4} /> : null}
        {model.state === 'failed' ? <Banner tone="danger" title={t('again.readFailed')}>{model.readProblem ? s(model.readProblem) : null}</Banner> : null}
        {/* owr-s2-30 (M-118; prototype app.js:229 rpNoWord): never printed — nothing to print again, the way to the first print in words. */}
        {model.state === 'notPrinted' ? <Banner tone="info">{t('again.notPrinted')}</Banner> : null}
        {model.state === 'ready' ? <Ready model={model} actions={actions} /> : null}
        {model.writeProblem ? (
          <Banner tone="danger" title={s(model.writeProblem.key)}>
            {model.writeProblem.detail}
          </Banner>
        ) : null}
      </div>
    </WindowShell>
  )
}

function Ready({ model, actions }: { model: PrintAgainViewModel; actions: PrintAgainViewActions }): ReactElement {
  const t = useT('print-start')
  const locale = useLocale()
  const { form } = model
  const pieces = againPiecesOf(model.pages, model.cards)
  return (
    <>
      <Banner tone="info" icon={<ScanLine size={18} aria-hidden />}>
        <b>{t('again.nothingStarts')}</b> {t('again.sameCodes')}
      </Banner>
      <fieldset className="fw-print-set">
        <legend className="fw-print-label">{t('again.why')}</legend>
        <div className="fw-print-chips" role="group" aria-label={t('again.why')}>
          {AGAIN_REASON_KEYS.map(({ reason, key }) => (
            <FilterChip key={reason} pressed={form.reason === reason} size="md" className="fw-print-pchip is-why" onClick={() => actions.onForm?.({ ...form, reason })}>
              {REASON_ICON[reason]} {t(key)}
            </FilterChip>
          ))}
        </div>
      </fieldset>
      {form.reason === 'SMALL_CHANGE' ? (
        <Field label={t('again.note')} hint={t('again.noteHint')} required>
          <Input value={form.note} maxLength={NOTE_MAX} placeholder={t('again.notePlaceholder')} onChange={(event) => actions.onForm?.({ ...form, note: event.target.value })} />
        </Field>
      ) : null}
      <div className="fw-print-between">
        <h3 className="fw-print-h3">{t('again.pagesTitle')}</h3>
        {model.pages.length > 0 ? <span className="fw-print-mu">{t('again.ticked', { n: model.pages.filter((page) => form.pages.has(page.key)).length, of: model.pages.length })}</span> : null}
      </div>
      {pieces.length === 0 ? <p className="fw-print-mu">{t('again.noPages')}</p> : null}
      {pieces.map((piece) => (
        <section key={piece.salesOrderLineId} className="fw-print-set-box" aria-label={piece.label}>
          <div className="fw-print-ps-head">
            <span className="fw-print-ps-pic">{piece.pages[0]?.drawn ? <img src={piece.pages[0].drawn.src} alt="" /> : null}</span>
            <b className="fw-print-ps-name">{piece.label}</b>
            <span className="fw-print-mu">{t('again.basketsOnFloor', { count: piece.baskets })}</span>
          </div>
          <div className="fw-print-row">
            {piece.pages.map((page) => (
              <AgainTile key={page.key} page={page} ticked={form.pages.has(page.key)} mayPlace={model.mayPlace} onTick={() => actions.onTickPage?.(page.key)} onPlace={() => actions.onPlace?.(page.salesOrderLineId, page.kind)} />
            ))}
          </div>
        </section>
      ))}
      <div className="fw-print-between">
        <h3 className="fw-print-h3">{t('again.cardsTitle')}</h3>
        {model.cards.length > 1 ? (
          <span className="fw-print-chips">
            <FilterChip size="md" className="fw-print-pchip" onClick={() => actions.onAllCards?.(true)}>
              <CheckCheck size={14} aria-hidden /> {t('again.allCards')}
            </FilterChip>
            <FilterChip size="md" className="fw-print-pchip" onClick={() => actions.onAllCards?.(false)}>
              <X size={14} aria-hidden /> {t('again.noCards')}
            </FilterChip>
          </span>
        ) : null}
      </div>
      {model.cardsMissing ? <p className="fw-print-mu">{t('again.cardsMissing')}</p> : null}
      {!model.cardsMissing && model.cards.length === 0 ? <p className="fw-print-mu">{t('again.noCardsOnFloor')}</p> : null}
      {model.cards.length > 0 ? (
        <div className="fw-print-chips" role="group" aria-label={t('again.cardsTitle')}>
          {model.cards.map((card) => {
            const on = form.cards.has(card.bundleId)
            return (
              <FilterChip key={card.bundleId} size="md" className="fw-print-pchip" pressed={on} onClick={() => actions.onTickCard?.(card.bundleId)}>
                {on ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}
                <span className="fw-print-mono">{card.basketNo}</span>
                <span className="fw-print-card-l">
                  {card.label}
                  {card.printNo > 1 ? ` · ${t('again.printedTimes', { count: card.printNo })}` : ''}
                </span>
                {card.pageLost ? (
                  <Pill tone="danger">
                    <AlertTriangle size={12} aria-hidden /> {t('again.pageLost')}
                  </Pill>
                ) : null}
              </FilterChip>
            )
          })}
        </div>
      ) : null}
      {model.before.length > 0 ? (
        <div className="fw-print-before">
          <div className="fw-print-h3">{t('again.before')}</div>
          {model.before.map((row) => (
            <div key={row.at} className="fw-print-before-row">
              <Printer size={14} aria-hidden />
              <span>
                <b>{formatDate(row.at, { locale })}</b>
                {[row.by, t(`again.reason.${row.reason}`), `${t('again.n.pages', { count: row.pages })}, ${t('again.n.cards', { count: row.cards })}`].filter(Boolean).map((part) => ` · ${part}`).join('')}
                {row.note ? ` · “${row.note}”` : ''}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </>
  )
}

/** One page: the page drawn with its code (a tap ticks it), its name, how it prints, Print · Move the code. */
function AgainTile({ page, ticked, mayPlace, onTick, onPlace }: { page: AgainPageView; ticked: boolean; mayPlace: boolean; onTick: () => void; onPlace: () => void }): ReactElement {
  const t = useT('print-start')
  const code = codeWordsOf(page.saved, page.drawn ?? A4_UPRIGHT, page.kind)
  // owr-s3-6 (prototype reprint.js tile): the measurement page is a tile of its own, "Measurement page".
  const name = page.kind === 'MEASUREMENTS' ? t('start.page.measurements') : page.page > 1 ? `${t('start.page.design')} · ${t('again.page', { n: page.page })}` : t('start.page.design')
  return (
    <div className="fw-print-pg" data-off={ticked ? undefined : true}>
      <button type="button" className="fw-print-thumb" onClick={onTick} aria-pressed={ticked} aria-label={ticked ? t('again.tile.on', { page: name }) : t('again.tile.off', { page: name })}>
        <PageThumb drawn={page.drawn} fallback={A4_UPRIGHT} code={code.place} waiting={page.drawFailed ? t('sheet.pageFailed') : page.label} codeSeed={page.key} codeNumber={page.codeNumber} />
      </button>
      <div className="fw-print-pg-name">
        <b>{name}</b>
        <span className="fw-print-mu">{ticked ? t('again.tile.printsAs', { n: page.printNo + 1 }) : t('again.tile.stays', { count: page.printNo })}</span>
      </div>
      <div className="fw-print-chips">
        <FilterChip size="md" className="fw-print-pchip" pressed={ticked} onClick={onTick}>
          {ticked ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />} {t('again.print')}
        </FilterChip>
        {mayPlace ? (
          <FilterChip size="md" className="fw-print-pchip" onClick={onPlace} title={t('again.moveCodeHint')}>
            <ScanLine size={14} aria-hidden /> {t('again.moveCode')}
          </FilterChip>
        ) : null}
      </div>
    </div>
  )
}
