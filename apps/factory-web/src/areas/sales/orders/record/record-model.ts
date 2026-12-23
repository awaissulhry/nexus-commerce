import type { BeforePrint } from './before-print/model'
import type { Ended } from './take-back/use-end-undo'
import type { ReactNode } from 'react' // B-W2b-340
import type { OrderPageModel } from './page/use-order-page' // N14, N15, N32 (Session 3)
import type { DeliverToView } from './overview/use-deliver-to' // owr-s2-7
import type { MockupPagesRead } from './overview/use-mockup-pages' // owr-s2-7 (check-view-boundaries)
import type { StyleDetail, StyleRow, VersionsAnswer } from '../../quotes/api'
import type { AmendmentsAnswer, CancelCheck, CancelReason, CloseLinesAnswer, CopyAnswer, DepositLinkAnswer, DepositReceived, Order, OrderWorkOrder, Schedule, SdiStatus, Settlement } from '../api'
import type { ExtraOutcome } from '@nexus/factory-domain/order-apply/rules' // F-OP-107 (B2)
import type { ClosePreview } from '../api' // F-OP-107
import type { MoneyPlanAct, MoneyPlanBody, MoneyPlanPreview } from '../api' // F-OM-201
import type { PaymentTerms } from '../../../finance/settings/terms/api' // F-OM-201: Change payment terms… picks from the library
import type { PartyContact } from '../../quotes/api' // F-OM-202: Send the page… picks the customer's contact
import type { PlanRefusal } from './money/plan' // F-OM-201: a refusal in the domain's words (or this page's)
import type { MarginTabModel } from './margin/model'
import type { CostLineKind } from '../../../finance/margins/api' // F-OM-302
import type { StepUpState } from '../hooks'
import type { OrderAbilities, Phrase, RecordTab } from '../model'
import type { ScheduleStepsActions, ScheduleStepsModel } from './schedule/view/StepVerbs'
import type { OrderDepthActions, OrderDepthModel } from '../depth/use-order-depth' // B-W2b-323
import type { LinksActions, LinksModel } from './links/model' // B-TH-256
// F-SA-230: the ⋯ menu's People (the production lane's dialogs, reused in place).
import type { AssignSupervisorActions, AssignSupervisorModel } from '../../../_shared/production-supervisor/model'
import type { NoteDialogActions, NoteDialogModel, NotePreset } from '../../../production/_shared/notes/model' // F-PT-103: + the ready ask
// F-SA-232: Overview's production read (the order's own pieces) and the live stream's state.
import type { ProductionState } from './overview/model'
import type { LiveState } from '../hooks'
import type { ReadinessRow } from '../../../production/work-orders/daily/api' // F-SA-234
import type { HealthActions, HealthModel } from '../../../../lib/production/health/model' // F-SA-235: the one HealthCard
import type { BrandRequest } from '../../../home/approvals/requests/api' // F-SA-236
import type { OfficeRequest } from '../../../../record-panels/approvals/api' // F-SA-236
import type { RequestDoorParts } from '../../../home/approvals/requests/view/RequestReview' // F-SA-243
import type { OrderFilesModel } from '../../../../lib/record-thread/files-view/model' // F-SA-237
import type { FilesViewActions } from '../../../../lib/record-thread/files-view/view/FilesView' // F-SA-237
import type { ToldChanges } from './told' // F-SA-244
import type { ApiClient } from '../../../../lib/api/client' // F-OP-134: the tab acts hooks' base (RecordActsBase)
import type { ShipToAddress } from '../api' // F-OP-111
import type { SplitPartDraft, SplitRefusal } from '../model' // F-OP-111
import type { PromiseInput } from '../model' // F-OO-142: the promise dialog's input (the reason code and the office's note)
// F-OP-112: Make work orders… in place — the Production page's New work order dialog (its model, its actions, the lane's rights).
import type { NewWorkOrderModel, WorkOrdersListActions } from '../../../production/work-orders/list-model'
import type { ProductionCan } from '../../../production/_shared/model'
import type { JoinableRow } from './shipments/model' // F-OP-122
import type { OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-s2-a40a44 (BLOCKS A44)
import type { OverrideWarning } from '../../../../lib/window-shell/override' // owr-s2-a40a44 (BLOCKS A44)
import type { AfterSalesKind, RowActId } from './shipments/doors' // F-OS-202, F-OS-303
import type { Deliveries } from './shipments/delivered/api' // F-OS-101: the deliveries read, drawn in each Shipments row
import type { ShipmentFacts } from './shipments/rows' // os-fx7: a row's facts beyond the order read
// F-OP-113: the work-order rows' acts in place (lib/production/work-order-acts, mounted by use-production-acts).
import type { WorkOrderActsActions, WorkOrderActsModel } from '../../../../lib/production/work-order-acts/use-work-order-acts'
import type { RejectReason } from '../../../home/approvals/api' // F-OP-101
import type { WorkOrderChange } from '../../../home/approvals/work-order-changes/api' // F-OP-116
import type { ChangeReviewActions, ChangeReviewModel } from '../../../home/approvals/work-order-changes/model' // F-OP-116
// F-CP-142: Money's "Price check" card and the ONE customer's-price window it opens (so/price-check, F-CP-114).
import type { PriceCheckCardActions, PriceCheckCardModel } from './price-check-card'
import type { PriceCheckDialogActions, PriceCheckDialogModel } from '../price-check/use-price-check'
import { amendHeld, type ChangedStyle } from '../daily-model' // F-OO-144: Requested's small dialog (the amendment's own rule)
import type { MilestonesActions, MilestonesModel } from '../../../planning/milestones/view-model' // F-OO-145: Planning's gate dialogs in place
import type { CreditState } from './overview/where' // F-OO-106: the order's own credit hold
import type { LinesTabActions, LinesTabModel } from './lines-tab-model' // F-OL-01: the Lines tab (lines/use-office-lines.ts)
import type { OrderOwnColumnsActions } from './use-own-columns' // owr-s2-f2a (finish row 5)
import type { Words } from './overview/api' // F-MS-102: a refusal of the stage set by hand in the domain's own words
import type { StageByHandAsk } from './overview/stage-by-hand' // F-MS-103: what the stage dialog sends
import type { PlainStage } from '../../../../lib/production/model' // F-SC-W2: the step picked on the stages
import type { OrderIssues } from './production/api' // F-PT-103: the order's asks (the issues list)
import type { StyleView } from '../../../products/styles/api' // F-PT-401: the order's styles (What we make it to)
import type { ReceiptActions, ReceiptModel } from './production/receipt' // F-PT-304
import type { ShortageLine } from '../../../purchasing/requests/ask/model' // F-PT-304
import type { OrderFlowActions, OrderFlowModel } from './band/model' // owb-of5: the design band and the Overview's new parts
import type { FloorAsksActions, FloorAsksModel } from './production/floor-asks' // owr-s2-9w G1
import type { ProofLine } from './proof/model' // owr-s3-asks
import type { AskAcceptanceView } from './changes/ask-acceptance' // owr-s2-9w G2
import type { AddChargeActions, AddChargeModel } from './lines-charge' // owr-s2-9w G3

/** F-OS-204: a notice's words — the order page's catalogue, or the Shipments tab's own (`order-shipments`, L11). */
export type NoticeWords = Phrase & { readonly ns?: 'order-shipments' }

/** SCR-039 — the order studio's view model (OrderRecordView draws it and fetches nothing). */

export type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; problem: string } | { status: 'not_found' } | { status: 'forbidden'; /** owr-s2-4 step 5 (O16): a designer not on the order — "This order is with sales." */ withSales?: boolean }

/** One part a tab reads (null value while it loads; a problem when the read failed: never drawn as empty). */
export interface Part<T> {
  value: T | null
  problem: string | null
}

export const PART_LOADING = { value: null, problem: null } as const

// ---- F-OP-134 (N-5): the dialogs split by the tab acts hook that owns them (record/use-*-acts.ts). The page still opens ONE dialog
// at a time: RecordDialog is the container's one slot, and each hook's `opened` clears what its own dialog showed last.
/** use-band-acts: the band's primary and its ⋯ (Change promise date, Mark ready, Close order; B-W2a-50: Copy as a new quote). */
// F-OP-101: Refuse… of an open yes (its task; the words are typed in the dialog).
// F-OO-143 (replaces F-OP-105): `followUp` — Next dates' Decide… on a new date the customer refused: the ONE promise dialog with the
// refused request named (its follow-up task has the request's id); a new date closes it in the same command (B-OP-025). Absent:
// Change… (the band, Next dates' Promised row, Production › Dates).
// F-OL-01: `lineIds` — a line's ⋯ "Ready-by date…" opens the ONE promise dialog on that line (absent: the whole order, as before).
export type BandDialog = { kind: 'promise'; followUp?: { readonly requestId: string }; lineIds?: readonly string[] } | { kind: 'ready' } | { kind: 'close' } | { kind: 'copyQuote' } | { kind: 'refuseYes'; taskId: string }
/** use-lines-acts: the lines (close and reopen lines, the cancel; F-OP-111: the split; F-OP-106: the amendment has no dialog — its strip). */
// F-OO-124: Close short / Reopen ONE line (Overview › Progress by line ⋯): `lineIds` — the lines the dialog opens ticked (absent: every
// line it offers, as the band's ⋯ and the Lines tab open it).
// F-OO-144: `requested` — Next dates' "Requested by customer" Change…: a small dialog, ONE amendment (every line as it is + the new date).
// F-OL-01: `lineId` — a line's ⋯ "Move to a new order…" opens the split with that line's pieces in the first part.
// F-OL-04: `customerRef` / `shipTo` — Overview › Order facts' small windows (the amendment with no lines, ol-s1 B-OL-020).
export type LinesDialog = { kind: 'closeLines'; lineIds?: readonly string[] } | { kind: 'reopenLines'; lineIds?: readonly string[] } | { kind: 'cancel' } | { kind: 'split'; lineId?: string } | { kind: 'requested' } | { kind: 'customerRef' } | { kind: 'shipTo' }
/** use-money-acts: the deposits and payments (the bank-details page, the payment, the TD02's send to SDI). */
// F-OM-201 / 202: + the plan's hand windows (one act of the money plan on a row, or the head's) and Undo this payment….
export type MoneyDialog =
  | { kind: 'depositLink'; requestId: string }
  | { kind: 'depositPayment'; requestId: string; /** owr-s4-f9 (row 32): opened by a notice's "Record it…" — filled from it; saved → the notice is answered RECORDED. */ noticeId?: string }
  | { kind: 'sdiSend'; invoiceId: string }
  | { kind: 'moneyPlan'; act: MoneyPlanAct; stepId: string | null; requestId: string | null }
  | { kind: 'undoPayment'; requestId: string; paymentId: string }
  // F-OM-301 (B-OM-020): Price check's ⋯ — Accept the difference…, Undo the acceptance… (the check as read is the price check's).
  | { kind: 'priceAccept' }
  | { kind: 'priceUnaccept' }
  // F-OM-302 (B-OM-021): Margin's Set a cost by hand…, a hand line's Put back, Set target….
  | { kind: 'costLine' }
  | { kind: 'costLineRemove'; lineId: string }
  | { kind: 'marginTarget' }
  // F-OM-202 (B-OM-022): Stop the page sent for this request (links.manage).
  | { kind: 'stopPage'; requestId: string }
/** The container's own: Changes' Before → after (the amendments' snapshots are the Changes tab's read, kept in the container). */
export type ChangesDialog = { kind: 'compare'; amendmentId: string }
/**
 * F-OO-210: use-overview-acts — Order facts' office note (the sheet's own write). `refused`: its refusal in this page's words, said in
 * the dialog (what was typed stays; a new opening starts without it).
 */
// F-OO-106: "Where it is now"'s credit strip — Check credit again (a confirm) and Ask for a yes… on the hold's check (its id: the
// lock); `refused`: the API's refusal in this page's words, said in the dialog (nobody to ask, checked meanwhile …).
export type OverviewDialog = { kind: 'note'; refused?: Phrase } | { kind: 'creditCheck'; refused?: Phrase } | { kind: 'creditAsk'; checkId: string; refused?: Phrase }
// ---- F-MS-102 (set the stage by hand, 04 §3): "Where it is now"'s door under the dots — Set the stage by hand… and Change… (ONE
// dialog: `mode`), Clear… (a confirm); `refused`: the API's refusal in this page's words (a phrase, or the domain's own words, it + en),
// said in the dialog — what was typed stays. F-SC-W2 (stage control B): `pick` — the step of the stages clicked (Overview's strip,
// Production's stage bar), the dialog opens with it picked; both tabs open the SAME dialog, mounted once (OrderDialogs).
export type StageHandDialog = { kind: 'stageByHand'; mode: 'set' | 'change'; pick?: PlainStage; refused?: Phrase | Words } | { kind: 'stageClear'; refused?: Phrase | Words }
// ---- end F-MS-102
export type RecordDialog = BandDialog | LinesDialog | MoneyDialog | ChangesDialog | OverviewDialog /* F-OO-210 */ | StageHandDialog /* F-MS-102 */

// ---- F-OO-124: the lines Close remaining lines / Reopen lines opens with ticked ----
/**
 * The dialog's own lines when it names them (a line's row ⋯ — only those it still offers: a line closed or reopened meanwhile is not
 * ticked), else what a design case typed, else every line it offers (the band's ⋯, the Lines tab).
 */
export function dialogLinesOf(dialog: RecordDialog | null, kind: 'closeLines' | 'reopenLines', offered: readonly string[], typed?: readonly string[]): string[] {
  const asked = dialog?.kind === kind && 'lineIds' in dialog ? dialog.lineIds : undefined
  if (asked) return offered.filter((id) => asked.includes(id))
  return [...(typed ?? offered)]
}
// ---- end F-OO-124

// ---- F-OO-144 (order overview 10-design §4.2; review F7): "Requested by customer" — a small dialog, no page hop, no API change ----
/**
 * The ONE amendment the dialog sends — F-OL-04 (ol-s1, B-OL-020, B-OL-004): with NO lines (every line stays as it is NOW: never another
 * person's change put back), the new requested date, the order's version as read and the reason only when typed. The customer PO and
 * the delivery address stay as they are (not sent).
 */
export function requestedBodyOf(order: Pick<Order, 'version'>, date: string, reason: string): { version: number; requestedDate: string; reason?: string } {
  const why = reason.trim()
  return { version: order.version, requestedDate: date, ...(why ? { reason: why } : {}) }
}

/** The dialog's own problem with what is typed, or null: a date from today on, not the requested date already (Why is optional). */
export function requestedProblem(input: { readonly date: string; readonly reason: string; readonly today: string; readonly current: string | null }): Phrase | null {
  if (input.date === '') return { key: 'promise.problem.date' }
  if (input.date < input.today) return { key: 'facts.requested.problem.past' }
  if (input.date === input.current) return { key: 'facts.requested.problem.same' }
  // F-OL-04: Why is optional (ol-s1, B-OL-004).
  return null
}

/** Why the dialog's Change the date waits: the amendment's own rule (F-OL-05: a draft on Lines no longer holds it — it is rebased). */
export function requestedHeld(order: Order, model: Pick<OrderRecordModel, 'can'>): Phrase | null {
  return amendHeld(order, model.can)
}
// ---- end F-OO-144

// ---- F-OO-110 (order overview §1.4; N3, B-OO-003): cancel a waiting order ----
/**
 * A waiting order's cancel also takes back the yes asked on it (the API withdraws its open SALES_ORDER and CREDIT_OVERRIDE requests
 * in the same command, cancelOrderInCommand): the Cancel dialog says so — only while it waits and a yes is asked on it (one this
 * reader sees, or one counted but not shown). Nobody asked yet: nothing is taken back, nothing said.
 */
export function cancelTakesBackYes(order: Pick<Order, 'status' | 'openApprovals' | 'openApprovalsHidden'>): boolean {
  if (order.status !== 'PENDING_APPROVAL') return false
  return (order.openApprovals ?? []).some((task) => task.kind === 'SALES_ORDER' || task.kind === 'CREDIT_OVERRIDE') || (order.openApprovalsHidden ?? 0) > 0
}
// ---- end F-OO-110

/** One write of the page (the container's): the order it answers replaces the page's; a refusal is said in the dialog or the notice. */
export type RecordWrite = (run: () => Promise<Order | null>, success: string | null, keepDialog?: boolean) => Promise<void>

/** What the container hands every tab acts hook: the API, the order as last read (a write sends its version), the one write. */
export interface RecordActsBase {
  readonly api: ApiClient
  readonly orderId: string
  /** The order as last read (a ref: an act reads it when it runs, never a value of an older render). */
  readonly current: { readonly current: Order | null }
  readonly write: RecordWrite
  /** The version a write sends (the order as last read). */
  readonly version: () => number
  readonly setNotice: (notice: OrderRecordModel['notice']) => void
  /** Read the order again (and its parts). */
  readonly load: () => Promise<void>
  /** Read the order's parts again (work orders, money, versions, schedule). */
  readonly loadParts: (order: Order) => void
  /** The order was cancelled or closed: the page says it with Undo. */
  readonly onEnded?: (ended: Ended) => void
}
// ---- end F-OP-134

/** "Add a style" in the lines editor (the typed New order): type a style, pick its colours, Add (their rows open in its grid). */
export interface ComposerState {
  query: string
  /** null: not searched yet (or a search is on its way when `searching`). */
  results: StyleRow[] | null
  searching: boolean
  problem: string | null
  chosen: StyleDetail | null
  picked: string[]
}

export const COMPOSER_EMPTY: ComposerState = Object.freeze({ query: '', results: null, searching: false, problem: null, chosen: null, picked: [] }) as ComposerState

// ---- F-OP-111: Split into new orders… (use-lines-acts) ----
export interface SplitState {
  /** The customer's delivery addresses a part may ship to (active, ours or approved by us); null: no right to read them (parties.view). */
  readonly addresses: Part<ShipToAddress[]> | null
  /** The API's refusals, each at its place (a part; null: the split as a whole). */
  readonly refusals: readonly SplitRefusal[]
  /** The new orders the split made (the dialog's done state, each a link); null: not split yet. */
  readonly made: readonly { readonly id: string; readonly number: string }[] | null
}
// ---- end F-OP-111

// ---- F-OP-112: Make work orders… in place (use-production-acts: the Production page's own hook, the order fixed) ----
export interface MakeWorkOrdersModel {
  /** The New work order dialog while open (its own view, NewWorkOrderDialog); null: closed. */
  readonly dialog: NewWorkOrderModel | null
  /** After a draft was made: the next style with open pieces ("Make the next one: <style>"); null: none, or nothing made yet. */
  readonly next: { readonly styleId: string; readonly code: string } | null
  /** The production lane's rights the dialog reads (workorders.manage: Create). */
  readonly can: ProductionCan
}

export interface MakeWorkOrdersActions {
  /** Open the dialog with the order fixed (on the next style when one is offered). */
  readonly onOpen?: () => void
  /** F-OO-123: open it for one line (Overview › Progress by line ⋯): the line's style, only that line ticked (still open). */
  readonly onOpenLine?: (lineId: string) => void
  /** The dialog's own actions (Cancel, the style step, the lines and sizes, Create). */
  readonly dialog?: Pick<WorkOrdersListActions, 'onNew' | 'newOrder'>
}
// ---- end F-OP-112

// ---- F-OP-101: the approver's yes in place (use-band-acts) ----
export interface YesActions {
  /** Confirm the order (or Approve another yes of it): the task's version sent; a fresh step-up first when its rule asks one. */
  readonly onConfirm?: (taskId: string) => void
  /** Refuse…: the dialog opens and reads the reasons a no names. */
  readonly onRefuse?: (taskId: string) => void
  /** The dialog's Refuse: the reason picked and the words typed (required). */
  readonly onRefuseConfirm?: (taskId: string, reasonCode: string, words: string) => void
  /** Read the reasons again (Try again). */
  readonly onRefuseReasons?: () => void
}
// ---- end F-OP-101

// ---- F-OP-116: decide in place — the order's work-order changes and the ONE decide window (use-production-acts) ----
export interface OrderChangesModel {
  /** Every work-order change of the order, newest first (the API's wall); null: not read yet. */
  readonly list: Part<WorkOrderChange[]> | null
  /** The decide window while one is open (Approvals' own model); null: closed. */
  readonly review: ChangeReviewModel | null
  readonly busy: boolean
}
export type OrderChangesActions = ChangeReviewActions & {
  /** Open the decide window on a change (null closes it). */
  readonly onOpen?: (changeId: string | null) => void
}
// ---- end F-OP-116

export interface OrderRecordModel {
  /** owb-of5: what the design band and the Overview's new parts read beside the order (legs, picture, request, strip); absent: a design case. */
  flow?: OrderFlowModel | null
  // N14, N15, N32 (owner round 2026-12-17, Session 3): the message card, "not read" and "Things that wait"; absent in a design case.
  page?: OrderPageModel | null
  /** F-OP-116: the order's work-order changes and the decide window; absent: not read here (a design case). */
  orderChanges?: OrderChangesModel | null
  /** F-OP-101: the reasons a no names (the tenant's APPROVAL_REJECT list) while Refuse… is open; null: not open or not read. */
  refuseReasons?: Part<RejectReason[]> | null
  /** F-OP-112: Make work orders… on Production (the dialog, the next style); absent: not here (a design case). */
  makeWorkOrders?: MakeWorkOrdersModel | null
  /** F-OP-111: Split into new orders… — the dialog's addresses, refusals and the orders made; absent: not open here (a design case). */
  split?: SplitState | null
  /** B-W2b-180: ⋯ "See it in the customer's portal" (held: why); null/absent: not offered. */
  portal?: { held: Phrase | null; opening: boolean } | null
  prefix: string
  can: OrderAbilities
  /** Today in the site's zone (YYYY-MM-DD). */
  today: string
  tab: RecordTab
  order: Loaded<Order>
  /** The work orders of its lines with their floor progress (workorders.view); null without the right. */
  workOrders: Part<OrderWorkOrder[]> | null
  /** Where the money stands (invoices.view); null without the right. */
  settlement: Part<Settlement> | null
  /** Each issued invoice's SDI state (invoices.view), by invoice id; null without the right. */
  sdi: Record<string, Part<SdiStatus>> | null
  /** The quote's versions with the acceptance evidence (quotes.view); null without the right or without a quote. */
  versions: Part<VersionsAnswer> | null
  /** B-TH-214: the person (the docked thread's width is remembered per person and record type on this device). */
  personId?: string | null
  /** B-TH-228: the request the order was made from straight (no quote between), for the band's "Made from INQ-… — Open"; office people who read requests only. */
  madeFrom?: { readonly id: string; readonly number: string } | null
  /** B-TH-228: the source read still runs (the band says neither "Made from" nor "Typed by the office" yet). */
  madeFromReading?: boolean
  /** What the first print still waits for (before-print/use-before-print), read once for the page; null or absent: nothing to say. */
  beforePrint?: BeforePrint | null
  /** Someone changed the order while a dialog holds typed work: "Changed at 10:42 · Reload". */
  /** F-SA-239: the parts that changed under typed work (their last change names who: the order read's `lastChange`). */
  changed: { at: string; parts?: readonly string[]; by?: string | null } | null
  // F-OS-204: + the words of another catalogue (the Shipments tab's `order-shipments`) and, where the customer sees it, what they were told.
  notice: { tone: 'success' | 'warning' | 'danger' | 'info'; words: NoticeWords; /* F-OP-121: a door the notice offers (Pack and ship it in Warehouse ›) */ door?: { href: string; words: NoticeWords }; /* F-OS-204 */ told?: NoticeWords; /* gh-s1-ask-links: a link no e-mail carried, shown once with Copy */ linkOnce?: string } | null
  busy: boolean
  dialog: RecordDialog | null
  /** A refused write while its dialog is open: said inside the dialog (what was typed stays). */
  dialogProblem: Phrase | null
  /** The bank-details page just sent (the dialog shows to whom and until when). */
  sentLink: DepositLinkAnswer | null
  /** The payment just recorded (the dialog shows what followed: PAID, the TD02). */
  recorded: DepositReceived | null
  /**
   * F-OM-201 / 202 (use-money-acts): the plan's hand window — the plan before → after (its preview read) and a refusal in this page's
   * words; the payment terms library (Change payment terms…); the customer's contacts (Send the page…); a SOFT-locked month asked
   * (Record a payment…, Undo this payment…: its reason); "Invoice shipped goods…" (Finance's From-DDTs window, this order's DDTs).
   * Absent: none here (a design case).
   */
  moneyPlan?: MoneyPlanState
  /** owr-s2-4 step 4 (O15): a payment being taken out — sent only after 6 s; Undo before sends nothing. Null / absent: none. */
  takingOut?: { readonly paymentId: string } | null

  stepUp: StepUpState
  // ---- B-W2a-50 ----------------------------------------------------------------------------------------------------------
  /** The payment schedule (Invoices & payments): null until read. */
  schedule: Part<Schedule> | null
  /** The Changes tab's amendments: null until read. */
  amendments: Part<AmendmentsAnswer> | null
  /** owr-s2-9w G2 (walks 44, 50): whether "Ask <customer> to accept" applies now, else why not (use-ask-acceptance); null / absent: no button. */
  askAcceptance?: AskAcceptanceView | null
  /** owr-s3-asks (N14 item 7): the made-to-measure lines "Ask to approve the proof…" may ask on (proof/model.ts); absent: no button. */
  proofLines?: readonly ProofLine[]
  /** owr-s2-9w G3 (walk 42): Lines › Charges "Add a charge" — its row (use-add-charge); null / absent: not live (today's Charges card). */
  addCharge?: AddChargeModel | null
  /** Styles the Changes tab names that the order no longer holds (their codes). */
  changeStyles: Record<string, ChangedStyle | null | undefined>
  /** The cancel dialog's impact check: null until read. */
  cancelCheck: Part<CancelCheck> | null
  /**
   * owr-s2-a40a44 (BLOCKS A44; the override kit): the cancel was answered with warnings only (its draft work orders,
   * `override/CANCEL_DRAFT_WORK_ORDERS`) — the ONE "Do it anyway…" window over the cancel dialog. Null / absent: none.
   */
  cancelAnyway?: { readonly warnings: readonly OverrideWarning[] } | null
  /** Close remaining lines just ran: what it closed, what work orders still make. */
  closedLines: CloseLinesAnswer | null
  /** F-OP-107: Close remaining lines' preview of the lines chosen (each work order's plan, the extra pieces); absent: not read. */
  closePreview?: Part<ClosePreview> | null
  /** Copy as new quote just ran: the new quote and what it left out. */
  copied: CopyAnswer | null
  /** B-W2a-72: the Margin tab (the order's margin quoted → now → so far; margin grain only). */
  margin?: MarginTabModel
  /** B-W2a-80: the schedule card's verbs (open a before-shipping step for payment, invoice a paid step). */
  scheduleSteps?: ScheduleStepsModel
  /** B-W2b-16: the CANCEL reasons (the code a close of lines names; the words of a closed line's code); null: not read. */
  cancelReasons?: readonly CancelReason[] | null
  /** B-W2b-323: the orders in depth (priority, season, the yes it waits for, what is frozen, priced changes, the customer's
   *  materials, the confirmation, the tech pack, the finish forecast, the milestones); absent: not drawn. */
  depth?: OrderDepthModel
  /** B-W2b-380 (XF6:02): the line's "cost changed since priced" mark (the cost grain; nothing when it did not move). */
  lineCost?: (line: Order['lines'][number]) => ReactNode
  /** B-W2b-368 (XF1:02): "Waits for the factory review" (./review-banner), drawn by the container; absent: nothing to say. */
  reviewBanner?: ReactNode
  /** The labels its released garments still need (record-panels/labels-owed): nothing to say draws nothing; absent: a design case. */
  labelsOwed?: ReactNode
  /** B-TH-256: what points at the order (./links) — its complaints and returns, planning's open re-promises, the gates' refusals; absent: not read. */
  links?: LinksModel | null
  /** owr-s2-7 step 1: "Deliver directly to …" — the brand's delivery name + address on this order (S3's copy); null or absent: no row. */
  deliverTo?: DeliverToView | null
  /** owr-s2-4 O7, owr-s2-7: the Overview mockup viewer's read (S3's placements + the drawn pages), made by the page; absent: the order's picture. */
  mockupPages?: MockupPagesRead | null
  /** owr-s1-32 (the full list's row 2, the Owner's 1A): the design page "Zoom…" opened from the file viewer (its file id); absent: none. */
  zoomAt?: string | null
  /** F-SA-230: ⋯ People — Assign supervisor… (production.brand.manage) and Ask the supervisor… (threads.post), with their open dialogs. */
  people?: { readonly mayAssign: boolean; readonly mayNote: boolean; readonly assign: AssignSupervisorModel | null; readonly note: NoteDialogModel | null }
  /** F-SA-232: the order's production read (OR1: stage, health, waiting, own pieces per line …); absent: not read here (a design case). */
  production?: ProductionState | null
  /**
   * F-PT-103: the order's issues — the update asks and the customer's questions, every state (GET /production/issues?salesOrderId=,
   * orders.view; read while Production shows, again on the `quality` part); null / absent: not read here.
   */
  asks?: Part<OrderIssues> | null
  /** owr-s2-9w G1 (walk 88): the order's open floor asks, Ask the customer and the answer window (use-floor-asks); null / absent: not read here. */
  floorAsks?: FloorAsksModel | null
  /** F-SA-234: the materials' readiness of the work orders on Production (the production lane's word per work order); null: not read. */
  readiness?: Part<ReadinessRow[]> | null
  /**
   * F-PT-401 (L6): the order's styles as "What we make it to" reads them — each style's own read (GET /product/styles/:id, at most 10,
   * read once the section came into view), `more` beyond the ten, and what the reader may open; null: no product.styles.view (the rows
   * still draw from the lines' pins and the work orders' specs).
   */
  styleSpecs?: { readonly parts: ReadonlyMap<string, Part<StyleView>>; readonly more: number } | null
  /** F-PT-401: the style page's versions tab (product.bom.view) and Ask for a design change… (product.changes.request + view, L11). */
  specCan?: { readonly versions: boolean; readonly changeRequest: boolean }
  /** F-PT-304: Record what the customer sent… (inventory.receive; null: hidden, L9) and its dialog while it is open. */
  receipt?: { readonly dialog: ReceiptModel | null } | null
  /** F-PT-304: Ask the buyers… — the Material plan's own dialog and the asks already made ("Asked 20 Nov"); null: hidden (L9). */
  askBuyers?: { readonly element: ReactNode; readonly asked: ReadonlyMap<string, string> } | null
  /** F-SA-237: the order's files (the Files tab; the same read as the thread's Files window); absent: not read here. */
  files?: OrderFilesModel | null
  /** F-OP-119 → F-OS-201: the one shipment window opened on Shipments (its container: use-shipments-acts); null: none open. */
  shipmentDoor?: ReactNode | null
  /** F-OP-121: Warehouse's New shipment, opened in place (its container). */
  newShipment?: ReactNode | null
  /** F-OP-122: the customer's DRAFT shipments (same site and address) this order may join; null: not read or not offered. */
  joinable?: JoinableRow[] | null
  /** F-OP-113: the work-order rows' acts on Production (saves, the floor's told time, the open dialog); absent: none here. */
  workOrderActs?: WorkOrderActsModel | null
  /**
   * F-OP-123 (order page N5): "Record a shipment made elsewhere…" — its door held with words (null: open) and its dialog while open
   * (its container: use-shipments-acts); absent: not offered here (a design case).
   */
  elsewhere?: { readonly held: Phrase | null; readonly dialog: ReactNode | null } | null
  // ---- F-OS-101 (order SHIPMENTS tab; 18-lead-settles L5): the tab's own reads, by its container (use-shipments-acts) ----
  /** The order's deliveries (the read stays, its card went: each row's Dates cell draws it); absent: not read here (a design case). */
  shipmentDeliveries?: Part<Deliveries> | null
  /** Each row's Parcels (n) fold opened: Warehouse's cartons read of that shipment (loaded on open), by shipment id. */
  /** F-OS-303 → owr-s2-33: the after-sales window open (the ONE "Log a complaint or a return", the claim link; its container); null: none. */
  afterSalesDoor?: ReactNode | null
  /** os-fx7 (W-06, W-07, W-12): what a row says beyond the order read, by shipment id (shipments/facts.ts); absent: not said. */
  shipmentFacts?: Readonly<Record<string, ShipmentFacts>> | null
  // ---- end F-OS-101
  /** F-SA-236: the order's customer requests, every state (Changes: waiting on us, history); null: not read here. */
  requests?: Part<BrandRequest[]> | null
  /**
   * F-SA-243: the ONE review window on this page (requests/use-request-review-door.ts): its state, its notice after an answer, and
   * the address that opens it on a request of this order (`?open=<id>`, the tab kept). Absent (a design case): Answer… opens nothing.
   */
  requestDoor?: { readonly parts: RequestDoorParts; readonly hrefOf: (id: string) => string; /* F-SA-244: open it with no reload */ readonly open?: (id: string) => void } | null
  /** F-SA-244: the told lines of the order's changes (History's Told line, Production's floor time, Overview's count); null: not read. */
  told?: Part<ToldChanges> | null
  /** F-SA-236: the approvals we asked the customer on this order (partners.approvals.view); null: not read (no right, or not here). */
  askedOfCustomer?: Part<OfficeRequest[]> | null
  /** F-SA-235: the order's health on Production (the work order record's HealthCard; workorders.view); absent: not read. */
  health?: HealthModel | null
  /** F-SA-232: the line whose sizes the centred window shows (Overview › Progress by line); null: closed. */
  overviewLine?: string | null
  /**
   * F-OO-145: Next dates' steps before production — Planning's own model for THIS order (use-gate-acts: a one-order subset of the
   * page's read) with the gate dialog open; null/absent: not here (a design case without it).
   */
  gateActs?: MilestonesModel | null
  /**
   * F-OO-106: the order's credit while it waits on its own credit hold — read with sales.credit.view only (use-overview-acts);
   * absent: not here (a design case without it).
   */
  credit?: CreditState | null
  /**
   * F-MS-102 (set the stage by hand): the reader may set the order's stage by hand — production.brand.manage, the health raise's right
   * (Owner, Admin, Production manager, Planner); anyone else reads the door held with who does it. Absent: not offered here.
   */
  stageHand?: { readonly can: boolean } | null
  // F-OO-121: product.styles.manage — a line with no picture offers "Add on the style ›" (anyone else reads the words alone); absent: no.
  stylesManage?: boolean
  /** F-SA-232: the page's live stream (the freshness line says "Live · as of 10:42" only when pushed). */
  liveState?: LiveState
  // ---- F-CP-142 (customer page plan C3): Money's "Price check" card — a price holder's read (use-price-check-card.ts); without the
  // price grain the card is one line of words whatever this holds; absent: not read here (a design case). The window while open.
  priceCheck?: PriceCheckCardModel | null
  priceCheckDialog?: PriceCheckDialogModel | null
  // ---- end F-CP-142
  // ---- F-OL-01: the Lines tab — the draft of my changes, Review and save, Add a style, two people (lines/use-office-lines.ts); absent: a
  // design case that draws the order as saved.
  linesTab?: LinesTabModel | null
  // ---- end F-OL-01
  /** Design cases: what a dialog holds typed. */
  draft?: { date?: string; reason?: string; reasonCode?: string; lineIds?: string[]; scope?: 'order' | 'lines'; amount?: string; reference?: string; receivedOn?: string; issue?: boolean; message?: string; typed?: string }
}

export interface PaymentInput {
  amount: number
  receivedOn: string
  reference: string
  note: string
  issue: boolean
  /** F-OM-202 (P1-B1): why it goes into a SOFT-locked month (asked once the API says the month is locked); absent: not asked. */
  lockReason?: string
}

// ---- F-OM-201 / 202: the plan's hand windows' state (use-money-acts) ----
export interface MoneyPlanState {
  /** The preview of the act as typed (null: not read; a problem: said in the window, the act still goes). */
  readonly preview: Part<MoneyPlanPreview> | null
  /** The server's refusal of the last act: the domain's own words (EN / IT), else this page's. */
  readonly refused: PlanRefusal | null
  /** The payment terms library (Change payment terms…); null: not read. */
  readonly terms: Part<PaymentTerms[]> | null
  /** The customer's contacts (Send the page…); null: not read (no right: the default contact). */
  readonly contacts: Part<PartyContact[]> | null
  /** The month of a payment (or its undo) is SOFT-locked: the window asks why it goes in anyway. */
  readonly lockAsked: boolean
  /** "Invoice shipped goods…": Finance's From-DDTs window with this order's shipped DDTs chosen; null: nothing waits (or no right). */
  readonly invoiceShipped: { readonly href: string } | null
  /** F-OM-fx3 (W-11): the signed-in person's name (the hand windows' "Saved as …"); absent or null: "under your name". */
  readonly me?: string | null
}
// ---- end F-OM-201 / 202

export interface OrderRecordActions {
  /** owr-s1-32: the big page window "Zoom…" opened is closed. */
  onZoomClose?: () => void
  /** owb-of5: the picture saved (read again), Restrict on the floor / Open it to the department. */
  flow?: OrderFlowActions
  /** F-OP-116: open / decide a work-order change in place (Apply, Leave as is). */
  orderChanges?: OrderChangesActions
  /** F-OP-116: Done on one of the order's production tasks (Still to do; the task's own right, R-12). */
  onTaskDone?: (taskId: string, version: number) => void
  /** F-OP-101: the approver's yes in place (the band's "Waiting for a yes", an old change's waiting row). */
  yes?: YesActions
  /** F-OP-112: Make work orders… on Production (open it; the dialog's own actions). */
  makeWorkOrders?: MakeWorkOrdersActions
  /** F-OP-119: open the tracking number of a shipment of the order (Shipments: row ⋯, or Enter on its Tracking cell). */
  onShipmentTracking?: (shipmentId: string) => void
  /** F-OP-121: Create shipment… in place (this order and the customer's others beside it). */
  onCreateShipment?: () => void
  /** F-OP-122: Add this order's garments… to a DRAFT of the same customer (the same step 2). */
  onJoinShipment?: (shipmentId: string) => void
  /** F-OP-113: a work-order row's act in place (due, priority, rush) or from its ⋯ (the dialog's own acts). */
  workOrderActs?: WorkOrderActsActions
  /** F-OP-123: open "Record a shipment made elsewhere…" (⋯ Next steps, the Shipments card head). */
  onRecordElsewhere?: () => void
  /** F-OS-101: the Shipments tab's reads — the deliveries again; a row's Parcels (n) opened (its cartons read once); the proof's image. */
  shipmentsTab?: { readonly onRetryDeliveries?: () => void; /* F-OS-202: a row ⋯ item opens its Warehouse window */ readonly onAct?: (shipmentId: string, act: RowActId, holdId?: string) => void; /* F-OS-303 → owr-s2-33: Log a complaint or a return… · Send a claim link… (a row's shipment, or the order) */ readonly onAfterSales?: (kind: AfterSalesKind, shipmentId?: string) => void }
  /** F-OP-111: split the parts off into new orders (the dialog's parts as typed, the optional reason). */
  onSplit?: (input: { parts: readonly SplitPartDraft[]; reason: string }) => void
  /** B-W2b-180 (design sales.orders conn "Portal › Orders & tracking"): open the order in the customer's portal, read-only. */
  onPortal?: () => void
  /** F-SA-244: Who was told of one change (by its system line). */
  onWhoWasTold?: (messageId: string) => void
  /** B-W2a-80: the schedule card's verbs. */
  scheduleSteps?: ScheduleStepsActions
  onRetry?: () => void
  onRetryPart?: (part: 'workOrders' | 'settlement' | 'sdi' | 'versions' | 'schedule' | 'amendments' | 'cancelCheck' | 'requests') => void
  onReload?: () => void
  /** owr-s3-fin2 (audit row 48; app.js:166): the first print is made — read again, open Production, say where the baskets start. */
  onPrintStarted?: (said: { readonly departments: readonly string[]; readonly cards: boolean }) => void
  onDismissNotice?: () => void
  onDialog?: (dialog: RecordDialog | null) => void
  // F-OO-142 (B-OO-009): the picked reason the customer reads and the office's own note (so/model.ts PromiseInput, promiseBodyOf).
  onPromise?: (input: PromiseInput) => void
  onReady?: (reason: string) => void
  onClose?: (reason: string | null) => void
  /** F-OM-202: `contactId` — the customer's contact picked (null: the default one). */
  onSendLink?: (requestId: string, message: string, contactId?: string | null) => void
  /** F-OM-201: the act as typed so far (the window's before → after); the act itself (a refusal stays in the window). */
  onPlanPreview?: (body: MoneyPlanBody) => void
  onPlanAct?: (body: MoneyPlanBody) => void
  /** F-OM-202 (B-OM-017): undo one payment on a deposit request, with its reason (and a SOFT-locked month's). */
  onUndoPayment?: (input: { readonly paymentId: string; readonly requestId: string; readonly reason: string; readonly lockReason?: string }) => void
  /** owr-s2-4 step 4 (O15): Undo the take-out within its 6 s (nothing was sent). */
  onTakeOutUndo?: () => void
  /** F-OM-301 (B-OM-020): accept the price difference by hand (the nets as read, a reason); undo the acceptance (a reason). */
  onPriceAccept?: (body: { readonly ourNet: number; readonly brandNet: number; readonly reason: string }) => void
  onPriceUnaccept?: (reason: string) => void
  /** F-OM-302 (B-OM-021): a cost line added by hand, its Put back, the order's target margin (null: the floor again) — each with a reason. */
  onCostLineAdd?: (body: { readonly kind: CostLineKind; readonly amount: number; readonly reason: string }) => void
  onCostLineRemove?: (lineId: string, reason: string) => void
  onMarginTarget?: (body: { readonly targetPct: string | null; readonly reason: string }) => void
  /** F-OM-202 (B-OM-022): stop the bank-details page sent for this request (its live link), with a reason. */
  onStopPage?: (requestId: string, reason: string) => void
  onRecordPayment?: (requestId: string, input: PaymentInput) => void
  onSendSdi?: (invoiceId: string) => void
  onStepUpSubmit?: (code: string) => void
  onStepUpCancel?: () => void
  // ---- B-W2a-50 ----------------------------------------------------------------------------------------------------------
  /** F-OL-04: ⋯ Change ship-to… and Order facts' Ship to "Change…" — the Ship to window. */
  onChangeShipTo?: () => void
  /** F-OP-107: read Close remaining lines' preview of the lines chosen. */
  onClosePreview?: (lineIds: readonly string[]) => void
  // F-OP-107: with the extra pieces' outcome picked in the dialog (null: none — production decides).
  onCloseLines?: (lineIds: string[], reason: string, reasonCode: string, extraOutcome?: ExtraOutcome | null) => void
  onReopenLines?: (lineIds: string[], reason: string) => void
  onCancelOrder?: (reason: string, typed: string, extraOutcome?: ExtraOutcome | null) => void
  /** owr-s2-a40a44 (BLOCKS A44): the "Do it anyway…" window's act — the same cancel sent again with the reason; and its Cancel. */
  onCancelAnyway?: (override: OverrideInput) => void
  onCancelAnywayClose?: () => void
  onCopyAsQuote?: () => void
  /** B-W2a-72: read the Margin tab again. */
  onRetryMargin?: () => void
  /** B-W2b-323: the depth's actions. */
  depth?: OrderDepthActions
  /** B-TH-256: Accept / Decline a re-promise, the "Tell the customer" tick, read the links again. */
  links?: LinksActions
  /** F-SA-237: the Files tab's open, select and bulk actions. */
  files?: FilesViewActions
  /** F-SA-235: the HealthCard's Raise to At risk, Clear, Try again. */
  health?: HealthActions
  /** F-SA-232: read the production again (Try again); open a line's sizes (null closes the window). */
  onRetryProduction?: () => void
  /** F-PT-103: read the order's asks again (Try again on Production now's asks line). */
  onRetryAsks?: () => void
  /** owr-s2-9w G1: the floor's asks — Ask the customer, the answer window, Try again. */
  floorAsks?: FloorAsksActions
  /** owr-s2-9w G2: "Ask <customer> to accept" (Changes › Customer's agreement) — asks at once through the page's one write. */
  onAskAcceptance?: () => void
  /** owr-s3-asks (N14 item 7): "Ask to approve the proof…" of one made-to-measure line. */
  onAskProof?: (lineId: string) => void
  /** owr-s2-9w G3: "Add a charge" — what is typed, and the add through the page's one write. */
  addCharge?: AddChargeActions
  /** F-PT-401 (L6): "What we make it to" came into view — its style reads start. */
  onSpecsSeen?: () => void
  /** F-PT-401: read one style again (its row's Try again). */
  onRetrySpec?: (styleId: string) => void
  /** F-PT-402: open one of the order's files in the ONE viewer (the Files tab, through the order's open route). */
  onOpenOrderFile?: (fileId: string, opener: HTMLElement | null) => void
  /** F-PT-304: the receipt dialog's acts. */
  receipt?: ReceiptActions
  /** F-PT-304: ask the buyers for one work order's shortage (the from-shortage dialog). */
  onAskBuyers?: (line: ShortageLine) => void
  onOpenLine?: (rowId: string | null) => void
  /** F-OP-104: Next dates' requested date "Change…"; F-OO-144: it opens the small dialog (`{ kind: 'requested' }`), no page hop. */
  onRequestedChange?: () => void
  /** F-OO-144: the dialog's Change the date — ONE amendment (F-OL-04: no lines), the new date, the version, the reason when typed. */
  onRequestedDate?: (input: { readonly date: string; readonly reason: string }) => void
  /** F-OL-04: Order facts' Customer PO "Change…" — its small window. */
  onCustomerRefChange?: () => void
  /** F-OO-210: the office note dialog's Save note — the Orders sheet's own write (sales.orders.editCells) with the order's version. */
  onNoteSave?: (note: string) => void
  /** F-OO-145: a gate's Move the date… (onEdit), Mark done… (onPass), Start before the gate… (onStartBefore) and the dialogs' own acts. */
  gateActs?: MilestonesActions
  /** F-OO-106: the credit strip's own acts — the dialogs' Check again and Ask (the page's one write), read the credit again. */
  credit?: { readonly onCheck?: () => void; readonly onAsk?: (checkId: string, note: string) => void; readonly onRetry?: () => void }
  /**
   * F-MS-103 (set the stage by hand): the dialog's Set / Change (the stage, the reason, the note as typed; the headline's production
   * version is sent) and Clear…'s confirm — each through the page's one write; a refusal stays in its dialog.
   */
  stageHand?: { readonly onSet?: (ask: StageByHandAsk & { readonly mode: 'set' | 'change' }) => void; readonly onClear?: () => void }
  /** F-SA-230: ⋯ People — open the assign dialog or the note to the supervisor; the dialogs' own actions. */
  // F-PT-103: onAsk opens the note as a ready ask when it is handed one ("Ask for an update", its words said by the door).
  // owr-a-f8a (row 27): onAskNow sends the ask in ONE press, in the words the view hands (Production now's design face).
  people?: { readonly onAssign?: () => void; readonly onAsk?: (preset?: NotePreset | null) => void; readonly onAskNow?: (body: string) => void; readonly assign?: AssignSupervisorActions; readonly note?: NoteDialogActions }
  /** F-CP-142: the Price check card (Customer's price…, Take them over, Try again) and the ONE window's own actions. */
  priceCheck?: PriceCheckCardActions
  priceCheckDialog?: PriceCheckDialogActions
  /** F-OL-01: the Lines tab's acts (the table's cells, the bar, Review and save, Add a style, the row ⋯'s table acts, the doors). */
  linesTab?: LinesTabActions
  /** owr-s2-f2a (finish row 5): the customer's own columns on the order (use-own-columns.tsx); absent: they read, no door. */
  ownColumns?: OrderOwnColumnsActions
  /** F-OL-04: Order facts' Customer PO window — the amendment with no lines `{ version, customerRef }` (Why optional). */
  onCustomerRef?: (input: { readonly value: string; readonly reason: string }) => void
  /** F-OL-04: Order facts' Ship to window (and the band's ⋯ Change ship-to…) — `{ version, shipToAddressId }`. */
  onShipTo?: (addressId: string) => void
}

/** The lines editor's own actions (the typed New order's; F-OL-05: the order's lines change in the Lines tab's table). */
export interface EditorActions {
  onCells?: (styleId: string, next: Record<string, Record<string, number>>) => void
  onPrice?: (key: string, text: string) => void
  /** owr-s2-ov2b (BLOCKS A11, A13): a typed line's "Sizes to follow" — its pieces (null: off, its sizes are its pieces again). */
  onSizesToFollow?: (key: string, pieces: number | null) => void
  onComposerQuery?: (query: string) => void
  onComposerPick?: (styleId: string | null) => void
  onComposerToggle?: (colourwayId: string) => void
  onComposerAdd?: () => void
}
