import type { ReactNode } from 'react'
import { contradictsItself } from '@nexus/factory-domain/sales/returns/rules'
import type { ColumnId, ReturnsActs, SheetCase, SheetRead } from '../../../lib/returns-grid'
import type { Tone } from '../../quality/_shared/model'
import type { StepUpState } from '../../quality/_shared/hooks'
import type {
  CreditNotes,
  DdtPreview,
  DecisionPreview,
  PartyOption,
  Person,
  ReasonOption,
  Repair,
  RepairOptions,
  RepairPreview,
  RepairRow,
  Returnable,
  ReturnableLine,
  ReturnLine,
  Rma,
} from './api'
import type {
  ChecklistDraft,
  DdtDraft,
  DecisionDraft,
  FinishReason,
  IntakeDraft,
  NewRepairDraft,
  NewReturnLineDraft,
  ReceiptDraft,
  ReturnsCan,
  Words,
} from './model'
import type { ListAddress, TileCounts } from './sheet'

import type { RmaDepthActions, RmaDepthModel } from './depth/view-model'
import type { FinishOption } from './depth/model'
import type { EstimateActions, EstimateModel } from './estimate/view-model'

/**
 * The view models of Sales › Returns & repairs (SCR-111 list, SCR-112 the RMA and the repair order): what each view
 * draws, nothing it fetches. The containers (ReturnsPage, ReturnRecord, RepairRecord) read the API and fill these; the
 * design fixtures fill them with made-up data.
 */

export interface Notice {
  readonly tone: Tone
  readonly words: Words
  /** A link the notice offers (the view it filters to, or a page). */
  readonly href?: string
  readonly linkWords?: Words
  /** Kept dismissed by this value: a new fact shows again. */
  readonly id: string
}

// ---- dialogs of the list (and the RMA's Make repair order) ----------------------------------------------------------------

export interface NewRepairModel {
  readonly draft: NewRepairDraft
  /** Made from an RMA line: its number and line (the garment, customer and site come from it). */
  readonly fromLine: { readonly returnNumber: string; readonly seq: number; readonly garment: string } | null
  readonly customers: { readonly items: readonly PartyOption[] | null; readonly problem: string | null }
  readonly preview: RepairPreview | null
  readonly previewing: boolean
  /** The garment could not be looked up: an open repair or an earlier one may be there and is not shown. */
  readonly previewUnread?: boolean
  readonly showProblems: boolean
  readonly busy: boolean
  readonly problem: Words | null
  readonly today: string
}

export interface CloseModel {
  readonly number: string
  readonly reason: FinishReason | ''
  readonly note: string
  readonly busy: boolean
  readonly problem: Words | null
  /** After the close: the API's warnings (lines to replace without the order, goods without their return DDT). */
  readonly warnings: number | null
  /** B-W2b-16: what the close would leave behind, said before the click (the record's closeWarnings); null: not read yet. */
  readonly pending?: Rma['closeWarnings'] | null
  /** B-W2b-352: every finish reason, the suggested first, each allowed or held with why (the outcomes'); null: not read yet. */
  readonly options?: readonly FinishOption[] | null
}

/** B-W2b-16: Add lines on an open RMA (design rma.lines "Add lines by picking from the customer's invoiced lines"). */
export interface AddLinesModel {
  readonly lines: Readonly<Record<string, NewReturnLineDraft>>
  readonly returnable: { readonly value: Returnable | null; readonly loading: boolean; readonly problem: string | null }
  readonly showProblems: boolean
  readonly busy: boolean
  readonly problem: Words | null
}

// ---- the list ----------------------------------------------------------------------------------------------------------------

export interface ReturnsListModel {
  readonly prefix: string
  readonly can: ReturnsCan
  readonly address: ListAddress
  /** s4 (N28): THE RETURNS SHEET (lib/returns-grid): its read as the page shows it (the filter's cases, the repairs), its writer. */
  readonly sheet: {
    /** Null before the first read, and while the filter's returns are not read. */
    readonly read: SheetRead | null
    readonly loading: boolean
    readonly reloading: boolean
    /** Why a read failed (a key); null: none did. */
    readonly problem: string | null
    readonly acts: ReturnsActs
    readonly flashKeys: readonly string[]
    /** No connection, the browser's or the live stream's: the sheet says "Offline", never "Live". */
    readonly offline: boolean
  }
  /** What stands in Find: the address follows it a moment later. */
  readonly q: string
  /** The columns this person hid in Customise. */
  readonly hidden: ReadonlySet<ColumnId>
  readonly counts: TileCounts
  readonly offline: boolean
  readonly notices: readonly Notice[]
  readonly receipt: { readonly tone: Tone; readonly words: Words } | null
  /** s4 (N29): the ONE window "New return or claim" (lib/returns-grid `useNewReturnWindow`), made by the page. */
  readonly newReturn: { readonly isOpen: boolean; readonly element: ReactNode }
  readonly newRepair: NewRepairModel | null
  readonly close: CloseModel | null
}

export interface NewRepairActions {
  onNewRepairDraft?: (patch: Partial<NewRepairDraft>) => void
  onNewRepairLookUp?: () => void
  onNewRepairSubmit?: () => void
  onNewRepairClose?: () => void
}

export interface CloseActions {
  onCloseDraft?: (patch: { reason?: FinishReason | ''; note?: string }) => void
  onCloseSubmit?: () => void
  onCloseDismiss?: () => void
}

export interface ReturnsListActions extends NewRepairActions, CloseActions {
  onAddress?: (patch: Partial<ListAddress>) => void
  /** N33: the filter bar changed (its whole term, its one customer too). */
  onBar?: (term: string) => void
  onQ?: (q: string) => void
  onRetry?: () => void
  onNewReturn?: () => void
  onNewRepair?: () => void
  onClose?: (item: SheetCase) => void
  onCopy?: (text: string) => void
  onExport?: (cases: readonly SheetCase[]) => void
  onCustomise?: (column: ColumnId, shown: boolean) => void
  onPictureFailed?: () => void
  onDismissNotice?: (id: string) => void
  onDismissReceipt?: () => void
}

// ---- the RMA record --------------------------------------------------------------------------------------------------------

// ---- B-TH-259 (threads plan TH-6; the rule of picture 38, the tabs of picture 39 / 08-tabs O-SAL-RMA): the return on RecordFrame —
// tabs 5 → 4, Activity goes: its thread docks beside every tab and its tools live in the thread's "⋯" (R-ACT).
export const RMA_TABS = ['lines', 'inspection', 'credit', 'shipments'] as const
export type RmaTab = (typeof RMA_TABS)[number]
/** Every old `?tab=` keeps working (R-8): Activity → Lines (RecordFrame reads `tab=activity` and opens the thread). */
export const MERGED_RMA_TABS: Readonly<Record<string, RmaTab>> = Object.freeze({ activity: 'lines' })
// ---- end B-TH-259

/** The look at one line that came back, as typed; `was`: what the line said when the window opened; `sure`: "No fault found" stands beside the note. */
export interface GradeDraft {
  readonly id: string
  readonly grade: string
  readonly cause: string
  readonly note: string
  readonly was: string
  readonly sure?: boolean
}
type GradedLine = Pick<ReturnLine, 'id' | 'grade' | 'cause' | 'conditionNote'>
const looked = (grade: string | null, cause: string | null, note: string | null): string => JSON.stringify([grade ?? '', cause ?? '', (note ?? '').trim()])
/** What the line says now: empty, or its grade to be corrected (until it is decided). */
export const gradeDraftOf = (line: GradedLine): GradeDraft => ({ id: line.id, grade: line.grade ?? '', cause: line.cause ?? '', note: line.conditionNote ?? '', was: looked(line.grade, line.cause, line.conditionNote) })
/** What is sent: the lines with a grade that say something new, each with its own. */
export const gradesOf = (lines: readonly GradeDraft[]) =>
  lines.filter((line) => line.grade !== '' && looked(line.grade, line.cause, line.note) !== line.was).map((line) => ({ lineId: line.id, grade: line.grade as NonNullable<ReturnLine['grade']>, cause: (line.cause || null) as ReturnLine['cause'], conditionNote: line.note.trim() || null, ...(line.sure ? { noFaultStands: true } : {}) }))
/** The question "which is right?" goes away with its answer: the keyboard goes on at the cause of the same line. */
export const toCause = (pressed: HTMLElement): void => pressed.closest('section')?.querySelector<HTMLElement>('select[data-cause]')?.focus()

/** The first line whose "No fault found" and note do not agree, until somebody says which is right. */
export const unsureOf = (lines: readonly GradeDraft[]): GradeDraft | null => lines.find((line) => !line.sure && looked(line.grade, line.cause, line.note) !== line.was && contradictsItself({ cause: line.cause, conditionNote: line.note })) ?? null
/** A cause or a note without a grade would be lost with the press: the first such line. */
export const withoutGrade = (lines: readonly GradeDraft[]): GradeDraft | null => lines.find((line) => line.grade === '' && (line.cause !== '' || line.note.trim() !== '')) ?? null
/** After a refused press: a line that somebody graded or decided since the window opened goes out of it, never written over. */
export function gradesStillOpen(lines: readonly GradeDraft[], now: readonly (GradedLine & Pick<ReturnLine, 'disposition'>)[]): { readonly lines: readonly GradeDraft[]; readonly gone: readonly string[] } {
  const open = lines.filter((draft) => {
    const line = now.find((entry) => entry.id === draft.id)
    return !!line && line.disposition === null && looked(line.grade, line.cause, line.conditionNote) === draft.was
  })
  return { lines: open, gone: lines.filter((line) => !open.includes(line)).map((line) => line.id) }
}

export type RmaDialog =
  | { readonly kind: 'receive'; readonly draft: ReceiptDraft }
  /** Each garment has its own grade, cause and note; one without a grade is left for later. */
  | { readonly kind: 'grade'; readonly lines: readonly GradeDraft[] }
  | { readonly kind: 'decide'; readonly lineIds: readonly string[] }
  | { readonly kind: 'replacement'; readonly note: string }
  | { readonly kind: 'ddt'; readonly draft: DdtDraft; readonly preview: DdtPreview | null; readonly previewing: boolean }
  | { readonly kind: 'cancel'; readonly reason: string }
  // owr-buildc-ns8 (no-stops S8): a return the customer asked for — Authorise (a yes, no words) or Reject… (why: the customer reads it).
  | { readonly kind: 'authorise' }
  | { readonly kind: 'reject'; readonly reason: string }

export interface RmaModel {
  readonly prefix: string
  readonly can: ReturnsCan
  readonly me: string
  readonly tab: RmaTab
  readonly rma: Rma
  readonly people: readonly Person[]
  readonly reasons: readonly ReasonOption[] | null
  readonly offline: boolean
  readonly today: string
  readonly receipt: { readonly tone: Tone; readonly words: Words; readonly href?: string } | null
  readonly changedAt: string | null
  /** Lines tab: each cell's save state (`<lineId>:<field>`). */
  readonly marks: Readonly<Record<string, { readonly state: 'saving' | 'saved' | 'refused'; readonly words?: Words }>>
  /** Inspection tab: the drafts per line and their preview. */
  readonly decisions: Readonly<Record<string, DecisionDraft>>
  readonly decisionPreview: DecisionPreview | null
  readonly decisionPreviewing: boolean
  readonly credit: { readonly value: CreditNotes | null; readonly problem: string | null }
  readonly repairs: { readonly items: readonly RepairRow[] | null; readonly problem: string | null }
  readonly dialog: RmaDialog | null
  readonly dialogBusy: boolean
  readonly dialogProblem: Words | null
  readonly close: CloseModel | null
  readonly newRepair: NewRepairModel | null
  /** B-W2b-16: Add lines (null: closed). */
  readonly addLines?: AddLinesModel | null
  /** B-TH-259: the person (RecordFrame remembers the thread's width per person and record type). */
  readonly personId?: string | null
  /** B-W2b-352: the W2b parts (policy, deadline, credit without the goods, fees, split, size exchange, remake asked). */
  readonly depth?: RmaDepthModel
  /** B-W2b-368 (XF1:03): a line's remake outcome (./outcome-remake), drawn by the container; absent or null: nothing to say. */
  readonly remakeLine?: (lineId: string, disposition: string) => ReactNode
  /** The photos of a line, or of the whole return (null), drawn by the container (./record/LinePhotos). */
  readonly photosOf?: (line: ReturnLine | null) => ReactNode
  /** Free rows: which garment is it? What this customer got and may send back, read when a row asks. */
  readonly which?: WhichModel
}

export interface WhichModel {
  readonly returnable: readonly ReturnableLine[] | null
  readonly problem: string | null
  /** The row whose answer is on its way, and the one that was refused. */
  readonly busy: string | null
  readonly refused: { readonly lineId: string; readonly words: Words } | null
}

export interface RmaActions extends CloseActions, NewRepairActions, RmaDepthActions {
  /** B-W2b-16: Add lines on an open RMA. */
  onAddLinesOpen?: () => void
  onAddLinesLine?: (key: string, patch: Partial<NewReturnLineDraft>) => void
  onAddLinesSubmit?: () => void
  onAddLinesClose?: () => void
  onReload?: () => void
  onDismissReceipt?: () => void
  onQuantity?: (lineId: string, value: string) => void
  onReason?: (lineId: string, code: string) => void
  onRemoveLine?: (lineId: string) => void
  onDialog?: (dialog: RmaDialog | null) => void
  onDialogSubmit?: () => void
  onDecision?: (lineId: string, patch: Partial<DecisionDraft>) => void
  onDecide?: (lineIds: readonly string[]) => void
  /** A free row is this delivered garment (once, never back) · a protective garment or not, then why (null: taken back) · read the garments again. */
  onWhichGarment?: (lineId: string, sold: ReturnableLine) => void
  onProtective?: (lineId: string, protective: boolean | null, reason?: string) => void
  onWhichAgain?: () => void
  onDecisionPreview?: () => void
  onMakeRepair?: (lineId: string) => void
  onCloseOpen?: () => void
  onCopy?: (text: string) => void
}

// ---- the repair record ------------------------------------------------------------------------------------------------------

/** B-W2b-352: `estimate` (the repair's estimate of parts and labour, SAL-387). */
// ---- B-TH-259 (08-tabs O-SAL-REP): the repair on RecordFrame — tabs 6 → 5 (Intake & photos, Estimate, Work, Safety check, Return);
// Activity goes: the repair's thread (shared with its customer since B-TH-081) docks beside every tab, its tools in its "⋯".
export const REPAIR_TABS = ['intake', 'estimate', 'work', 'safety', 'return'] as const
export type RepairTab = (typeof REPAIR_TABS)[number]
/** Every old `?tab=` keeps working (R-8): Activity → Intake & photos (RecordFrame opens the thread). */
export const MERGED_REPAIR_TABS: Readonly<Record<string, RepairTab>> = Object.freeze({ activity: 'intake' })
/** The tab an address asks for (one of the record's, an old one mapped, else the first; own keys only). */
export function tabOfAddress<T extends string>(tabs: readonly T[], merged: Readonly<Record<string, T>>, asked: string | null | undefined): T {
  if (asked && (tabs as readonly string[]).includes(asked)) return asked as T
  return asked && Object.hasOwn(merged, asked) ? merged[asked]! : tabs[0]!
}
// ---- end B-TH-259

export type { IntakeDraft } from './model'

export type RepairDialog =
  | { readonly kind: 'receive'; readonly ddtNumber: string; readonly ddtDate: string; readonly note: string }
  | { readonly kind: 'move'; readonly action: 'estimate' | 'approve' | 'startRepair' | 'finishRepair' | 'reopenRepair'; readonly note: string }
  | { readonly kind: 'workOrder'; readonly options: RepairOptions | null; readonly problem: string | null; readonly seqs: readonly number[] }
  | { readonly kind: 'ship'; readonly draft: DdtDraft; readonly note: string; readonly preview: DdtPreview | null; readonly previewing: boolean; readonly useLive: boolean }
  | { readonly kind: 'cancel'; readonly reason: string }
  /** The sheet for whoever alters the garment: `words` written for them; the fitter's notes stand beside, never in it by themselves. */
  | { readonly kind: 'sheet'; readonly words: string; readonly language: 'it' | 'en' }
  // B-W2b-GF5 (G513): a protective garment that failed its check after the repair is scrapped.
  | { readonly kind: 'scrap'; readonly reason: string }
  /** It did not leave after all: why. */
  | { readonly kind: 'takeBack'; readonly reason: string }

export interface PhotoView {
  readonly id: string
  readonly name: string
  readonly src: string | null
}

export interface RepairModel {
  readonly prefix: string
  readonly can: ReturnsCan
  readonly me: string
  readonly tab: RepairTab
  readonly repair: Repair
  readonly offline: boolean
  readonly today: string
  readonly receipt: { readonly tone: Tone; readonly words: Words; readonly href?: string } | null
  readonly changedAt: string | null
  readonly edit: { readonly draft: IntakeDraft; readonly busy: boolean; readonly problem: Words | null } | null
  readonly photos: readonly PhotoView[]
  /** The list of photos could not be read: that is not "no photos". */
  readonly photosUnread?: boolean
  readonly uploading: boolean
  readonly checklist: ChecklistDraft
  readonly checkProblem: Words | null
  readonly checkBusy: boolean
  readonly showCheckProblems: boolean
  readonly stepUp: StepUpState
  readonly dialog: RepairDialog | null
  readonly dialogBusy: boolean
  readonly dialogProblem: Words | null
  /** B-TH-259: the person (RecordFrame remembers the thread's width per person and record type). */
  readonly personId?: string | null
  /** B-W2b-352: the Estimate tab (its revisions, lines, sends and answers). */
  readonly estimate?: EstimateModel
}

export interface RepairActions extends EstimateActions {
  /** The next act is somebody else's: ask them. */
  readonly onAsk?: (act: 'REPAIR_PRICE' | 'REPAIR_SEND') => void
  onReload?: () => void
  onPhotosRetry?: () => void
  onDismissReceipt?: () => void
  onEdit?: () => void
  onEditDraft?: (patch: Partial<IntakeDraft>) => void
  onEditSave?: () => void
  onEditCancel?: () => void
  onPhotos?: (files: readonly File[]) => void
  onChecklist?: (patch: Partial<ChecklistDraft>) => void
  onSign?: () => void
  onStepUpSubmit?: (code: string) => void
  onStepUpCancel?: () => void
  onDialog?: (dialog: RepairDialog | null) => void
  onDialogSubmit?: () => void
  onShipPreview?: () => void
  onCopy?: (text: string) => void
}

/**
 * News while a window is open: did somebody ELSE change it? The news of one's own press comes some moments later, often into the next window; by then
 * the page has read what that press made. While a press runs, its answer reads the page again anyway.
 */
export async function changedByOthers<Page extends { readonly version: number }>(now: { readonly busy: () => boolean; readonly page: () => Page | null; readonly read: () => Promise<Page | null> }): Promise<boolean> {
  if (now.busy()) return false
  const next = await now.read().catch(() => null)
  return !now.busy() && isNewer(next, now.page())
}
export const isNewer = (server: Pick<Rma, 'version'> | null, page: Pick<Rma, 'version'> | null): boolean => server !== null && page !== null && server.version !== page.version
