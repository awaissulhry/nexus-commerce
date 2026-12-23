import { createElement, useEffect, useState } from 'react'
import { STEP_UP_CLOSED } from '../../../quality/_shared/hooks'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { BLANK_CHECKLIST, BLANK_DDT, BLANK_REPAIR, receiptDraftOf, type DecisionDraft } from '../model'
import { canFor, CREDIT_NOTES, inShell, ME, NOW, PEOPLE, PREFIX, REASONS, REPAIR_FAILED, REPAIR_PASSED, REPAIR_RECEIVED, REPAIR_REPAIRED, REPAIR_REWORK, REPAIR_SCRAPPED, REPAIR_REWORK_ORDERED, REPAIR_ROWS, REPAIR_SHIPPED, RETURNABLE, RMA_AUTHORISED, RMA_INSPECTED, RMA_RECEIVED, TODAY, type RoleCase } from '../demo/fixtures'
import { gradeDraftOf, type RepairModel, type RmaModel } from '../view-model'
import { RepairRecordView } from '../repair/view/RepairRecordView'
import { RmaRecordView } from './view/RmaRecordView'
// ---- B-TH-259: the record's made-up docked thread (RecordFrame beside every tab) ----
import { designDockedThread } from '../../../_shared/record-frame/fixtures'
import { DEPTH_AUTHORISED, DEPTH_CREDIT_WAITING, DEPTH_INSPECTED, DEPTH_RECEIVED, DEPTH_RECEIVED_LATE, depthModel, FEES_DRAFTED, OUTCOMES_AUTHORISED, OUTCOMES_INSPECTED, OUTCOMES_PART_RECEIVED, OUTCOMES_RECEIVED, OUTCOMES_REMAKE, POLICY_CHECK, RMA_PART_RECEIVED, RMA_RECEIVED_LATE } from '../depth/demo/fixtures'
import { finishOptionsOf } from '../depth/model'
import type { RmaDepthModel } from '../depth/view-model'
import { DEMO_LINE_IDS, ESTIMATES_ACCEPTED, ESTIMATES_DECLINED, ESTIMATES_HISTORY, ESTIMATES_NO_PRICES, ESTIMATES_NONE, ESTIMATES_SENT, estimateModel } from '../estimate/demo/fixtures'
import { blankLine } from '../estimate/model'
import type { EstimateModel } from '../estimate/view-model'
import type { Rma } from '../api'

/**
 * Design cases of SCR-112, a return or repair record: the RMA (Lines autosaved per cell, Inspection & decision, Replacement
 * & credit, Shipments; the MilestoneTracker) and the repair order (Intake & photos, Work, Safety check with the
 * GateChecklist and the sign-off, Return), with their dialogs, read-only and held states and the role cases. Made-up
 * data only (demo/fixtures.ts). B-W2b-352 (`w2b-352-*`): the RMA's W2b parts (policy, deadline, credit without return,
 * fees, split, size exchange, remake asked, the finish reasons) and the repair's Estimate tab.
 *
 * F-CP-160 (the money wall, B-CP-026): as a Sales worker (no price grain) a credit-only line is the price holder's decision: Decide
 * waits in the API's words and the line says them where the credit would be; a repair or a replacement is decided as before.
 */

/** The W2b parts that go with each demo RMA (B-W2b-352). */
function depthFor(rma: Rma): RmaDepthModel {
  if (rma.status === 'INSPECTED') return depthModel({ depth: { value: DEPTH_INSPECTED, problem: null }, outcomes: { value: OUTCOMES_INSPECTED, problem: null } })
  if (rma.status === 'RECEIVED') return depthModel({ depth: { value: rma.goodsDueBy === RMA_RECEIVED_LATE.goodsDueBy ? DEPTH_RECEIVED_LATE : DEPTH_RECEIVED, problem: null }, outcomes: { value: OUTCOMES_RECEIVED, problem: null } })
  return depthModel({ depth: { value: DEPTH_AUTHORISED, problem: null }, outcomes: { value: OUTCOMES_AUTHORISED, problem: null } })
}

type DesignModel = { readonly kind: 'rma'; readonly role: RoleCase; readonly model: RmaModel } | { readonly kind: 'repair'; readonly role: RoleCase; readonly model: RepairModel }

/** owr-buildc-ns8 (no-stops S8): the authorised demo return as its customer asked for it — nothing authorised, received or due yet. */
const RMA_ASKED: Rma = { ...RMA_AUTHORISED, status: 'REQUESTED', authorisedAt: null, goodsDueBy: null, actions: RMA_AUTHORISED.actions.map((entry) => ({ ...entry, allowed: entry.action === 'editLines' || entry.action === 'cancel' })) }

export function rmaModel(role: RoleCase, over: Partial<RmaModel> = {}): RmaModel {
  return {
    prefix: PREFIX,
    can: canFor(role),
    me: ME,
    tab: 'lines',
    rma: RMA_AUTHORISED,
    people: PEOPLE,
    reasons: REASONS,
    offline: false,
    today: TODAY,
    receipt: null,
    changedAt: null,
    marks: {},
    decisions: {},
    decisionPreview: null,
    decisionPreviewing: false,
    credit: { value: CREDIT_NOTES, problem: null },
    repairs: { items: [REPAIR_ROWS[1]!], problem: null },
    dialog: null,
    dialogBusy: false,
    dialogProblem: null,
    close: null,
    newRepair: null,
    personId: ME, // B-TH-259
    depth: depthFor(over.rma ?? RMA_AUTHORISED),
    ...over,
  }
}

function repairModel(role: RoleCase, over: Partial<RepairModel> = {}): RepairModel {
  return {
    prefix: PREFIX,
    can: canFor(role),
    me: ME,
    tab: 'intake',
    repair: REPAIR_RECEIVED,
    offline: false,
    today: TODAY,
    receipt: null,
    changedAt: null,
    edit: null,
    photos: [{ id: 'demo-photo-1', name: 'elbow.jpg', src: null }],
    uploading: false,
    checklist: BLANK_CHECKLIST,
    checkProblem: null,
    checkBusy: false,
    showCheckProblems: false,
    stepUp: STEP_UP_CLOSED,
    dialog: null,
    dialogBusy: false,
    dialogProblem: null,
    personId: ME, // B-TH-259
    estimate: estimateModel(),
    ...over,
  }
}

/** The record with its own drafts (tabs, cells, dialogs and the checklist work in review; nothing is sent). */
function RecordDesign({ model }: { model: DesignModel }) {
  const [state, setState] = useState<DesignModel>(model)
  useEffect(() => setState(model), [model])
  if (state.kind === 'rma') {
    const set = (patch: Partial<RmaModel>) => setState((current) => (current.kind === 'rma' ? { ...current, model: { ...current.model, ...patch } } : current))
    // B-TH-259: the return's thread in its own words — its customer's only; none without threads.read.
    const rma = state.model.rma
    const thread = state.model.can.threadsRead ? designDockedThread({ recordType: 'ReturnAuthorisation', record: rma.number, party: rma.party ? { name: rma.party.legalName, role: 'customer' } : null }) : null
    return inShell(
      '/sales/returns',
      createElement(RmaRecordView, {
        model: state.model,
        thread,
        actions: {
          onDialog: (dialog) => set({ dialog }),
          onDecision: (lineId, patch) => set({ decisions: { ...state.model.decisions, [lineId]: { ...(state.model.decisions[lineId] ?? { disposition: '', outcome: '', credit: '' }), ...patch } } }),
          onCloseOpen: () => set({ close: { number: state.model.rma.number, reason: '', note: '', busy: false, problem: null, warnings: null } }),
          onCloseDraft: (patch) => set({ close: state.model.close ? { ...state.model.close, ...patch } : null }),
          onCloseDismiss: () => set({ close: null }),
          onMakeRepair: (lineId) => set({ newRepair: { draft: { ...BLANK_REPAIR, returnLineId: lineId }, fromLine: { returnNumber: state.model.rma.number, seq: 10, garment: 'JK-DEMO-100 · Red · 52' }, customers: { items: [], problem: null }, preview: null, previewing: false, showProblems: false, busy: false, problem: null, today: TODAY } }),
          onNewRepairDraft: (patch) => set({ newRepair: state.model.newRepair ? { ...state.model.newRepair, draft: { ...state.model.newRepair.draft, ...patch } } : null }),
          onNewRepairClose: () => set({ newRepair: null }),
          onDismissReceipt: () => set({ receipt: null }),
          onDepthDialog: (dialog) => set({ depth: state.model.depth ? { ...state.model.depth, dialog } : state.model.depth }),
        },
      }),
      state.role,
    )
  }
  const set = (patch: Partial<RepairModel>) => setState((current) => (current.kind === 'repair' ? { ...current, model: { ...current.model, ...patch } } : current))
  // B-TH-259: the repair's thread in its own words — shared with its customer (B-TH-081); none without threads.read.
  const repair = state.model.repair
  const repairThread = state.model.can.threadsRead ? designDockedThread({ recordType: 'RepairOrder', record: repair.number, party: { name: repair.party.legalName, role: 'customer' } }) : null
  return inShell(
    '/sales/returns',
    createElement(RepairRecordView, {
      model: state.model,
      thread: repairThread,
      actions: {
        onDialog: (dialog) => set({ dialog }),
        onChecklist: (patch) => set({ checklist: { ...state.model.checklist, ...patch } }),
        onSign: () => set({ showCheckProblems: true }),
        onEdit: () => set({ edit: { draft: { kind: state.model.repair.kind, problem: state.model.repair.problem, inboundDdtNumber: state.model.repair.inboundDdt?.number ?? '', inboundDdtDate: state.model.repair.inboundDdt?.date ?? '', internalNote: '' }, busy: false, problem: null } }),
        onEditDraft: (patch) => set({ edit: state.model.edit ? { ...state.model.edit, draft: { ...state.model.edit.draft, ...patch } } : null }),
        onEditCancel: () => set({ edit: null }),
        onStepUpCancel: () => set({ stepUp: STEP_UP_CLOSED }),
        onDismissReceipt: () => set({ receipt: null }),
        onEstimateDialog: (dialog) => set({ estimate: state.model.estimate ? { ...state.model.estimate, dialog } : state.model.estimate }),
        onEstimateShow: (estimateId) => set({ estimate: state.model.estimate ? { ...state.model.estimate, shownId: estimateId } : state.model.estimate }),
        onEstimateAdd: (kind) => set({ estimate: state.model.estimate ? { ...state.model.estimate, dialog: { kind: 'line', draft: blankLine(kind), showProblems: false } } : state.model.estimate }),
      },
    }),
    state.role,
  )
}

const est = (over: Partial<EstimateModel> = {}) => estimateModel(over)
const PART_LINE = RMA_PART_RECEIVED.lines[1]!

// F-CP-160: a Sales worker sees no price. F-CP-148 (follow-up 5): the demo's Sales permissions hold no grain any more (the same can);
// a case that shows a Sales person typing a credit is a Sales worker with a price role the Owner named (SALES_PRICED).
const SALES_NO_PRICE = { ...canFor('sales'), price: false }
const SALES_PRICED = { ...canFor('sales'), price: true }
const decided: Record<string, DecisionDraft> = { [RMA_RECEIVED.lines[1]!.id]: { disposition: 'CREDIT_ONLY', outcome: 'RESTOCK', credit: '' } }
const filledChecklist = { seams: 'PASS' as const, abrasionZones: 'PASS' as const, closures: 'NOT_APPLICABLE' as const, protectors: 'PASS' as const, replaced: true, lot: 'PRT-DEMO-07', level: '2' as const, certificateCovers: true, note: '' }

// A row in the customer's own words, arrived and graded; and a jacket with an open seam.
const FREE_LINE: Rma['lines'][number] = { ...RMA_RECEIVED.lines[1]!, seq: 30, kind: 'FREE', protective: null, asksWhich: true, restockAsksWhy: false, outcomeReason: null, invoiceLineId: null, salesOrderLineId: null, size: null, order: null, invoice: null, style: null, colourway: null, ppe: true, safety: true, description: 'a jacket, size 52, broken seam', reasonCode: 'DEFECT', reasonNote: null, unitPrice: null, receivedValue: null, currency: null, receivedQuantity: 1, quantity: 1, grade: 'LIKE_NEW', cause: null, suggestedOutcome: 'REPAIR', restockHeld: null }
const RMA_FREE: Rma = { ...RMA_RECEIVED, lines: [FREE_LINE] }
const WHICH = { returnable: RETURNABLE.map((line) => ({ ...line, left: Math.max(1, line.left) })), problem: null, busy: null, refused: null }
const SEAM_LINE: Rma['lines'][number] = { ...RMA_RECEIVED.lines[1]!, ppe: false, safety: false, reasonNote: 'Too small. A seam is open too.', grade: 'LIKE_NEW', cause: null, suggestedOutcome: 'REPAIR', restockHeld: null, restockAsksWhy: true }
const SECOND: Record<string, DecisionDraft> = { [SEAM_LINE.id]: { disposition: 'REPLACE', outcome: 'SECOND_QUALITY', credit: '' } }
const secondPreview = (places: { id: string; code: string; name: string }[]) => ({
  ok: false,
  problems: [],
  lines: [{ lineId: SEAM_LINE.id, seq: SEAM_LINE.seq, disposition: 'REPLACE' as const, goodsOutcome: 'SECOND_QUALITY' as const, currency: 'EUR', place: null, followUp: 'REPLACEMENT_ORDER' as const, options: [], problems: [{ path: 'body/lines/0/toLocationId', message: 'x' }], places }],
})

export const designScreen = defineDesignScreen<DesignModel>({
  screen: 'SCR-112',
  title: 'Return or repair record (RMA: lines, inspection, credit, shipments; repair: intake, work, safety check, return)',
  view: RecordDesign,
  cases: [
    { id: 'rma-lines', label: 'RMA authorised: Lines autosaved per cell, the MilestoneTracker', model: { kind: 'rma', role: 'owner', model: rmaModel('owner') }, note: 'Enter edits the pieces; the reason is a menu in the cell; ⋯ removes a line (never the last).' },
    { id: 'rma-saving', label: 'RMA Lines: a cell saving and a cell refused with the numbers', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { marks: { [`${RMA_AUTHORISED.lines[0]!.id}:quantity`]: { state: 'refused', words: { key: 'refusal.aboveSoldMax', params: { max: 1, sold: 2 } } }, [`${RMA_AUTHORISED.lines[1]!.id}:reasonCode`]: { state: 'saving' } } }) } },
    // ---- B-TH-259 (the rule of picture 38): the thread docked; Activity is gone, its tools in the thread's "⋯" (R-ACT).
    { id: 'rma-thread', label: 'TH-6 · The return’s thread docked beside Lines (one third under 1600 px): its customer only', model: { kind: 'rma', role: 'owner', model: rmaModel('owner') }, note: 'The band sits in the shell’s band row with ONE pill; Receive goods is the primary (R in the band menu’s Keyboard line). Its "⋯" holds Activity’s tools. An old ?tab=activity lands on Lines with the thread open.' },
    { id: 'rma-no-thread', label: 'TH-6 · Without threads.read: no thread beside the tabs', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { can: { ...canFor('owner'), threadsRead: false } }) } },
    { id: 'rma-lines-read-only', label: 'RMA Lines read-only: the goods arrived (info banner says why)', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_RECEIVED }) } },
    { id: 'rma-receive', label: 'Receive goods (r): parcels, state, customer DDT, pieces per line', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { dialog: { kind: 'receive', draft: receiptDraftOf(RMA_AUTHORISED) } }) } },
    { id: 'rma-receive-held', label: 'Sales: Receive goods held with its reason (the warehouse receives)', model: { kind: 'rma', role: 'sales', model: rmaModel('sales') } },
    // ---- owr-buildc-ns8 (no-stops S8): a return the customer asked for (its claim link or its portal) waits for our yes ----
    { id: 'rma-asked', label: 'owr-buildc-ns8 · A return the customer asked for: Authorise is the ONE primary, Reject… the first of ⋯', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_ASKED }) } },
    { id: 'rma-asked-authorise', label: 'owr-buildc-ns8 · Authorise: our yes, no words', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_ASKED, dialog: { kind: 'authorise' } }) } },
    { id: 'rma-asked-reject', label: 'owr-buildc-ns8 · Reject…: why, in words the customer reads', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_ASKED, dialog: { kind: 'reject', reason: '' } }) } },
    { id: 'rma-inspection', label: 'Inspection & decision: a safety line, a line to grade', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_RECEIVED, tab: 'inspection' }) } },
    {
      id: 'rma-deciding',
      label: 'Deciding: a disposition picked, its effect in words, Decide 1 line',
      model: {
        kind: 'rma',
        role: 'owner',
        model: rmaModel('owner', {
          rma: { ...RMA_RECEIVED, lines: [RMA_RECEIVED.lines[0]!, { ...RMA_RECEIVED.lines[1]!, grade: 'LIKE_NEW', cause: 'NO_FAULT', suggestedOutcome: 'RESTOCK' }] },
          tab: 'inspection',
          decisions: decided,
          decisionPreview: { ok: true, problems: [], lines: [{ lineId: RMA_RECEIVED.lines[1]!.id, seq: 20, disposition: 'CREDIT_ONLY', goodsOutcome: 'RESTOCK', creditAmount: 32400, receivedValue: 32400, currency: 'EUR', place: { id: 'demo-place', code: 'A1-FG' }, followUp: 'CREDIT_NOTE', options: [{ disposition: 'CREDIT_ONLY', outcomes: [{ outcome: 'RESTOCK', held: null }, { outcome: 'SECOND_QUALITY', held: null }, { outcome: 'QUARANTINE', held: null }, { outcome: 'REPAIR', held: null }, { outcome: 'SCRAP', held: null }], defaultCredit: 32400 }], problems: [] }] },
        }),
      },
    },
    // ── F-CP-160 (the money wall) ──
    {
      id: 'rma-deciding-sales',
      label: 'As Sales worker: a credit-only line — Decide held in words (a price holder decides the credit)',
      model: { kind: 'rma', role: 'sales', model: rmaModel('sales', { can: SALES_NO_PRICE, rma: { ...RMA_RECEIVED, lines: [RMA_RECEIVED.lines[0]!, { ...RMA_RECEIVED.lines[1]!, grade: 'LIKE_NEW', cause: 'NO_FAULT', suggestedOutcome: 'RESTOCK' }] }, tab: 'inspection', decisions: decided }) },
      note: '"It changes a price you cannot see: someone who sees prices does it." No amount on screen; Repair, Replace, Size exchange, Scrap and Return unchanged are decided as before.',
    },
    {
      id: 'rma-deciding-sales-repair',
      label: 'As Sales worker: a replacement — decided as before',
      model: { kind: 'rma', role: 'sales', model: rmaModel('sales', { can: SALES_NO_PRICE, rma: { ...RMA_RECEIVED, lines: [RMA_RECEIVED.lines[0]!, { ...RMA_RECEIVED.lines[1]!, grade: 'LIKE_NEW', cause: 'NO_FAULT', suggestedOutcome: 'RESTOCK' }] }, tab: 'inspection', decisions: { [RMA_RECEIVED.lines[1]!.id]: { disposition: 'REPLACE', outcome: 'RESTOCK', credit: '' } } }) },
    },
    { id: 'rma-grade', label: 'Grade 1 line (office inspection)', model: { kind: 'rma', role: 'inspector', model: rmaModel('inspector', { rma: RMA_RECEIVED, tab: 'inspection', dialog: { kind: 'grade', lines: RMA_RECEIVED.lines.map((line) => gradeDraftOf({ id: line.id, grade: null, cause: null, conditionNote: null })) } }) } },
    { id: 'rma-grade-which', label: '“No fault found” and a fault in the words: which is right?', model: { kind: 'rma', role: 'inspector', model: rmaModel('inspector', { rma: RMA_RECEIVED, tab: 'inspection', dialog: { kind: 'grade', lines: RMA_RECEIVED.lines.slice(1).map((line) => ({ ...gradeDraftOf({ id: line.id, grade: null, cause: null, conditionNote: null }), grade: 'NEW', cause: 'NO_FAULT', note: 'A seam is open.' })) } }) } },
    // ---- which garment a free row is, and why goods with a named fault go back into stock ----
    { id: 'rma-which', label: 'A row in the customer’s own words: which garment is it? Picked from what they got, or protective yes / no', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_FREE, tab: 'inspection', which: WHICH }) }, note: 'Until somebody says it, it counts as a protective garment. The answer can be changed until the row is decided; a garment picked stays.' },
    { id: 'rma-which-lines', label: 'The same question on Lines, before the goods arrive', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: { ...RMA_AUTHORISED, lines: [RMA_AUTHORISED.lines[0]!, { ...FREE_LINE, receivedQuantity: 0, receivedAt: null, grade: null, suggestedOutcome: null }] }, which: { ...WHICH, busy: FREE_LINE.id } }) } },
    { id: 'rma-which-billed', label: 'A line billed without a product: protective, yes or no', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: { ...RMA_RECEIVED, lines: [{ ...SEAM_LINE, kind: 'SOLD', style: null, colourway: null, salesOrderLineId: null, ppe: true, protective: null, asksWhich: true }] }, tab: 'inspection', which: WHICH }) } },
    { id: 'rma-which-said', label: 'Said: not a protective garment (Change takes it back); a refused answer in words', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: { ...RMA_FREE, lines: [{ ...FREE_LINE, ppe: false, safety: false, protective: false, asksWhich: false }] }, tab: 'inspection', which: { ...WHICH, refused: { lineId: FREE_LINE.id, words: { key: 'refusal.stale' } } } }) } },
    { id: 'rma-which-unread', label: 'What the customer got could not be read: try again; yes / no still work', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_FREE, tab: 'inspection', which: { ...WHICH, returnable: null, problem: 'which.failed' } }) } },
    { id: 'rma-restock-why', label: 'An open seam, back into stock all the same: Decide waits for the reason', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: { ...RMA_RECEIVED, lines: [SEAM_LINE] }, tab: 'inspection', decisions: { [SEAM_LINE.id]: { disposition: 'REPLACE', outcome: 'RESTOCK', credit: '', why: '' } } }) } },
    { id: 'rma-second-place', label: 'Second quality: which place, asked once', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: { ...RMA_RECEIVED, lines: [SEAM_LINE] }, tab: 'inspection', decisions: SECOND, decisionPreview: secondPreview([{ id: 'demo-shelf', code: 'A1-2ND', name: 'Second quality' }, { id: 'demo-store', code: 'A1-ST', name: 'Store' }]) }) } },
    { id: 'rma-second-none', label: 'Second quality and no place for it: said, with the door to where places are made', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: { ...RMA_RECEIVED, lines: [SEAM_LINE] }, tab: 'inspection', decisions: SECOND, decisionPreview: secondPreview([]) }) } },
    { id: 'rma-restock-kept', label: 'Decided: back into stock all the same, with its reason', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: { ...RMA_INSPECTED, lines: [{ ...SEAM_LINE, disposition: 'REPLACE', goodsOutcome: 'RESTOCK', outcomeReason: 'A loose thread: cut off, looked at twice.', followUp: 'REPLACEMENT_ORDER' }] }, tab: 'inspection' }) } },
    { id: 'rma-decided', label: 'Inspected: decided lines with their stock moves; Make replacement order', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_INSPECTED, tab: 'inspection' }) } },
    { id: 'rma-credit', label: 'Replacement & credit: the credit note draft and its SDI state, the repairs; nothing left to credit (Make it in Finance held)', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_INSPECTED, tab: 'credit' }) } },
    {
      id: 'rma-credit-to-make',
      label: 'Replacement & credit: a decided credit without its note — Make it in Finance (a link; ⌘-click opens a new tab)',
      note: 'One edit path (B-W2a-83): the credit note is made only in Finance, at /finance/invoices?return=<id> (B-W2a-80’s dialog); this tab only reads its credit notes.',
      model: {
        kind: 'rma',
        role: 'owner',
        model: rmaModel('owner', {
          rma: RMA_INSPECTED,
          tab: 'credit',
          credit: { value: { ...CREDIT_NOTES, toCredit: [{ creditOfId: 'demo-invoice-4', invoiceNumber: 'FT-DEMO-004', currency: 'EUR', netTotal: 12000, lines: [{ returnLineId: RMA_INSPECTED.lines[0]!.id, seq: 10, pieces: 1 }] }], notCredited: [] }, problem: null },
        }),
      },
    },
    { id: 'rma-credit-no-grain', label: 'Replacement & credit for the warehouse: no amounts, Make it in Finance held (no right)', model: { kind: 'rma', role: 'warehouse', model: rmaModel('warehouse', { rma: RMA_INSPECTED, tab: 'credit', credit: { value: null, problem: null } }) } },
    { id: 'rma-replacement', label: 'Make replacement order (at no charge)', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_INSPECTED, tab: 'credit', dialog: { kind: 'replacement', note: '' } }) } },
    { id: 'rma-shipments', label: 'Shipments: goods in with the customer’s DDT', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_INSPECTED, tab: 'shipments' }) } },
    { id: 'rma-shipments-empty', label: 'Shipments: nothing booked', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { tab: 'shipments' }) } },
    { id: 'rma-ddt', label: 'Issue return DDT (preview)', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_INSPECTED, tab: 'shipments', dialog: { kind: 'ddt', draft: { ...BLANK_DDT, carrier: 'Demo courier', weight: '1.4' }, preview: { draft: { lines: [{ seq: 1, description: 'Demo touring jacket, Red, size 52', quantity: '1', uom: 'PCS' }] }, problems: [], expectedNumber: '147/2026', reasons: ['RETURN'] }, previewing: false } }) } },
    { id: 'rma-close', label: 'Close return: finish reason (the six reasons; the suggested one picked, the others held with why)', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_INSPECTED, close: { number: RMA_INSPECTED.number, reason: 'COMPLETED', note: '', busy: false, problem: null, warnings: null, pending: [], options: finishOptionsOf(OUTCOMES_INSPECTED, RMA_INSPECTED) } }) } },
    {
      id: 'rma-close-pending',
      label: 'Close return: what it would leave behind, said before the click (a line decided Repair without its repair order)',
      model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_INSPECTED, close: { number: RMA_INSPECTED.number, reason: 'COMPLETED', note: '', busy: false, problem: null, warnings: null, pending: [{ code: 'REPAIR_WITHOUT_ORDER', seqs: [10], lineIds: [RMA_INSPECTED.lines[0]!.id] }, { code: 'BACK_WITHOUT_DDT', seqs: [20, 30], lineIds: [] }], options: finishOptionsOf(OUTCOMES_INSPECTED, RMA_INSPECTED) } }) },
    },
    { id: 'rma-close-checking', label: 'Close return from the list: reading what it would leave behind', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_INSPECTED, close: { number: RMA_INSPECTED.number, reason: '', note: '', busy: false, problem: null, warnings: null, pending: null, options: null } }) } },
    {
      id: 'rma-add-lines',
      label: 'Add lines on an open return: what may still come back (one line already on it, one with nothing left)',
      model: {
        kind: 'rma',
        role: 'owner',
        model: rmaModel('owner', {
          rma: { ...RMA_AUTHORISED, lines: [{ ...RMA_AUTHORISED.lines[0]!, invoiceLineId: RETURNABLE[0]!.invoiceLineId }] },
          addLines: { lines: { [RETURNABLE[1]!.invoiceLineId!]: { quantity: '2', reasonCode: 'WRONG_SIZE', note: '' } }, returnable: { value: { lines: RETURNABLE, policy: RMA_AUTHORISED.policy }, loading: false, problem: null }, showProblems: false, busy: false, problem: null },
        }),
      },
    },
    {
      id: 'rma-add-lines-refused',
      label: 'Add lines: more than is left (refused at the field with the numbers), a reason missing',
      model: {
        kind: 'rma',
        role: 'owner',
        model: rmaModel('owner', {
          addLines: { lines: { [RETURNABLE[1]!.invoiceLineId!]: { quantity: '9', reasonCode: '', note: '' } }, returnable: { value: { lines: RETURNABLE, policy: RMA_AUTHORISED.policy }, loading: false, problem: null }, showProblems: true, busy: false, problem: null },
        }),
      },
    },
    { id: 'rma-add-lines-loading', label: 'Add lines: reading what may come back', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { addLines: { lines: {}, returnable: { value: null, loading: true, problem: null }, showProblems: false, busy: false, problem: null } }) } },
    { id: 'rma-add-lines-held', label: 'Lines after the goods arrived: Add lines held with why', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_RECEIVED }) } },
    { id: 'rma-make-repair', label: 'Make repair order from a line decided Repair', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_INSPECTED, tab: 'inspection', newRepair: { draft: { ...BLANK_REPAIR, returnLineId: RMA_INSPECTED.lines[0]!.id }, fromLine: { returnNumber: RMA_INSPECTED.number, seq: 10, garment: 'JK-DEMO-100 · Red · 52' }, customers: { items: [], problem: null }, preview: null, previewing: false, showProblems: false, busy: false, problem: null, today: TODAY } }) } },
    { id: 'rma-changed', label: 'Changed by someone else · Reload; a receipt', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { changedAt: NOW, receipt: { tone: 'success', words: { key: 'done.created', params: { number: 'RMA-DEMO-0001' } } } }) } },
    { id: 'rma-offline', label: 'RMA offline: writes held', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { offline: true }) } },
    { id: 'rma-read-only', label: 'RMA for a read-only person: every step held with the permission', model: { kind: 'rma', role: 'readOnly', model: rmaModel('readOnly', { rma: RMA_RECEIVED, tab: 'inspection' }) } },
    { id: 'repair-intake', label: 'Repair received: Intake & photos, the serial’s other repair', model: { kind: 'repair', role: 'owner', model: repairModel('owner') } },
    { id: 'repair-intake-edit', label: 'Intake edited with the edit bar (⌘S)', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { edit: { draft: { kind: 'REPAIR', problem: REPAIR_RECEIVED.problem, inboundDdtNumber: 'C-DDT-DEMO-12', inboundDdtDate: '2026-10-28', internalNote: '' }, busy: false, problem: null } }) } },
    { id: 'repair-thread', label: 'TH-6 · The repair’s thread docked: shared with its customer (the portal repair page reads it, B-TH-081)', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'estimate' }) } },
    { id: 'repair-no-thread', label: 'TH-6 · Without threads.read: no thread beside the tabs', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { can: { ...canFor('owner'), threadsRead: false } }) } },
    { id: 'repair-work', label: 'Work: the stepper, the moves held with their reason', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'work' }) } },
    { id: 'repair-estimate', label: 'Estimated…: the note it needs', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'work', dialog: { kind: 'move', action: 'estimate', note: '' } }) } },
    {
      id: 'repair-work-order',
      label: 'Make repair work order: the routing steps',
      model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'work', dialog: { kind: 'workOrder', seqs: [20], problem: null, options: { workOrder: null, garment: { orderNumber: 'SO-DEMO-003', lineSeq: 10, size: '52', problems: [] }, revision: { id: 'demo-rev', revision: 2, status: 'RELEASED' }, steps: [{ seq: 10, code: 'CUT', name: 'Cutting', standardMinutes: '4', available: true }, { seq: 20, code: 'SEW', name: 'Sewing', standardMinutes: '12', available: true }, { seq: 30, code: 'PRS', name: 'Pressing', standardMinutes: '2', available: false }], blockers: [] } } }) },
    },
    { id: 'repair-repaired', label: 'Repaired: the work history; Send back held until the check', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: REPAIR_REPAIRED, tab: 'work' }) } },
    { id: 'repair-rework', label: 'Back into repair after a failed check: a new repair work order for the rework (the first one is done)', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: REPAIR_REWORK, tab: 'work' }) } },
    { id: 'repair-rework-ordered', label: 'The rework on its own work order; the first one listed among the earlier ones', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: REPAIR_REWORK_ORDERED, tab: 'work' }) } },
    { id: 'repair-safety', label: 'Safety check: the GateChecklist, blank', model: { kind: 'repair', role: 'inspector', model: repairModel('inspector', { repair: REPAIR_REPAIRED, tab: 'safety' }) } },
    { id: 'repair-safety-filled', label: 'Safety check filled: protector replaced (lot, level); will pass', model: { kind: 'repair', role: 'inspector', model: repairModel('inspector', { repair: REPAIR_REPAIRED, tab: 'safety', checklist: filledChecklist }) } },
    { id: 'repair-safety-problems', label: 'Sign pressed with points missing', model: { kind: 'repair', role: 'inspector', model: repairModel('inspector', { repair: REPAIR_REPAIRED, tab: 'safety', showCheckProblems: true }) } },
    { id: 'repair-step-up', label: 'Sign off: the fresh code (step-up)', model: { kind: 'repair', role: 'inspector', model: repairModel('inspector', { repair: REPAIR_REPAIRED, tab: 'safety', checklist: filledChecklist, checkBusy: true, stepUp: { open: true, busy: false, sentence: 'stepUp.sentence.sign', problem: null } }) } },
    { id: 'repair-safety-held', label: 'Safety check for sales: held (only the inspector signs)', model: { kind: 'repair', role: 'sales', model: repairModel('sales', { repair: REPAIR_REPAIRED, tab: 'safety' }) } },
    { id: 'repair-safety-passed', label: 'Safety check passed, signed', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: REPAIR_PASSED, tab: 'safety', checklist: filledChecklist }) } },
    // ---- B-W2b-GF5 (G513; Owner 11-15 A): a protective garment that fails its check after the repair is scrapped ----------
    { id: 'repair-safety-failed', label: 'Safety check failed: back into repair, or Scrap the garment… (never returned unsafe)', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: REPAIR_FAILED, tab: 'safety' }) } },
    { id: 'repair-scrap', label: 'Scrap the garment: what failed, why (held until written), the customer told in writing', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: REPAIR_FAILED, tab: 'safety', dialog: { kind: 'scrap', reason: '' } }) } },
    { id: 'repair-scrapped', label: 'Scrapped: the repair ended with what failed and why; nothing changes any more', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: REPAIR_SCRAPPED, tab: 'work' }) } },
    { id: 'repair-send', label: 'Send back: the DDT (reason repair) with its preview', model: { kind: 'repair', role: 'warehouse', model: repairModel('warehouse', { repair: REPAIR_PASSED, tab: 'return', dialog: { kind: 'ship', draft: { ...BLANK_DDT, carrier: 'Demo courier', weight: '1.4' }, note: '', preview: { draft: { lines: [{ seq: 1, description: 'Demo touring jacket, Red, size 52 (repaired)', quantity: '1', uom: 'PCS' }] }, problems: [], expectedNumber: '146/2026', reasons: ['REPAIR'] }, previewing: false, useLive: false } }) } },
    { id: 'repair-shipped', label: 'Shipped back: the DDT and date; nothing changes any more', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: REPAIR_SHIPPED, tab: 'return' }) } },
    { id: 'repair-offline', label: 'Repair offline: writes held', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { offline: true }) } },
    // ---- B-W2b-352: the RMA's W2b parts -------------------------------------------------------------------------------
    { id: 'w2b-352-facts', label: 'W2b RMA: policy, the goods against the deadline, scan code; "no policy bound yet" (⋯ Bind the return policy, Print the papers)', model: { kind: 'rma', role: 'owner', model: rmaModel('owner') } },
    { id: 'w2b-352-policy', label: 'W2b RMA: Bind the return policy — the live policy, the deadline it sets', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { depth: { ...depthFor(RMA_AUTHORISED), dialog: { kind: 'policy', draft: { withdrawal: false, reason: '' }, check: POLICY_CHECK } } }) } },
    {
      id: 'w2b-352-policy-outside',
      label: 'W2b RMA: Bind the policy with a line outside its window (a reason needed, held until written)',
      model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { depth: { ...depthFor(RMA_AUTHORISED), dialog: { kind: 'policy', draft: { withdrawal: false, reason: '' }, check: { ...POLICY_CHECK, outsideWindow: true, lines: [{ ...POLICY_CHECK.lines[0]!, window: { deliveredOn: '2026-09-01', lastDay: '2026-10-01', inWindow: false, daysOver: 28 } }, POLICY_CHECK.lines[1]!] } } } }) },
    },
    { id: 'w2b-352-late', label: 'W2b RMA: received 3 days after the deadline (the fact in amber), the scan code set', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_RECEIVED_LATE, tab: 'inspection' }) } },
    {
      id: 'w2b-352-fee-draft',
      label: 'W2b Inspection: a drafted decision with the restocking fee it withholds and the credit after it',
      model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: { ...RMA_RECEIVED, lines: [RMA_RECEIVED.lines[0]!, { ...RMA_RECEIVED.lines[1]!, grade: 'LIKE_NEW', cause: 'NO_FAULT', suggestedOutcome: 'RESTOCK' }] }, tab: 'inspection', decisions: { [RMA_RECEIVED.lines[1]!.id]: { disposition: 'CREDIT_ONLY', outcome: 'RESTOCK', credit: '' } }, depth: { ...depthFor(RMA_RECEIVED), fees: FEES_DRAFTED } }) },
    },
    {
      id: 'w2b-352-size-exchange',
      label: 'W2b Inspection: Size exchange picked, the new size from the style’s other sizes',
      model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: { ...RMA_RECEIVED, lines: [RMA_RECEIVED.lines[0]!, { ...RMA_RECEIVED.lines[1]!, grade: 'LIKE_NEW', cause: 'NO_FAULT', suggestedOutcome: 'RESTOCK' }] }, tab: 'inspection', decisions: { [RMA_RECEIVED.lines[1]!.id]: { disposition: 'SIZE_EXCHANGE', outcome: 'RESTOCK', credit: '', exchangeSize: '52' } } }) },
    },
    {
      id: 'w2b-352-size-missing',
      label: 'W2b Inspection: Size exchange without the size (Decide held: pick the size)',
      model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: { ...RMA_RECEIVED, lines: [RMA_RECEIVED.lines[0]!, { ...RMA_RECEIVED.lines[1]!, grade: 'LIKE_NEW', cause: 'NO_FAULT', suggestedOutcome: 'RESTOCK' }] }, tab: 'inspection', decisions: { [RMA_RECEIVED.lines[1]!.id]: { disposition: 'SIZE_EXCHANGE', outcome: 'RESTOCK', credit: '' } } }) },
    },
    { id: 'w2b-352-split', label: 'W2b Inspection: 1 of 2 arrived — Split the rest', model: { kind: 'rma', role: 'warehouse', model: rmaModel('warehouse', { rma: RMA_PART_RECEIVED, tab: 'inspection', depth: depthModel({ depth: { value: DEPTH_RECEIVED, problem: null }, outcomes: { value: OUTCOMES_PART_RECEIVED, problem: null } }) }) } },
    { id: 'w2b-352-split-dialog', label: 'W2b: Split line 20 (what stays, what becomes its own line)', model: { kind: 'rma', role: 'warehouse', model: rmaModel('warehouse', { rma: RMA_PART_RECEIVED, tab: 'inspection', depth: depthModel({ depth: { value: DEPTH_RECEIVED, problem: null }, outcomes: { value: OUTCOMES_PART_RECEIVED, problem: null }, dialog: { kind: 'split', lineId: PART_LINE.id } }) }) } },
    { id: 'w2b-352-split-held', label: 'W2b: Split held for sales (the warehouse receives)', model: { kind: 'rma', role: 'sales', model: rmaModel('sales', { rma: RMA_PART_RECEIVED, tab: 'inspection', depth: depthModel({ depth: { value: DEPTH_RECEIVED, problem: null }, outcomes: { value: OUTCOMES_PART_RECEIVED, problem: null } }) }) } },
    { id: 'w2b-352-credit', label: 'W2b Replacement & credit: Credit without return per line; the fee (no policy bound: none)', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { tab: 'credit' }) } },
    {
      id: 'w2b-352-credit-dialog',
      label: 'W2b: Credit without return — within the limit: credited at once',
      model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { tab: 'credit', depth: { ...depthFor(RMA_AUTHORISED), dialog: { kind: 'credit', draft: { lineId: RMA_AUTHORISED.lines[0]!.id, amount: '', note: 'The customer keeps the jacket (made-up).' }, preview: { ok: true, problems: [], lineId: RMA_AUTHORISED.lines[0]!.id, seq: 10, pieces: 1, currency: 'EUR', value: 25000, creditAmount: 25000, approval: { needed: false, approverRoleId: null, approverUserId: null, nobodyElse: false }, waiting: null }, previewing: false } } }) },
    },
    {
      id: 'w2b-352-credit-ask',
      // F-CP-148 (follow-up 5): a Sales worker with a price role the Owner named (a plain Sales worker never types a credit: B-CP-026).
      label: 'W2b: Credit without return — above the limit: asks a yes (from Bea Demo); a Sales worker with a price role the Owner named',
      model: { kind: 'rma', role: 'sales', model: rmaModel('sales', { can: SALES_PRICED, tab: 'credit', depth: { ...depthFor(RMA_AUTHORISED), dialog: { kind: 'credit', draft: { lineId: RMA_AUTHORISED.lines[1]!.id, amount: '200', note: '' }, preview: { ok: true, problems: [], lineId: RMA_AUTHORISED.lines[1]!.id, seq: 20, pieces: 2, currency: 'EUR', value: 32400, creditAmount: 20000, approval: { needed: true, approverRoleId: null, approverUserId: PEOPLE[1]!.id, nobodyElse: false }, waiting: null }, previewing: false } } }) },
    },
    {
      id: 'w2b-352-credit-over',
      label: 'W2b: Credit without return — more than the line is worth (held with why)',
      model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { tab: 'credit', depth: { ...depthFor(RMA_AUTHORISED), dialog: { kind: 'credit', draft: { lineId: RMA_AUTHORISED.lines[0]!.id, amount: '400', note: '' }, preview: { ok: false, problems: [{ path: 'body/creditAmount', message: 'More than the line is worth.' }], lineId: RMA_AUTHORISED.lines[0]!.id, seq: 10, pieces: 1, currency: 'EUR', value: 25000, creditAmount: 40000, approval: { needed: false, approverRoleId: null, approverUserId: null, nobodyElse: false }, waiting: null }, previewing: false } } }) },
    },
    { id: 'w2b-352-credit-waiting', label: 'W2b: line 10 waits for a yes (Open Approvals), line 20 credited without the goods', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { tab: 'credit', depth: depthModel({ depth: { value: DEPTH_CREDIT_WAITING, problem: null } }) }) } },
    { id: 'w2b-352-credit-held', label: 'W2b: the warehouse — no decide right, no prices: each credit held with why', model: { kind: 'rma', role: 'warehouse', model: rmaModel('warehouse', { tab: 'credit', credit: { value: null, problem: null } }) } },
    { id: 'w2b-352-fees', label: 'W2b: inspected — the restocking fee withheld on line 20, dropped on line 10 (the cause is ours)', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { rma: RMA_INSPECTED, tab: 'credit' }) } },
    { id: 'w2b-352-remake', label: 'W2b: a remake asked through a claim link (the decision is later)', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { depth: depthModel({ outcomes: { value: OUTCOMES_REMAKE, problem: null } }) }) } },
    { id: 'w2b-352-depth-failed', label: "W2b: the depth couldn't be read: the record stays usable, the parts say so with Try again", model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { tab: 'credit', depth: depthModel({ depth: { value: null, problem: 'quality:problem.unavailable' }, outcomes: { value: null, problem: 'quality:problem.unavailable' } }) }) } },
    { id: 'w2b-352-depth-loading', label: 'W2b: the depth reading', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { tab: 'credit', depth: depthModel({ depth: { value: null, problem: null }, outcomes: { value: null, problem: null } }) }) } },
    { id: 'w2b-352-depth-offline', label: 'W2b: offline — credit, split, policy and papers held', model: { kind: 'rma', role: 'owner', model: rmaModel('owner', { tab: 'credit', offline: true }) } },
    // ---- B-W2b-352: the repair's Estimate tab ---------------------------------------------------------------------------
    { id: 'w2b-352-estimate-empty', label: 'W2b Estimate: none yet — Add parts and jobs (New estimate)', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'estimate', estimate: est({ value: ESTIMATES_NONE }) }) } },
    { id: 'w2b-352-estimate-draft', label: 'W2b Estimate: a draft — the grid autosaved per cell, the sums, Send', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'estimate' }) }, note: 'Enter edits a cell; minutes only on labour; Our cost only with the cost grain; x selects rows for Remove N.' },
    { id: 'w2b-352-estimate-saving', label: 'W2b Estimate: a cell saving, a cell refused with why', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'estimate', estimate: est({ marks: { [`${DEMO_LINE_IDS[0]}:unitPrice`]: { state: 'saving' }, [`${DEMO_LINE_IDS[2]}:minutes`]: { state: 'refused', words: { key: 'depth:estimate.problem.minutes' } } } }) }) } },
    { id: 'w2b-352-estimate-add-part', label: 'W2b Estimate: Add part', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'estimate', estimate: est({ dialog: { kind: 'line', draft: { ...blankLine('PART'), description: 'Back protector, level 2', unitPrice: '38.00', unitCost: '15.00' }, showProblems: false } }) }) } },
    { id: 'w2b-352-estimate-add-labour', label: 'W2b Estimate: Add labour pressed with the minutes and price missing', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'estimate', estimate: est({ dialog: { kind: 'line', draft: { ...blankLine('LABOUR'), description: 'Fit the protector' }, showProblems: true } }) }) } },
    { id: 'w2b-352-estimate-send', label: 'W2b Estimate: Send — the customer sees it in the portal; nothing is mailed', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'estimate', estimate: est({ dialog: { kind: 'send' } }) }) } },
    { id: 'w2b-352-estimate-sent', label: 'W2b Estimate: sent — approval and the repair wait for the answer (band button held), Record the answer', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: { ...REPAIR_RECEIVED, stage: 'ESTIMATED' }, tab: 'estimate', estimate: est({ value: ESTIMATES_SENT }) }) } },
    { id: 'w2b-352-estimate-answer', label: 'W2b Estimate: Record the answer (accepted, by phone)', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: { ...REPAIR_RECEIVED, stage: 'ESTIMATED' }, tab: 'estimate', estimate: est({ value: ESTIMATES_SENT, dialog: { kind: 'answer', draft: { answer: 'ACCEPTED', how: 'By phone this morning (made-up)', name: 'Mario Esempio', declineReason: '' }, showProblems: false } }) }) } },
    { id: 'w2b-352-estimate-answer-problems', label: 'W2b Estimate: declined pressed without how or the reason', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: { ...REPAIR_RECEIVED, stage: 'ESTIMATED' }, tab: 'estimate', estimate: est({ value: ESTIMATES_SENT, dialog: { kind: 'answer', draft: { answer: 'DECLINED', how: '', name: '', declineReason: '' }, showProblems: true } }) }) } },
    { id: 'w2b-352-estimate-accepted', label: 'W2b Estimate: accepted in the portal — the customer decision with its time', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: { ...REPAIR_RECEIVED, stage: 'APPROVED' }, tab: 'estimate', estimate: est({ value: ESTIMATES_ACCEPTED }) }) } },
    { id: 'w2b-352-estimate-declined', label: 'W2b Estimate: declined (recorded by the office) — the work refused; New estimate', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: { ...REPAIR_RECEIVED, stage: 'ESTIMATED' }, tab: 'estimate', estimate: est({ value: ESTIMATES_DECLINED }) }) } },
    { id: 'w2b-352-estimate-history', label: 'W2b Estimate: version 2 drafted after a declined version 1 — the versions', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: { ...REPAIR_RECEIVED, stage: 'ESTIMATED' }, tab: 'estimate', estimate: est({ value: ESTIMATES_HISTORY }) }) } },
    { id: 'w2b-352-estimate-new-replaces', label: 'W2b Estimate: New version of a sent estimate (it withdraws the sent one)', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: { ...REPAIR_RECEIVED, stage: 'ESTIMATED' }, tab: 'estimate', estimate: est({ value: ESTIMATES_SENT, dialog: { kind: 'new', replaces: ESTIMATES_SENT.estimates[0]!.id } }) }) } },
    { id: 'w2b-352-estimate-terms', label: 'W2b Estimate: Edit terms (valid until, the notes)', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'estimate', estimate: est({ dialog: { kind: 'terms', draft: { validUntil: '2026-11-15', customerNote: 'Valid for 15 days (made-up).', internalNote: '' } } }) }) } },
    { id: 'w2b-352-estimate-withdraw', label: 'W2b Estimate: Withdraw a sent estimate', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { repair: { ...REPAIR_RECEIVED, stage: 'ESTIMATED' }, tab: 'estimate', estimate: est({ value: ESTIMATES_SENT, dialog: { kind: 'withdraw', reason: '' } }) }) } },
    { id: 'w2b-352-estimate-no-prices', label: 'W2b Estimate: a role without the price grain — no prices, nothing to change (held with why)', model: { kind: 'repair', role: 'inspector', model: repairModel('inspector', { tab: 'estimate', estimate: est({ value: ESTIMATES_NO_PRICES }) }) } },
    { id: 'w2b-352-estimate-read-only', label: 'W2b Estimate: read-only person — every step held with the permission', model: { kind: 'repair', role: 'readOnly', model: repairModel('readOnly', { tab: 'estimate' }) } },
    { id: 'w2b-352-estimate-loading', label: 'W2b Estimate: loading', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'estimate', estimate: est({ value: null }) }) } },
    { id: 'w2b-352-estimate-error', label: "W2b Estimate: couldn't load (Try again); the rest of the record stays usable", model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'estimate', estimate: est({ value: null, problem: 'quality:problem.unavailable' }) }) } },
    { id: 'w2b-352-estimate-offline', label: 'W2b Estimate: offline — cells and every step held', model: { kind: 'repair', role: 'owner', model: repairModel('owner', { tab: 'estimate', offline: true }) } },
  ],
})
