'use client'

import { Fragment, type ReactElement, type ReactNode } from 'react'
import { AlertTriangle, Files, Printer, ScanLine, Users } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { Note } from '../../../../../../lib/note/Note'
import { formatDate, formatDayTime } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { Department } from '../../../../../../lib/department/model'
import { PartReading } from '../../../../../../lib/record-sections/Kit'
import { WindowShell } from '../../../../../../lib/window-shell/view/WindowShell'
import type { FirstPiece, MaterialsRead, PrintPreview } from '../api'
import type { AskKey, StartAnswers } from '../asks'
import { BasketCardPrint } from '../card/BasketCardPrint'
import { SampleCode } from '../card/SampleCode'
import { A4_UPRIGHT, codeWordsOf, printSumOf, teamsSaid, startStateOf, type Said, type StartPage, type StartPiece } from '../model'
import type { PageMm, Place } from '../place/model'
import type { PrintRefusal } from '../refused'
import { PageThumb } from './PageThumb'
import { RefusalNote } from './RefusalNote'
import { asksWithPagesDoor, opensDrawing, StartAsks } from './StartAsks'
import type { CheckDoors } from '../../before-print/model'
import { sized } from '../../../../../../lib/size'
import '../print.css'

/**
 * owb-ss4 step 4.1, owb-ss-lm2a (look match; prototype office.js modal 'cards', core.js `printPlan`, ui.js `basketCardPrint`) — the
 * window "Print and start the work", drawn with the ONE window frame as the prototype draws it: the warning "The customer did not
 * approve the design yet. You can print now." (it never stops) · everything that is open, at once (./StartAsks) · "**5 pages** on **5 sheets** and **13 basket cards** print." · one block a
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
  /** owr-s3-25 (26A): its garment picture drawn (StartPiece.picture); null: none, or still drawing (its design page stands in). */
  readonly pictureDrawn?: { readonly src: string } | null
}

export interface PrintStartViewModel {
  readonly open: boolean
  readonly state: 'reading' | 'failed' | 'ready'
  /** Why it could not be read (a `shipments` word: problem.read.*). */
  readonly readProblem: string | null
  readonly orderNumber: string | null
  readonly preview: PrintPreview | null
  /** What the person said yes to, and the words where they are asked. */
  readonly answers: StartAnswers
  /** The missing materials by name (null: being read). */
  readonly materials?: MaterialsRead | null
  /** The company's path, for the places where a point is solved. */
  readonly prefix?: string | null
  /** The pages of a check this person may open. */
  readonly doors?: CheckDoors
  readonly held: Said | null
  readonly busy: boolean
  /** A refused start, in the Warehouse's refusal words (`shipments`: problem.write.*); a refusal's list is said again by the preview. */
  readonly writeProblem: PrintRefusal | null
  /** The one piece that is made first while the rest waits (absent: none, or not to be read). */
  readonly firstPiece?: FirstPiece | null
  /** owb-ss-lm2a: the pieces with their pages drawn (empty while the pages are read). */
  readonly pieces: readonly StartPieceView[]
  /** owb-ss-lm2a: the sample card's route (the first piece's route); empty: not known. */
  readonly sampleSteps: readonly Department[]
  /** owb-ss-lm2a: a tap on a design page opens Place the scan code (production.print.start). */
  readonly mayPlace: boolean
  /** The approved drawing is on its way to the printer. */
  readonly drawingBusy?: boolean
  /** The person said no to the one team the order goes to (the preview's `onlyTeam`). */
  readonly leaveNoTeam?: boolean
}

export interface PrintStartViewActions {
  readonly onClose: () => void
  readonly onTick?: (key: AskKey, on: boolean) => void
  readonly onWords?: (words: string) => void
  readonly onStart?: () => void
  /** Prints the approved drawing of the whole order. */
  readonly onDrawing?: () => void
  /** Opens "Which page is which product?". */
  readonly onPages?: () => void
  /** "Open the file": the drawing that does not print from here. */
  readonly onOpenFile?: () => void
  /** Give the order to the site's only team at the press, or leave it without one. */
  readonly onLeaveNoTeam?: (leave: boolean) => void
  /** owb-ss-lm2a: Place the scan code, at this piece. */
  /** Place the scan code at this piece, on this page (owr-s3-6: its measurement page too). */
  readonly onPlace?: (salesOrderLineId: string, kind: 'DESIGN' | 'MEASUREMENTS') => void
  /** "Make the standard label" of a product, drawn beside the problem that names it. */
  readonly labelAct?: (styleId: string) => ReactNode
  /** "Does it protect the rider?" beside a product nobody spoke about yet: its two answers; absent: not drawn. */
  readonly protectionAct?: (styleId: string) => ReactNode
}

const NO_ACTIONS: PrintStartViewActions = Object.freeze({ onClose: () => undefined, onDrawing: () => undefined })

/** A sentence with bold parts: the translation is asked with markers in the places of the parts, then cut at them. */
const MARK = '\u0001'
function withParts(text: string, parts: Readonly<Record<string, ReactNode>>): ReactNode[] {
  return text.split(MARK).map((piece, index) => (index % 2 === 1 ? <Fragment key={index}>{parts[piece] ?? piece}</Fragment> : <Fragment key={index}>{piece}</Fragment>))
}
const marked = (name: string) => `${MARK}${name}${MARK}`

export function PrintStartView({ model, actions = NO_ACTIONS }: { model: PrintStartViewModel; actions?: PrintStartViewActions }): ReactElement {
  const t = useT('print-start')
  const s = useT('shipments')
  const preview = model.preview
  const act = model.state === 'ready' && preview && startStateOf(preview) !== 'printed' ? { words: t(nothingPrints(preview) ? 'start.actStart' : 'start.act'), icon: nothingPrints(preview) ? undefined : <Printer size={14} aria-hidden />, onAct: () => actions.onStart?.(), held: model.held ? t(model.held.key, model.held.params) : null, busy: model.busy } : null
  return (
    <WindowShell open={model.open} onClose={actions.onClose} title={t(preview && nothingPrints(preview) ? 'start.actStart' : 'start.title')} subtitle={model.orderNumber ?? undefined} act={act} above={model.writeProblem ? <RefusalNote refusal={model.writeProblem} {...(actions.onOpenFile ? { onOpenFile: actions.onOpenFile } : {})} /> : undefined} size="xl" width={860 /* owr-s2-24: P/office.js:160 modalShell(…, true) `.modal.wide` */} icon={Printer} tone="violet">
      <div className="fw-pwin">
        {model.state === 'reading' ? <PartReading rows={4} /> : null}
        {model.state === 'failed' ? <Banner tone="danger" title={t('start.readFailed')}>{model.readProblem ? s(model.readProblem) : null}</Banner> : null}
        {model.state === 'ready' && preview ? <PrintStartReady preview={preview} model={model} actions={actions} /> : null}
      </div>
    </WindowShell>
  )
}

/** No page and no basket card comes out of this press: it only starts the work, and says so. */
export const nothingPrints = (preview: PrintPreview): boolean => {
  const sum = printSumOf(preview)
  return startStateOf(preview) === 'ready' && sum.pages === 0 && !sum.cards
}

/**
 * The window's body once the preview is read (owr-s3-23: its own name, so a test draws it without the window frame — the frame is a
 * portal and draws nothing on the server).
 */
export function PrintStartReady({ preview, model, actions = NO_ACTIONS }: { preview: PrintPreview; model: PrintStartViewModel; actions?: PrintStartViewActions }): ReactElement {
  const t = useT('print-start')
  const locale = useLocale()
  const state = startStateOf(preview)
  if (state === 'printed') return <Banner tone="info" title={t('start.printed', { day: preview.printedAt ? formatDate(preview.printedAt, { locale }) : '—' })}>{t('start.printedWhy')}</Banner>
  if (state === 'notConfirmed') return <Banner tone="warning" title={t('start.notConfirmed')} />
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
  // owr-s3-25 (26A; prototype ui.js:289 basketPic): the sample card shows the first piece's garment; none: its design page (as before).
  // What the floor will open of this piece: read here before the press (a drawing can hold a price or a name).
  const floorGets = (lineId: string): string => {
    const file = preview.floorFiles.find((one) => one.lineIds.includes(lineId))
    if (!file) return t('start.floor.none')
    const name = file.name ?? t('start.floor.design')
    return file.stays ? t(`start.floor.stays.${file.stays}`, { name }) : t(`start.floor.gets.${file.of}`, { name })
  }
  const cardPicture = first?.pictureDrawn?.src ?? firstPage?.drawn?.src ?? null
  return (
    <>
      {/* owr-s3-24 (look r30; prototype office.js:160 `<div class="note warn">{alert}<div class="body"><div class="b">…</div><div class="why">The
          history keeps that you went on.</div></div></div>`): the design's note (lib/note), its bold line, then its 12 px why. */}
      {preview.designWaits ? (
        <Note tone="warn" icon={<AlertTriangle aria-hidden />}>
          <b className="fw-print-note-b">{t('start.designWaits')}</b>
          <span className="fw-print-why">{t('start.designWaitsWhy')}</span>
        </Note>
      ) : null}
      {preview.designBefore ? (
        <Note tone="warn" icon={<AlertTriangle aria-hidden />}>
          <b className="fw-print-note-b">{t('start.designBefore')}</b>
          {/* "The work gets the new picture" is not true of a product that prints a page from before: the question under it names those. */}
          {preview.pages.some((page) => page.at === 'BEFORE' || page.at === 'OWN_BEFORE' || page.at === 'WHICH') ? null : <span className="fw-print-why">{t('start.designBeforeWhy')}</span>}
        </Note>
      ) : null}
      {model.firstPiece ? (
        <Note tone={model.firstPiece.step === 'YES' ? 'ok' : 'warn'} icon={<AlertTriangle aria-hidden />}>
          <b className="fw-print-note-b">{t(`start.first.${model.firstPiece.step}`, { piece: `${model.firstPiece.label} · ${sized(model.firstPiece.size)}` })}</b>
          {model.firstPiece.step !== 'YES' ? <span className="fw-print-why">{model.firstPiece.note ? `“${model.firstPiece.note}”` : t('start.first.why')}</span> : null}
        </Note>
      ) : null}
      <StartAsks model={{ preview, answers: model.answers, materials: model.materials ?? null, prefix: model.prefix ?? null, doors: model.doors, drawingBusy: model.drawingBusy === true }} actions={actions} />
      {preview.drawing?.printedAt ? (
        <Note tone="ok" icon={<Printer aria-hidden />} lead={t('start.drawing.printed', { when: formatDayTime(preview.drawing.printedAt, { locale }) })} {...(actions.onDrawing && opensDrawing(preview.drawing) ? { door: { label: t('start.drawing.again'), onClick: actions.onDrawing } } : {})}>
          {null}
        </Note>
      ) : null}
      {preview.drawingPages && model.pieces.length > 0 ? <PagesOfProducts pieces={model.pieces} {...(model.mayPlace && actions.onPages && !asksWithPagesDoor(preview) ? { onPages: actions.onPages } : {})} /> : null}
      <p className="fw-print-sum">{nothingPrints(preview) ? t(sum.cards === null ? 'start.sum.nothingYet' : 'start.sum.nothing') : withParts(sentence, parts)}</p>
      {/* An order without a team goes to its site's only team at the press: said before it, and one press leaves it without. */}
      {preview.onlyTeam ? (
        <Note
          tone="info"
          icon={<Users aria-hidden />}
          lead={model.leaveNoTeam ? t('start.onlyTeam.left') : t('start.onlyTeam.goes', { team: preview.onlyTeam.name })}
          door={{ label: model.leaveNoTeam ? t('start.onlyTeam.give', { team: preview.onlyTeam.name }) : t('start.onlyTeam.leave'), onClick: () => actions.onLeaveNoTeam?.(!model.leaveNoTeam) }}
        >
          {model.leaveNoTeam ? null : t('start.onlyTeam.why')}
        </Note>
      ) : preview.teams ? (
        <p className="fw-print-mu">{teamsSaid(preview.teams, t)}</p>
      ) : null}
      {preview.dividedFrom?.length ? <p className="fw-print-mu">{t('start.divided', { numbers: preview.dividedFrom.join(', ') })}</p> : null}
      {sum.pages === 0 && !preview.drawing ? <p className="fw-print-mu">{t('start.noPages')}</p> : null}
      {preview.cameWith.files.length > 0 ? (
        <Note tone="info" icon={<Files aria-hidden />}>
          {t('start.cameWith', { files: [...preview.cameWith.files.map((file) => (file.line === null ? file.name : t('start.cameFor', { name: file.name, line: file.line }))), ...(preview.cameWith.more > 0 ? [t('start.cameMore', { count: preview.cameWith.more })] : [])].join(', ') })}
        </Note>
      ) : null}
      {sum.pages > 0 || model.pieces.length > 0 || sum.cards !== 0 ? (
      <details className="fw-pwin-look">
        <summary>{t('start.look')}</summary>
      {preview.pages.length > 0 && model.pieces.length === 0 && sum.pages > 0 ? <PartReading rows={2} height={120} /> : null}
      {model.pieces.map((piece) => (
        <section key={piece.salesOrderLineId} className="fw-print-set-box" aria-label={piece.label}>
          <div className="fw-print-ps-head">
            <PiecePicture src={piece.pictureDrawn?.src ?? (piece.pages.find((page) => page.kind === 'DESIGN') ?? piece.pages[0])?.drawn?.src ?? null} />
            <b className="fw-print-ps-name">{piece.label}</b>
            {/* owr-s3-fin2 (audit row 53; office.js:163 `code on ${n || 'the basket card only'}`) */}
            <span className="fw-print-mu">{t('start.pieceLine', { on: piece.pages.length, count: piece.pages.length, codes: piece.pages.length || t('start.codeOnCard') })}</span>
          </div>
          <p className="fw-print-mu">{floorGets(piece.salesOrderLineId)}</p>
          <div className="fw-print-row">
            {piece.pages.map((page) => (
              <PageTile key={page.key} page={page} label={piece.label} codeNumber={piece.codeNumber} mayPlace={model.mayPlace} onPlace={() => actions.onPlace?.(piece.salesOrderLineId, page.kind)} />
            ))}
          </div>
        </section>
      ))}
      {/* owr-s3-24 (prototype office.js:164 `<div class="note info">{scan}<div class="body"><span class="b">…</span> …</div></div>`): the
          design's note (lib/note) — a pale panel without the Banner's side bar, the bold first sentence, the rest after it. */}
      {sum.pages > 0 ? (
        <Note tone="info" icon={<ScanLine aria-hidden />} lead={t('start.codeRule')}>
          {[model.pieces.some((piece) => piece.pages.length === 0) ? t('start.noPageKeepsCard') /* owr-s3-fin2 (audit row 53; office.js:164) */ : null, t('start.codeRuleWhy'), model.mayPlace ? t('start.codeTap') : null, placedByPerson > 0 ? t('start.placedByPerson', { count: placedByPerson }) : null].filter(Boolean).join(' ')}
        </Note>
      ) : null}
      {/* owr-s3-23 (look S2 round 7, P-7, honest UI): "The basket card" and its sample stand only while a card prints. An order whose
          sentence says "0 basket cards" (work released before, never printed) draws neither: the design has no card for nothing to
          print, and a sample would say one comes. P-6 (prototype office.js:156, core.js:178 qrSVG): the sample's code is DRAWN as the
          design draws one; its number stays the word "Basket 1" — the real number is made at the print. */}
      {sum.cards === null ? (
        <>
          <h3 className="fw-print-h3 fw-print-card-t">{t('start.card.title')}</h3>
          <p className="fw-print-mu">{t('start.cardsAtCutting')}</p>
        </>
      ) : sum.cards > 0 ? (
        <>
          <h3 className="fw-print-h3 fw-print-card-t">{t('start.card.title')}</h3>
          <BasketCardPrint
            code={<SampleCode seed={preview.orderId} label={t('start.card.codeLater')} />}
            basketNo={t('start.card.no')}
            label={first?.label ?? preview.baskets.lines[0]?.label ?? ''}
            customerCode={preview.card?.customerCode ?? ''}
            due={preview.card?.dueDate ? t('start.card.due', { day: formatDate(preview.card.dueDate, { locale }) }) : null}
            picture={cardPicture ? <img src={cardPicture} alt="" /> : null}
            steps={model.sampleSteps}
            routeLabel={t('start.card.route')}
          />
        </>
      ) : null}
      </details>
      ) : null}
    </>
  )
}

/** Open, before the press: each product by its name with the page that prints for it, so that a page of another product is seen. And the door to choose again. */
function PagesOfProducts({ pieces, onPages }: { readonly pieces: readonly StartPieceView[]; readonly onPages?: () => void }): ReactElement {
  const t = useT('print-start')
  return (
    <section className="fw-print-each" aria-label={t('pages.eachTitle')}>
      <div className="fw-print-each-head">
        <b>{t('pages.eachTitle')}</b>
        {onPages ? (
          <Button size="sm" onClick={onPages}>
            <Files size={14} aria-hidden /> {t('pages.open')}
          </Button>
        ) : null}
      </div>
      <ul>
        {pieces.map((piece) => {
          const page = piece.pages.find((one) => one.kind === 'DESIGN')
          return (
            <li key={piece.salesOrderLineId} className={piece.at === 'NOW' || piece.at === 'KEPT' || piece.at === 'OWN' ? undefined : 'is-open'}>
              <span className="fw-print-each-pic">{page?.drawn ? <img src={page.drawn.src} alt="" /> : null}</span>
              <span>
                <b>{t('pages.line', { line: piece.seq, name: piece.name })}</b>
                <small>{[piece.who, piece.label === piece.name ? null : piece.label].filter(Boolean).join(' · ')}</small>
                <small className="is-said">{t(`pages.at.${piece.at ?? 'NONE'}`)}</small>
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** The piece's small picture — owr-s3-25 (26A; prototype office.js:163 itemPic): its garment; none: its design page, drawn small. */
function PiecePicture({ src }: { src: string | null }): ReactElement {
  return <span className="fw-print-ps-pic">{src ? <img src={src} alt="" /> : null}</span>
}

/** One page of a piece: the page drawn with its code at its place, its name, the code in words. */
function PageTile({ page, label, codeNumber, mayPlace, onPlace }: { page: StartPageView; label: string; codeNumber: string; mayPlace: boolean; onPlace: () => void }): ReactElement {
  const t = useT('print-start')
  const locale = useLocale()
  const code = codeWordsOf(page.saved, page.drawn ?? A4_UPRIGHT, page.kind)
  const name = page.kind === 'DESIGN' ? t('start.page.design') : t('start.page.measurements')
  const where = t(`place.region.${code.region}`).toLocaleLowerCase(locale)
  // owr-s3-6 (COVERAGE O2): a measurement page's code is placed too (its own row; the window opens on that page).
  const placeable = mayPlace
  const paper = <PageThumb drawn={page.drawn} fallback={A4_UPRIGHT} code={code.place} waiting={page.drawFailed ? t('sheet.pageFailed') : label} codeSeed={page.key} codeNumber={codeNumber} />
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
