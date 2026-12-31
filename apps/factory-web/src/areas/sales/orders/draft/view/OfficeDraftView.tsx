'use client'

import type { DraftGridHost } from '../../../../../lib/lines-grid/draft/DraftLinesGrid'
import { shownGridOf } from '../../../../../lib/lines-grid/draft/model'
import { useRef, type ReactNode, type RefObject } from 'react'
import { useBandSlot } from '../../../../../shell/office/band-slot' // owb-of-lm20
import { BandDoorsContext } from '../../record/band/view/BandDoors' // owb-of-lm20
import Link from 'next/link'
import { Check, Send } from 'lucide-react'
import { Banner, Field, Tabs, type MenuItemDef } from '@nexus/ui/components'
import { EndState } from '@nexus/ui/components/EndState/index'
import type { SaveStatusState } from '@nexus/ui/components/SaveStatus/index'
import { Button, Input, Skeleton } from '@nexus/ui/primitives'
import { useDsWords } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import { draftTitleOf, draftViewOf, productRowsOf, type HeaderDraft, type HeaderField, type ProductRow } from '../../../../../lib/order-draft/model'
import { requestHeadOf, requestTitleOf } from '../request-title' // owr-s2-39a step 1: the band's ONE title · owr-s2-42 item 3: its number + subject
import { sheetLineHrefOf } from '../../list/office-sheet/sheet-link' // owr-s1-f4b (F4): "Open the sheet" names the line; owr-s1-fx18: a draft with no number → the sheet's Drafts
import type { DraftFile, DraftRecord, SavedBy } from '../../../../../lib/order-draft/schema'
import { useDraftWords } from '../../../../../lib/order-draft/words'
import { DraftPage } from '../../../../../lib/order-draft/view/DraftPage'
import { ContinueDrafts, useContinueLine } from '../../../../../lib/order-draft/view/ContinueDrafts'
import { ACCEPT, FilesBox, type FilesBoxActions, type UploadRow } from '../../../../../lib/order-draft/view/files'
import type { DraftLinesActions } from '../../../../../lib/lines-grid/draft/model'
import type { LinePrices, ModelStyle } from '../../../../../lib/order-lines/model'
import { OptionsWindow, PiecesWindow, type OptionsWindowActions, type PiecesMode, type PiecesWindowActions } from '../../../../../lib/order-draft/view/RowWindows'
import { PersonDialog, type PersonDialogActions } from '../../../../../lib/order-draft/view/PeopleRoster'
import { personCalled, personProblems, draftFilesOf, customLinesOf, uploadsOpenOf, draftMailName, filesAddHeld, type PersonDraft } from '../../../../../lib/order-draft/model'
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { WithSalesPage } from '../../record/view/WithSalesPage' // owr-s2-39a step 4: the ONE With-sales face
import { StyleDraftDialog } from '../../../inquiries/view/Dialogs'
import type { ScaleOption } from '../../../inquiries/api'
import type { StyleDraftDraft } from '../../../inquiries/model'
import type { DraftRow } from '../../../customers/record/drafts/api'
import type { ConfirmAnswer, OfficeRead } from '../api'
import { requestLifeOf } from '../../../../../lib/order-draft/life'
import { textOrderOf } from '../confirm-model'
// ---- owb-of5 step 1 (L3; design § 5i): the order band on the Draft / Sent page — Back that says where it goes, the picture, "number ·
// subject", ONE state chip (the base's StateChip, L9), ONE main button Confirm the order… ----
import { StateChip } from '../../../../../lib/order-cells/view/StateChip'
import { useBackPlace } from '../../../../../lib/record-frame/use-back'
import type { ReadPictures } from '../../../../../lib/record-picture/cache'
import type { SaveOrderPicture } from '../../../../../lib/record-picture/api'
import type { PictureChoice } from '../../../../../lib/record-picture/order-picture'
import type { PictureUpload } from '../../../../../lib/record-picture/upload-ports' // owr-s2-13 (step 3)
import type { RequestBand } from '../../record/band/api'
import type { OrderPageModel } from '../../record/page/use-order-page' // N14, N15, N32 (Session 3)
import { pictureChangeOf } from '../../../../../lib/order-message/model' // N9
import { useMessageWords } from '../../../../../lib/order-message/words'
import { WaitsButton } from '../../../../../lib/order-waits/view/WaitsButton'
import { WaitsWindow } from '../../../../../lib/order-waits/view/WaitsWindow'
import { BandPeople, BandPicture, BandTags, useBackWords } from '../../record/band/view/BandParts'
import { RequestPeople } from './RequestPeople' // owr-s2-4 step 5 (O14)
import type { Ahead } from '../look-api'
import type { CellFile } from '../../../../../lib/files-cell/model'
import { cellFilesOf, gridFilesOf } from '../../../../../lib/lines-grid/draft/model'
import { DraftFilesTab } from './DraftFilesTab'
import type { RecordTab } from '../../model' // owr-s2-4 (C-O7)
import { bandTagsOf, designIsOn } from '../../record/band/model'
import { designSendKey, designerSendsOf } from '../../record/band/model' // owr-s1-r5-3: the designer's ONE main act (P office.js:62)
import type { RequestDesign } from '../use-request-design' // owr-s1-r5-3
import { LinkOnce } from '../../../../../lib/link-once/LinkOnce' // owr-s1-r5-3: the design ask's link, once (gh-s1-ask-links)
import type { ConfirmActions, ConfirmOrderLines, ConfirmState } from '../use-confirm-order'
import { ConfirmOrderWindowView } from './ConfirmOrderWindowView'
import { MadeNotes } from './MadeNotes'
import { useFlowWords } from '../../record/flow-words'
import { MissingProducts } from './MissingProducts'
// ---- end owb-of5
import { useSearchParams } from 'next/navigation' // owb-of-lm14
import { TabLink } from '../../../../../lib/tab-link/TabLink' // owb-of-lm14
import { DraftOverview } from './DraftOverview' // owb-of-lm14: the order page's Overview for a Draft/Sent order
import './office-draft.css'
import { CustomerPick } from './CustomerPick'

/**
 * The office's draft order page (THE SIMPLE ORDER START, od-w2.1–w2.2; R1; 10-design-r1 § 3.7 / § 4): its page
 * (lib/order-draft `DraftPage`, the office's voice), in the office's record frame with the draft's office thread (office notes
 * allowed). The start: the customer picked first (one customer: the brand wall), "Continue a draft of {customer}", the quiet
 * links (Type a catalogue order now · a prospect → New request in Incoming). Session 2 PR 2 (design 2): the Lines tab is the mail's fields and THE
 * lines grid, full width; its host cards went — Confirm is the band's button (its window asks what is missing), Make style draft… is in
 * the band's More ▾, the customer's prices are the grid's price columns (the price grain only).
 */

export interface OfficeDraftModel {
  prefix: string
  load: 'loading' | 'error' | 'missing' | 'withSales' /* owr-s2-4 step 5 (O16) */ | 'ready'
  /** owr-s2-4 (C-O7): the order page's tabs this reader has (recordTabs); absent: Overview · Lines (a design case). */
  tabs?: readonly RecordTab[]
  today: string
  customer: { id: string; code: string; name: string } | null
  start: { customers: { state: 'loading' | 'error' | 'ready'; rows: { id: string; label: string }[] }; partyId: string | null; drafts: { state: 'off' | 'loading' | 'error' | 'ready'; rows: DraftRow[] } } | null
  record: DraftRecord | null
  office: OfficeRead | null
  header: HeaderDraft
  headerErrors: Partial<Record<HeaderField, string>>
  save: SaveStatusState
  writeHeld: string | null
  problem: string | null
  stale: boolean
  staleBy: SavedBy | null
  notice: string | null
  styles: readonly ModelStyle[] | null
  uploads: readonly UploadRow[]
  /** The message and the attachments stand over the lines (the start, a draft without a message of the customer's). */
  letter?: boolean
  piecesWin: { row: ProductRow; mode: PiecesMode; total: string; cells: Record<string, number>; busy: boolean; failed: string | null } | null
  optionsWin: { row: ProductRow; topic: string; typed: string; addHeld: string | null; busy: boolean; failed: string | null } | null
  person: { lineId: string; personId: string | null; draft: PersonDraft; showProblems: boolean; busy: boolean; failed: string | null } | null
  confirm: ConfirmState | null
  /** Session 2 PR 4: the Confirm window's lines as it asks them; null: the window is closed. */
  confirmLines: ConfirmOrderLines | null
  /** What stands in the way of the Confirm and of the Print after it, all of it. */
  confirmAhead?: readonly Ahead[]
  styleWin: { draft: StyleDraftDraft; scales: { status: 'loading' } | { status: 'ready'; value: readonly ScaleOption[] } | { status: 'error'; problem: string }; busy: boolean; failed: string | null; held: string | null } | null
  done: ConfirmAnswer['made'] | null
  mayStyles: boolean
  /** Makes quotes: a draft can become an offer first. */
  mayQuote?: boolean
  mayConfirm: boolean
  /** owb-of-wf3 (the design's canEditOrder): a SENT order this reader may add a line to (orders.manage over it: the server's right);
   * owb-of-wf5: and whose lines it changes and takes out, on THE grid. */
  sentAdds?: boolean
  /** owr-s2-fl4 (full list row 10): Restrict on the floor of the Draft / Sent order (DraftOverview's `restrict`); null: not read. */
  restrict?: { readonly now: { readonly by: string; readonly at: string } | null; readonly may: boolean; readonly busy: boolean; readonly onRestrict: (restricted: boolean) => void } | null
  /** owb-of5: the band of a Draft or Sent order (owb-of1's read; null: not read, or before of1 — the band reads the draft itself). */
  band?: RequestBand | null
  /** N14, N15, N32 (owner round 2026-12-17, Session 3): the message card, "not read" and "Things that wait"; null: not read. */
  page?: OrderPageModel | null
  /**
   * owr-s2-f1 (finish row 3; prototype rec.js:104 + core.js:746): "Give the graphics to the designer" — ONE press to the customer's
   * Factory designer; held while it runs, its refusal in words. Null: this reader may not, or not read.
   */
  designerGive?: { readonly busy: boolean; readonly problem: string | null; readonly onGive: () => void } | null
  /** owr-s2-38 step 1 (S2-17): this reader puts people on the order (orders.manage): People's "+ Add people" (the thread's Followers). */
  mayPeople?: boolean
  /** owr-buildc-f6 (row 20): this reader reads prices (money.price AND pricelists.view): Linked records' "Agreed prices <year> ›". */
  agreedPrices?: boolean
  /** Session 2 PR 2: the session's price right (money.price: what `seesPrices` of a draft's answer says), for the start, before a draft exists. */
  priceRight?: boolean
  /** owb-of5: the band's picture — the batch read, the save door (null: this reader may not change it), the draft's files that may be it. */
  picture?: { read: ReadPictures | null; save: SaveOrderPicture | null; choices: readonly PictureChoice[]; /* owr-s2-13 (step 3) */ upload?: PictureUpload | null } | null
  /**
   * owr-s1-r5-3 (no-stops row 5; P rec.js:505-510, office.js:62): the design of the Draft / Sent order (../use-request-design.ts) — its state,
   * the open request it waits on, Send the design for approval, Decide for <customer>…, the designer's main act; absent: not read.
   */
  design?: RequestDesign['model']
  /** "Before the work starts" (../before-work): the page's own part, for it reads; absent: a design case. */
  beforeWork?: ReactNode
  /** "Refuse…" of a sent order, for who may refuse it: beside the Confirm. */
  refuse?: ReactNode
  /** The way to the offer that answered it: to open it, or to make a new one there. */
  offerDoor?: 'OPEN' | 'NEW' | null
}

export interface OfficeDraftActions {
  onCustomer?: (partyId: string) => void
  /** A customer that is not in the list: its window, with the typed name (absent: this person may not add one). */
  onNewCustomer?: (name: string) => void
  onContinue?: (id: string) => void
  onHeader?: (field: HeaderField, value: string) => void
  onHeaderLeave?: (field: HeaderField) => void
  onReload?: () => void
  onRetry?: () => void
  onRetrySave?: () => void
  onDismissNotice?: () => void
  /** owb-of5: the band's picture saved (the band reads it again). */
  onPictureSaved?: () => void
  /** owr-s2-38 step 1: the thread's followers moved (Add people): the band (its people) is read again. */
  onPeopleChanged?: () => void
  files?: FilesBoxActions
  /** Session 2 PR 2 / PR 4: the draft's and the sent order's lines on THE grid (lib/lines-grid) — the page's write door; absent: the lines only show (a design case). */
  grid?: DraftGridHost
  /** "Type the price…" of a product on the lines that has none for this customer; absent: this reader types none. */
  onPriceOf?: (styleId: string) => void
  /** Session 2 PR 2: the grid's ⋯ and windows (Copy row, Take out, Put it back, a line by person's window, Add a column…). */
  lines?: DraftLinesActions
  pieces?: PiecesWindowActions
  options?: OptionsWindowActions
  person?: PersonDialogActions
  confirm?: ConfirmActions
  style?: { onOpen?: () => void; onDraft?: (patch: Partial<StyleDraftDraft>) => void; onScales?: () => void; onSubmit?: () => void; onClose?: () => void }
}

/** What an order has before its Confirm. */
export const BEFORE_CONFIRM_TABS: readonly RecordTab[] = ['overview', 'lines', 'files']

/** `thread`: the draft's office thread (the container's live OfficeRecordThread; a design case passes its own or none). */
export function OfficeDraftView({ model, actions, thread = null }: { model: OfficeDraftModel; actions?: OfficeDraftActions; thread?: ReactNode }) {
  const words = useDraftWords()
  /** The one button that confirms: its window may open by itself, and gives the place back to it. */
  const confirmDoor = useRef<HTMLButtonElement>(null)
  const { t } = words
  const to = useT('orders')
  const ds = useDsWords()
  const continueLine = useContinueLine()
  const record = model.record
  // owb-of5 step 1: Back's place (read before any early return: a hook), its words, the flow's words.
  const backPlace = useBackPlace({ prefix: model.prefix, here: `${model.prefix}/sales/orders/new`, customer: model.customer ? { id: model.customer.id, name: model.customer.name } : null })
  const backWords = useBackWords()
  const f = useFlowWords()
  const m = useMessageWords() // N15 (Session 3)
  const params = useSearchParams() // owb-of-lm14: the tab (Overview · Lines) of a Draft/Sent order on the real page
  const shellSlot = useBandSlot() // owb-of-lm20: the shell's Live, placed on the Overview by the design band's page (owr-s2-25: no Print)
  if (model.load === 'loading') return <Skeleton height={96} />
  // owr-s2-4 step 5 (O16): a designer not on this order reads "This order is with sales." — existence only, no content. owr-s2-33
  // (S2-18; D11 / O16): the SAME honest words as the sales order page (ONE key): "…or when someone adds you to the order" — confirming
  // opens nothing for a designer, so never the design's "…or when it is confirmed". owr-s2-39a step 4 (look round 7 S2-18; P/office.js:109):
  // the order page's OWN face (record/view/WithSalesPage.tsx, never a copy) — "‹ Design desk · With sales", the lock tile, no "Orders" button.
  if (model.load === 'withSales') {
    return <WithSalesPage prefix={model.prefix} recordType="PortalOrderRequest" threadLabel={t('thread.title')} />
  }
  if (model.load === 'missing' || model.load === 'error' || (model.load === 'ready' && !record && !model.start)) {
    return (
      <EndState tone="neutral" title={t('refusal.other')} actions={[{ label: to('record.back'), href: `${model.prefix}/sales/orders`, variant: 'primary' as const }]} labels={ds.endState} focusOnMount={false} />
    )
  }
  const back = <Link href={backPlace?.href ?? `${model.prefix}/sales/orders`}>{backWords(backPlace, to('record.back'))}</Link>
  const title = record ? draftTitleOf(record.request, t, words.locale, words.day) : null
  const writeHeld =
    model.writeHeld ??
    (record || model.start?.partyId ? null : t('start.customerHeld')) ??
    (record?.request.status === 'SENT' && model.sentAdds !== true ? t('save.readonly') : null)
  const start = model.start
  const customerName = model.customer?.name ?? start?.customers.rows.find((row) => row.id === start.partyId)?.label ?? ''

  // After Confirm: the order (or the quote, a custom size) — its number and the way to it.
  if (model.done) {
    const quote = model.done.as === 'QUOTE'
    const href = quote ? (model.done.quoteId ? `${model.prefix}/sales/quotes/${encodeURIComponent(model.done.quoteId)}` : null) : model.done.salesOrderId ? `${model.prefix}/sales/orders/${encodeURIComponent(model.done.salesOrderId)}` : null
    return (
      <EndState
        title={t(quote ? 'cf.doneQuote' : 'cf.done', { number: model.done.number })}
        next={quote ? [t('cf.quoteNext')] : []}
        actions={href ? [{ label: t(quote ? 'cf.openQuote' : 'cf.open'), href, variant: 'primary' as const }] : []}
        labels={ds.endState}
      >
        <MadeNotes made={model.done} />
      </EndState>
    )
  }

  // owb-of5 step 2: an order that came as text (the customer's words, a line in its own words) and a line still without a product.
  // The ONE text-order rule (confirm-model), shared with the Confirm window; said while there is something to confirm, never on a refused one.
  // Only one that somebody sent: a line that the office itself writes in words did not "come as text", and the page does not move under its hand.
  const textOrder = !!record && record.request.status === 'SENT' && textOrderOf(record.request) !== null
  // owr-s1-f4b (F4 rows 10 + 17; prototype rec.js:92 + app.js:96 sheetGo): "Open the sheet" — the office sheet with this order, the cursor on
  // its first line still without a product (the notice's door and the Sent lines card's).
  const headNumber = requestHeadOf(model.band, record?.request).number
  const firstText = record ? (productRowsOf(record.request).find((row) => row.style === null)?.id ?? null) : null
  const sheetHref = record ? sheetLineHrefOf(model.prefix, { number: headNumber, status: record.request.status }, firstText) : null
  const openSheet = sheetHref ? (
    <Button size="sm" variant="secondary" asChild>
      <Link href={sheetHref}>{f('owr.sentLines.openSheet')}</Link>
    </Button>
  ) : null
  // MONEY WALL: the price columns only for a person whose read carries the prices (`seesPrices`); before the first save, for one whose
  // session holds that same right (nothing is typed or shown in them then). The office types no price here.
  const prices: LinePrices | null = (record ? record.seesPrices : model.priceRight === true)
    ? { currency: record?.request.currency ?? 'EUR', edit: false, byLine: Object.fromEntries((record ? [...record.request.lines, ...customLinesOf(record.request)] : []).map((line) => [line.id, { list: line.priceNow ?? null, own: line.brandUnitPrice ?? null, source: line.priceSource ?? null, listName: line.priceList ?? null }] as const)) }
    : null
  // The order's picture stands beside the fields on a draft's Lines (design 2), in the band on the other tabs and on a SENT order.
  const pictureTile =
    record && model.picture ? (
      <BandPicture
        source="portalOrder"
        recordId={record.request.id}
        number={headNumber ?? f('owr.band.draft')}
        subject={requestHeadOf(model.band, record.request).subject /* owr-s2-39a step 1: the picture window says the band's title (OrderPictureWindowView's ONE rule) */}
        version={model.band?.version ?? record.request.version}
        fileId={model.band?.picture?.fileId ?? null}
        read={model.picture.read}
        save={model.picture.save}
        choices={model.picture.choices}
        upload={model.picture.upload ?? null /* owr-s2-13 (step 3): a reference of the request, then used */}
        onSaved={actions?.onPictureSaved}
        changed={pictureChangeOf(record.request) /* N9 (Session 3) */}
      />
    ) : null
  const page = (
    <DraftPage
      model={{
        draft: record ? draftViewOf(record) : null,
        today: model.today,
        header: model.header,
        headerErrors: model.headerErrors,
        save: model.save,
        writeHeld,
        problem: model.problem,
        stale: model.stale,
        staleBy: model.staleBy,
        notice: model.notice ? { lines: [model.notice], undo: false } : null,
        offlineSince: null,
        styles: model.styles,
        uploads: model.uploads,
        keys: [{ keys: ['⌘', '↵'], words: t('cf.go') }],
        customer: customerName,
        letter: model.letter ?? record === null,
        prices,
        sentAdds: model.sentAdds === true,
      }}
      actions={{
        onHeader: actions?.onHeader,
        onHeaderLeave: actions?.onHeaderLeave,
        onReload: actions?.onReload,
        onRetrySave: actions?.onRetrySave,
        onDismissNotice: actions?.onDismissNotice,
        files: actions?.files,
        ...(actions?.lines ? { lines: actions.lines } : {}),
      }}
      grid={actions?.grid ?? shownGridOf(record?.request ?? null)}
      onSendKey={() => (model.mayConfirm && record ? actions?.confirm?.onOpen?.() : undefined)}
      slots={{
        // owb-of5 step 2 (design § 5g; prototype rec.js notice): ONE notice — an order that came as text: read it, pick each line's product, then confirm.
        aboveLines: record?.request.missing?.length ? <MissingProducts missing={record.request.missing} customer={customerName ?? ''} prefix={model.prefix} onPrice={actions?.onPriceOf} /> : null,
        above: textOrder ? <Banner tone="info" title={f('text.notice')} action={openSheet /* owr-s1-f4b (row 17) */} /> : null,
        // The start picks the customer first (one customer: the brand wall); a reader (no orders.manage) starts nothing, said in words (W-08).
        ...(start
          ? {
              customer: (
                <Field label={<span id="od-customer">{t('start.customer')}</span>} hint={model.writeHeld ?? (start.customers.state === 'error' ? t('refusal.other') : start.partyId ? undefined : t('start.customerHeld'))}>
                  {model.writeHeld ? (
                    <Input value="" readOnly />
                  ) : (
                    <CustomerPick rows={start.customers.rows} read={start.customers.state === 'ready'} partyId={start.partyId} newWords={(name) => (name ? t('start.newCustomer', { name }) : t('start.newCustomerFirst'))} {...(actions?.onCustomer ? { onPick: actions.onCustomer } : {})} {...(actions?.onNewCustomer ? { onNew: actions.onNewCustomer } : {})} />
                  )}
                </Field>
              ),
            }
          : {}),
        picture: pictureTile,
        continueSlot: start ? (
          <ContinueDrafts
            title={t('start.continue', { customer: customerName })}
            rows={start.drafts.rows.map((row) => ({ id: row.id, title: row.draft?.title ?? t('head.untitled', { date: '' }).trim(), line: continueLine({ openCount: row.draft?.openCount, savedAt: row.draft?.lastEditedAt }, row.draft?.lastEditedBy ?? '') }))}
            onOpen={(id) => actions?.onContinue?.(id)}
            foot={
              <span className="fw-od-quiet">
                {t('start.prospect')} {/* od-w2.7: Incoming reads `party` as its list filter, never as New request's customer: the link opens New request alone. */}
                <Link href={`${model.prefix}/sales/incoming?new=1`}>{t('start.request')}</Link>
              </span>
            }
          />
        ) : null,
        dialogs: <Windows model={model} actions={actions} record={record} confirmDoor={confirmDoor} />,
      }}
    />
  )
  // ---- owb-of5 step 1: the band's facts — its number (Sent), its life (the band read's, else the draft's own status), its main button
  // owr-s2-39a step 1: the order's own subject (the band read's, else the draft's) — never the first line's style (draftTitleOf).
  // owr-s2-42 (item 3): both through ONE helper (`requestHeadOf`) — the page's chat title reads the same.
  const { number, subject } = requestHeadOf(model.band, record?.request)
  const bandTitle = requestTitleOf({ number, subject }, { draft: f('owr.band.draft') })
  const life = record ? requestLifeOf(record.request) : { life: model.band?.life ?? ('DRAFT' as const), note: null }
  const rowCount = record ? productRowsOf(record.request).length : 0
  // A button this reader may not use is not drawn (orders.manage: the band read's may.confirm, else the office read's); held while no row.
  const mayConfirmRight = model.band ? model.band.may.confirm : (model.office?.may.confirm ?? model.writeHeld === null)
  const confirmable = !!record && (record.request.status === 'DRAFT' || record.request.status === 'SENT') && mayConfirmRight
  const confirmHeld = model.writeHeld ?? (rowCount === 0 ? t('cf.noRows') : null)
  // ---- end owb-of5
  // od-fx8 W-20: the start has its own band, "‹ Orders · New order" (no thread before the first save).
  if (!record)
    return (
      <RecordFrame recordType="PortalOrderRequest" personId={null} threadLabel={t('thread.title')} thread={null} band={{ back, title: to('newOrder.pageTitle') }}>
        {/* The same places as below: when the first word makes the draft, the lines stay on the screen and the keyboard stays in its cell. */}
        <BandDoorsContext.Provider value={null}>
          {null}
          {page}
        </BandDoorsContext.Provider>
        {null}
      </RecordFrame>
    )
  // ---- owb-of-lm14 (LOOK MATCH B11; prototype rec.js orderBody for a Sent order): on the real page (the picture's ports are there) the
  // page is the order page — its tabs Overview · Lines, Overview drawn with the order page's parts (read only), Lines the draft form
  // (every write, L2/L3). The Confirm window is mounted on both. A design case keeps today's one page.
  const pageHref = `${model.prefix}/sales/orders/new?draft=${encodeURIComponent(record.request.id)}`
  const linesHref = `${pageHref}&tab=lines`
  // Three tabs before the Confirm: production, changes, shipments and money begin with it (an old address of theirs opens the Overview).
  const shownTabs: readonly RecordTab[] = (model.tabs ?? ['overview', 'lines']).filter((id) => BEFORE_CONFIRM_TABS.includes(id))
  // Just made on the start page, its address not changed yet: still the lines.
  const asked = params?.get('tab') ?? (model.start ? 'lines' : 'overview')
  const tab: RecordTab = (shownTabs as readonly string[]).includes(asked) ? (asked as RecordTab) : 'overview'
  const tabHrefOf = (id: RecordTab) => (id === 'overview' ? pageHref : `${pageHref}&tab=${id}`)
  const tabLabel = (id: RecordTab) => (id === 'overview' ? f('lm.draft.overview') : id === 'lines' ? f('lm.draft.lines') : f(`owr.draftTabs.${id}`))
  // owr-s2-27b (the Owner's D12 rule: ONE main button in the band, the extra acts in its More actions — on the order pages placed in Order
  // facts' More ▾, owb-of-lm20): "Make style draft…" of a Draft and a Sent order, for who may make one (product.styles.manage); Session 2
  // PR 2: a Draft's Design work card is gone with the other cards of its Lines tab (design 2).
  const bandMore: MenuItemDef[] = [
    ...(model.mayStyles ? [{ id: 'style-draft', label: f('owr.styleDraft.make'), onSelect: () => actions?.style?.onOpen?.() }] : []),
    // N15 (owner round 2026-12-17, Session 3): the reader's own mark.
    ...(model.page?.mark ? [{ id: 'mark', label: m(model.page.unread ? 'mark.read' : 'mark.unread'), onSelect: () => model.page?.mark?.(!model.page.unread) }] : []),
  ]
  // Session 2 PR 2: the order's own files of a draft are kept on its Files tab (add, take out, Logo); a line's files in the grid.
  const isDraft = record.request.status === 'DRAFT'
  const allFiles = [...(record.request.files?.logos ?? []), ...(record.request.files?.references ?? []), ...(record.request.files?.sheets ?? [])]
  const ownFiles = isDraft ? allFiles.filter((file) => file.lineId === null) : []
  const fileDoor = actions?.grid?.files?.each ?? null
  /** "Line 2", or nothing for a file of the whole order. */
  const whereOf = (fileId: string): string | null => {
    const lineId = allFiles.find((file) => file.id === fileId)?.lineId ?? null
    const seq = lineId === null ? undefined : [...record.request.lines, ...(record.request.customLines ?? [])].find((line) => line.id === lineId)?.seq
    return seq === undefined ? null : t('row.label', { seq })
  }
  // owr-s1-r5-3 (P office.js:62 officeNext): the designer's ONE main act while the design is with them or a change is asked — the send.
  const designerSends = !!model.design?.designer && designerSendsOf({ viewOwn: true }, { state: model.design.state, may: model.design.send !== null })
  const body = model.picture ? (
    <BandDoorsContext.Provider value={{ live: shellSlot.status, more: bandMore, moreLabel: to('record.more') }}>
      <div className="fw-dov-tabs">
        <Tabs
          ariaLabel={f('lm.draft.tabs')}
          tabs={shownTabs.map((id) => ({ id, href: id === 'lines' ? linesHref : tabHrefOf(id), label: tabLabel(id), ...(id === 'lines' ? { count: rowCount > 0 ? rowCount : null } : {}) /* owr-s1-f4d */ }))}
          active={tab}
          size="sm"
          overflow="scroll"
          linkAs={TabLink}
        />
      </div>
      {tab === 'lines' ? (
        page
      ) : tab !== 'overview' ? (
        <>
          <DraftFilesTab
            files={(fileDoor?.withPictures ?? ((files: readonly CellFile[]) => [...files]))(cellFilesOf({ files: gridFilesOf(record.request).filter((file) => !ownFiles.some((own) => own.id === file.id)), removedFiles: [] }, false)).map((file) => ({ ...file, where: whereOf(file.id) }))}
            {...(fileDoor ? { door: fileDoor.door } : {})}
            own={isDraft ? { count: ownFiles.length, box: <OwnFiles model={model} record={record} files={ownFiles} actions={actions?.files} /> } : null}
          />
          {/* The band's Confirm opens here too. */}
          <Windows model={model} actions={actions} record={record} confirmDoor={confirmDoor} />
        </>
      ) : (
        <>
          {textOrder ? <Banner tone="info" title={f('text.notice')} action={openSheet /* owr-s1-f4b (row 17) */} /> : null}
          {/* owr-s1-r5-3: the design send's refusal in words, and its link once when no e-mail carried it (the confirmed order's SendDesignDoor). */}
          {model.design?.problem ? <Banner tone="danger" title={model.design.problem} /> : null}
          {model.design?.withOffice ? <Banner tone="success" title={f('design.withOffice')} /> : null}
          {model.design?.linkOnce ? (
            <Banner tone="warning" title={f('design.linkOnce')}>
              <LinkOnce url={model.design.linkOnce} />
            </Banner>
          ) : null}
          <DraftOverview
            page={model.page ?? null /* N32 (Session 3) */}
            record={record}
            ours={model.band?.ours === true}
            life={life.life}
            note={life.note}
            offerDoor={model.offerDoor ?? null}
            number={number}
            customer={model.customer ? { id: model.customer.id, name: model.customer.name } : null}
            prefix={model.prefix}
            picture={model.picture.read}
            linesHref={linesHref}
            beforeWork={model.beforeWork ?? null}
            people={model.band?.people ?? null /* owr-s2-16b (O14): the People card */}
            mayAddPeople={model.mayPeople === true /* owr-s2-38 step 1 (S2-17): "+ Add people" */}
            onPeopleChanged={actions?.onPeopleChanged}
            {...(model.band?.withDesigner !== undefined ? { withDesigner: designIsOn(model.band.withDesigner, model.design?.state) } : {}) /* owr-s2-fl2 row 7 */}
            designerGive={model.designerGive ?? null /* owr-s2-f1 row 3: one press */}
            restrict={model.restrict ?? null /* owr-s2-fl4 row 10 */}
            styles={model.office?.request.styles ?? [] /* owr-s2-27b: the style drafts made from this order, in Linked records */}
            agreedPrices={model.agreedPrices === true /* owr-buildc-f6 (row 20): Agreed prices <year> › */}
          />
          <Windows model={model} actions={actions} record={record} confirmDoor={confirmDoor} />
        </>
      )}
    </BandDoorsContext.Provider>
  ) : (
    page
  )
  // ---- end owb-of-lm14
  // owr-s2-f1 (finish row 1; prototype rec.js:81): the Draft / Sent band's flags as the confirmed band's — Customer on hold, the design
  // (HELP while the customer's Factory designer is on it: no design approval is asked on a Draft or Sent order), Restricted. owr-buildc-f5f6s
  // (OFFICE-ORDERS row 13; rec.js:81): + Remake — the request read names the customer's past order this one remakes.
  // owr-s1-r5-3: the design's own state now (its requests on the Draft / Sent order), else HELP as before.
  const bandTags = bandTagsOf({ life: life.life, customerOnHold: model.band?.customerOnHold === true, design: model.design ? model.design.state : model.band?.withDesigner ? 'HELP' : null, restricted: !!model.restrict?.now /* the office read's flag (A2) */, remake: !!record?.request.remakeOf })
  return (
    <RecordFrame
      recordType="PortalOrderRequest"
      personId={null}
      threadLabel={t('thread.title')}
      thread={thread}
      // owr-s2-42 (item 3, look round 8 S2-17): a SENT order's chat lives in the office's ONE chat panel, as the confirmed order's (the frame
      // needs the page's record for it; without a panel it keeps the dock) — "+ Add people" then opens the same chat info. A Draft keeps
      // its dock (S1's chat reads no draft).
      {...(record.request.status === 'SENT' ? { record: { type: 'PortalOrderRequest', id: record.request.id } } : {})}
      band={{
        back,
        // owb-of5: "number · subject" once the order has its number (Sent). owr-s2-39a step 1 (look round 7 S2-17 "No-subject"; P/rec.js:80):
        // through the ONE rule — "SEED-RQ-0001 · New order" without a subject, never the first line's style; a draft "Draft order · …" (D7).
        title: bandTitle,
        // owb-of-lm20 (LOOK MATCH; prototype bandHTML): on the real page the design band — the customer in plain words after the title.
        // owr-b-3 (F1, D12, W12): `doorsOnPage` — Live sits in Where it is now (BandDoors; owr-s2-25: no Print, no Keyboard line);
        // `chatInBand` — the design draws Chat in the Draft/Sent band.
        design: true,
        doorsOnPage: true,
        chatInBand: true,
        ref: model.customer?.name,
        ...(bandTags.length > 0 ? { meta: <BandTags tags={bandTags} /> } : {}),
        // owb-of5 (L9): ONE state chip — the order's life (Draft · Sent …) through the base's orderLifeOf and StateChip.
        status: <StateChip life={life.life} note={life.note} />,
        ...(pictureTile && !(tab === 'lines' && record.request.status === 'DRAFT') ? { picture: pictureTile } : {}),
        // owr-s2-4 step 5 (O14; prototype rec.js orderBand: Chat · faces · Confirm the order…): the request's followers as faces, the
        // People window listing them (an office person or the customer's own).
        ...(model.picture && model.band?.people
          ? {
              people: (
                <BandPeople count={model.band.people.length} number={number ?? title ?? ''} faces={model.band.people.map((person) => person.name)}>
                  <RequestPeople people={model.band.people} />
                </BandPeople>
              ),
            }
          : {}),
        // N14 (Session 3): first among the acts — "1 thing waits for you", then "2 wait on <customer>".
        ...(model.page ? { lead: <WaitsButton waits={model.page.waits.rows} side="office" other={model.page.waits.other} onOpen={model.page.waits.onShow} /> } : {}),
        // owb-of5: the ONE main button — Confirm the order… (the window below; held in words while it cannot confirm).
        primary: designerSends && model.design?.send && !confirmable ? (
          <Button size="sm" variant="primary" heldReason={model.design.send.held} onClick={model.design.send.onSend}>
            <Send size={14} aria-hidden /> {f(designSendKey(model.design.send.toOffice))}
          </Button>
        ) : confirmable || model.refuse ? (
          <span className="fw-od-decide">
            {model.refuse}
            {/* "Send me an offer first": what stands on the draft becomes the offer, nothing is typed twice. Beside Confirm on every tab, where the lines are written too. */}
            {confirmable && model.mayQuote && record.request.status === 'DRAFT' && !model.writeHeld ? (
              <Button size="sm" heldReason={confirmHeld} onClick={() => actions?.confirm?.onOpenQuote?.()}>
                {f('owr.makeQuote')}
              </Button>
            ) : null}
            {confirmable ? <Button size="sm" variant="primary" heldReason={confirmHeld} onClick={() => actions?.confirm?.onOpen?.()} aria-keyshortcuts="Meta+Enter Control+Enter" ref={confirmDoor}>
              {/* owr-s2-16 (look round 2 S2-17; prototype office.js:66): "✓ Confirm the order…" */}
              <Check size={14} aria-hidden /> {f('act.confirm')}
            </Button> : null}
          </span>
        ) : undefined,
      }}
    >
      {body}
      {/* N14 (Session 3): "Things that wait" of a Sent order — the ONE window. */}
      {model.page ? (
        <WaitsWindow
          model={{ open: model.page.waits.open, side: 'office', order: number ?? f('owr.band.draft'), subject, other: model.page.waits.other, waits: model.page.waits.rows }}
          actions={{ onClose: model.page.waits.onClose, doors: model.page.waits.doors, ...(model.page.waits.onAllChanges ? { onAllChanges: model.page.waits.onAllChanges } : {}) }}
        />
      ) : null}
    </RecordFrame>
  )
}

/** A draft's own files on its Files tab: add one (drop it, or pick it), take one out, mark a logo. */
function OwnFiles({ model, record, files, actions }: { model: OfficeDraftModel; record: DraftRecord; files: readonly DraftFile[]; actions?: FilesBoxActions }) {
  const { t } = useDraftWords()
  const cap = filesAddHeld(record.request, { preview: false, offline: false, busy: false })
  return (
    <FilesBox
      logo
      model={{
        files,
        logos: (record.request.files?.logos ?? []).map((file) => file.id),
        uploading: model.uploads.filter((row) => !row.lineId),
        open: uploadsOpenOf(record.request),
        addHeld: model.writeHeld ?? (cap ? t(cap) : null),
        removeHeld: model.writeHeld,
        draftName: draftMailName(record.request, t),
        dropKey: 'mail.drop',
        accept: [...new Set([...ACCEPT.REFERENCE.split(','), ...ACCEPT.SHEET.split(',')])].join(','),
      }}
      actions={actions}
    />
  )
}

/** The centred windows: a row's Pieces, Options, Files; a person; the Confirm window; Make style draft. */
function Windows({ model, actions, record, confirmDoor }: { model: OfficeDraftModel; actions?: OfficeDraftActions; record: DraftRecord | null; confirmDoor: RefObject<HTMLButtonElement | null> }) {
  const { t, locale } = useDraftWords()
  if (!record) return null
  const view = draftViewOf(record)
  const fileCap = filesAddHeld(record.request, { preview: false, offline: false, busy: false })
  const rosterLine = model.piecesWin ? (view.request.customLines?.find((line) => line.id === model.piecesWin!.row.id && line.byPerson) ?? null) : null
  const line = model.person ? customLinesOf(record.request).find((entry) => entry.id === model.person!.lineId) : undefined
  const sheets = draftFilesOf(record.request).sheets
  // A sent order's people stay as the customer gave them (the server's rule); the window reads, and says so.
  const peopleHeld = model.writeHeld ?? (record.request.status === 'SENT' ? t('pc.sentPeople') : null)
  return (
    <>
      {model.piecesWin ? (
        <PiecesWindow
          model={{ ...model.piecesWin, roster: { draft: view, writeHeld: peopleHeld, uploadsOpen: uploadsOpenOf(record.request), addHeld: fileCap ? t(fileCap) : null, draftName: draftMailName(record.request, t) }, rosterLine, writeHeld: peopleHeld }}
          actions={actions?.pieces}
        />
      ) : null}
      {model.optionsWin ? <OptionsWindow model={{ ...model.optionsWin, writeHeld: model.writeHeld }} actions={actions?.options} /> : null}
      {model.person && line ? (
        <PersonDialog
          model={{ mode: model.person.personId ? 'change' : 'add', seq: line.seq, name: model.person.personId ? personCalled(line.people, model.person.personId, locale) : null, draft: model.person.draft, problems: personProblems(model.person.draft, sheets), showProblems: model.person.showProblems, sheets, busy: model.person.busy, failed: model.person.failed }}
          actions={actions?.person}
        />
      ) : null}
      {/* owb-of5 step 4: THE Confirm window (the same one the sheet and Incoming open through ConfirmOrderWindow). */}
      {model.confirm && model.confirmLines ? <ConfirmOrderWindowView model={{ record, confirm: model.confirm, lines: model.confirmLines, ahead: model.confirmAhead ?? [], prefix: model.prefix, styles: model.styles?.map((style) => ({ id: style.id, code: style.code, name: style.name, own: style.ownLabel })) ?? null, writeHeld: model.writeHeld, today: model.today, picture: model.picture ? { read: model.picture.read } : null /* owr-s2-4 step 5 (O13) */, customer: model.customer?.name ?? null /* owr-s2-30 (M-2) */ }} actions={actions?.confirm} door={() => confirmDoor.current} /> : null}
      {model.styleWin ? (
        <StyleDraftDialog
          model={{
            subject: { key: 'dialog.subject', params: { number: draftTitleOf(record.request, t), from: model.customer?.name ?? '' } },
            customer: model.customer?.name ?? '',
            draft: model.styleWin.draft,
            scales: model.styleWin.scales,
            files: [],
            held: model.styleWin.held ? { key: model.styleWin.held } : null,
            busy: model.styleWin.busy,
            notice: model.styleWin.failed ? { key: model.styleWin.failed, tone: 'danger' } : null,
          }}
          actions={actions?.style}
        />
      ) : null}
    </>
  )
}
