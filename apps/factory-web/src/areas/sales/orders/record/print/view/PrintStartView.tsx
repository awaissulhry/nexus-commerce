'use client'

import { Fragment, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import { AlertTriangle, CircleAlert, QrCode, ScanLine } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Textarea } from '../../../../../../lib/i18n/ds-parts'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { Department } from '../../../../../../lib/department/model'
import { PartReading } from '../../../../../../lib/record-sections/Kit'
import { WindowShell } from '../../../../../../lib/window-shell/view/WindowShell'
import type { PrintPreview } from '../api'
import { BasketCardPrint } from '../card/BasketCardPrint'
import { A4_UPRIGHT, codeWordsOf, printSumOf, problemGroupsOf, reasonShown, REASON_MAX, startStateOf, type Said, type StartPage, type StartPiece } from '../model'
import type { PageMm, Place } from '../place/model'
import { codeBoxOf } from '../sheet/model'
import '../print.css'

/**
 * owb-ss4 step 4.1, owb-ss-lm2a (look match; prototype office.js modal 'cards', core.js `printPlan`, ui.js `basketCardPrint`) — the
 * window "Print and start the work", drawn with the ONE window frame as the prototype draws it: the warning "The customer did not
 * approve the design yet. You can print now." (it never stops) · the problems the release checks find (L1: what must be fixed first,
 * the warnings, the material reason) as the same notes · "**5 pages** on **5 sheets** and **13 basket cards** print." · one block a
 * piece (its picture, its name, "2 of 2 pages · code on 2") with a tile a page: the page drawn with its scan code at its place (a tap
 * opens Place the scan code at that piece), its name, "code top right · 20 mm · by Dina" · the note "Each piece keeps the scan code on
 * one printed page at least." · "The basket card" with a sample card (or "Basket cards print at cutting on this site"). The ONE act
 * **Print and start the work** held with its words. Draws its model; fetches nothing.
 */

/** A page of a piece as drawn: its picture and size in mm (null while it draws), and the place saved for its code. */
export interface StartPageView extends StartPage {
  readonly drawn: ({ readonly src: string } & PageMm) | null
  readonly drawFailed: boolean
  readonly saved: (Place & { readonly placedBy?: { readonly name: string } }) | null
}

export interface StartPieceView extends Omit<StartPiece, 'pages'> {
  readonly pages: readonly StartPageView[]
}

export interface PrintStartViewModel {
  readonly open: boolean
  readonly state: 'reading' | 'failed' | 'ready'
  /** Why it could not be read (a `shipments` word: problem.read.*). */
  readonly readProblem: string | null
  readonly orderNumber: string | null
  readonly preview: PrintPreview | null
  readonly reason: string
  readonly held: Said | null
  readonly busy: boolean
  /** A refused start, in the Warehouse's refusal words (`shipments`: problem.write.*); a refusal's list is said again by the preview. */
  readonly writeProblem: { readonly key: string; readonly detail: string | null } | null
  /** owb-ss-lm2a: the pieces with their pages drawn (empty while the pages are read). */
  readonly pieces: readonly StartPieceView[]
  /** owb-ss-lm2a: the sample card's route (the first piece's route); empty: not known. */
  readonly sampleSteps: readonly Department[]
  /** owb-ss-lm2a: a tap on a design page opens Place the scan code (production.print.start). */
  readonly mayPlace: boolean
}

export interface PrintStartViewActions {
  readonly onClose: () => void
  readonly onReason?: (reason: string) => void
  readonly onStart?: () => void
  /** owb-ss-lm2a: Place the scan code, at this piece. */
  readonly onPlace?: (salesOrderLineId: string) => void
}

const NO_ACTIONS: PrintStartViewActions = Object.freeze({ onClose: () => undefined })

/** A sentence with bold parts: the translation is asked with markers in the places of the parts, then cut at them. */
const MARK = '\u0001'
function withParts(text: string, parts: Readonly<Record<string, ReactNode>>): ReactNode[] {
  return text.split(MARK).map((piece, index) => (index % 2 === 1 ? <Fragment key={index}>{parts[piece] ?? piece}</Fragment> : <Fragment key={index}>{piece}</Fragment>))
}
const marked = (name: string) => `${MARK}${name}${MARK}`

const pct = (box: { left: number; top: number; width: number; height: number }): CSSProperties => ({ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` })

export function PrintStartView({ model, actions = NO_ACTIONS }: { model: PrintStartViewModel; actions?: PrintStartViewActions }): ReactElement {
  const t = useT('print-start')
  const s = useT('shipments')
  const preview = model.preview
  const act = model.state === 'ready' && preview && startStateOf(preview) !== 'printed' ? { words: t('start.act'), onAct: () => actions.onStart?.(), held: model.held ? t(model.held.key, model.held.params) : null, busy: model.busy } : null
  return (
    <WindowShell open={model.open} onClose={actions.onClose} title={t('start.title')} subtitle={model.orderNumber ?? undefined} act={act} size="xl">
      <div className="fw-pwin">
        {model.state === 'reading' ? <PartReading rows={4} /> : null}
        {model.state === 'failed' ? <Banner tone="danger" title={t('start.readFailed')}>{model.readProblem ? s(model.readProblem) : null}</Banner> : null}
        {model.state === 'ready' && preview ? <Ready preview={preview} model={model} actions={actions} /> : null}
        {model.writeProblem ? (
          <Banner tone="danger" title={s(model.writeProblem.key)}>
            {model.writeProblem.detail}
          </Banner>
        ) : null}
      </div>
    </WindowShell>
  )
}

function Ready({ preview, model, actions }: { preview: PrintPreview; model: PrintStartViewModel; actions: PrintStartViewActions }): ReactElement {
  const t = useT('print-start')
  const locale = useLocale()
  const state = startStateOf(preview)
  if (state === 'printed') return <Banner tone="info" title={t('start.printed', { day: preview.printedAt ? formatDate(preview.printedAt, { locale }) : '—' })}>{t('start.printedWhy')}</Banner>
  if (state === 'notConfirmed') return <Banner tone="warning" title={t('start.notConfirmed')} />
  const groups = problemGroupsOf(preview.problems)
  const sum = printSumOf(preview)
  const parts = {
    pages: <b>{t('start.sum.pages', { count: sum.pages })}</b>,
    sheets: <b>{t('start.sum.sheets', { count: sum.sheets })}</b>,
    cards: <b>{t('start.sum.cards', { count: sum.cards ?? 0 })}</b>,
  }
  const sentence = sum.cards === null ? t('start.sum.atCutting', { pages: marked('pages'), sheets: marked('sheets') }) : t('start.sum.withCards', { pages: marked('pages'), sheets: marked('sheets'), cards: marked('cards') })
  const placedByPerson = model.pieces.reduce((count, piece) => count + piece.pages.filter((page) => page.kind === 'DESIGN' && page.saved !== null).length, 0)
  const first = model.pieces[0] ?? null
  const firstPage = first?.pages.find((page) => page.kind === 'DESIGN') ?? first?.pages[0] ?? null
  return (
    <>
      {preview.designWaits ? (
        <Banner tone="warning" title={t('start.designWaits')} />
      ) : null}
      {groups.mustFix.length > 0 ? (
        <Banner tone="danger" icon={<CircleAlert size={18} aria-hidden />} title={t('start.mustFix', { count: groups.mustFix.length })}>
          <ul className="fw-print-problems">
            {groups.mustFix.map((problem, index) => (
              <li key={`${problem.code}-${index}`}>
                {problem.workOrderNumber ? <b>{problem.workOrderNumber}: </b> : null}
                {problem.words}
              </li>
            ))}
          </ul>
        </Banner>
      ) : null}
      {groups.warnings.length > 0 ? (
        <Banner tone="warning" icon={<AlertTriangle size={18} aria-hidden />} title={t('start.warnings', { count: groups.warnings.length })}>
          <ul className="fw-print-problems">
            {groups.warnings.map((problem, index) => (
              <li key={`${problem.code}-${index}`}>
                {problem.workOrderNumber ? <b>{problem.workOrderNumber}: </b> : null}
                {problem.words}
              </li>
            ))}
          </ul>
        </Banner>
      ) : null}
      {reasonShown(preview) ? (
        <Field label={t('start.reason')} hint={t('start.reasonHint')} required>
          <Textarea rows={2} limit={REASON_MAX} value={model.reason} onChange={(event) => actions.onReason?.(event.target.value)} />
        </Field>
      ) : null}
      <p className="fw-print-sum">{withParts(sentence, parts)}</p>
      {preview.pages.length > 0 && model.pieces.length === 0 && sum.pages > 0 ? <PartReading rows={2} height={120} /> : null}
      {sum.pages === 0 ? <p className="fw-print-mu">{t('start.noPages')}</p> : null}
      {model.pieces.map((piece) => (
        <section key={piece.salesOrderLineId} className="fw-print-set-box" aria-label={piece.label}>
          <div className="fw-print-ps-head">
            <PiecePicture page={piece.pages.find((page) => page.kind === 'DESIGN') ?? piece.pages[0] ?? null} />
            <b className="fw-print-ps-name">{piece.label}</b>
            <span className="fw-print-mu">{t('start.pieceLine', { on: piece.pages.length, count: piece.pages.length, codes: piece.pages.length })}</span>
          </div>
          <div className="fw-print-row">
            {piece.pages.map((page) => (
              <PageTile key={page.key} page={page} label={piece.label} mayPlace={model.mayPlace} onPlace={() => actions.onPlace?.(piece.salesOrderLineId)} />
            ))}
          </div>
        </section>
      ))}
      {sum.pages > 0 ? (
        <Banner tone="info" icon={<ScanLine size={18} aria-hidden />}>
          <b>{t('start.codeRule')}</b> {t('start.codeRuleWhy')} {model.mayPlace ? t('start.codeTap') : null} {placedByPerson > 0 ? t('start.placedByPerson', { count: placedByPerson }) : null}
        </Banner>
      ) : null}
      <h3 className="fw-print-h3">{t('start.card.title')}</h3>
      {sum.cards === null ? (
        <p className="fw-print-mu">{t('start.cardsAtCutting')}</p>
      ) : (
        <BasketCardPrint
          code={
            <span className="fw-print-sample-code" title={t('start.card.codeLater')}>
              <QrCode aria-hidden />
            </span>
          }
          basketNo={t('start.card.no')}
          label={first?.label ?? preview.baskets.lines[0]?.label ?? ''}
          customerCode={preview.card?.customerCode ?? ''}
          due={preview.card?.dueDate ? t('start.card.due', { day: formatDate(preview.card.dueDate, { locale }) }) : null}
          picture={firstPage?.drawn ? <img src={firstPage.drawn.src} alt="" /> : null}
          steps={model.sampleSteps}
          routeLabel={t('start.card.route')}
        />
      )}
    </>
  )
}

/** The piece's small picture: its design page, drawn small. */
function PiecePicture({ page }: { page: StartPageView | null }): ReactElement {
  return <span className="fw-print-ps-pic">{page?.drawn ? <img src={page.drawn.src} alt="" /> : null}</span>
}

/** One page of a piece: the page drawn with its code at its place, its name, the code in words. */
function PageTile({ page, label, mayPlace, onPlace }: { page: StartPageView; label: string; mayPlace: boolean; onPlace: () => void }): ReactElement {
  const t = useT('print-start')
  const locale = useLocale()
  const pageMm = page.drawn ?? A4_UPRIGHT
  const code = codeWordsOf(page.saved, pageMm)
  const name = page.kind === 'DESIGN' ? t('start.page.design') : t('start.page.measurements')
  const where = t(`place.region.${code.region}`).toLocaleLowerCase(locale)
  const placeable = mayPlace && page.kind === 'DESIGN'
  const paper = (
    <span className="fw-print-fit">
      <span className="fw-print-paper" style={{ aspectRatio: `${pageMm.widthMm} / ${pageMm.heightMm}`, ...(pageMm.heightMm >= pageMm.widthMm ? { height: '100%' } : { width: '100%' }) }}>
        {page.drawn ? <img className="fw-print-paper-img" src={page.drawn.src} alt="" /> : <span className="fw-print-paper-wait">{page.drawFailed ? t('sheet.pageFailed') : label}</span>}
        <span className="fw-print-qrbox" style={pct(codeBoxOf(code.place, pageMm))}>
          <QrCode aria-hidden />
        </span>
      </span>
    </span>
  )
  return (
    <div className="fw-print-pg">
      {placeable ? (
        <button type="button" className="fw-print-thumb" onClick={onPlace} aria-label={t('start.page.place', { page: name })} title={t('start.page.place', { page: name })}>
          {paper}
        </button>
      ) : (
        <div className="fw-print-thumb">{paper}</div>
      )}
      <div className="fw-print-pg-name">
        <b>{name}</b>
        <span className="fw-print-mu">{code.by ? t('start.page.codeBy', { where, mm: code.mm, name: code.by }) : t('start.page.code', { where, mm: code.mm })}</span>
      </div>
    </div>
  )
}
