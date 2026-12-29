import { workOrderIs } from '../../production/work-orders/status-words'
import { inWords, type BothWords } from '../../core/errors'
import { NOT_COUNTED_WORDS, NOT_COUNTED_WORDS_IT, usabilityOf, type LotQuality, type UnusableReason } from '../../planning/usable'
import type { WorkOrderStatus } from '../../production/work-orders/machine'
import { Dec, ZERO, type Decimal, type DecimalInput } from '../../tax/decimal'
import { quantityText } from '../ledger/moves'
import { inBoth, type CheckResult } from '../../core/overrides'
import { LATE_ISSUE, lawWords, lawWordsIt, lotConcessionCode, lotLawOf, OVER_ISSUE, QUALITY_HOLD, type LotLaw } from './overrides'
import { withUnit } from '../../product/units/words'

/**
 * Picking and issuing to a work order (B-W1-39; SCM-215, SCM-194, SCM-216; PLAN §4.7 stage 11a-issue; A2 SCR-093), pure:
 * what may be issued to a work order, what may come back from it, and when an issue may be undone or reversed. The API
 * (apps/factory-api modules/inventory/issue) reads the facts inside the issuing command, under the work order's issue
 * lock, and posts the moves through the ledger's one writer (postMoves): the …_supply_guards trigger stays the last word
 * on RELEASED lots, used-up hides and stock never below zero.
 *
 *   issue      only to a RELEASED or IN_PROGRESS work order; only material it plans, in the colour it plans; only usable
 *              stock (a RELEASED lot, with a chromium VI PASS where the test is required: planning/usable); never a
 *              CONSUMED or SCRAPPED hide. A hide is issued whole, with what it measures on hand (its area, or what a
 *              returned remnant measured); a lot or an untracked material by quantity, by default what the work order
 *              still needs of it (up to what is on hand). More than the work order still needs is an over-issue: only
 *              with a reason (the office). A hide counts as an over-issue only when nothing is left to issue: a hide is
 *              never cut to fit the need.
 *   return     what the work order did not use goes back to a location of its site, measured (a remnant's area, a roll's
 *              metres): at most what the work order holds of that stock (issued minus returned) and, for a hide, minus
 *              what was cut of it. A hide that left part of itself with the work order comes back as a REMNANT.
 *   undo       the poster's own last issue, before its next stock action (the floor's "Undo" strip): mirror moves.
 *   reversal   any issue or return, by the office with the reason: mirror moves (the ledger's reversal rule). Reversing
 *              an issue of a hide gives its area back to stock, so what was cut of it must still fit what stays.
 *
 * Quantities are in the item's base unit, as decimals (decimal.js), never floats.
 */

/** A work order receives stock only while it is released or in progress. */
export const ISSUABLE_STATUSES: readonly WorkOrderStatus[] = Object.freeze(['RELEASED', 'IN_PROGRESS'])

// W2b (B-W2b-01): RETURNED, a hide sent back to the tannery (factory-db HideState).
export const HIDE_STATES = ['FULL', 'PARTLY_CUT', 'REMNANT', 'CONSUMED', 'SCRAPPED', 'RETURNED'] as const
export type HideState = (typeof HIDE_STATES)[number]

/** Why an issue, a return, an undo or a reversal is refused: a stable code (the screens' words) and its sentence. */
export const REFUSALS = [
  'WORK_ORDER_NOT_OPEN',
  'NOT_IN_WORK_ORDER',
  'OTHER_COLOUR',
  'CR_VI_PENDING',
  'CR_VI_FAILED',
  'QUALITY_HOLD',
  'BLOCKED',
  'REJECTED',
  'HIDE_USED_UP',
  'NOTHING_ON_HAND',
  'ALREADY_ISSUED',
  'MORE_THAN_ON_HAND',
  'OVER_ISSUE',
  'NOTHING_AT_WORK_ORDER',
  'MORE_THAN_AT_WORK_ORDER',
  'ALREADY_CUT',
  'NOT_LAST_ACTION',
  'REVERSED_ALREADY',
  // B-W2a-11: the stock is held by another work order's or order line's reservation (inventory/reservations/rules).
  'RESERVED_FOR_OTHER',
  // B-W2b-100: one shade lot per order (inventory/reservations/shade) and remnant stock (inventory/remnants/rules).
  'SHADE_LOT',
  'OUT_OF_SHADE',
  'REMNANT_TOO_SMALL',
  'REMNANT_GONE_ON',
] as const
export type RefusalCode = (typeof REFUSALS)[number]

export interface Refusal {
  readonly code: RefusalCode
  readonly message: string
  readonly words?: BothWords | undefined
}

const refuse = (code: RefusalCode, en: string, it: string): { readonly ok: false; readonly refusal: Refusal } => ({ ok: false, refusal: { code, ...inWords(en, it) } })
const dec = (value: DecimalInput): Decimal => new Dec(value)
const text = quantityText

/**
 * The words of a lot that is not usable, for an issue refusal ('Lot L-1: on quality hold. Only released stock is issued.').
 * owr-ov-f (BLOCKS F40, a bug): the law only where it applies — REACH Annex XVII entry 47 for chromium VI, Reg. (EU) 2016/425
 * for a PPE part (`law`, by default chromium VI when that is the reason) — as the database's words.
 */
export function unusableWords(lotCode: string, reason: UnusableReason, law: LotLaw = reason === 'CR_VI_PENDING' || reason === 'CR_VI_FAILED' ? 'CR_VI' : null): string {
  return `Lot ${lotCode}: ${NOT_COUNTED_WORDS[reason]}. Only released stock is issued${lawWords(law)}.`
}

const unusableWordsIt = (lotCode: string, reason: UnusableReason, law: LotLaw): string => `Lotto ${lotCode}: ${NOT_COUNTED_WORDS_IT[reason]}. Si preleva solo merce rilasciata${lawWordsIt(law)}.`

// ---- issue ----------------------------------------------------------------------------------------------------------------

/**
 * owr-ov-f (the override kit, inventory/issue/overrides.ts): the stops the caller may pass with a reason — each a warning in the
 * answer instead of a refusal. The API sets each from the person's right (the office only); left out, a refusal as before.
 */
export interface IssuePassable {
  /** F26 inventory.issue.override: a late issue to a COMPLETED work order. */
  readonly lateIssue?: boolean
  /** F23 quality.holds.release: a work order ON_HOLD by a quality hold, from RELEASED or IN_PROGRESS (`heldByQuality`). */
  readonly qualityHold?: boolean
  /** F22 quality.lots.override: a lot in plain quarantine or blocked (never REJECTED, chromium VI not passed, a PPE part). */
  readonly lotConcession?: boolean
  /** F27 inventory.substitution.override: material the work order does not plan, or another colour of it. */
  readonly offPlan?: boolean
  /** owr-ov-ffloor (F28) inventory.issue.over, on the floor: more than the work order still needs, with a reason. */
  readonly overIssue?: boolean
}

export interface IssueFacts {
  /** `heldByQuality` (owr-ov-f): ON_HOLD by a quality hold from RELEASED or IN_PROGRESS (overrides.ts heldByQuality). */
  readonly workOrder: { readonly number: string; readonly status: WorkOrderStatus; readonly heldByQuality?: boolean }
  /** The stock asked for: its material label ('LEATHER BLK') for the sentences. */
  readonly label: string
  readonly baseUom: string
  /** The work order's line for the stock's material and colour (planned and net issued so far); null: it plans none. */
  readonly line: { readonly planned: DecimalInput; readonly issued: DecimalInput } | null
  /** The work order plans the material in another colour (so the stock is of the wrong colour). */
  readonly materialPlanned: boolean
  readonly lot: (LotQuality & { readonly code: string }) | null
  readonly hide: { readonly code: string; readonly state: HideState } | null
  /** What is on hand of the stock at the site now (every location), in the base unit. */
  readonly onHand: DecimalInput
  /** A hide: none (issued whole). A lot or material: the base quantity asked, or null for the default. */
  readonly requested: DecimalInput | null
  /** The over-issue's reason, when the caller gives one (the API checks it may). */
  readonly overIssueReason: string | null
  /** owr-ov-f (BLOCKS F22): the stock's material is a PPE part (Item.isPpeComponent): a lot of it not released stays a stop. */
  readonly ppe?: boolean
  /** owr-ov-f: the stops the caller may pass with a reason (left out: none). */
  readonly passable?: IssuePassable
}

export type IssueDecision =
  /** `warnings` (owr-ov-f): the stops the caller may pass, each with its code and words; the API passes them (passChecks). */
  | { readonly ok: true; readonly baseQuantity: string; readonly overIssue: boolean; readonly toIssue: string; readonly warnings: readonly CheckResult[] }
  | { readonly ok: false; readonly refusal: Refusal }

/** What the work order still needs of a line: planned − issued, from 0. */
export const stillToIssue = (line: { readonly planned: DecimalInput; readonly issued: DecimalInput }): Decimal => Dec.max(ZERO, dec(line.planned).minus(dec(line.issued)))

/** Whether this stock may be issued to the work order, and how much (rules in the header). */
export function issueDecision(facts: IssueFacts): IssueDecision {
  const { workOrder, label, baseUom } = facts
  const passable = facts.passable ?? {}
  const warnings: CheckResult[] = []
  if (!ISSUABLE_STATUSES.includes(workOrder.status)) {
    const words = `Work order ${workOrder.number} is ${workOrder.status}; stock is issued only to a RELEASED or IN_PROGRESS work order.`
    // owr-ov-f: F26 a late issue to a COMPLETED one; F23 one a quality hold put ON_HOLD. Every other state stays a stop.
    const code =
      workOrder.status === 'COMPLETED' && passable.lateIssue ? LATE_ISSUE : workOrder.status === 'ON_HOLD' && workOrder.heldByQuality && passable.qualityHold ? QUALITY_HOLD : null
    const state = workOrder.status === 'COMPLETED' ? 'già finito' : workOrder.heldByQuality && workOrder.status === 'ON_HOLD' ? 'in sospeso per la Qualità' : workOrderIs(workOrder.status)
    const wordsIt = `L’ordine di lavoro ${workOrder.number} è ${state}; il materiale si preleva solo per un ordine rilasciato o in lavorazione.`
    if (!code) return refuse('WORK_ORDER_NOT_OPEN', words, wordsIt)
    warnings.push({ code, ...inBoth(words, wordsIt), overridable: true })
  }
  // owr-ov-f (F27): material the work order does not plan (or another colour of it) is issued with a reason, all of it beyond
  // the plan: how much is said.
  const offPlan = !facts.line
  if (!facts.line) {
    const refusal = facts.materialPlanned
      ? refuse('OTHER_COLOUR', `Work order ${workOrder.number} needs this material in another colour; this stock is ${label}.`, `L’ordine di lavoro ${workOrder.number} vuole questo materiale in un altro colore; questo è ${label}.`)
      : refuse('NOT_IN_WORK_ORDER', `Work order ${workOrder.number} does not use ${label}.`, `L’ordine di lavoro ${workOrder.number} non usa ${label}.`)
    if (!passable.offPlan) return refusal
    const it = facts.materialPlanned ? `L’ordine di lavoro ${workOrder.number} vuole questo materiale in un altro colore; questo è ${label}.` : `L’ordine di lavoro ${workOrder.number} non usa ${label}.`
    warnings.push({ code: refusal.refusal.code, ...inBoth(refusal.refusal.message, it), overridable: true })
  }
  if (facts.lot) {
    const usability = usabilityOf(facts.lot)
    if (!usability.usable) {
      const ppe = facts.ppe ?? false
      const words = unusableWords(facts.lot.code, usability.reason, lotLawOf(facts.lot, ppe))
      // owr-ov-f (F22): a plain quarantine or block is used under concession; REJECTED, chromium VI and a PPE part never.
      const code = passable.lotConcession ? lotConcessionCode(facts.lot, ppe) : null
      const wordsIt = unusableWordsIt(facts.lot.code, usability.reason, lotLawOf(facts.lot, ppe))
      if (!code) return refuse(usability.reason, words, wordsIt)
      warnings.push({ code, ...inBoth(words, wordsIt), overridable: true })
    }
  }
  if (facts.hide && (facts.hide.state === 'CONSUMED' || facts.hide.state === 'SCRAPPED' || facts.hide.state === 'RETURNED')) {
    return refuse('HIDE_USED_UP', `Hide ${facts.hide.code} is ${facts.hide.state === 'CONSUMED' ? 'used up' : facts.hide.state === 'RETURNED' ? 'sent back to its supplier' : 'scrapped'}; it is not issued.`, `La pelle ${facts.hide.code} è ${facts.hide.state === 'CONSUMED' ? 'finita' : facts.hide.state === 'RETURNED' ? 'stata resa al fornitore' : 'stata scartata'}: non si preleva.`)
  }
  const onHand = dec(facts.onHand)
  if (onHand.lte(0)) return refuse('NOTHING_ON_HAND', `None of ${facts.hide ? `hide ${facts.hide.code}` : label} is in stock at this site.`, `${facts.hide ? `La pelle ${facts.hide.code}` : label} non è in magazzino in questo stabilimento.`)

  const line = facts.line ?? { planned: '0', issued: '0' }
  const toIssue = stillToIssue(line)
  const reason = facts.overIssueReason?.trim() || null
  let quantity: Decimal
  let over: boolean
  if (facts.hide) {
    quantity = onHand
    over = toIssue.lte(0)
  } else {
    const asked = facts.requested === null ? null : dec(facts.requested)
    if (offPlan && asked === null) {
      return refuse('OVER_ISSUE', `Work order ${workOrder.number} does not plan ${label}: say how much of it is issued.`, `L’ordine di lavoro ${workOrder.number} non prevede ${label}: scrivi quanto ne prelevi.`)
    }
    quantity = asked ?? Dec.min(toIssue, onHand)
    if (quantity.lte(0)) {
      return refuse('OVER_ISSUE', `Work order ${workOrder.number} has all it needs of ${label}. More is an over-issue: the office issues it with a reason and its quantity.`, `L’ordine di lavoro ${workOrder.number} ha già tutto ciò che gli serve di ${label}. Di più è un prelievo in più: lo fa l’ufficio, con un motivo e la quantità.`)
    }
    if (quantity.gt(onHand)) return refuse('MORE_THAN_ON_HAND', `Only ${withUnit(text(onHand), baseUom, 'en')} of ${label} is in stock at this site; the issue asks ${text(quantity)}.`, `In questo stabilimento ci sono solo ${withUnit(text(onHand), baseUom, 'it')} di ${label}; ne vuoi prelevare ${text(quantity)}.`)
    over = quantity.gt(toIssue)
  }
  // Off the plan (F27), the override's reason stands for the over-issue's.
  if (over && !reason && !offPlan) {
    const needs = toIssue.lte(0)
      ? `has all it needs of ${label} (planned ${withUnit(text(line.planned), baseUom, 'en')}, issued ${text(line.issued)})`
      : `still needs ${withUnit(text(toIssue), baseUom, 'en')} of ${label}; the issue is ${text(quantity)}`
    const needsIt = toIssue.lte(0)
      ? `ha già tutto ciò che gli serve di ${label} (previsto ${withUnit(text(line.planned), baseUom, 'it')}, prelevato ${text(line.issued)})`
      : `ha ancora bisogno di ${withUnit(text(toIssue), baseUom, 'it')} di ${label}; ne prelevi ${text(quantity)}`
    // owr-ov-ffloor (F28): the floor's team leader issues more with a reason (the override's reason is the over-issue's).
    if (!passable.overIssue) return refuse('OVER_ISSUE', `Work order ${workOrder.number} ${needs}. More is an over-issue: the office issues it with a reason.`, `L’ordine di lavoro ${workOrder.number} ${needsIt}. Di più è un prelievo in più: lo fa l’ufficio, con un motivo.`)
    warnings.push({ code: OVER_ISSUE, ...inBoth(`Work order ${workOrder.number} ${needs}. More is an over-issue, issued with a reason.`, `L’ordine di lavoro ${workOrder.number} ${needsIt}. Di più è un prelievo in eccesso, con un motivo.`), overridable: true })
  }
  return { ok: true, baseQuantity: text(quantity), overIssue: over || offPlan, toIssue: text(toIssue), warnings }
}

// ---- return ---------------------------------------------------------------------------------------------------------------

export interface ReturnFacts {
  readonly workOrder: { readonly number: string }
  readonly label: string
  readonly baseUom: string
  /** What the work order holds of this stock: issued minus returned (the ledger), in the base unit. */
  readonly atWorkOrder: DecimalInput
  /** A hide: what was cut of it for the work order (its cut log, net of reversals); else 0. */
  readonly cut: DecimalInput
  readonly hide: { readonly code: string; readonly state: HideState } | null
  /** The measured quantity coming back, in the base unit. */
  readonly baseQuantity: DecimalInput
}

export type ReturnDecision =
  /** `reason` (B-W2b-100): RETURN for a hide that comes back whole and for anything else; REMNANT for a part of a hide. */
  | { readonly ok: true; readonly hideState: HideState | null; readonly reason: 'RETURN' | 'REMNANT' }
  | { readonly ok: false; readonly refusal: Refusal }

/** Whether this much may come back from the work order, and the hide's state after it (rules in the header). */
export function returnDecision(facts: ReturnFacts): ReturnDecision {
  const at = dec(facts.atWorkOrder)
  const cut = dec(facts.cut)
  const back = dec(facts.baseQuantity)
  const what = facts.hide ? `hide ${facts.hide.code}` : facts.label
  const whatIt = facts.hide ? `pelle ${facts.hide.code}` : facts.label
  if (facts.hide && (facts.hide.state === 'CONSUMED' || facts.hide.state === 'SCRAPPED')) {
    return refuse('HIDE_USED_UP', `Hide ${facts.hide.code} is ${facts.hide.state === 'CONSUMED' ? 'used up' : 'scrapped'}; nothing of it comes back.`, `La pelle ${facts.hide.code} è ${facts.hide.state === 'CONSUMED' ? 'finita' : 'stata scartata'}: non ne torna niente.`)
  }
  if (at.lte(0)) return refuse('NOTHING_AT_WORK_ORDER', `Work order ${facts.workOrder.number} holds none of ${what}: nothing of it was issued, or it all came back.`, `L’ordine di lavoro ${facts.workOrder.number} non ha niente di ${whatIt}: non è stato prelevato, o è già tornato tutto.`)
  const free = at.minus(cut)
  if (back.gt(free)) {
    return cut.gt(0)
      ? refuse('MORE_THAN_AT_WORK_ORDER', `Work order ${facts.workOrder.number} holds ${withUnit(text(at), facts.baseUom, 'en')} of ${what} and ${text(cut)} of it was cut; at most ${text(Dec.max(ZERO, free))} comes back.`, `L’ordine di lavoro ${facts.workOrder.number} ha ${withUnit(text(at), facts.baseUom, 'it')} di ${whatIt} e ne sono già stati tagliati ${text(cut)}: ne possono tornare al massimo ${text(Dec.max(ZERO, free))}.`)
      : refuse('MORE_THAN_AT_WORK_ORDER', `Work order ${facts.workOrder.number} holds ${withUnit(text(at), facts.baseUom, 'en')} of ${what}; the return is ${text(back)}.`, `L’ordine di lavoro ${facts.workOrder.number} ha ${withUnit(text(at), facts.baseUom, 'it')} di ${whatIt}; il reso è di ${text(back)}.`)
  }
  const whole = back.equals(at) && cut.isZero()
  return { ok: true, hideState: facts.hide ? hideStateAfterReturn(facts.hide.state, whole) : null, reason: returnReasonOf(facts.hide !== null, whole) }
}

/**
 * B-W2b-100 (SCM-254): the move a return posts. A hide that comes back whole (nothing cut, all of what the work order holds)
 * is a RETURN — a tagged remnant coming back uncut keeps its tag; a part of a hide is a REMNANT: an offcut with a tag of its
 * own. Anything else (a lot, a material) is a RETURN.
 */
export function returnReasonOf(hide: boolean, whole: boolean): 'RETURN' | 'REMNANT' {
  return hide && !whole ? 'REMNANT' : 'RETURN'
}

/** A hide that comes back whole (nothing cut, all of it) keeps its state; one that left part of itself is a REMNANT. */
export function hideStateAfterReturn(state: HideState, whole: boolean): HideState {
  if (state === 'CONSUMED' || state === 'SCRAPPED') return state
  return whole ? state : 'REMNANT'
}

// ---- undo and reversal ------------------------------------------------------------------------------------------------------

/** The moves of a work order's pick list: an issue, a return, and (B-W2b-100) a remnant that came back with its tag. */
export const PICKED_REASONS: readonly string[] = Object.freeze(['ISSUE', 'RETURN', 'REMNANT'])

/** A move as the undo and the reversal read it. */
export interface PickedMove {
  readonly id: string
  readonly reason: string
  readonly workOrderId: string | null
  readonly reversalOfId: string | null
  readonly hideId: string | null
  readonly baseQuantity: DecimalInput
  readonly fromLocationId: string | null
  readonly toLocationId: string | null
}

/**
 * Why these moves (one issue or one return: the moves of one command) cannot be reversed, or null. `reversed`: some
 * of them have a reversal already. For an issue of a hide, `hide` gives what the work order holds of it and what was
 * cut: giving the issue back to stock must leave what was cut. `short`: goods of an issue the work order holds less of than goes back
 * (a part came back already): the shelf would hold more than there ever was.
 */
export function reversalRefusal(
  moves: readonly PickedMove[],
  facts: { readonly reversed: boolean; readonly workOrderNumber: string; readonly hide?: { readonly code: string; readonly atWorkOrder: DecimalInput; readonly cut: DecimalInput; readonly baseUom: string } | null; readonly short?: { readonly label: string; readonly atWorkOrder: DecimalInput; readonly giving: DecimalInput; readonly baseUom: string } | null },
): Refusal | null {
  // B-W2b-100: a REMNANT (a part of a hide that came back with its own tag) is RETURN's twin here.
  if (moves.length === 0 || moves.some((move) => move.reversalOfId !== null || !PICKED_REASONS.includes(move.reason) || move.workOrderId === null)) {
    return { code: 'NOT_IN_WORK_ORDER', ...inWords('Only an issue to a work order or a return from it is reversed here (never a reversal).', 'Qui si storna solo un prelievo per un ordine di lavoro o un suo reso (mai uno storno).') }
  }
  if (facts.reversed) return { code: 'REVERSED_ALREADY', ...inWords('This was reversed already; a move has at most one reversal.', 'È già stato stornato: un movimento si storna una volta sola.') }
  const hide = facts.hide
  if (hide && moves[0]!.reason === 'ISSUE') {
    const giving = moves.reduce((sum, move) => sum.plus(dec(move.baseQuantity)), ZERO)
    const stays = dec(hide.atWorkOrder).minus(giving)
    if (dec(hide.cut).gt(0) && stays.lt(dec(hide.cut))) {
      return {
        code: 'ALREADY_CUT',
        ...inWords(`${withUnit(text(hide.cut), hide.baseUom, 'en')} of hide ${hide.code} was already cut for work order ${facts.workOrderNumber}; the issue is not taken back. Return the remnant instead.`, `${withUnit(text(hide.cut), hide.baseUom, 'it')} della pelle ${hide.code} sono già stati tagliati per l’ordine di lavoro ${facts.workOrderNumber}: il prelievo non si annulla. Rendi invece il ritaglio.`),
      }
    }
  }
  const short = facts.short
  if (short && moves[0]!.reason === 'ISSUE') {
    return {
      code: 'MORE_THAN_AT_WORK_ORDER',
      ...inWords(`Work order ${facts.workOrderNumber} holds ${withUnit(text(dec(short.atWorkOrder)), short.baseUom, 'en')} of ${short.label}; this gave it ${text(dec(short.giving))}, and a part came back already. Return what is left of it instead.`, `L’ordine di lavoro ${facts.workOrderNumber} ha ${withUnit(text(dec(short.atWorkOrder)), short.baseUom, 'it')} di ${short.label}; con questo ne aveva avuti ${text(dec(short.giving))}, e una parte è già tornata. Rendi invece quello che resta.`),
    }
  }
  return null
}

/**
 * The floor's undo (and the office's own): only the poster's last stock action, before its next one. `latest` is the
 * id of the poster's newest move at the site (a device's, or an office user's own).
 */
export function undoRefusal(moves: readonly PickedMove[], latest: string | null): Refusal | null {
  if (moves.length === 0 || moves[0]!.reason !== 'ISSUE') return { code: 'NOT_IN_WORK_ORDER', ...inWords('Only an issue is undone.', 'Si annulla solo un prelievo.') }
  if (latest === null || !moves.some((move) => move.id === latest)) {
    return { code: 'NOT_LAST_ACTION', ...inWords('Only the last issue is undone, before the next action; ask the office to reverse an older one.', 'Si annulla solo l’ultimo prelievo, prima dell’azione dopo; per uno più vecchio chiedi all’ufficio di stornarlo.') }
  }
  return null
}
