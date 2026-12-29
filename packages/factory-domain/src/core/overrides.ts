import { said } from './errors'
import { inWords } from './errors'
import { DomainError, type Issue } from './errors'

/**
 * owr-b-61 — THE OVERRIDE KIT (wave 0 of design/finish-audit-2026-12-03/plan-overrides.md). The Owner, 2026-12-04: "in manufacturing,
 * everything should be able to be overridden." A business check is a WARNING the person may pass with "Do it anyway…" and a reason;
 * a hard stop stays only for the walls, money / database integrity and rights (and the four eyes he kept).
 *
 *   a check          { code, words, overridable }: `code` is stable (UPPER_SNAKE: the trigger's and the window's key), `words` the
 *                    sentence the person reads (as today's refusal), `overridable` false for a hard stop
 *   the input        `override: { reason (≥ 3 characters), codes[] }` on the command (contracts.ts `overrideField`)
 *   the answer       without an override (or a code not named, or a hard stop): 409 `conflict` as today, its `issues` listing each
 *                    stop — `override/<CODE>` may be passed, `check/<CODE>` may not; with one: the act runs and its audit row carries
 *                    `overridden: { codes, reason }` (apps/factory-api platform/overrides `passChecks`)
 *   a tick           every stop has its own yes. The codes of OVERRIDE_TICK_CODES need no typed words: `codes` alone passes them
 *                    (`ticked` names them where another stop of the same press has words). Any other code needs the reason, as ever.
 *                    The audit row says which were ticked: `overridden: { codes, reason, ticked }` — the others had the words
 *
 * Who may override = who may do the act (no new right), unless BLOCKS.md names one. Pure.
 */
export interface CheckResult {
  /** Stable, UPPER_SNAKE (`ORDER_NO_PRICE`): the database trigger's and the window's key. */
  readonly code: string
  /** What the person reads: the refusal's sentence as today. */
  readonly words: string
  /** The sentence in both languages, where the act has it in both: the window says the reader's own. */
  readonly said?: { readonly en: string; readonly it: string } | undefined
  /** false: a hard stop (a wall, money / database integrity, a right, the four eyes) — never passed. */
  readonly overridable: boolean
}

export interface OverrideInput {
  /** The typed words ('' : none — then every code is one of OVERRIDE_TICK_CODES). */
  readonly reason: string
  readonly codes: readonly string[]
  /** Those of `codes` passed with a tick, not with the words (absent: the words are for every code; no words: every code was ticked). */
  readonly ticked?: readonly string[] | undefined
}

/** What the act's audit row carries. */
export interface OverriddenNote {
  readonly codes: readonly string[]
  readonly reason: string
  /** The stops passed with a tick alone (absent: every one had the words). */
  readonly ticked?: readonly string[] | undefined
}

export const OVERRIDE_CODE = /^[A-Z][A-Z0-9_]{1,63}$/
export const OVERRIDE_REASON = Object.freeze({ min: 3, max: 500 })
export const OVERRIDE_CODES_MAX = 20

/**
 * The stops of the Confirm of a customer's order that a tick passes: the customer has not said it yet and it is asked again later (the
 * sizes, the address), it is the normal way of a made-to-measure order, or going on repairs the product by itself (a colour, a size). The
 * history keeps the tick with the person's name. A blocked customer, a hold and a minimum quantity still need words.
 */
export const CONFIRM_TICK_CODES: readonly string[] = Object.freeze([
  'SIZES_TO_FOLLOW',
  'ADDRESS_LATER',
  'INVOICE_ADDRESS_LATER',
  'ADDRESSES_LATER',
  'MTM_AS_ORDER',
  'OWN_DESIGN_COMPLETED',
  'STYLE_ARCHIVED',
  'COLOURWAY_NOT_ACTIVE',
  'SIZE_NOT_IN_RANGE',
  'SIZE_NOT_OFFERED',
  'SIZE_ON_LINE_ONLY',
  'SHIP_TO_ARCHIVED',
  'STYLE_NOT_SOLD',
  'SIZES_NOT_TOTAL',
  'MTM_CLOSED',
  'GARMENT_TYPE_GONE',
])

/**
 * The stops of Print and start that a tick passes: the product is not finished yet (its list of materials, its way through the factory, its
 * label) or a size or a measure is still open. Products, Production and Sales see it as open and finish it while the work begins; the person
 * who prints did not make it so. Still in words: a part somebody kept back from the release, the leather and the class of a protective
 * product, a change of the product that nobody approved.
 */
export const PRINT_TICK_CODES: readonly string[] = Object.freeze([
  'REVISION_DRAFT',
  'BOM_GAP',
  'SIZE_RANGE',
  'MEASUREMENTS',
  'NO_LABEL',
  'LABEL_RETIRED',
  'NO_WORK_CENTRE',
  'NO_LINES',
  'NO_STEPS',
  'QUANTITY_NOT_POSITIVE',
  'SIZE_QUANTITY_MISSING',
  'SIZE_QUANTITIES_ALL_ZERO',
  'WASTAGE_OUT_OF_RANGE',
  'COLOUR_MISSING',
  'MATERIAL_ARCHIVED',
  'COLOUR_ARCHIVED',
  'MINUTES_NOT_POSITIVE',
])

/**
 * THE one list of stops a tick passes: a thing that is missing through no fault of the person, that is asked again later and that costs
 * nobody a right. Every other stop needs words.
 *
 *   PO_NUMBER_REQUIRED     the customer's own order number is not there yet: "Without it". The invoice asks for it again.
 *   MATERIAL               a material is short when the work is printed and started: "Start anyway".
 *   PACK_WITHOUT_WEIGHTS   our van or the customer's collection, a parcel not weighed: "Without a weight". The delivery note asks again.
 *   NO_START_SIZE          a made-to-measure piece names no size its pattern starts from: the product's own is used, by name.
 *   MEASURES_NOT_COMPARED  some measures of the person were not compared with the certificate; when no main one was, it is asked in words.
 *   PACKAGE_CHANGE_WAITS   the customer has not answered our change of its package, and the goods leave: "Send as last agreed". What both
 *                          sides agreed on goes, our change ends, and the customer is told.
 *   NO_LINES … COLOUR_MISSING   a product goes into use with a part still empty: materials, their amounts and colours, a route, the minutes of
 *                          a step. The app then cannot say what to buy, and the work takes the normal route; it is asked again on its page.
 *                          They stand in PRINT_TICK_CODES.
 *   CONFIRM_TICK_CODES     the normal stops of a Confirm (above)
 *   PRINT_TICK_CODES       the normal stops of Print and start (above)
 *
 *   OLD_VERSION            an order keeps the version of a product that it was made for: "Make it as version 2". Each print of it asks.
 *   SIZE_ADDED             a product in use gets one more size: nothing that is there changes. Taking one out, or another base, asks for words.
 *   DESIGN_NO              the customer said no to the design, or yes with a change, and nobody asked again: the work starts all the same.
 *   DRAWING_NOT_PRINTED    the approved drawing is of the whole order, so no page of it prints: it prints with one press, or the work starts without.
 *   PAGE_BEFORE            a product's page is of a drawing that the customer's last word is not about: it prints all the same.
 *   NO_PAGE                the order has an approved drawing and a product starts without a page of it.
 *   DESIGN_WAITS, DESIGN_BEFORE, LEATHER_NOT_FOLLOWED, MADE_FOR   what the window of Print and start only says (the customer has not approved the
 *                          design; ordered in one leather and cut in another; whose measures a piece is cut to), asked by the presses with no window.
 *   SHEET_KEPT_BACK        a line has a sheet of measures that does not print, for who presses may not read it: asked by the same presses. The tick
 *                          gives no right and shows nothing: who may read measures prints it after.
 *   JUST_ORDERED           a colleague ordered the same material for the same plant within the hour, and it is not on the list to buy: "Go on anyway".
 *
 * Before a code joins: no database guard, column or paper may read its words. The guards there are (the shipment's, the
 * work order's) ask only that the code was passed. Never on it: money, the second pair of eyes, what a law asks, a right, a wall. One stands near
 * the law on purpose: MEASURES_NOT_COMPARED (a made-to-measure piece whose certificate covers it: a main measure was compared,
 * another place was not). The certificate's own answer is no tick, and without one main measure it asks for words (NO_MEASURE_COMPARED).
 */
export const OVERRIDE_TICK_CODES: readonly string[] = Object.freeze(['PO_NUMBER_REQUIRED', 'MATERIAL', 'PACK_WITHOUT_WEIGHTS', 'PACKAGE_CHANGE_WAITS', 'SAME_FILE_KNOWN', ...CONFIRM_TICK_CODES, ...PRINT_TICK_CODES, 'OLD_VERSION', 'SIZE_ADDED', 'NO_START_SIZE', 'MEASURES_NOT_COMPARED', 'DESIGN_WAITS', 'DESIGN_BEFORE', 'LEATHER_NOT_FOLLOWED', 'MADE_FOR', 'SHEET_KEPT_BACK', 'DRAWING_NOT_PRINTED', 'PAGE_BEFORE', 'NO_PAGE', 'DESIGN_NO', 'JUST_ORDERED'])
/** Whether a tick alone passes a stop (no typed words). */
export const tickPasses = (code: string): boolean => OVERRIDE_TICK_CODES.includes(code)
/** What the database's guards are told when no words were typed (they ask for some: transaction-local, stored nowhere). */
export const TICKED_WORDS = 'Ticked: goes on without it.'

const wordsOf = (override: OverrideInput | null | undefined): string => override?.reason.trim() ?? ''

/** What is wrong with an `override` a client sends: a code that needs words and has none, a tick on such a code or on one not named. */
export function overrideInputIssues(override: OverrideInput): Issue[] {
  const reason = wordsOf(override)
  const issues: Issue[] = []
  const ticked = new Set(override.ticked ?? [])
  const needWords = override.codes.filter((code) => !tickPasses(code))
  if (reason === '' ? needWords.length > 0 : reason.length < OVERRIDE_REASON.min) issues.push({ path: 'reason', ...inWords(`Write a reason of ${OVERRIDE_REASON.min} characters or more.`, `Scrivi un motivo di almeno ${OVERRIDE_REASON.min} caratteri.`) })
  for (const code of ticked) {
    if (!override.codes.includes(code)) issues.push({ path: 'ticked', ...inWords(`${code} is ticked but not among the codes.`, 'Una spunta non corrisponde a nessun avviso: ricarica la pagina.') })
    else if (!tickPasses(code)) issues.push({ path: 'ticked', ...inWords(`${code} needs a reason in words, not a tick.`, 'Questo avviso chiede un motivo scritto, non una spunta.') })
  }
  return issues
}

/** The issue paths of a refusal: a stop that may be passed, and one that may not. */
export const OVERRIDE_ISSUE = 'override/'
export const CHECK_ISSUE = 'check/'

/** The checks of an act, sorted: what refuses it (a hard stop, or a warning not overridden) and what was overridden. */
export function overrideOutcome(checks: readonly CheckResult[], override: OverrideInput | null | undefined): { readonly refused: readonly CheckResult[]; readonly overridden: readonly CheckResult[] } {
  const worded = wordsOf(override).length >= OVERRIDE_REASON.min
  const ticked = new Set(override?.ticked ?? [])
  const named = new Set((override?.codes ?? []).filter((code) => tickPasses(code) || (worded && !ticked.has(code))))
  const refused: CheckResult[] = []
  const overridden: CheckResult[] = []
  for (const check of checks) (check.overridable && named.has(check.code) ? overridden : refused).push(check)
  return { refused, overridden }
}

/** What the audit row says of the stops that were passed: the codes, the words, and which of them had a tick only. */
export function overriddenNoteOf(codes: readonly string[], override: OverrideInput | null | undefined): OverriddenNote {
  const words = wordsOf(override)
  const reason = words.length >= OVERRIDE_REASON.min ? words : ''
  const ticked = codes.filter((code) => reason === '' || Boolean(override?.ticked?.includes(code)))
  return { codes: [...codes], reason, ...(ticked.length > 0 ? { ticked } : {}) }
}

/** Two notes of one command as one: every code, the latest words, and as ticked only a code no note had words for. */
export function mergeOverridden(before: OverriddenNote | null, note: OverriddenNote): OverriddenNote {
  const notes = before ? [before, note] : [note]
  const worded = new Set(notes.flatMap((entry) => entry.codes.filter((code) => !entry.ticked?.includes(code))))
  const codes = [...new Set(notes.flatMap((entry) => entry.codes))]
  const ticked = codes.filter((code) => !worded.has(code))
  return { codes, reason: note.reason || before?.reason || '', ...(ticked.length > 0 ? { ticked } : {}) }
}

/** The issues of a refusal: each stop with its path (`override/<CODE>` may be passed, `check/<CODE>` may not) and its words. */
export function overrideIssues(refused: readonly CheckResult[]): Issue[] {
  return refused.map((check) => ({ path: `${check.overridable ? OVERRIDE_ISSUE : CHECK_ISSUE}${check.code}`, message: check.words, ...(check.said ? { words: check.said } : {}) }))
}

/** A sentence in both languages, as a check carries it: `words` stays the English one (the refusal, the history, the log). */
export const inBoth = (en: string, it: string): Pick<CheckResult, 'words' | 'said'> => ({ words: en, said: { en, it } })

/** Two parts of one question under one code: their sentences together, in both languages when one of them has both; it passes only when both may. */
export function joinedCheck(first: CheckResult, more: CheckResult): CheckResult {
  const said = first.said || more.said ? { said: { en: `${first.said?.en ?? first.words} ${more.said?.en ?? more.words}`, it: `${first.said?.it ?? first.words} ${more.said?.it ?? more.words}` } } : {}
  return { ...first, words: `${first.words} ${more.words}`, ...said, overridable: first.overridable && more.overridable }
}

/**
 * The refusal: 409 `conflict` as today, with every stop listed (the first one's words as the message). A page offers "Do it
 * anyway…" only when every issue may be passed.
 */
export class OverrideNeededError extends DomainError {
  override name = 'OverrideNeededError'
  constructor(refused: readonly CheckResult[]) {
    super('conflict', refused[0]?.words ?? said('This needs a reason to go ahead.', 'Per andare avanti serve un motivo.'), overrideIssues(refused))
  }
}

// ---- a plan's stops (owr-s4-ov4a; shared with S2's ov3 / ov5) ------------------------------------------------------------------

/**
 * A command that plans first (no tools yet: a preview reads the same plan) keeps the kit's stops among its problems: a stop not
 * passed is `override/<CODE>` (`check/<CODE>` when it may not be passed) in its words; a stop the override passes is dropped — the
 * command passes it after the plan (apps/factory-api platform/overrides passPlanOverrides), so its audit row carries `overridden`.
 */
export const planStopIssues = (checks: readonly CheckResult[], override: OverrideInput | null | undefined): Issue[] => overrideIssues(overrideOutcome(checks, override).refused)

/** Every problem of a plan may be passed (each `override/<CODE>`): the act answers the kit's 409, never a 400. */
export const onlyOverridable = (issues: readonly Issue[]): boolean => issues.length > 0 && issues.every((issue) => issue.path.startsWith(OVERRIDE_ISSUE) && issue.path.length > OVERRIDE_ISSUE.length)

/** Those problems as the kit's refusal (the page's window asks why for every code). */
export const overrideNeededOf = (issues: readonly Issue[]): OverrideNeededError =>
  new OverrideNeededError(issues.map((issue) => ({ code: issue.path.slice(OVERRIDE_ISSUE.length), words: issue.message, ...(issue.words ? { said: issue.words } : {}), overridable: true })))
