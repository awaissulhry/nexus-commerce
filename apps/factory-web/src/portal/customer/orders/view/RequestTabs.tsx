'use client'

import { FilesClosed } from './PhotoAdd'
import type { ReactNode } from 'react'
import NextLink from 'next/link'
import { ArrowLeftRight, Banknote, BarChart3, ChevronRight, Download, FileText, ImageIcon, MessageSquare, Plus, RotateCcw, Tag as TagIcon, Truck, XCircle } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { AskDoorButton } from '../../../../lib/order-waits/view/AskDoorButton'
import type { MockupSheets } from '../../../../lib/mockup-view/MockupView'
import { openWaitsOf, waitsOf } from '../asks-count' // N14
import type { PortalOrderPageModel } from '../use-order-page' // owner round 2026-12-17 (Session 3 PR 2)
import { MessageLook } from './MessageLook' // N32
import type { OrderFilesModel, OrderFilesRead } from '../../../../lib/record-thread/files-view/model'
import type { OrderViewerModel } from '../../../../lib/record-thread/files-view/use-order-file-viewer'
import { OrderFilesBody, type FilesViewActions } from '../../../../lib/record-thread/files-view/view/FilesView'
import { todayIn } from '../../../../lib/order-draft/model'
import type { OrderLine, PortalFileAsk } from '../api'
import type { OrderBookModel } from '../book-doors'
import { filesAnswerOf, type FilesActs, type FilesActsModel } from '../files-tab'
import { takesDesign, type WaitingLine } from '../line-waits' // owr-s1-p4
import type { ProductionShareLevel } from '@nexus/factory-domain/production-brand/levels' // owr-s1-p4
import type { LifeStepModel } from '../overview/look'
import { usePageWords } from '../page-words'
import { requestWhereOf, type requestAgreedOf } from '../request-look'
import type { RequestFrame } from '../request-record'
import { useOrderWords } from '../words'
import { HiddenWords } from '../../designers/view/HiddenWords' // N22 (session 6)
import { BookFact } from './BookFact'
import { AddFileWindow, AskAgainWindow, AskFileWindow, designDoor, FilesSaid, Waiting } from './DocumentsTab'
import { AsksLook, DatesLook, DesignHelpLook, FactsLook, GraphicsLook, LinkedLook, PayLook, type WaitRow } from './overview/LookCards'
import { WhereLook, type OpenBig, type WhereLookModel } from './overview/LookWhere'
import { AnswerLine, Flow, rich, Section } from './sections'
import { WhereEvery } from './ShipmentsTab'
import './order-tabs.css'

/**
 * owr-portal-fb (PORTAL.md H7 · H8 · L31) — a Draft or Sent order drawn with the SAME body as a confirmed order (P/rec.js:83-138
 * `orderBody('portal', o)`: the design has ONE order page for every state), built from the confirmed order's own parts (LookWhere,
 * LookCards, the Files tab's rows and windows, Where every garment is, the files body of lib/record-thread/files-view) — never a second copy:
 *   Overview   Where your order is (the design of each line, the five steps — a draft: all to come, sent: Sent now —, NEXT STEP with Pieces ·
 *              Promised — · Open points, PROGRESS BY LINE "Not started") · Asks & changes (the rows the server returns for a request: the
 *              factory reads it; your file asks) · Next dates ("No promised date yet" · Set when the order is confirmed) · What you pay ("The
 *              factory answers with its price.") · Order facts · Linked records · The order as it was written · Need help with the graphics?
 *   Money      the design's sections before a price (rec.js:652): The factory did not set its price yet · Totals · Payments · Invoices &
 *              credit notes · Price check
 *   Shipments  ship.js:147: Not shipped yet · Where every garment is (every piece Not started) · Shipments · Complaints & returns · Money ›
 *   Files      files.js:23: the answer line · Waiting for files (your asks; Ask the factory for a file…) · Files (Your order · Lines & mockups;
 *              a file opens in the ONE viewer) with The picture of the order… · Add a file… (a draft) · their windows
 * Never an office series, a worker, an office note or a price the factory did not set.
 */

/** The order body's facts of a request (request-look.ts), as the page reads them. */
export interface RequestLook {
  /** The request's lines as the order page's lines (requestLinesOf). */
  readonly lines: readonly OrderLine[]
  /** The five steps (requestStepsOf). */
  readonly steps: readonly LifeStepModel[]
  /** Asks & changes' rows (requestWaitRowsOf). */
  readonly waiting: { readonly you: readonly WaitRow[]; readonly factory: readonly WaitRow[] }
  /** Order facts › Material and Delivery (null: not chosen yet). */
  readonly materials: readonly string[]
  readonly delivery: string | null
  readonly currency: string
  /** The order this one remakes: its page and its own number; null: none. */
  readonly remake: { readonly href: string; readonly name: string } | null
  /** owr-s1-p2 (FINISH PORTAL H9): the customer's Factory designer helps (the read's `designerHelps`). */
  readonly designerHelps?: boolean
  /** The customer asked for help with the graphics and the office has not given it to a designer yet (the read's `designerAsked`). */
  readonly designerAsked?: boolean
  /** owr-s1-r5-4 (no-stops row 5): the design waits for you — its open artwork (the read's `designApproval`), the design window opens it. */
  readonly designWaits?: boolean
  /** owr-s1-p4 (FINISH PORTAL H6): the lines that wait for a mockup or the sizes (requestWaitingLinesOf). */
  readonly waitingLines?: readonly WaitingLine[]
  /** owr-s1-p4: the customer's share level (the read's); absent: an older answer (nothing hidden). */
  readonly productionLevel?: ProductionShareLevel
  /** Linked records › Agreed prices and Money › Price check › Open Prices (price holders who read orders); null: no door. */
  readonly agreedHref: string | null
  readonly pricesHref: string | null
  /** The lines' design pages drawn on the stage (by `mockup.fileId`); absent: none drawn yet. */
  readonly sheets?: MockupSheets
  /** "For your customer": the brand's own book for this order (never in the office's preview); absent: none. */
  readonly book?: OrderBookModel | null
  /** N22 (session 6): the order fact "Designers see", for a person who sees private details; absent: none. */
  readonly designersSee?: ReactNode
  /** What it makes at the prices agreed today (requestAgreedOf); null or absent: no price is agreed. */
  readonly agreed?: ReturnType<typeof requestAgreedOf>
  /** N22: the delivery address is hidden from this person: the fact says so, never "Not chosen yet". */
  readonly deliveryHidden?: boolean
  /** Why a door waits (a preview, offline), or null. */
  readonly held: string | null
  readonly files: RequestFilesModel
  /** "New order", the way on from an order the factory said no to (who may start one, never in a preview); null / absent: no button. */
  readonly newOrderHref?: string | null
}

/** The Files tab of a request: its files as the portal files body reads them, your asks, the doors' windows, the ONE viewer. */
export interface RequestFilesModel {
  readonly read: OrderFilesRead
  readonly asks: readonly PortalFileAsk[]
  readonly acts: FilesActsModel | null
  readonly viewer: OrderViewerModel | null
  /** "The picture of the order…" (who may change it). */
  readonly picture: boolean
  /** s3-files (Session 3 PR 1): the ONE list's own state — chosen tiles, previews, the act windows, Remove's Undo, "Removed (n)" (the request read's `removedFiles`). */
  readonly tiles?: Partial<OrderFilesModel>
}

export interface RequestTabActions extends Partial<FilesActs> {
  /** Asks & changes › All changes: the four-part window (L12). */
  onChanges?: () => void
  /** "Attach a picture" under the design and Files › "The picture of the order…": the band's picture window. */
  onPicture?: () => void
  /** The stage opens a line's design file big (the ONE file viewer). */
  onMockupBig?: OpenBig
  /** The order's chat ("The factory designer helps you…" › Chat). */
  onAsk?: () => void
  /** "Write to the factory" on an order the factory said no to: this order's chat (who may read chats). */
  onWrite?: () => void
  /** owr-s1-p2 (FINISH PORTAL H9): Need help with the graphics? › Ask the factory designer — one press. */
  onDesignerHelp?: () => void
  /** owr-s1-r5-4: "Look at the design" — the design window (the confirmed order's ONE window) on the request's waiting artwork. */
  onDesign?: () => void
  /** For your customer: link this order to a customer of the brand's book. */
  onBookPick?: (customerId: string) => void
  /** The files body's doors (open a file in the viewer, download it, walk the viewer). */
  files?: FilesViewActions
}

/** Overview (H7): the design's order body for a Draft / Sent order. */
export function RequestOverview({ frame, look, href, prefix, page: own, actions }: { frame: RequestFrame; look: RequestLook; href: string; prefix: string; /** N32: the message card; null: none. */ page: (Pick<PortalOrderPageModel, 'message'> & Partial<Pick<PortalOrderPageModel, 'waits'>>) | null; actions?: RequestTabActions }): ReactNode {
  const { t, day, money } = useOrderWords()
  const page = usePageWords()
  const draft = frame.status === 'DRAFT'
  const offer = frame.offer // the factory answered with an offer: the page says how it stands, and whose turn it is
  const until = offer?.validUntil ? day(offer.validUntil) : null
  const closed = frame.closed // refused or withdrawn: no step, no date, no price and no parcel comes any more
  const waits = waitsOf(own) // N14: the header's own list
  const open = openWaitsOf(waits) ?? look.waiting.you.length + look.waiting.factory.length
  const book = look.book ?? null
  const customerHref = (customerId: string) => `${prefix}/customers/${encodeURIComponent(customerId)}`
  const where: WhereLookModel = {
    // WhereLook draws the life through `steps`, `head` and `next` (a draft has no step now: P/ui.js lifeLine `draft: -1`).
    life: closed ? 'gone' : 'sent',
    tone: closed === 'refused' ? 'red' : draft || closed ? 'slate' : 'blue',
    head: closed ? page(`request.closed.${closed}.head`) : draft ? page('request.look.draft') : offer ? page(`request.offer.${offer.state}.head`) : t('look.place.sent'),
    line: null,
    cancelled: closed ? page('request.closed.stop') : null,
    steps: look.steps,
    next: closed ? page(`request.closed.${closed}.next`) : draft ? page('request.look.nextDraft') : offer ? page(offer.state === 'SENT' ? `request.offer.SENT.next${until ? 'Until' : ''}${offer.sentTo ? 'To' : ''}` : `request.offer.${offer.state}.next`, { day: until ?? '', name: offer.sentTo ?? '' }) : t('look.next.sent'),
    facts: { pieces: frame.pieces, promised: '—', open },
    lines: look.lines,
    // P/rec.js pieceWhere: before the factory confirms, every line is "Not started". owr-s1-p4 (owr-portal-fb's ask): at the share level
    // Status no "Progress by line", as on the confirmed order (OverviewTab statusLevel).
    where: closed || look.productionLevel === 'STATUS' ? null : () => ({ words: t('look.place.notStarted'), tone: 'neutral' }),
    failed: null,
    linesHref: `${href}?tab=lines`,
    info: t(look.productionLevel === 'STATUS' ? 'look.where.infoStatus' : 'look.where.info'),
    sheets: look.sheets ?? null,
    tiles: null,
  }
  return (
    <div className="fw-pord-tab is-lm fw-plk-overview">
      {closed ? <ClosedLine frame={frame} newOrderHref={look.newOrderHref ?? null} {...(actions?.onWrite ? { onWrite: actions.onWrite } : {})} /> : null}
      {/* owr-s1-r5-4 (no-stops row 5; P/rec.js:90): the confirmed order's ONE notice — "The factory waits for your approval of the design." with
          "The work goes on. Your approval makes it sure." and "Look at the design" (the design window). */}
      {!closed && look.designWaits && actions?.onDesign ? (
        <AnswerLine
          icon={<ImageIcon size={16} aria-hidden />}
          tone="yellow"
          doors={
            <AskDoorButton what="design" icon={<ImageIcon size={14} aria-hidden />} onClick={() => actions.onDesign?.()}>
              {t('look.notice.lookDesign')}
            </AskDoorButton>
          }
        >
          <strong>{t('look.notice.design')}</strong> {t('look.notice.designLine')}
        </AnswerLine>
      ) : null}
      <WhereLook model={where} {...(actions?.onPicture ? { onPicture: actions.onPicture } : {})} {...(actions?.onMockupBig ? { onOpenBig: actions.onMockupBig } : {})} />
      <MessageLook page={own} />
      {/* P/rec.js:120 `secFlow(reqs, dates, pay, photos, facts, linked)`: LEFT Asks & changes → Next dates → What you pay; RIGHT Order facts → Linked records. */}
      <Flow>
        <div className="fw-plk-col">
          <AsksLook requests={null} items={[]} you={look.waiting.you} factory={look.waiting.factory} waits={waits} actions={actions?.onChanges || actions?.onDesign ? { ...(actions.onChanges ? { onChanges: actions.onChanges } : {}), ...(actions.onDesign ? { onDesign: actions.onDesign } : {}) /* owr-s1-r5-4: the design row's door */ } : undefined} />
          {closed ? null : <DatesLook model={{ late: false, promised: null, confirmed: false, wanted: frame.wanted ? day(frame.wanted) : null, moved: null, plan: null, gates: [], none: null, steps: [] }} />}
          {closed ? null : <PayLook sentence={null} said={offerMoneyOf(offer?.state) ? page(`money.offer.${offerMoneyOf(offer?.state)}.price`) : look.agreed ? page(`money.agreed.${look.agreed.kind}`, { amount: money(look.agreed.cents, look.currency) }) : null} waits={frame.seesPrices} moneyHref={frame.seesPrices ? `${href}?tab=money` : null} />}
        </div>
        <div className="fw-plk-col">
          <FactsLook
            rows={[
              [t('look.facts.yourOrder'), frame.name],
              ...(frame.customerRef ? [[t('look.facts.yourRef'), frame.customerRef] as const] : []),
              [t('look.facts.pieces'), String(frame.pieces)],
              [t('look.facts.material'), look.materials.join(' · ') || t('look.facts.notDecided')],
              [t('look.facts.delivery'), look.deliveryHidden ? <HiddenWords>{t('look.facts.hiddenByAdmin')}</HiddenWords> : (look.delivery ?? t('look.facts.notChosen'))],
            ]}
            after={
              <>
                {book && book.state === 'ready' ? <BookFact model={book} customerHref={customerHref} onPick={actions?.onBookPick} currency={look.currency} /> : null}
                {look.designersSee /* N22 (session 6): as on the confirmed order */}
              </>
            }
          />
          <LinkedLook remake={look.remake} customer={book?.customer ? { href: customerHref(book.customer.id), name: book.customer.name } : null} deliver={book?.deliver ?? null} agreed={frame.seesPrices && look.agreedHref ? { href: look.agreedHref, year: todayIn().slice(0, 4) } : null} />
        </div>
      </Flow>
      {/* P/rec.js:121: "Need help with the graphics?" on a draft, sent or confirmed order with no design state. owr-s1-p2 (FINISH PORTAL
          H9; P core.js designHelp): one press asks the office; then the request reads that the factory has it, and that it works on it. */}
      {closed ? null : look.designerHelps || look.designerAsked ? <DesignHelpLook asked={!look.designerHelps} {...(actions?.onAsk ? { onChat: actions.onAsk } : {})} held={look.held} /> : actions?.onDesignerHelp ? <GraphicsLook onAsk={actions.onDesignerHelp} held={look.held} /> : null}
    </div>
  )
}

/** The factory said no (or it was withdrawn): the reason in its own words, and the ways on that are there. */
function ClosedLine({ frame, newOrderHref, onWrite }: { frame: RequestFrame; newOrderHref: string | null; onWrite?: () => void }): ReactNode {
  const page = usePageWords()
  const refused = frame.closed === 'refused'
  return (
    <AnswerLine
      icon={<XCircle size={16} aria-hidden />}
      tone={refused ? 'red' : 'slate'}
      doors={
        onWrite || newOrderHref ? (
          <>
            {refused && onWrite ? (
              <Button size="sm" variant="secondary" onClick={onWrite}>
                <MessageSquare size={14} aria-hidden /> {page('request.closed.write')}
              </Button>
            ) : null}
            {newOrderHref ? (
              <Button asChild size="sm" variant="secondary">
                <a href={newOrderHref}>
                  <Plus size={14} aria-hidden /> {page('request.closed.newOrder')}
                </a>
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      <strong>{page(`request.closed.${refused ? 'refused' : 'withdrawn'}.head`)}.</strong>
      {refused ? ` ${frame.refuseReason ? page('request.closed.refused.why', { reason: frame.refuseReason }) : page('request.closed.refused.noWhy')}` : null}
    </AnswerLine>
  )
}

/** What Money says of the price while an offer answers the order and no order came of it yet; null: nothing is asked of the offer (none, or it is still made). */
const offerMoneyOf = (state: NonNullable<RequestFrame['offer']>['state'] | null | undefined): 'waits' | 'yes' | 'over' | null =>
  state === 'SENT' ? 'waits' : state === 'ACCEPTED' ? 'yes' : state === 'DECLINED' || state === 'EXPIRED' || state === 'TAKEN_BACK' ? 'over' : null

/** Money (L31; P/rec.js:652 `moneyTab` before the factory sets its price): the answer line and the four sections, price holders only. */
export function RequestMoney({ pricesHref, offer: state = null, agreed = null, currency = 'EUR' }: { /** At the prices agreed today, in `currency`. */ agreed?: RequestLook['agreed']; currency?: string; pricesHref: string | null; /** How the factory's offer stands: its price is there. */ offer?: NonNullable<RequestFrame['offer']>['state'] | null }): ReactNode {
  const offer = offerMoneyOf(state)
  const page = usePageWords()
  const { t, money } = useOrderWords()
  const says = offer
    ? { price: page(`money.offer.${offer}.price`), plan: page(`money.offer.${offer}.plan`) }
    : agreed
      ? { price: page(`money.agreed.${agreed.kind}`, { amount: money(agreed.cents, currency) }), plan: page('money.agreed.plan') }
      : null
  return (
    <div className="fw-pord-tab is-lm">
      <AnswerLine icon={<Banknote aria-hidden />} tone="slate">
        <b>{says?.price ?? page('money.head.noPrice')}</b> {says?.plan ?? page('money.head.noPriceRest')}
      </AnswerLine>
      <Section id="totals" title={page('money.totals')} icon={<BarChart3 aria-hidden />} tone="slate" answer={says?.price ?? rich(page('money.totalsAnswer.noPrice'))} info={page('money.totalsInfo')} />
      <Section id="payments" title={page('money.plan')} icon={<Banknote aria-hidden />} tone="slate" answer={says?.plan ?? rich(page('money.planLine.none'))} info={page('money.paymentsInfo')} />
      <Flow>
        <Section id="invoices" title={page('money.invoices')} icon={<FileText aria-hidden />} tone="slate" answer={page('money.noInvoices')} info={page('money.invoicesInfo')} wide={false} />
        <Section
          id="price-check"
          title={t('priceCheck.title')}
          icon={<ArrowLeftRight aria-hidden />}
          tone="slate"
          answer={page('money.compareNone')}
          buttons={
            pricesHref
              ? [
                  <Button key="prices" asChild size="sm" variant="secondary">
                    <a href={pricesHref}>
                      <TagIcon size={14} aria-hidden /> {t('priceCheck.openPrices')}
                    </a>
                  </Button>,
                ]
              : []
          }
          wide={false}
        />
      </Flow>
    </div>
  )
}

/** Shipments (L31; P/ship.js:147 `shipmentsTab` before anything leaves): Not shipped yet · Where every garment is · Shipments · Complaints & returns. */
export function RequestShipments({ lines, moneyHref }: { lines: readonly OrderLine[]; moneyHref: string | null }): ReactNode {
  const page = usePageWords()
  return (
    <div className="fw-pord-tab is-lm">
      <AnswerLine icon={<Truck aria-hidden />} tone="slate">
        {rich(page('ship.answer.tellYou'))}
      </AnswerLine>
      <WhereEvery where={requestWhereOf(lines)} />
      <Section id="shipments" title={page('ship.list.title')} icon={<Truck aria-hidden />} tone="slate" answer={page('ship.list.none')} info={page('ship.list.info')} />
      <Section id="claims" title={page('ship.claims.title')} icon={<RotateCcw aria-hidden />} tone="slate" answer={page('ship.claims.none')} info={page('ship.claims.info')} />
      {moneyHref ? (
        <NextLink className="fw-pord-linkrow" href={moneyHref} prefetch={false}>
          <Banknote size={15} aria-hidden />
          <span className="fw-pord-linkrow-t">{rich(page('ship.toMoney'))}</span>
          <ChevronRight size={16} aria-hidden />
        </NextLink>
      ) : null}
    </div>
  )
}

/** Files (H8; P/files.js:23-45): the confirmed order's Files tab on the request's own files and asks; a file opens in the ONE viewer. */
export function RequestFiles({ title, lines, files, waiting = [], actions }: { title: string; lines: readonly OrderLine[]; files: RequestFilesModel; /** owr-s1-p4 (H6) */ waiting?: readonly WaitingLine[]; actions?: RequestTabActions }): ReactNode {
  const page = usePageWords()
  const total = files.read.total
  const acts = files.acts
  const designLines = lines.filter(takesDesign)
  const answer = filesAnswerOf(total, files.asks, waiting.length) // owr-s1-p4: a line that waits waits too (P/files.js:41)
  const sentence =
    total === 0 && answer.open === 0 ? (
      rich(page('filesTab.answer.none'))
    ) : (
      <>
        <b>{[answer.check > 0 ? page('filesTab.answer.toCheck', { count: answer.check }) : '', answer.late > 0 ? page('filesTab.answer.late', { count: answer.late }) : '', page('filesTab.answer.files', { count: total })].filter(Boolean).join(' · ')}.</b>{' '}
        {answer.open > 0 ? page('filesTab.answer.wait', { count: answer.open }) : page('filesTab.answer.noneMissing')}
      </>
    )
  const doors = [
    files.picture && actions?.onPicture ? (
      <Button key="picture" size="sm" variant="secondary" className="fw-ft-wide" onClick={() => actions.onPicture?.()}>
        <ImageIcon size={14} aria-hidden /> {page('filesTab.files.picture')}
      </Button>
    ) : null,
    acts?.may.zip && total > 0 && actions?.onDownloadAll ? (
      <Button key="zip" size="sm" variant="secondary" heldReason={acts.zipping ? page('filesTab.zipping') : acts.held} onClick={() => actions.onDownloadAll?.()}>
        <Download size={14} aria-hidden /> {page('filesTab.files.downloadAll')}
      </Button>
    ) : null,
    designDoor(page, designLines, acts, actions),
    acts?.may.add && actions?.onAddFile ? (
      <Button key="add" size="sm" variant="secondary" heldReason={acts.held} onClick={() => actions.onAddFile?.()}>
        <Plus size={14} aria-hidden /> {page('filesTab.files.add')}
      </Button>
    ) : null,
  ].filter((door) => door !== null)
  return (
    <div className="fw-pord-tab is-lm fw-ft-heads">
      <AnswerLine icon={<FileText aria-hidden />} tone={answer.tone}>
        {sentence}
      </AnswerLine>
      <Waiting asks={files.asks} lines={waiting} acts={acts} actions={actions} />
      {acts?.closed ? <FilesClosed /> : null}
      <Section id="files" title={page('filesTab.files.title')} icon={<FileText aria-hidden />} tone="blue" count={total || null} answer={total === 0 ? page(acts?.may.add ? 'filesTab.files.empty' : 'filesTab.files.emptyAsk') : undefined} buttons={doors} info={page('filesTab.files.info')}>
        {total > 0 || (files.tiles?.removed?.files?.length ?? 0) > 0 ? <OrderFilesBody model={{ selected: [], ...files.tiles, read: files.read, problem: null, canShare: false, face: 'customer', viewer: files.viewer }} party={null} actions={actions?.files} /> : null}
        <FilesSaid said={acts?.said ?? null} added={acts?.addOutcome} onSaid={actions?.onFilesSaid} />
      </Section>
      {acts?.window ? <AddFileWindow window={acts.window} order={title} lines={acts.window.mockup ? designLines : [...lines]} actions={actions} /> : null}
      {acts?.askWindow ? <AskFileWindow window={acts.askWindow} order={title} actions={actions} /> : null}
      {acts?.againWindow ? <AskAgainWindow window={acts.againWindow} actions={actions} /> : null}
    </div>
  )
}
