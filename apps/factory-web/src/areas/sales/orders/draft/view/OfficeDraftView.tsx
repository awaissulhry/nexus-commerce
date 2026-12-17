'use client'

import type { ReactNode } from 'react'
import { useBandSlot } from '../../../../../shell/office/band-slot' // owb-of-lm20
import { BandDoorsContext } from '../../record/band/view/BandDoors' // owb-of-lm20
import Link from 'next/link'
import { Check, CheckCircle2, Info, PencilLine, Plus, Send, Shirt } from 'lucide-react'
import { Banner, Card, SummaryTable, Tabs, type MenuItemDef } from '@nexus/ui/components'
import { EndState } from '@nexus/ui/components/EndState/index'
import type { SaveStatusState } from '@nexus/ui/components/SaveStatus/index'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { Combobox, useDsWords } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import { draftTitleOf, draftViewOf, productRowsOf, rowProductOf, stillOpenEntries, type HeaderDraft, type HeaderField, type ProductRow } from '../../../../../lib/order-draft/model'
import { draftLineWaitsOf, draftPriceToSetOf } from '../../../../../lib/order-draft/waits' // owr-s1-f4d: the request's waits (both doors)
import { draftAsksCountOf, requestWaitsOf } from '../../record/overview/request-waits' // owr-s1-f4d: P's rows of a Draft / Sent order
import { requestHeadOf, requestTitleOf } from '../request-title' // owr-s2-39a step 1: the band's ONE title · owr-s2-42 item 3: its number + subject
import { sheetLineHrefOf } from '../../list/office-sheet/sheet-link' // owr-s1-f4b (F4): "Open the sheet" names the line; owr-s1-fx18: a draft with no number → the sheet's Drafts
import type { DraftRecord, SavedBy } from '../../../../../lib/order-draft/schema'
import { useDraftWords } from '../../../../../lib/order-draft/words'
import { DraftPage } from '../../../../../lib/order-draft/view/DraftPage'
import { ContinueDrafts, useContinueLine } from '../../../../../lib/order-draft/view/ContinueDrafts'
import { ACCEPT, type FilesBoxActions, type UploadRow } from '../../../../../lib/order-draft/view/files'
import type { ProductsTableActions } from '../../../../../lib/order-draft/view/ProductsTable'
import type { OrderLinesActions } from '../../../../../lib/order-lines/view/OrderLinesTable' // owr-s2-fl2 row 9
import { OptionsWindow, PiecesWindow, RowFilesWindow, type OptionsWindowActions, type PiecesMode, type PiecesWindowActions } from '../../../../../lib/order-draft/view/RowWindows'
import { PersonDialog, type PersonDialogActions } from '../../../../../lib/order-draft/view/PeopleRoster'
import { personProblems, draftFilesOf, customLinesOf, uploadsOpenOf, draftMailName, filesAddHeld, type PersonDraft } from '../../../../../lib/order-draft/model'
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { WithSalesPage } from '../../record/view/WithSalesPage' // owr-s2-39a step 4: the ONE With-sales face
import { StyleDraftDialog } from '../../../inquiries/view/Dialogs'
import type { ScaleOption, StyleDetail } from '../../../inquiries/api'
import type { StyleDraftDraft } from '../../../inquiries/model'
import type { DraftRow } from '../../../customers/record/drafts/api'
import type { ConfirmAnswer, OfficeRead } from '../api'
import { cardAsksOf, textOrderOf } from '../confirm-model'
// ---- owb-of5 step 1 (L3; design § 5i): the order band on the Draft / Sent page — Back that says where it goes, the picture, "number ·
// subject", ONE state chip (the base's StateChip, L9), ONE main button Confirm the order… ----
import { orderLifeOf } from '@nexus/factory-domain/sales/order-life'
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
import { DraftTab } from './DraftTab' // owr-s2-4 (C-O7)
import type { RecordTab } from '../../model' // owr-s2-4 (C-O7)
import { bandTagsOf } from '../../record/band/model'
import { designerSendsOf } from '../../record/band/model' // owr-s1-r5-3: the designer's ONE main act (P office.js:62)
import type { RequestDesign } from '../use-request-design' // owr-s1-r5-3
import { LinkOnce } from '../../../../../lib/link-once/LinkOnce' // owr-s1-r5-3: the design ask's link, once (gh-s1-ask-links)
import type { ConfirmActions, ConfirmState } from '../use-confirm-order'
import { ConfirmOrderWindowView } from './ConfirmOrderWindowView'
import { useFlowWords } from '../../record/flow-words'
// ---- end owb-of5
import { useSearchParams } from 'next/navigation' // owb-of-lm14
import { TabLink } from '../../../../../lib/tab-link/TabLink' // owb-of-lm14
import { DraftOverview } from './DraftOverview' // owb-of-lm14: the order page's Overview for a Draft/Sent order
import { SentLines } from './SentLines' // owr-s2-27b: a SENT order's Lines tab as the design
import './office-draft.css'
import { formatMoney } from '../../../../../lib/i18n/format'

/**
 * The office's draft order page (THE SIMPLE ORDER START, od-w2.1–w2.2; R1; 10-design-r1 § 3.7 / § 4): the SAME shared page the portal
 * draws (`DraftPage kind="office"`: the office's voice), in the office's record frame with the draft's office thread (office notes
 * allowed). The start: the customer picked above the mail (one customer: the brand wall), "Continue a draft of {customer}", the quiet
 * links (Type a catalogue order now · a prospect → New request in Incoming). The host cards in ONE row under Still open: Confirm order
 * (what its window will ask, per row; a custom size makes a quote), Design work (Make style draft — today's Incoming window — and the
 * styles made), Price (the price grain only: the customer's own price per row; no cost, no margin). "Missing" lives only in the window.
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
  styles: readonly { id: string; code: string; name: string }[] | null
  saving: readonly string[]
  uploads: readonly UploadRow[]
  piecesWin: { row: ProductRow; mode: PiecesMode; total: string; cells: Record<string, number>; busy: boolean; failed: string | null } | null
  optionsWin: { row: ProductRow; topic: string; typed: string; addHeld: string | null; busy: boolean; failed: string | null } | null
  filesRow: ProductRow | null
  person: { lineId: string; personId: string | null; draft: PersonDraft; showProblems: boolean; busy: boolean; failed: string | null } | null
  confirm: ConfirmState | null
  details: Readonly<Record<string, StyleDetail>>
  styleWin: { draft: StyleDraftDraft; scales: { status: 'loading' } | { status: 'ready'; value: readonly ScaleOption[] } | { status: 'error'; problem: string }; busy: boolean; failed: string | null; held: string | null } | null
  done: ConfirmAnswer['made'] | null
  mayStyles: boolean
  mayConfirm: boolean
  /** owb-of-wf3 (the design's canEditOrder): a SENT order this reader may add a line to (orders.manage over it: the server's right);
   * owb-of-wf5: and whose lines it changes and takes out (owr-s2-27b: on its Lines tab, the order page's face — SentLines). */
  sentAdds?: boolean
  /** owr-s2-fl6 (row 9 on a DRAFT; prototype rec.js:385): "Add a column…" / "Columns · n…" on a DRAFT's lines (orders.manage). */
  draftColumns?: boolean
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
  /** owb-of5: the band's picture — the batch read, the save door (null: this reader may not change it), the draft's files that may be it. */
  picture?: { read: ReadPictures | null; save: SaveOrderPicture | null; choices: readonly PictureChoice[]; /* owr-s2-13 (step 3) */ upload?: PictureUpload | null } | null
  /**
   * owr-s1-r5-3 (no-stops row 5; P rec.js:505-510, office.js:62): the design of the Draft / Sent order (../use-request-design.ts) — its state,
   * the open request it waits on, Send the design for approval, Decide for <customer>…, the designer's main act; absent: not read.
   */
  design?: RequestDesign['model']
}

export interface OfficeDraftActions {
  onCustomer?: (partyId: string) => void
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
  table?: ProductsTableActions
  /** owr-s2-fl2 (full list row 9; rec.js:385): the customer's own columns on the Sent lines ("Add a column…" and a line's value). */
  ownColumns?: Pick<OrderLinesActions, 'onOwnValue' | 'onColumns'>
  pieces?: PiecesWindowActions
  options?: OptionsWindowActions
  rowFiles?: FilesBoxActions & { onClose?: () => void }
  person?: PersonDialogActions
  onStillOpen?: (rowId: string | null) => void
  confirm?: ConfirmActions
  style?: { onOpen?: () => void; onDraft?: (patch: Partial<StyleDraftDraft>) => void; onSubmit?: () => void; onClose?: () => void }
}

/** `thread`: the draft's office thread (the container's live OfficeRecordThread; a design case passes its own or none). */
export function OfficeDraftView({ model, actions, thread = null }: { model: OfficeDraftModel; actions?: OfficeDraftActions; thread?: ReactNode }) {
  const words = useDraftWords()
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
  const writeHeld = model.writeHeld ?? (record || model.start?.partyId ? null : t('start.customerHeld'))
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
      />
    )
  }

  // owb-of5 step 2: an order that came as text (the customer's words, a line in its own words) and a line still without a product.
  const textOrder = !!record && textOrderOf(record.request) !== null // owr-s1-f4c: the ONE text-order rule (confirm-model), shared with the Confirm window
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
  const page = (
    <DraftPage
      kind="office"
      model={{
        draft: record ? draftViewOf(record) : null,
        today: model.today,
        header: model.header,
        headerErrors: model.headerErrors,
        save: model.save,
        writeHeld,
        addAddressHeld: writeHeld,
        problem: model.problem,
        stale: model.stale,
        staleBy: model.staleBy,
        notice: model.notice ? { lines: [model.notice], undo: false } : null,
        offlineSince: null,
        styles: model.styles,
        saving: model.saving,
        uploads: model.uploads,
        keys: [{ keys: ['⌘', '↵'], words: t('cf.go') }],
        customer: model.customer?.name ?? null,
        columnsDoor: model.draftColumns === true, // owr-s2-fl6
      }}
      actions={{
        onHeader: actions?.onHeader,
        onHeaderLeave: actions?.onHeaderLeave,
        onReload: actions?.onReload,
        onRetrySave: actions?.onRetrySave,
        onDismissNotice: actions?.onDismissNotice,
        files: actions?.files,
        table: actions?.table,
        ownColumns: actions?.ownColumns, // owr-s2-fl6: the same window and port as the Sent lines
        onStillOpen: (entry) => actions?.onStillOpen?.(entry.rowId),
      }}
      onSendKey={() => (model.mayConfirm && record ? actions?.confirm?.onOpen?.() : undefined)}
      slots={{
        above: start ? (
          <Card padded>
            <div className="fw-od-section">
              <span id="od-customer" className="fw-od-label">
                {t('start.customer')}
              </span>
              {/* od-fx8 W-08: a reader (no orders.manage) starts nothing: said in words, and no customer is read. */}
              {model.writeHeld ? (
                <p className="fw-od-held">{model.writeHeld}</p>
              ) : start.customers.state === 'error' ? (
                <p className="fw-od-held">{t('refusal.other')}</p>
              ) : (
                <Combobox options={start.customers.rows.map((row) => ({ value: row.id, label: row.label }))} value={start.partyId ?? ''} labelledBy="od-customer" onChange={(value) => actions?.onCustomer?.(value)} />
              )}
              {model.writeHeld ? null : <p className="fw-od-quiet">{start.partyId ? t('start.customerHint') : t('start.customerHeld')}</p>}
            </div>
          </Card>
        ) : textOrder ? (
          // owb-of5 step 2 (design § 5g; prototype rec.js notice): ONE notice — an order that came as text: read it, pick each line's product, then confirm.
          <Banner tone="info" title={f('text.notice')} action={openSheet /* owr-s1-f4b (row 17) */} />
        ) : null,
        continueSlot: start ? (
          <ContinueDrafts
            title={t('start.continue', { customer: customerName })}
            rows={start.drafts.rows.map((row) => ({ id: row.id, title: row.draft?.title ?? t('head.untitled', { date: '' }).trim(), line: continueLine({ openCount: row.draft?.openCount, savedAt: row.draft?.lastEditedAt }, row.draft?.lastEditedBy ?? '') }))}
            onOpen={(id) => actions?.onContinue?.(id)}
            foot={
              <>
                {/* od-fx8 W-28: today's typed editor (the orders list's New order window, its customer picked) — for a writer, once the
                    customer is picked; a reader never sees it. */}
                {!model.writeHeld && start.partyId ? (
                  <Link href={`${model.prefix}/sales/orders?new=1&party=${encodeURIComponent(start.partyId)}`}>
                    <PencilLine size={14} aria-hidden /> {t('start.typed')}
                  </Link>
                ) : null}
                <span className="fw-od-quiet">
                  {t('start.prospect')} {/* od-w2.7: Incoming reads `party` as its list filter, never as New request's customer: the link opens New request alone. */}
                  <Link href={`${model.prefix}/sales/incoming?new=1`}>{t('start.request')}</Link>
                </span>
              </>
            }
          />
        ) : null,
        cards: record ? <HostCards model={model} actions={actions} record={record} /> : null,
        actionBar: record ? <ConfirmButton model={model} actions={actions} rows={productRowsOf(record.request).length} /> : null,
        dialogs: <Windows model={model} actions={actions} record={record} />,
      }}
    />
  )
  // ---- owb-of5 step 1: the band's facts — its number (Sent), its life (the band read's, else the draft's own status), its main button
  // owr-s2-39a step 1: the order's own subject (the band read's, else the draft's) — never the first line's style (draftTitleOf).
  // owr-s2-42 (item 3): both through ONE helper (`requestHeadOf`) — the page's chat title reads the same.
  const { number, subject } = requestHeadOf(model.band, record?.request)
  const bandTitle = requestTitleOf({ number, subject }, { draft: f('owr.band.draft'), newOrder: f('owr.band.newOrder') })
  const life = model.band ? { life: model.band.life, note: null } : orderLifeOf({ request: { status: record?.request.status ?? 'DRAFT' } })
  const rowCount = record ? productRowsOf(record.request).length : 0
  // A button this reader may not use is not drawn (orders.manage: the band read's may.confirm, else the office read's); held while no row.
  const mayConfirmRight = model.band ? model.band.may.confirm : (model.office?.may.confirm ?? model.writeHeld === null)
  const confirmable = !!record && (record.request.status === 'DRAFT' || record.request.status === 'SENT') && mayConfirmRight
  const confirmHeld = model.writeHeld ?? (rowCount === 0 ? t('cf.noRows') : null)
  // ---- end owb-of5
  // owr-s2-27b (the lead's decision (a): follow the design; prototype rec.js linesTab): a SENT order's Lines tab is the order page's face —
  // the answer line, ONE card per kind + material with the ONE lines table (owb-of-wf3 / wf5's writes), Charges | Totals; no draft form
  // (its header reads on Overview: "The order as it was written", Next dates, Order facts), no Still open card (Overview's Asks & changes),
  // no Confirm card (the band). A Draft keeps the draft form (every write, L2/L3).
  const linesBody =
    record && record.request.status === 'SENT' ? (
      <SentLines
        model={{
          record,
          styles: model.styles,
          writeHeld,
          sentAdds: model.sentAdds === true,
          saving: model.saving,
          sheetHref, // owr-s1-f4b: the cursor on the first line without a product
          problem: model.problem,
          stale: model.stale,
          staleBy: model.staleBy,
        }}
        table={actions?.table}
        ownColumns={actions?.ownColumns /* owr-s2-fl2 row 9 */}
        dialogs={<Windows model={model} actions={actions} record={record} />}
        onReload={actions?.onReload}
        onSendKey={() => (model.mayConfirm ? actions?.confirm?.onOpen?.() : undefined)}
      />
    ) : (
      page
    )
  // od-fx8 W-20: the start has its own band, "‹ Orders · New order" (no thread before the first save).
  if (!record)
    return (
      <RecordFrame recordType="PortalOrderRequest" personId={null} threadLabel={t('thread.title')} thread={null} band={{ back, title: to('newOrder.pageTitle') }}>
        {page}
      </RecordFrame>
    )
  // ---- owb-of-lm14 (LOOK MATCH B11; prototype rec.js orderBody for a Sent order): on the real page (the picture's ports are there) the
  // page is the order page — its tabs Overview · Lines, Overview drawn with the order page's parts (read only), Lines the draft form
  // (every write, L2/L3). The Confirm window is mounted on both. A design case keeps today's one page.
  const pageHref = `${model.prefix}/sales/orders/new?draft=${encodeURIComponent(record.request.id)}`
  const linesHref = `${pageHref}&tab=lines`
  // owr-s2-4 (C-O7; prototype rec.js orderTabsOf office): the design's tabs on a Draft / Sent order too — Overview · Lines · Production ·
  // Changes · Money · Shipments · Files (the reader's own, by recordTabs); a tab with nothing for a request yet says the design's words.
  const shownTabs: readonly RecordTab[] = model.tabs ?? ['overview', 'lines']
  const asked = params?.get('tab') ?? 'overview'
  const tab: RecordTab = (shownTabs as readonly string[]).includes(asked) ? (asked as RecordTab) : 'overview'
  // ---- owr-s1-f4d (F4 row 8; P rec.js:499-525): P's rows of Asks & changes — ONE rule (record/overview/request-waits), ONE number: the
  // card's count = the hero's Open points = the Changes tab's count. Each door only where the page has it.
  const holdHref = model.customer ? `${model.prefix}/sales/customers/${encodeURIComponent(model.customer.id)}?tab=terms` : null
  const filesHref = (shownTabs as readonly string[]).includes('files') ? `${pageHref}&tab=files` : null
  const waitRows = requestWaitsOf(
    { status: record.request.status, confirm: confirmable, customerOnHold: model.band?.customerOnHold === true, textOrder, priceToSet: draftPriceToSetOf(record.request), waitingLines: draftLineWaitsOf(record.request).size, design: model.design ? { state: model.design.state, reads: model.design.reads, waitingId: model.design.waitingId } : null /* owr-s1-r5-3 */ },
    { write: model.writeHeld === null, doors: { hold: holdHref !== null, sheet: sheetHref !== null, files: filesHref !== null }, sendDesign: !!model.design?.send, decide: !!model.design?.mayDecide /* owr-s1-r5-3 */ },
  )
  const asksCount = draftAsksCountOf(waitRows, stillOpenEntries(record.request.stillOpen, productRowsOf(record.request), t).length)
  // ---- end owr-s1-f4d
  const tabHrefOf = (id: RecordTab) => (id === 'overview' ? pageHref : `${pageHref}&tab=${id}`)
  const tabLabel = (id: RecordTab) => (id === 'overview' ? f('lm.draft.overview') : id === 'lines' ? f('lm.draft.lines') : f(`owr.draftTabs.${id}`))
  // owr-s2-27b (the Owner's D12 rule: ONE main button in the band, the extra acts in its More actions — on the order pages placed in Order
  // facts' More ▾, owb-of-lm20): a SENT order's "Make style draft…", a working act with no place in the design and no other door (a
  // Draft's is the Design work card of its draft form; Incoming's is an inquiry's), for who may make one (product.styles.manage).
  const bandMore: MenuItemDef[] = [
    ...(record.request.status === 'SENT' && model.mayStyles ? [{ id: 'style-draft', label: f('owr.styleDraft.make'), onSelect: () => actions?.style?.onOpen?.() }] : []),
    // N15 (owner round 2026-12-17, Session 3): the reader's own mark.
    ...(model.page?.mark ? [{ id: 'mark', label: m(model.page.unread ? 'mark.read' : 'mark.unread'), onSelect: () => model.page?.mark?.(!model.page.unread) }] : []),
  ]
  const body = model.picture ? (
    <BandDoorsContext.Provider value={{ live: shellSlot.status, more: bandMore, moreLabel: to('record.more') }}>
      <div className="fw-dov-tabs">
        <Tabs
          ariaLabel={f('lm.draft.tabs')}
          tabs={shownTabs.map((id) => ({ id, href: id === 'lines' ? linesHref : tabHrefOf(id), label: tabLabel(id), ...(id === 'lines' ? { count: rowCount > 0 ? rowCount : null } : {}), ...(id === 'changes' ? { count: asksCount > 0 ? asksCount : null } : {}) /* owr-s1-f4d */ }))}
          active={tab}
          size="sm"
          overflow="scroll"
          linkAs={TabLink}
        />
      </div>
      {tab === 'lines' ? (
        linesBody
      ) : tab !== 'overview' ? (
        <DraftTab tab={tab} open={model.band?.open.count ?? 0} files={[...(record.request.files?.logos ?? []), ...(record.request.files?.references ?? []), ...(record.request.files?.sheets ?? [])].filter((file) => file.originalName !== null).map((file) => ({ id: file.id, name: file.originalName! }))} />
      ) : (
        <>
          {textOrder ? <Banner tone="info" title={f('text.notice')} action={openSheet /* owr-s1-f4b (row 17) */} /> : null}
          {/* owr-s1-r5-3: the design send's refusal in words, and its link once when no e-mail carried it (the confirmed order's SendDesignDoor). */}
          {model.design?.problem ? <Banner tone="danger" title={model.design.problem} /> : null}
          {model.design?.linkOnce ? (
            <Banner tone="warning" title={f('design.linkOnce')}>
              <LinkOnce url={model.design.linkOnce} />
            </Banner>
          ) : null}
          <DraftOverview
            page={model.page ?? null /* N32 (Session 3) */}
            record={record}
            life={life.life}
            number={number}
            customer={model.customer ? { id: model.customer.id, name: model.customer.name } : null}
            prefix={model.prefix}
            picture={model.picture.read}
            confirm={confirmable ? { held: confirmHeld, onOpen: () => actions?.confirm?.onOpen?.() } : null}
            linesHref={linesHref}
            changesHref={(shownTabs as readonly string[]).includes('changes') ? `${pageHref}&tab=changes` : undefined /* owr-s2-16b: Asks & changes › All changes (the reader's own tab) */}
            waits={{ rows: waitRows, hrefs: { hold: holdHref, sheet: sheetHref, files: filesHref } } /* owr-s1-f4d: P's rows */}
            {...(model.design ? { designDoors: { send: model.design.send, waitingId: model.design.waitingId } } : {}) /* owr-s1-r5-3 */}
            people={model.band?.people ?? null /* owr-s2-16b (O14): the People card */}
            mayAddPeople={model.mayPeople === true /* owr-s2-38 step 1 (S2-17): "+ Add people" */}
            onPeopleChanged={actions?.onPeopleChanged}
            {...(model.band?.withDesigner !== undefined ? { withDesigner: model.band.withDesigner } : {}) /* owr-s2-fl2 row 7 */}
            designerGive={model.designerGive ?? null /* owr-s2-f1 row 3: one press */}
            restrict={model.restrict ?? null /* owr-s2-fl4 row 10 */}
            styles={model.office?.request.styles ?? [] /* owr-s2-27b: the style drafts made from this order, in Linked records */}
            agreedPrices={model.agreedPrices === true /* owr-buildc-f6 (row 20): Agreed prices <year> › */}
          />
          <Windows model={model} actions={actions} record={record} />
        </>
      )}
    </BandDoorsContext.Provider>
  ) : (
    linesBody
  )
  // ---- end owb-of-lm14
  // owr-s2-f1 (finish row 1; prototype rec.js:81): the Draft / Sent band's flags as the confirmed band's — Customer on hold, the design
  // (HELP while the customer's Factory designer is on it: no design approval is asked on a Draft or Sent order), Restricted. owr-buildc-f5f6s
  // (OFFICE-ORDERS row 13; rec.js:81): + Remake — the request read names the customer's past order this one remakes.
  // owr-s1-r5-3: the design's own state now (its requests on the Draft / Sent order), else HELP as before.
  const bandTags = bandTagsOf({ life: life.life, customerOnHold: model.band?.customerOnHold === true, design: model.design ? model.design.state : model.band?.withDesigner ? 'HELP' : null, restricted: !!model.restrict?.now /* the office read's flag (A2) */, remake: !!record?.request.remakeOf })
  // owr-s1-r5-3 (P office.js:62 officeNext): the designer's ONE main act while the design is with them or a change is asked — the send.
  const designerSends = !!model.design?.designer && designerSendsOf({ viewOwn: true }, { state: model.design.state, may: model.design.send !== null })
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
        ...(model.picture ? { design: true, doorsOnPage: true, chatInBand: true, ref: model.customer?.name, ...(bandTags.length > 0 ? { meta: <BandTags tags={bandTags} /> } : {}) } : { meta: model.customer ? <span className="fw-od-quiet">{model.customer.name}</span> : undefined }),
        // owb-of5 (L9): ONE state chip — the order's life (Draft · Sent …) through the base's orderLifeOf and StateChip.
        status: <StateChip life={life.life} note={life.note} />,
        ...(model.picture
          ? {
              picture: (
                <BandPicture
                  source="portalOrder"
                  recordId={record.request.id}
                  number={number ?? f('owr.band.draft')}
                  subject={subject /* owr-s2-39a step 1: the picture window says the band's title (OrderPictureWindowView's ONE rule) */}
                  version={model.band?.version ?? record.request.version}
                  fileId={model.band?.picture?.fileId ?? null}
                  read={model.picture.read}
                  save={model.picture.save}
                  choices={model.picture.choices}
                  upload={model.picture.upload ?? null /* owr-s2-13 (step 3): a reference of the request, then used */}
                  onSaved={actions?.onPictureSaved}
                  changed={pictureChangeOf(record.request) /* N9 (Session 3) */}
                />
              ),
            }
          : {}),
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
        primary: designerSends && model.design?.send ? (
          <Button size="sm" variant="primary" heldReason={model.design.send.held} onClick={model.design.send.onSend}>
            <Send size={14} aria-hidden /> {f('design.send')}
          </Button>
        ) : confirmable ? (
          <Button size="sm" variant="primary" heldReason={confirmHeld} onClick={() => actions?.confirm?.onOpen?.()} aria-keyshortcuts="Meta+Enter Control+Enter">
            {/* owr-s2-16 (look round 2 S2-17; prototype office.js:66): "✓ Confirm the order…" */}
            <Check size={14} aria-hidden /> {f('act.confirm')}
          </Button>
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

/** The office's own cards: Confirm order, Design work, Price (the price grain only). */
function HostCards({ model, actions, record }: { model: OfficeDraftModel; actions?: OfficeDraftActions; record: DraftRecord }) {
  const { t } = useDraftWords()
  const say = useT('sales-inquiries')
  const rows = productRowsOf(record.request)
  const asks = cardAsksOf(record.request.stillOpen, rows, t) // od-fx8 W-05: what the ORDER still lacks (od-fx7 confirmReady)
  const custom = rows.find((row) => row.sizing === 'MADE_TO_MEASURE')
  const styles = model.office?.request.styles ?? []
  return (
    <>
      <Card padded>
        <section className="fw-od-section" aria-labelledby="od-confirm-title">
          <h2 id="od-confirm-title" className="fw-od-h2">
            {t('cf.title')}
          </h2>
          <p className="fw-od-quiet">{t('cf.body')}</p>
          <span className="fw-od-label">{t('cf.asksTitle')}</span>
          {asks.length === 0 ? (
            <p className="fw-od-quiet">
              <CheckCircle2 size={14} aria-hidden /> {t('cf.nothingAsked')}
            </p>
          ) : (
            <ul className="fw-od-notes">
              {asks.map((ask) => (
                <li key={ask.id}>
                  <strong>{ask.label}</strong>: {ask.needs.map((key) => t(key)).join(', ')}
                </li>
              ))}
            </ul>
          )}
          {custom ? (
            <p className="fw-od-quiet">
              <Info size={14} aria-hidden /> {t('cf.quote', { seq: custom.seq })}
            </p>
          ) : null}
          <p className="fw-od-quiet">
            <Info size={14} aria-hidden /> {t('cf.choices')}
          </p>
          <ConfirmButton model={model} actions={actions} rows={rows.length} className="fw-od-hostgo" variant="secondary" />
        </section>
      </Card>
      <Card padded>
        <section className="fw-od-section" aria-labelledby="od-design-title">
          <h2 id="od-design-title" className="fw-od-h2">
            {t('dw.title')}
          </h2>
          {styles.length === 0 ? (
            <p className="fw-od-quiet">{t('dw.none')}</p>
          ) : (
            <ul className="fw-od-notes">
              {styles.map((style) => (
                <li key={style.id}>
                  <Shirt size={14} aria-hidden /> {t('line.styleDraft', { code: style.code, name: style.name, status: STYLE_STATUS_WORDS.has(style.status) ? t(`dw.status.${style.status}`) : '' })}
                </li>
              ))}
            </ul>
          )}
          <p className="fw-od-quiet">{t('dw.seen')}</p>
          <span>
            {/* od-fx8 W-06 (plan 6.4 a): held ONLY by the styles right — the Production manager presses it while reading the order. */}
            <Button variant="secondary" heldReason={model.mayStyles ? null : say('held.needs', { right: say('right.product.styles.manage') })} onClick={() => actions?.style?.onOpen?.()}>
              <Plus size={14} aria-hidden /> {t('dw.make')}
            </Button>
          </span>
        </section>
      </Card>
      {record.seesPrices && rows.length > 0 ? <PriceCard record={record} rows={rows} /> : null}
    </>
  )
}

/** The ONE "Confirm order…" button (it opens the window; od-fx8 W-26: the window's final button says "as a quote"): in its card, and
 * (od-w2.6) in the page's sticky bar on a phone. */
// owb-of5: the band holds the page's ONE filled button (Confirm the order…); the host card's own door is a plain button now.
function ConfirmButton({ model, actions, rows, className, variant = 'primary' }: { model: OfficeDraftModel; actions?: OfficeDraftActions; rows: number; className?: string; variant?: 'primary' | 'secondary' }) {
  const { t } = useDraftWords()
  return (
    <Button variant={variant} heldReason={model.writeHeld ?? (rows === 0 ? t('cf.noRows') : !model.mayConfirm ? t('save.readonly') : null)} onClick={() => actions?.confirm?.onOpen?.()} {...(className ? { className } : {})}>
      {t('cf.go')}
    </Button>
  )
}

const STYLE_STATUS_WORDS: ReadonlySet<string> = new Set(['DRAFT', 'ACTIVE', 'ARCHIVED'])

/** Price (the price grain only): the customer's own price per row; a new style has no list price — it is typed at Confirm. */
function PriceCard({ record, rows }: { record: DraftRecord; rows: readonly ProductRow[] }) {
  const { t, locale } = useDraftWords()
  const own = (rowId: string): string | null => record.request.lines.find((line) => line.id === rowId)?.brandUnitPrice ?? customLinesOf(record.request).find((line) => line.id === rowId)?.brandUnitPrice ?? null
  const money = (value: string | null) => (value === null ? '—' : formatMoney(Number(value), record.request.currency, locale))
  return (
    <Card padded className="fw-od-pricecard">
      <section className="fw-od-section" aria-labelledby="od-price-title">
        <h2 id="od-price-title" className="fw-od-h2">
          {t('pm.title')}
        </h2>
        <SummaryTable
          label={t('pm.theirs')}
          density="roomy"
          stackOnPhone
          columns={[t('col.product'), t('pm.theirs')]}
          align={['left', 'right']}
          rows={rows.map((row) => ({ id: row.id, cells: [<span key="p" className="fw-od-wrap">{`${row.seq} · ${rowProductOf(row) ?? t('state.OPEN')}`}</span>, money(own(row.id))] }))}
        />
        <p className="fw-od-quiet">{t('pm.noList')}</p>
      </section>
    </Card>
  )
}

/** The centred windows: a row's Pieces, Options, Files; a person; the Confirm window; Make style draft. */
function Windows({ model, actions, record }: { model: OfficeDraftModel; actions?: OfficeDraftActions; record: DraftRecord | null }) {
  const { t } = useDraftWords()
  if (!record) return null
  const view = draftViewOf(record)
  const fileCap = filesAddHeld(record.request, { preview: false, offline: false, busy: false })
  const rosterLine = model.piecesWin ? (view.request.customLines?.find((line) => line.id === model.piecesWin!.row.id && line.byPerson) ?? null) : null
  const line = model.person ? customLinesOf(record.request).find((entry) => entry.id === model.person!.lineId) : undefined
  const sheets = draftFilesOf(record.request).sheets
  return (
    <>
      {model.piecesWin ? (
        <PiecesWindow
          model={{ ...model.piecesWin, roster: { draft: view, writeHeld: model.writeHeld, uploadsOpen: uploadsOpenOf(record.request), addHeld: fileCap ? t(fileCap) : null, draftName: draftMailName(record.request, t) }, rosterLine, writeHeld: model.writeHeld }}
          actions={actions?.pieces}
        />
      ) : null}
      {model.optionsWin ? <OptionsWindow model={{ ...model.optionsWin, writeHeld: model.writeHeld }} actions={actions?.options} /> : null}
      {model.filesRow ? (
        <RowFilesWindow
          model={{ row: model.filesRow, files: { files: model.filesRow.files, uploading: model.uploads.filter((row) => row.lineId === model.filesRow!.id), open: uploadsOpenOf(record.request), addHeld: model.writeHeld ?? (fileCap ? t(fileCap) : null), removeHeld: model.writeHeld, draftName: draftMailName(record.request, t), dropKey: 'mail.drop', accept: model.filesRow.sizing === 'MADE_TO_MEASURE' ? ACCEPT.SHEET : ACCEPT.REFERENCE } }}
          actions={actions?.rowFiles}
          onClose={actions?.rowFiles?.onClose}
        />
      ) : null}
      {model.person && line ? (
        <PersonDialog
          model={{ mode: model.person.personId ? 'change' : 'add', seq: line.seq, name: model.person.personId ? (line.people.find((entry) => entry.id === model.person!.personId)?.name ?? null) : null, draft: model.person.draft, problems: personProblems(model.person.draft, sheets), showProblems: model.person.showProblems, sheets, busy: model.person.busy, failed: model.person.failed }}
          actions={actions?.person}
        />
      ) : null}
      {/* owb-of5 step 4: THE Confirm window (the same one the sheet and Incoming open through ConfirmOrderWindow). */}
      {model.confirm ? <ConfirmOrderWindowView model={{ record, confirm: model.confirm, details: model.details, styles: model.styles, writeHeld: model.writeHeld, today: model.today, picture: model.picture ? { read: model.picture.read } : null /* owr-s2-4 step 5 (O13) */, customer: model.customer?.name ?? null /* owr-s2-30 (M-2) */, prefix: model.prefix /* owr-s1-f4c */ }} actions={actions?.confirm} /> : null}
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
