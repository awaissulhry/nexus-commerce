import type { OursRefusal } from '@nexus/factory-domain/sales/returns/ours'
import { OUTCOMES_BY_DISPOSITION, STOCK_OUTCOMES, asksCause, followUpOf } from '@nexus/factory-domain/sales/returns/rules'
import { repairTurnOf, type RepairTurn } from '@nexus/factory-domain/sales/repairs/turn'
import type { EstimateStatus } from '@nexus/factory-domain/sales/repairs-depth/rules'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { problemKey, type Tone } from '../../quality/_shared/model'
// F-CP-160: the money wall's hold of a return's credit decision (the API's B-CP-026).
import { BLIND_PRICE_KEY, isBlindPriceRefusal } from '../_shared/blind-price'
import type {
  ChecklistBody,
  DdtBody,
  DdtFreight,
  DdtTransportBy,
  DecisionLine,
  DecisionPreview,
  GoodsOutcome,
  HandMove,
  Issue,
  NewRepairBody,
  NewReturnBody,
  ParcelCondition,
  Person,
  PointResult,
  ReceiptBody,
  Repair,
  RepairAction,
  RepairKind,
  RepairPatch,
  RepairStage,
  ReturnAction,
  ReturnableLine,
  ReturnDisposition,
  ReturnLine,
  ReturnStatus,
  Rma,
} from './api'
import { SERVER_DAY_ZONE } from '../../../lib/i18n/clock'
import { sized } from '../../../lib/size'

/**
 * The rules of Sales › Returns & repairs without a screen (SCR-111, SCR-112): what a person may do, each step held with its
 * reason in OUR words (the API's held sentences are English: the reason is read from the record's own facts), the API's
 * refusals by place, the drafts of every dialog and what they send. The list's own rules are ./sheet.ts (s4, N28). Pure: no
 * React, no API client. Words are message keys of `sales-returns` (`quality:` for the shared ones).
 */

// ---- what a person may do ------------------------------------------------------------------------------------------------

export const RETURNS_PERMISSIONS = {
  view: 'sales.returns.view',
  manage: 'sales.returns.manage',
  receive: 'sales.returns.receive',
  inspect: 'sales.returns.inspect',
  decide: 'sales.returns.decide',
  repairsView: 'sales.repairs.view',
  repairsManage: 'sales.repairs.manage',
  repairsReceive: 'sales.repairs.receive',
  repairsCheck: 'sales.repairs.check',
  repairsShip: 'sales.repairs.ship',
  ddtIssue: 'shipping.ddt.issue',
  ordersManage: 'orders.manage',
  invoicesView: 'invoices.view',
  invoicesManage: 'invoices.manage',
  workOrdersView: 'workorders.view',
  workOrdersManage: 'workorders.manage',
  partiesView: 'parties.view',
  filesRead: 'files.read',
  filesUpload: 'files.upload',
  threadsRead: 'threads.read',
  people: 'tasks.manage',
  settingsView: 'quotes.view',
  price: 'money.price',
} as const

export type ReturnsAbility = keyof typeof RETURNS_PERMISSIONS
export type ReturnsCan = Readonly<Record<ReturnsAbility, boolean>>

export function returnsCan(permissions: readonly string[]): ReturnsCan {
  const held = new Set(permissions)
  return Object.fromEntries(Object.entries(RETURNS_PERMISSIONS).map(([name, permission]) => [name, held.has(permission)])) as unknown as ReturnsCan
}

// ---- where a record opens, who a person is -----------------------------------------------------------------------------

export const returnHref = (prefix: string, id: string, query = ''): string => `${prefix}/sales/returns/${encodeURIComponent(id)}${query}`
export const repairHref = (prefix: string, id: string, query = ''): string => `${prefix}/sales/returns/repairs/${encodeURIComponent(id)}${query}`

/** A person's name, "you" for the reader, else null (the list never guesses). */
export function ownerName(people: readonly Person[], id: string | null, me: string): { key: string } | { name: string } | null {
  if (!id) return null
  if (id === me) return { key: 'row.you' }
  const found = people.find((person) => person.id === id)
  return found ? { name: found.name } : null
}

/** A repair's tone by its stage: its pill, and the sheet's status. */
export const STAGE_TONE: Readonly<Record<RepairStage, Tone | 'neutral'>> = {
  AWAITING_GOODS: 'info',
  RECEIVED: 'warning',
  ESTIMATED: 'warning',
  APPROVED: 'warning',
  IN_REPAIR: 'info',
  REPAIRED: 'success',
  SHIPPED: 'neutral',
  CANCELLED: 'neutral',
}

// ---- money (price grain) ------------------------------------------------------------------------------------------------

/** Minor units as a number of the currency (two decimals: the factory sells in euro). */
export const fromMinor = (minor: number): number => minor / 100

/** A typed amount ("12,50" or "12.50") as minor units, or null when it is not an amount. */
export function minorOf(text: string): number | null {
  const clean = text.trim().replace(/\s/g, '').replace(',', '.')
  if (!/^\d+(\.\d{0,2})?$/.test(clean)) return null
  return Math.round(Number(clean) * 100)
}

/** Minor units as typed text ("12.50"). */
export const minorText = (minor: number | null | undefined): string => (minor === null || minor === undefined ? '' : (minor / 100).toFixed(2))

// ---- the API's refusals in our words --------------------------------------------------------------------------------------

export interface Words {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

const ABOVE_SOLD = /at most (\d+)/i
const SOLD = /(\d+) sold/i

/**
 * A refused write in words: a quantity above what was sold (the cell's refusal, with the numbers the API's sentence
 * carries), a stale version, a state that takes no such change, else the kind's words (`quality:problem.*`).
 */
export function refusalOf(error: unknown): Words {
  if (!isApiError(error)) return { key: `quality:${problemKey(error)}` }
  // F-CP-160: "It changes a price you cannot see: someone who sees prices does it." (nothing decided).
  if (isBlindPriceRefusal(error)) return { key: BLIND_PRICE_KEY }
  const quantity = error.issues.find((entry) => /^(body[./])?(lines[./]\d+[./])?quantity$/.test(issuePath(entry)))
  if (quantity) {
    return refusalOfMessage(quantity.message ?? '')
  }
  const invoiced = error.issues.find((entry) => issuePath(entry) === 'refusal/INVOICED')
  if (invoiced) return { key: 'takeBack.invoiced', params: { numbers: invoiced.message ?? '' } }
  if (error.kind === 'conflict') return error.code === 'invalid_state' ? { key: 'refusal.state' } : { key: 'refusal.stale' }
  if (error.kind === 'invalid') {
    const paths = error.issues.map((entry) => issuePath(entry).replace(/\./g, '/'))
    if (paths.some((path) => path.startsWith('body/note'))) return { key: 'refusal.noteNeeded' }
    if (paths.some((path) => path.startsWith('body/ddt'))) return { key: 'refusal.ddtNeeded' }
    if (paths.some((path) => path.startsWith('body/companyId'))) return { key: 'refusal.followsGroup' }
    return { key: 'refusal.invalid' }
  }
  return { key: `quality:${problemKey(error)}` }
}

/** A preview's problems by place, in our words (the API's sentences are English; the place says what is missing). */
export function previewProblemWords(problems: readonly Issue[], kind: 'return' | 'repair'): Words[] {
  const seen = new Set<string>()
  const out: Words[] = []
  for (const entry of problems) {
    const path = entry.path
    let words: Words
    if (/quantity$/.test(path)) words = refusalOfMessage(entry.message)
    else if (/reasonCode$/.test(path)) words = { key: 'problem.reason' }
    else if (path === 'conflict' || path.endsWith('/serial')) words = { key: kind === 'repair' ? 'problem.repairExists' : 'problem.other' }
    else if (path.endsWith('returnLineId')) words = { key: 'problem.returnLine' }
    else if (path.endsWith('partyId')) words = { key: 'problem.customer' }
    else if (path.endsWith('siteId')) words = { key: 'problem.site' }
    else if (path.endsWith('problem')) words = { key: 'problem.problemWords' }
    else if (path.startsWith('company/numbering')) words = { key: kind === 'repair' ? 'problem.numberingRepair' : 'problem.numberingReturn' }
    else if (path === 'body/lines') words = { key: 'problem.noLines' }
    else words = { key: 'problem.other' }
    const id = `${words.key}|${JSON.stringify(words.params ?? {})}`
    if (!seen.has(id)) {
      seen.add(id)
      out.push(words)
    }
  }
  return out
}

function refusalOfMessage(message: string): Words {
  const max = ABOVE_SOLD.exec(message)?.[1]
  const sold = SOLD.exec(message)?.[1]
  return max !== undefined ? { key: 'refusal.aboveSoldMax', params: { max: Number(max), sold: sold !== undefined ? Number(sold) : '—' } } : { key: 'refusal.aboveSold' }
}

// ---- an RMA's steps, held with their reason (our words, from the record's facts) ------------------------------------------

const FINAL_RETURN: readonly ReturnStatus[] = ['CLOSED', 'REJECTED', 'CANCELLED']
const BEFORE_GOODS: readonly ReturnStatus[] = ['REQUESTED', 'AUTHORISED']

export function returnHeld(action: ReturnAction, rma: Pick<Rma, 'status' | 'lines' | 'replacementOrder' | 'actions'>): Words | null {
  const allowed = rma.actions.find((entry) => entry.action === action)?.allowed
  if (allowed) return null
  const final = FINAL_RETURN.includes(rma.status)
  const state = { key: `held.final.${rma.status}` }
  const received = rma.lines.filter((line) => line.receivedQuantity > 0)
  switch (action) {
    case 'editLines':
      return final ? state : BEFORE_GOODS.includes(rma.status) ? { key: 'held.notNow' } : { key: 'held.goodsArrived' }
    case 'receive':
      return final ? state : rma.status === 'REQUESTED' ? { key: 'held.authoriseFirst' } : rma.lines.every((line) => line.receivedQuantity >= line.quantity) ? { key: 'held.everyPiece' } : { key: 'held.notNow' }
    case 'inspect':
    case 'decide':
      if (final) return state
      if (received.length === 0) return { key: 'held.nothingArrived' }
      return action === 'decide' && received.every((line) => line.grade === null) ? { key: 'held.gradeFirst' } : { key: 'held.notNow' }
    case 'makeReplacement':
      if (rma.replacementOrder) return { key: 'held.replacementMade' }
      if (final && rma.status !== 'CLOSED') return state
      return received.some((line) => line.disposition === 'REPLACE') ? { key: 'held.notNow' } : { key: 'held.noReplace' }
    case 'issueReturnDdt':
      return received.length === 0 ? { key: 'held.nothingArrived' } : received.some((line) => line.disposition === 'RETURN_UNCHANGED' || line.goodsOutcome === 'BACK_TO_CUSTOMER') ? { key: 'held.notNow' } : { key: 'held.noBack' }
    case 'cancel':
      return final ? state : { key: rma.status === 'REQUESTED' ? 'held.rejectInstead' : 'held.closeInstead' }
    case 'close': {
      if (final) return state
      if (rma.status === 'REQUESTED') return { key: 'held.authoriseFirst' }
      const undecided = received.filter((line) => line.disposition === null).length
      return undecided > 0 ? { key: 'held.decideFirst', params: { count: undecided } } : { key: 'held.notNow' }
    }
  }
}

/** The record's step, held by the person's role first (which permission is missing), else by the record. */
export function returnStep(action: ReturnAction, rma: Rma, can: ReturnsCan, offline: boolean): Words | null {
  const right: Partial<Record<ReturnAction, ReturnsAbility[]>> = {
    editLines: ['manage'],
    receive: ['receive'],
    inspect: ['inspect'],
    decide: ['decide'],
    makeReplacement: ['decide', 'ordersManage'],
    issueReturnDdt: ['ddtIssue'],
    cancel: ['manage'],
    close: ['manage'],
  }
  const missing = (right[action] ?? []).find((ability) => !can[ability])
  if (missing) return { key: `held.right.${missing}` }
  if (offline) return { key: 'held.offline' }
  return returnHeld(action, rma)
}

/**
 * owr-buildc-ns8 (no-stops S8; research-BASE.md (a): "the office cannot authorise a return a customer asked for"): a return the customer
 * asked for (its claim link or its portal) opens REQUESTED, and every next step waits for "Authorise or reject the return first". Its
 * two doors — Authorise (the band's primary while REQUESTED) and Reject… (⋯) — are drawn only while REQUESTED; held by the right
 * (sales.returns.manage), then offline. The server decides again (portal-returns/office.ts: the version, the state, the scope).
 */
export const askedForByCustomer = (rma: Pick<Rma, 'status'>): boolean => rma.status === 'REQUESTED'
export function requestedStep(can: ReturnsCan, offline: boolean): Words | null {
  if (!can.manage) return { key: 'held.right.manage' }
  return offline ? { key: 'held.offline' } : null
}

// ---- a repair's steps, held with their reason ---------------------------------------------------------------------------

const RELEASED_WO = ['RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED']
const DONE_WO = ['COMPLETED', 'CLOSED']
const WORK_ORDER_STAGES: readonly RepairStage[] = ['AWAITING_GOODS', 'RECEIVED', 'ESTIMATED', 'APPROVED', 'IN_REPAIR']

export function repairHeld(action: RepairAction, repair: Pick<Repair, 'stage' | 'workOrder' | 'safety' | 'ddts' | 'actions'>): Words | null {
  const allowed = repair.actions.find((entry) => entry.action === action)?.allowed
  if (allowed) return null
  const stage = repair.stage
  const final = stage === 'SHIPPED' || stage === 'CANCELLED'
  const wo = repair.workOrder && repair.workOrder.status !== 'CANCELLED' ? repair.workOrder : null
  const stageWords = { key: 'held.repairStage', params: { stage: `stage.${stage}` } }
  if (action === 'takeBack') return { key: 'held.onlySent' }
  if (final && action !== 'receive') return { key: `held.repairFinal.${stage}` }
  switch (action) {
    case 'edit':
      return { key: 'held.notNow' }
    case 'receive':
      return stage === 'CANCELLED' ? { key: 'held.repairFinal.CANCELLED' } : { key: 'held.garmentHere' }
    case 'estimate':
    case 'approve':
      return stageWords
    case 'makeWorkOrder':
      if (wo) return { key: 'held.oneWorkOrder', params: { number: wo.number } }
      return WORK_ORDER_STAGES.includes(stage) ? { key: 'held.notNow' } : stage === 'REPAIRED' ? { key: 'held.reopenFirst' } : stageWords
    case 'startRepair':
      if (stage === 'REPAIRED') return { key: 'held.reopenInstead' }
      if (!wo) return { key: 'held.makeWorkOrderFirst' }
      if (wo.status === 'DRAFT') return { key: 'held.releaseWorkOrder', params: { number: wo.number } }
      if (wo.status === 'ON_HOLD') return { key: 'held.workOrderOnHold', params: { number: wo.number } }
      return RELEASED_WO.includes(wo.status) ? stageWords : { key: 'held.notNow' }
    case 'finishRepair':
      if (stage !== 'IN_REPAIR') return stageWords
      if (!wo) return { key: 'held.makeWorkOrderFirst' }
      return DONE_WO.includes(wo.status) ? { key: 'held.notNow' } : { key: 'held.completeWorkOrder', params: { number: wo.number } }
    case 'reopenRepair':
      return { key: 'held.onlyRepaired' }
    case 'safetyCheck':
      return !repair.safety.required ? { key: 'held.noCheckNeeded' } : { key: 'held.checkAfterRepair' }
    case 'ship':
      if (stage === 'AWAITING_GOODS') return { key: 'held.shipNotArrived' }
      if (stage === 'APPROVED' || stage === 'IN_REPAIR') return { key: 'held.shipFinishFirst' }
      if (stage === 'REPAIRED') return { key: repair.safety.state === 'FAILED' ? 'held.shipFailed' : 'held.shipNotChecked' }
      if (wo && !DONE_WO.includes(wo.status)) return { key: 'held.cancelWorkOrderFirst', params: { number: wo.number } }
      return { key: 'held.notNow' }
    case 'cancel':
      if (stage === 'REPAIRED') return { key: 'held.cancelRepaired' }
      if (stage === 'RECEIVED' || stage === 'ESTIMATED') return { key: 'held.sendBackInstead' }
      if (wo) return DONE_WO.includes(wo.status) ? { key: 'held.workOrderDone', params: { number: wo.number } } : { key: 'held.cancelWorkOrderFirst', params: { number: wo.number } }
      if (repair.ddts.some((ddt) => ddt.live)) return { key: 'held.liveDdt' }
      return { key: 'held.notNow' }
    // B-W2b-GF5 (G513): only a repaired protective garment whose check after the repair failed is scrapped.
    case 'scrap':
      if (stage !== 'REPAIRED') return { key: 'held.scrapOnlyFailed' }
      if (!repair.safety.required) return { key: 'held.noCheckNeeded' }
      if (repair.safety.state === 'PASSED') return { key: 'held.scrapPassed' }
      if (repair.safety.state !== 'FAILED') return { key: 'held.scrapNotChecked' }
      if (repair.ddts.some((ddt) => ddt.live)) return { key: 'held.liveDdt' }
      return { key: 'held.notNow' }
  }
}

/** B-W2b-GF5 (G513): the repair ended in a scrap (cancelled after the repair, its last check failed). */
export const isScrapped = (repair: Pick<Repair, 'stage' | 'repairedAt' | 'safety'>): boolean => repair.stage === 'CANCELLED' && repair.repairedAt !== null && repair.safety.state === 'FAILED'

export function repairStep(action: RepairAction, repair: Repair, can: ReturnsCan, offline: boolean): Words | null {
  const right: Partial<Record<RepairAction, ReturnsAbility[]>> = {
    edit: ['repairsManage'],
    receive: ['repairsReceive'],
    estimate: ['repairsManage'],
    approve: ['repairsManage'],
    makeWorkOrder: ['workOrdersManage'],
    startRepair: ['repairsManage'],
    finishRepair: ['repairsManage'],
    reopenRepair: ['repairsManage'],
    safetyCheck: ['repairsCheck'],
    ship: ['repairsShip'],
    takeBack: ['repairsShip'],
    cancel: ['repairsManage'],
    scrap: ['repairsManage'],
  }
  const missing = (right[action] ?? []).find((ability) => !can[ability])
  if (missing) return { key: `held.right.${missing}` }
  if (offline) return { key: 'held.offline' }
  return repairHeld(action, repair)
}

/**
 * The return's next step, the one main button of its page: first everything with the goods that are here (decide, replace, repair, the note for what
 * goes back as it came), then the goods still expected, which may never come, and only then the end of it.
 */
export type ReturnStep = 'inspect' | 'makeReplacement' | 'receive' | 'makeRepair' | 'returnNote' | 'close'
export function nextReturnAct(rma: Pick<Rma, 'actions' | 'lines' | 'closeWarnings' | 'stillRuns'>, can?: ReturnsCan): ReturnStep | null {
  const may = (action: ReturnAction): boolean => rma.actions.some((entry) => entry.action === action && entry.allowed)
  const leaves = (code: Rma['closeWarnings'][number]['code']): boolean => rma.closeWarnings.some((entry) => entry.code === code)
  const here = rma.lines.filter((line) => line.receivedQuantity > 0)
  // Each act that waits, and the right that does it.
  const waits: readonly (readonly [boolean, ReturnStep, ReturnsAbility])[] = [
    [here.some((line) => line.grade === null), 'inspect', 'inspect'],
    [here.some((line) => line.grade !== null && line.disposition === null), 'inspect', 'decide'],
    [may('makeReplacement'), 'makeReplacement', 'decide'],
    [leaves('REPAIR_WITHOUT_ORDER'), 'makeRepair', 'repairsManage'],
    [leaves('BACK_WITHOUT_DDT'), 'returnNote', 'ddtIssue'],
    [may('receive'), 'receive', 'receive'],
  ]
  const acts = waits.filter(([waiting]) => waiting)
  // The first act that is the reader's own; where none is, the first of all, held with its reason.
  const act = acts.find(([, , right]) => !can || can[right]) ?? acts[0]
  if (act) return act[1]
  // "Close…" only when no act waits, for nobody: it would take the others' acts off their Today. A repair, a credit note or a replacement still
  // runs: nothing to press here now (it is in the menu).
  return may('close') && rma.stillRuns.length === 0 ? 'close' : null
}
/** The steps that are done on a tab, not in a window: there the main button would lead to where one is. */
export const RETURN_STEP_TAB: Readonly<Partial<Record<ReturnStep, string>>> = { inspect: 'inspection', makeRepair: 'inspection', returnNote: 'shipments' }

/** The button of each turn (factory-domain sales/repairs/turn, which the rows of Today ask too). */
const TURN_ACT: Readonly<Record<RepairTurn, RepairAction>> = { RECEIVE: 'receive', ESTIMATE: 'estimate', DECLINED: 'ship', MAKE_ORDER: 'makeWorkOrder', RELEASE: 'startRepair', START: 'startRepair', COMPLETE: 'finishRepair', FINISH: 'finishRepair', CHECK: 'safetyCheck', FAILED: 'reopenRepair', SEND: 'ship' }
/** Nobody of ours acts now: the button says what the page waits for, and why it is held. */
const WAITING_ACT: Partial<Record<RepairStage, RepairAction>> = { AWAITING_GOODS: 'receive', RECEIVED: 'approve', ESTIMATED: 'approve', APPROVED: 'startRepair', IN_REPAIR: 'finishRepair' }

const turnOf = (repair: TurnRepair, estimate: EstimateStatus | null): RepairTurn | null =>
  repairTurnOf({
    stage: repair.stage,
    workOrder: repair.workOrder !== null && repair.workOrder.status !== 'CANCELLED' ? { status: repair.workOrder.status, finished: repair.workFinished } : null,
    safety: repair.safety.required ? repair.safety.state : 'NOT_REQUIRED',
    agreed: !!repair.source.returnLine || !!repair.fitting,
    estimate,
    rework: repair.reworkWaits,
  })
type TurnRepair = Pick<Repair, 'stage' | 'workOrder' | 'safety' | 'source' | 'fitting' | 'reworkWaits' | 'workFinished'>

/**
 * The repair's next step, the one main button of its page; `estimate`: how its newest estimate stands, null: none (or not read). Null: nothing is
 * left to do.
 */
export function nextRepairAct(repair: TurnRepair, estimate: EstimateStatus | null = null): RepairAction | null {
  const turn = turnOf(repair, estimate)
  return turn ? TURN_ACT[turn] : (WAITING_ACT[repair.stage] ?? null)
}

/** The next act takes a right the reader has not, and nobody is called to it yet: the button asks who has it (their Today gets a task). */
export function askInstead(repair: TurnRepair, estimate: EstimateStatus | null, can: Pick<ReturnsCan, 'repairsManage' | 'repairsShip' | 'price'>): 'REPAIR_PRICE' | 'REPAIR_SEND' | null {
  if (!can.repairsManage) return null
  const turn = turnOf(repair, estimate)
  return turn === 'ESTIMATE' && !can.price ? 'REPAIR_PRICE' : turn === 'DECLINED' && !can.repairsShip ? 'REPAIR_SEND' : null
}

/** The work order the repair waits for: its own page releases it, and completes it once the floor is done. */
export function orderAct(repair: TurnRepair, estimate: EstimateStatus | null): { readonly id: string; readonly act: 'releaseOrder' | 'completeOrder' } | null {
  const turn = turnOf(repair, estimate)
  return repair.workOrder && (turn === 'RELEASE' || turn === 'COMPLETE') ? { id: repair.workOrder.id, act: turn === 'RELEASE' ? 'releaseOrder' : 'completeOrder' } : null
}

/** The hand move each work action makes, and the note it needs (a key) or null. */
export const MOVE_OF: Readonly<Record<'estimate' | 'approve' | 'startRepair' | 'finishRepair' | 'reopenRepair', HandMove>> = {
  estimate: 'ESTIMATED',
  approve: 'APPROVED',
  startRepair: 'IN_REPAIR',
  finishRepair: 'REPAIRED',
  reopenRepair: 'IN_REPAIR',
}

export function noteKeyOf(from: RepairStage, to: HandMove | 'SHIPPED'): string | null {
  if (to === 'ESTIMATED') return 'move.note.ESTIMATED'
  if (to === 'APPROVED') return 'move.note.APPROVED'
  if (from === 'REPAIRED' && to === 'IN_REPAIR') return 'move.note.REOPEN'
  if (to === 'SHIPPED' && (from === 'RECEIVED' || from === 'ESTIMATED')) return 'move.note.UNREPAIRED'
  return null
}

// ---- deciding (Inspection & decision) --------------------------------------------------------------------------------------

export interface DecisionDraft {
  readonly disposition: ReturnDisposition | ''
  readonly outcome: GoodsOutcome | ''
  /** Typed credit (price grain), empty = the default for the disposition. */
  readonly credit: string
  /** B-W2b-352: SIZE_EXCHANGE: the size the customer gets instead (one of the style's other sizes, from the outcomes). */
  readonly exchangeSize?: string
  /** "It is ours": what stands on the garment's label. */
  readonly garment?: string
  /** "It is ours", when only a code stands there: does the stock count it already? Undefined: not said. */
  readonly counted?: boolean
  /** Why goods with a named fault go back into stock all the same. */
  readonly why?: string
  /** The place picked for the goods, for each outcome that puts them into stock. */
  readonly places?: Partial<Record<GoodsOutcome, string>>
}

export const EMPTY_DECISION: DecisionDraft = Object.freeze({ disposition: '', outcome: '', credit: '' })

/**
 * The dispositions an office person picks from. B-W2b-352: SIZE_EXCHANGE (B-W2b-346), the same garment in another size on the
 * replacement order. B-W2b-368: REMAKE's outcomes are scrapped or quarantined (factory-domain OUTCOMES_BY_DISPOSITION); a line that
 * is no made-to-measure unit says so beside it (./outcome-remake), and the preview offers it only for a unit's line.
 */
export const PICKABLE_DISPOSITIONS: readonly ReturnDisposition[] = ['REPAIR', 'REPLACE', 'SIZE_EXCHANGE', 'CREDIT_ONLY', 'RETURN_UNCHANGED', 'SCRAP',
  // B-W2b-360 (SAL-353): REMAKE of a made-to-measure unit (the API refuses it in words for any other line; its goods scrapped).
  'REMAKE']

/** What this row can be decided to: "It is ours" is for a garment nobody sold them, a row in their own words. */
export const pickableFor = (line: Pick<ReturnLine, 'kind'>): readonly ReturnDisposition[] => (line.kind === 'FREE' ? ['OURS', ...PICKABLE_DISPOSITIONS] : PICKABLE_DISPOSITIONS)

/** Where the goods may go for a disposition, the usual one first. */
export const outcomesFor = (disposition: ReturnDisposition | ''): readonly GoodsOutcome[] => (disposition ? OUTCOMES_BY_DISPOSITION[disposition] : [])

/** The outcome a draft sends: the typed one when it fits, else the line's suggested one when it fits, else the first. */
export function outcomeOf(draft: DecisionDraft, line: Pick<ReturnLine, 'suggestedOutcome' | 'kind'>): GoodsOutcome | null {
  const every = outcomesFor(draft.disposition)
  // A free row names no style, colour and size: nothing of it goes into any place of the stock (the server's rule).
  const some = line.kind === 'FREE' && draft.disposition !== 'OURS' ? every.filter((outcome) => !STOCK_OUTCOMES.includes(outcome)) : every
  const options = some.length > 0 ? some : every
  if (options.length === 0) return null
  if (draft.outcome && options.includes(draft.outcome)) return draft.outcome
  if (line.suggestedOutcome && options.includes(line.suggestedOutcome)) return line.suggestedOutcome
  return options[0]!
}

/** The lines a decision sends (the drafts that name a disposition); a credit only with the price grain. */
export function decisionLinesOf(drafts: Readonly<Record<string, DecisionDraft>>, lines: readonly ReturnLine[], price: boolean): DecisionLine[] {
  const out: DecisionLine[] = []
  for (const line of lines) {
    const draft = drafts[line.id]
    if (!draft || !draft.disposition) continue
    const credit = price && draft.credit.trim() !== '' ? minorOf(draft.credit) : null
    const exchangeSize = draft.disposition === 'SIZE_EXCHANGE' && draft.exchangeSize ? { exchangeSize: draft.exchangeSize } : {}
    out.push({ lineId: line.id, disposition: draft.disposition, goodsOutcome: outcomeOf(draft, line), ...(credit !== null ? { creditAmount: credit } : {}), ...exchangeSize, ...(draft.disposition === 'OURS' ? { garment: draft.garment?.trim() || null, ...(draft.counted !== undefined ? { counted: draft.counted } : {}) } : {}), ...(asksWhy(draft, line) || (draft.why?.trim() && outcomeOf(draft, line) === 'RESTOCK') ? { outcomeReason: draft.why?.trim() || null } : {}), ...placeOf(draft, line) })
  }
  return out
}

/** The place picked for the outcome that is sent (one picked for another outcome stays with that one). */
function placeOf(draft: DecisionDraft, line: Pick<ReturnLine, 'suggestedOutcome' | 'kind'>): Pick<DecisionLine, 'toLocationId'> {
  const outcome = outcomeOf(draft, line)
  const id = outcome ? draft.places?.[outcome] : undefined
  return id ? { toLocationId: id } : {}
}

/** A protective garment on its way to the market (the stock, second quality, or back to the customer): what was found is said first. */
export function needsCause(draft: DecisionDraft, line: Pick<ReturnLine, 'suggestedOutcome' | 'kind' | 'ppe' | 'cause' | 'safety'>): boolean {
  const outcome = outcomeOf(draft, line)
  return !line.safety && outcome !== null && asksCause(line, outcome)
}

/** Back into stock although a fault was named: the decision asks why. */
export const asksWhy = (draft: DecisionDraft, line: Pick<ReturnLine, 'suggestedOutcome' | 'kind' | 'restockAsksWhy'>): boolean => line.restockAsksWhy === true && outcomeOf(draft, line) === 'RESTOCK'

type OursLine = Pick<DecisionPreview['lines'][number], 'seq' | 'garment' | 'ours'>

/** Why a garment is not ours, with the order, the shipment or the return when this reader may see it. */
export function oursProblem(refusal: OursRefusal, line: OursLine): Words {
  const facts = line.ours
  const named = refusal === 'SOLD_TO_THEM' || refusal === 'SOLD_TO_OTHER' ? facts?.order : refusal === 'PACKED' ? facts?.shipment : refusal === 'TAKEN' ? facts?.returnNumber : null
  return { key: `decide.ours.${refusal}${named ? '_NAMED' : ''}`, params: { seq: line.seq, garment: line.garment?.number ?? line.garment?.code ?? '', named: named ?? '', shelves: facts?.onShelves ?? 0 } }
}

/** What the preview refuses, in words that say what to do. */
export function previewProblemsOf(preview: Pick<DecisionPreview, 'lines'> | null, lines: readonly Pick<ReturnLine, 'id' | 'kind'>[]): Words[] {
  return (preview?.lines ?? []).flatMap((line) =>
    line.problems.map((problem): Words => {
      const params = { seq: line.seq }
      if (problem.path.endsWith('/cause')) return { key: 'decide.problem.cause', params }
      if (problem.path.endsWith('/toLocationId')) return { key: line.places?.length === 0 ? 'decide.problem.noPlace' : 'decide.problem.place', params }
      const row = lines.find((entry) => entry.id === line.lineId)
      const ours = /\/(?:garment|disposition)\/([A-Z_]+)$/.exec(problem.path)?.[1]
      if (ours) return oursProblem(ours as OursRefusal, line)
      if (problem.path.endsWith('/outcomeReason')) return { key: 'decide.problem.why', params }
      if (row?.kind === 'FREE' && /\/(goodsOutcome|creditAmount)$/.test(problem.path)) return { key: 'decide.problem.which', params }
      return { key: 'decide.problem.line', params }
    }),
  )
}

// ── F-CP-160 (customer page lane, the money wall; Owner answer A, the API's B-CP-026) ──
/**
 * Deciding a return line's credit is a price holder's: the credit is the line's value (less any fee), an amount a reader without the
 * price grain cannot see. That reader sends no amount, so only a credit-only line credits anything (the API's default credit is the
 * line's value for CREDIT_ONLY, nothing for the others): it holds "Decide" in the API's words. A repair, a replacement, a size
 * exchange, a scrap or a return unchanged are decided as before.
 */
export const creditsBlind = (draft: Pick<DecisionDraft, 'disposition'>, price: boolean): boolean => !price && draft.disposition === 'CREDIT_ONLY'
// ── end F-CP-160 ──

/** What is wrong with the drafts before the preview (keys per line). */
export function decisionDraftProblems(drafts: Readonly<Record<string, DecisionDraft>>, lines: readonly ReturnLine[], price: boolean): Words[] {
  const out: Words[] = []
  for (const line of lines) {
    const draft = drafts[line.id]
    if (!draft || !draft.disposition) continue
    if (draft.disposition === 'SIZE_EXCHANGE' && !draft.exchangeSize) out.push({ key: 'depth:exchange.pickSize', params: { seq: line.seq } })
    if (draft.disposition === 'OURS' && !draft.garment?.trim()) out.push({ key: 'decide.problem.label', params: { seq: line.seq } })
    if (needsCause(draft, line)) out.push({ key: 'decide.problem.cause', params: { seq: line.seq } })
    if (asksWhy(draft, line) && !draft.why?.trim()) out.push({ key: 'decide.problem.why', params: { seq: line.seq } })
    // F-CP-160: a credit is an amount this reader cannot see (B-CP-026): a credit-only line is decided by a price holder.
    if (creditsBlind(draft, price)) out.push({ key: BLIND_PRICE_KEY })
    if (price && draft.credit.trim() !== '') {
      const credit = minorOf(draft.credit)
      if (credit === null) out.push({ key: 'decide.problem.creditNumber', params: { seq: line.seq } })
      else if (typeof line.receivedValue === 'number' && credit > line.receivedValue) out.push({ key: 'decide.problem.creditOver', params: { seq: line.seq } })
    }
  }
  return out
}

/** The line's decision effect in words (money, stock and work in one line), our words from its facts. */
export function effectOf(decision: { disposition: ReturnDisposition; goodsOutcome: GoodsOutcome | null; creditAmount: number | null | undefined; place?: string | null; ours?: OursLine['ours'] | undefined }): Words[] {
  const credit = (decision.creditAmount ?? 0) > 0
  const parts: Words[] = [{ key: credit ? 'effect.credit' : 'effect.noCredit' }]
  if (decision.ours?.way && decision.place) parts.push({ key: `effect.ours.${decision.ours.way}`, params: { place: decision.place, from: decision.ours.from ?? '' } })
  else if (decision.goodsOutcome) parts.push(decision.place && STOCK_OUTCOMES.includes(decision.goodsOutcome) ? { key: `effect.goodsAt.${decision.goodsOutcome}`, params: { place: decision.place } } : { key: `effect.goods.${decision.goodsOutcome}` })
  const follow = followUpOf(decision.disposition, decision.creditAmount ?? 0)
  parts.push({ key: follow ? `effect.follow.${follow}` : 'effect.noWork' })
  if (decision.disposition !== 'CREDIT_ONLY' && follow !== 'CREDIT_NOTE' && credit) parts.push({ key: 'effect.follow.CREDIT_NOTE' })
  return parts
}

/** Why an outcome may not be picked for a line (the decision preview's held sentence, read in our words). */
export function outcomeHeldKey(outcome: GoodsOutcome, line: Pick<ReturnLine, 'safety' | 'ppe' | 'grade' | 'kind'>, held: string | null): string | null {
  if (held === null) return null
  if (line.kind === 'FREE' && STOCK_OUTCOMES.includes(outcome)) return 'decide.held.which'
  if (line.safety) return 'decide.held.safety'
  if (outcome === 'RESTOCK') return line.ppe ? 'decide.held.ppeRestock' : 'decide.held.restock'
  if (outcome === 'SECOND_QUALITY' || outcome === 'QUARANTINE') return 'decide.held.place'
  return 'decide.held.other'
}

// ---- Add lines on an open RMA (B-W2b-16; design rma.lines "Add lines by picking from the customer's invoiced lines") ------

/** What is typed for one line that may come back (Add lines; s4: New return has its own window, lib/returns-grid/new). */
export interface NewReturnLineDraft {
  readonly quantity: string
  readonly reasonCode: string
  readonly note: string
}

/** A returnable line's key: its invoice line, else its order line and size. */
export const returnableKey = (line: Pick<ReturnableLine, 'invoiceLineId' | 'salesOrderLineId' | 'size'>): string => line.invoiceLineId ?? `${line.salesOrderLineId ?? ''}|${line.size ?? ''}`

const pieces = (text: string): number | null => (/^\d{1,6}$/.test(text.trim()) ? Number(text.trim()) : null)

/** The lines already on the return, by the key of what may come back: their seq. */
export function takenOf(rma: Pick<Rma, 'lines'>): Record<string, number> {
  return Object.fromEntries(rma.lines.map((line) => [returnableKey(line), line.seq]))
}

/** The lines typed. One of an item the return has already is one more line of it (its own reason and words), within what is left. */
function picked(lines: Readonly<Record<string, NewReturnLineDraft>>, returnable: readonly ReturnableLine[]): { line: ReturnableLine; draft: NewReturnLineDraft; quantity: number | null }[] {
  return returnable.flatMap((line) => {
    const key = returnableKey(line)
    const draft = lines[key]
    return draft && draft.quantity.trim() !== '' && draft.quantity.trim() !== '0' ? [{ line, draft, quantity: pieces(draft.quantity) }] : []
  })
}

/** What stops Add lines before the API is asked (keys; the cell's own refusal names the numbers). */
export function addLinesProblems(lines: Readonly<Record<string, NewReturnLineDraft>>, returnable: readonly ReturnableLine[] | null): Words[] {
  const chosen = picked(lines, returnable ?? [])
  if (chosen.length === 0) return [{ key: 'newReturn.problem.lines' }]
  const out: Words[] = []
  for (const entry of chosen) {
    if (entry.quantity === null || entry.quantity < 1) out.push({ key: 'newReturn.problem.quantity', params: { line: entry.line.description } })
    else if (entry.quantity > entry.line.left) out.push({ key: 'refusal.aboveSoldMax', params: { max: entry.line.left, sold: entry.line.sold } })
    if (!entry.draft.reasonCode) out.push({ key: 'newReturn.problem.reason', params: { line: entry.line.description } })
  }
  return out
}

/** The lines Add lines sends (POST /sales/returns/:id/lines). */
export function addLinesBody(lines: Readonly<Record<string, NewReturnLineDraft>>, returnable: readonly ReturnableLine[]): NewReturnBody['lines'] {
  return picked(lines, returnable).map((entry) => ({
    ...(entry.line.invoiceLineId ? { invoiceLineId: entry.line.invoiceLineId } : { salesOrderLineId: entry.line.salesOrderLineId, size: entry.line.size }),
    quantity: entry.quantity ?? 0,
    reasonCode: entry.draft.reasonCode,
    reasonNote: entry.draft.note.trim() === '' ? null : entry.draft.note.trim(),
    batchNumber: entry.line.batchNumbers.length === 1 ? entry.line.batchNumbers[0]! : null,
  }))
}

/** Delivered outside the return window: a warning only (the policy check itself is SAL-338, W2b). */
export function outsideWindow(line: Pick<ReturnableLine, 'deliveredOn'>, windowDays: number | null, today: string): number | null {
  if (!line.deliveredOn || windowDays === null) return null
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${line.deliveredOn}T00:00:00Z`)) / 86_400_000)
  return days > windowDays ? days : null
}

// ---- New repair (design pop:returns.newRepair) -------------------------------------------------------------------------------

export interface NewRepairDraft {
  readonly returnLineId: string
  readonly serial: string
  readonly partyId: string
  readonly kind: RepairKind
  readonly problem: string
  /** The garment came with the customer: the repair starts received. */
  readonly received: boolean
  readonly inboundDdtNumber: string
  readonly inboundDdtDate: string
  readonly internalNote: string
}

export const BLANK_REPAIR: NewRepairDraft = Object.freeze({ returnLineId: '', serial: '', partyId: '', kind: 'REPAIR', problem: '', received: false, inboundDdtNumber: '', inboundDdtDate: '', internalNote: '' })

/** What was typed where the window says that the customer reads it. */
const forCustomer = (problem: string): Pick<NewRepairBody, 'problem' | 'customerReads'> => (problem.trim() ? { problem: problem.trim(), customerReads: ['problem'] } : {})

export function newRepairBody(draft: NewRepairDraft, companyId: string): NewRepairBody {
  const text = (value: string) => (value.trim() === '' ? null : value.trim())
  if (draft.returnLineId) return { returnLineId: draft.returnLineId, kind: draft.kind, ...forCustomer(draft.problem), internalNote: text(draft.internalNote) }
  return {
    companyId,
    ...(draft.partyId ? { partyId: draft.partyId } : {}),
    kind: draft.kind,
    serial: text(draft.serial),
    ...forCustomer(draft.problem),
    internalNote: text(draft.internalNote),
    ...(draft.received ? { received: { inboundDdtNumber: text(draft.inboundDdtNumber), inboundDdtDate: draft.inboundDdtDate || null } } : {}),
  }
}

export function newRepairProblems(draft: NewRepairDraft): Words[] {
  if (draft.returnLineId) return []
  const out: Words[] = []
  if (!draft.partyId) out.push({ key: 'newRepair.problem.customer' })
  if (!draft.problem.trim()) out.push({ key: 'newRepair.problem.problem' })
  return out
}

// ---- receiving (an RMA's goods at the counter; a repair's garment) ---------------------------------------------------------

export interface ReceiptDraft {
  readonly parcels: string
  readonly condition: ParcelCondition
  readonly carrierName: string
  readonly trackingNumber: string
  readonly ddtNumber: string
  readonly ddtDate: string
  readonly note: string
  /** Pieces per line (default what each still expects). */
  readonly lines: Readonly<Record<string, string>>
}

export function receiptDraftOf(rma: Pick<Rma, 'lines'>): ReceiptDraft {
  return {
    parcels: '1',
    condition: 'INTACT',
    carrierName: '',
    trackingNumber: '',
    ddtNumber: '',
    ddtDate: '',
    note: '',
    lines: Object.fromEntries(rma.lines.filter((line) => line.grade === null && line.receivedQuantity < line.quantity).map((line) => [line.id, String(line.quantity - line.receivedQuantity)])),
  }
}

export function receiptProblems(draft: ReceiptDraft, rma: Pick<Rma, 'lines'>): Words[] {
  const out: Words[] = []
  const parcels = pieces(draft.parcels)
  if (parcels === null || parcels < 1) out.push({ key: 'receive.problem.parcels' })
  const chosen = Object.entries(draft.lines).filter(([, value]) => value.trim() !== '' && value.trim() !== '0')
  if (chosen.length === 0) out.push({ key: 'receive.problem.lines' })
  for (const [lineId, value] of chosen) {
    const line = rma.lines.find((entry) => entry.id === lineId)
    const count = pieces(value)
    if (!line || count === null) out.push({ key: 'receive.problem.quantity' })
    else if (count > line.quantity - line.receivedQuantity) out.push({ key: 'receive.problem.more', params: { seq: line.seq, max: line.quantity - line.receivedQuantity } })
  }
  return out
}

export function receiptBody(draft: ReceiptDraft): ReceiptBody {
  const text = (value: string) => (value.trim() === '' ? null : value.trim())
  return {
    parcels: pieces(draft.parcels) ?? 1,
    parcelCondition: draft.condition,
    carrierName: text(draft.carrierName),
    trackingNumber: text(draft.trackingNumber),
    customerDdtNumber: text(draft.ddtNumber),
    customerDdtDate: draft.ddtDate || null,
    note: text(draft.note),
    lines: Object.entries(draft.lines)
      .map(([lineId, value]) => ({ lineId, quantity: pieces(value) ?? 0 }))
      .filter((line) => line.quantity > 0),
  }
}

// ---- the safety check (GateChecklist + SignBlock) ---------------------------------------------------------------------------

export interface ChecklistDraft {
  readonly seams: PointResult | ''
  readonly abrasionZones: PointResult | ''
  readonly closures: PointResult | ''
  readonly protectors: PointResult | ''
  readonly replaced: boolean
  readonly lot: string
  readonly level: '' | '1' | '2'
  readonly certificateCovers: boolean | null
  readonly note: string
}

export const BLANK_CHECKLIST: ChecklistDraft = Object.freeze({ seams: '', abrasionZones: '', closures: '', protectors: '', replaced: false, lot: '', level: '', certificateCovers: null, note: '' })

export const CHECK_POINTS = ['seams', 'abrasionZones', 'closures', 'protectors'] as const
export type CheckPoint = (typeof CHECK_POINTS)[number]

/** What the check still needs before it may be signed (keys): every point answered, a replaced protector's lot and level. */
export function checklistProblems(draft: ChecklistDraft): Words[] {
  const out: Words[] = []
  for (const point of CHECK_POINTS) if (!draft[point]) out.push({ key: 'safety.problem.point', params: { point: `safety.point.${point}` } })
  if (draft.seams === 'NOT_APPLICABLE') out.push({ key: 'safety.problem.seams' })
  if (draft.replaced && !draft.lot.trim()) out.push({ key: 'safety.problem.lot' })
  if (draft.replaced && !draft.level) out.push({ key: 'safety.problem.level' })
  if (draft.certificateCovers === null) out.push({ key: 'safety.problem.certificate' })
  return out
}

/** The result the signed check will have: PASS only with no point failed and the certificate still covering. */
export function checklistResult(draft: ChecklistDraft): 'PASS' | 'FAIL' {
  return CHECK_POINTS.some((point) => draft[point] === 'FAIL') || draft.certificateCovers === false ? 'FAIL' : 'PASS'
}

export function checklistBody(draft: ChecklistDraft): ChecklistBody {
  return {
    seams: (draft.seams || 'PASS') as PointResult,
    abrasionZones: (draft.abrasionZones || 'NOT_APPLICABLE') as PointResult,
    closures: (draft.closures || 'NOT_APPLICABLE') as PointResult,
    protectors: { result: (draft.protectors || 'NOT_APPLICABLE') as PointResult, replaced: draft.replaced, lot: draft.replaced ? draft.lot.trim() : null, level: draft.replaced ? draft.level || null : null },
    certificateCovers: draft.certificateCovers === true,
    note: draft.note.trim() || null,
  }
}

// ---- a DDT of a source (the repair's way back, unchanged goods back to the customer) ---------------------------------------

export interface DdtDraft {
  readonly transportBy: DdtTransportBy
  readonly carrier: string
  readonly packages: string
  readonly weight: string
  readonly appearance: string
  readonly freight: DdtFreight | ''
  readonly remarks: string
}

export const BLANK_DDT: DdtDraft = Object.freeze({ transportBy: 'CARRIER', carrier: '', packages: '1', weight: '', appearance: '', freight: '', remarks: '' })

export function ddtProblems(draft: DdtDraft): Words[] {
  const out: Words[] = []
  if (draft.transportBy === 'CARRIER' && !draft.carrier.trim()) out.push({ key: 'ddt.problem.carrier' })
  const packages = pieces(draft.packages)
  if (packages === null || packages < 1) out.push({ key: 'ddt.problem.packages' })
  if (!/^\d+([.,]\d{1,3})?$/.test(draft.weight.trim()) || Number(draft.weight.trim().replace(',', '.')) <= 0) out.push({ key: 'ddt.problem.weight' })
  return out
}

/** The DDT preview's problems by place, in our words (deduplicated). */
export function ddtPreviewWords(problems: readonly Issue[]): Words[] {
  const keys = new Set<string>()
  for (const entry of problems) {
    const path = entry.path
    keys.add(
      /carrier/.test(path)
        ? 'ddt.problem.carrier'
        : /packages/.test(path)
          ? 'ddt.problem.packages'
          : /grossWeight|netWeight/.test(path)
            ? 'ddt.problem.weight'
            : /transportBy/.test(path)
              ? 'ddt.problem.transportBy'
              : /numbering|series/.test(path)
                ? 'ddt.problem.numbering'
                : /^company/.test(path)
                  ? 'ddt.problem.company'
                  : /destination|address|party/.test(path)
                    ? 'ddt.problem.address'
                    : /lineIds|goods|lines/.test(path)
                      ? 'ddt.problem.goods'
                      : /version|state|status/.test(path)
                        ? 'ddt.problem.state'
                        : 'ddt.problem.other',
    )
  }
  return [...keys].map((key) => ({ key }))
}

export function ddtBody(draft: DdtDraft, reason: DdtBody['reason']): DdtBody {
  return {
    ...(reason ? { reason } : {}),
    transportBy: draft.transportBy,
    carrier: draft.transportBy === 'CARRIER' ? { name: draft.carrier.trim() } : null,
    packages: pieces(draft.packages) ?? 1,
    grossWeightKg: draft.weight.trim().replace(',', '.'),
    appearance: draft.appearance.trim() || null,
    freight: draft.freight || null,
    remarks: draft.remarks.trim() || null,
  }
}

// ---- close (design pop:returns.close) --------------------------------------------------------------------------------------

/**
 * The finish reasons (SAL-360; B-W2b-346's `POST …/finish`, the DB's six): which fit is the outcomes' answer (B-W2b-352
 * reads it with the close dialog); the note is kept as the close's words.
 */
export { FINISH_REASONS, type FinishReason } from '@nexus/factory-domain/sales/returns-outcomes/rules'

// ---- the RMA's milestones (the design's MilestoneTracker; SAL-362) --------------------------------------------------------

export function trackingWords(step: Rma['tracking'][number], rma: Pick<Rma, 'goodsDueBy' | 'status' | 'lines'>): Words | null {
  if (step.step === 'AUTHORISED' && step.state === 'DONE' && rma.goodsDueBy) return { key: 'track.sub.sendBy', params: { date: rma.goodsDueBy } }
  if (step.step === 'INSPECTED' && step.state === 'CURRENT') {
    const received = rma.lines.filter((line) => line.receivedQuantity > 0)
    return { key: 'track.sub.decided', params: { decided: received.filter((line) => line.disposition !== null).length, count: received.length } }
  }
  if (step.step === 'OUTCOME' && step.state === 'SKIPPED') return { key: `track.sub.${rma.status === 'REJECTED' ? 'rejected' : 'cancelled'}` }
  return null
}

/** The line counts the tabs show (null: not known). */
export function rmaCounts(rma: Rma): { lines: number; toDecide: number; shipments: number } {
  return {
    lines: rma.lines.length,
    toDecide: rma.lines.filter((line) => line.receivedQuantity > 0 && line.disposition === null).length,
    shipments: rma.receipts.length + rma.ddts.live.length + (rma.replacementOrder ? 1 : 0),
  }
}

/** A line's garment in a few words: style · colour · size. */
export const garmentOf = (line: Pick<ReturnLine, 'style' | 'colourway' | 'size'>): string => [line.style?.code, line.colourway?.name, sized(line.size)].filter(Boolean).join(' · ')

/** Live events that concern the list (any return or repair). */
export const LIVE_TYPES = ['return.', 'repair.'] as const

/** A record's live event (its own id in the payload). */
export const liveConcerns = (change: { type: string; fields: Readonly<Record<string, unknown>> }, kind: 'return' | 'repair', id: string): boolean =>
  change.type.startsWith(`${kind}.`) && (change.fields[kind === 'return' ? 'returnId' : 'repairId'] === id || change.fields.id === id)

/** Today in the factory's zone (Europe/Rome), YYYY-MM-DD. */
export function romeToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: SERVER_DAY_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** The repair's words stand on the office's page only: the customer reads other ones, or none. (What they asked for themselves they read as they sent it.) */
export const onlyOffice = (repair: Pick<Repair, 'problem' | 'customerReads'>): boolean => !!repair.customerReads && !repair.customerReads.asSent && repair.customerReads.problem !== repair.problem

export interface IntakeDraft {
  readonly kind: RepairKind
  readonly problem: string
  readonly inboundDdtNumber: string
  readonly inboundDdtDate: string
  readonly internalNote: string
}

/** The repair as its window opens: words that only the office reads never stand in the field that the customer reads. */
export const intakeOf = (repair: Repair): IntakeDraft => ({
  kind: repair.kind,
  problem: onlyOffice(repair) ? '' : repair.problem,
  inboundDdtNumber: repair.inboundDdt?.number ?? '',
  inboundDdtDate: repair.inboundDdt?.date ?? '',
  internalNote: repair.internalNote ?? '',
})

/** What the window changed. */
export function repairPatchOf(draft: IntakeDraft, repair: Repair): RepairPatch {
  const patch: RepairPatch = {}
  const text = (value: string) => (value.trim() === '' ? null : value.trim())
  if (draft.kind !== repair.kind) patch.kind = draft.kind
  const words = draft.problem.trim()
  // Empty where only the office reads: nothing changes.
  if (onlyOffice(repair) ? words !== '' : words !== repair.problem) {
    patch.problem = words
    if (!repair.customerReads?.asSent) patch.customerReads = ['problem']
  }
  if (text(draft.inboundDdtNumber) !== (repair.inboundDdt?.number ?? null)) patch.inboundDdtNumber = text(draft.inboundDdtNumber)
  if ((draft.inboundDdtDate || null) !== (repair.inboundDdt?.date ?? null)) patch.inboundDdtDate = draft.inboundDdtDate || null
  if (text(draft.internalNote) !== repair.internalNote) patch.internalNote = text(draft.internalNote)
  return patch
}
