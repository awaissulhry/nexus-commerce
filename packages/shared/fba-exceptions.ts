/**
 * FBA v3 FB-13 — the exception engine: why a proposed send needs a person, as ONE code per card (boards F35 exception
 * cards, F36 exception window, F43 phone card, F30 "Needs you"). Spec: docs/fulfillment-redesign/fba-v3/plan-notes/
 * P1-backend.md FB-13; Owner rulings isr-v2/RULINGS.md O11 (money only inside the limits; any Amazon fee above €0 stops;
 * pallets always a person) and fba-v3/REVIEW-QUEUE.md FA 4 (over a € limit = the Owner, other limits = the role).
 *
 * Pure: nothing here reads, writes, books or sends. The run (apps/api fba-automation/run.service.ts) hands in the limit
 * checks it made (`checkFbaLimits`, @nexus/shared/fba-limits) and the card facts it has, and stores the answer on the
 * proposal (FbaAutomationProposal.exceptionCode / exceptions), so a card shows its exception as it was at the run.
 *
 * Every exception is a check that did not hold: `pass: false` (a STOP: the check failed) or `pass: null` (NEEDS_PERSON:
 * a fact nobody has yet). A fact left out of the facts is NEVER a pass: it gives its code with `pass: null`. A check
 * that held gives no exception.
 *
 * THE ORDER (FBA_EXCEPTION_CODES) is the order a card lists them and how its one code is picked:
 *   1. what makes every other number meaningless or that nobody may let through (data stale, the Amazon fee, hazmat);
 *   2. what the SKUs lack before Amazon can take them (no FNSKU, no case pack, weight not verified, prep owner);
 *   3. what the market lacks (partnered terms, the partnered carrier, capacity);
 *   4. what the send takes from own stock (own floor, a stuck inbound);
 *   5. the money limits, then the size limits (units, units a SKU, boxes, pallets, the pallet to a person);
 *   6. how it goes (manual box count, placement split, quote expired, not a working day).
 * `primaryException` = the first STOP in that order, else the first NEEDS_PERSON (a known failure outranks a missing
 * fact); null when the list is empty.
 *
 * Fixes: each code offers 2–3 fixes, the first is the one Nexus picks (`picked`). Each says what it does (`effect`, with
 * its € or units where the facts have them), who may pick it (OWNER | ROLE | NEVER) and its kind:
 *   SKIP_CARD · SKIP_LINES · SET_UNITS · RAISE_LIMIT · SET_PREP_OWNER · ACCEPT  — done in Nexus, no Amazon call;
 *   OPEN   — opens a page, nothing is decided on the card;
 *   QUOTE  — FB-17: ask Amazon for the send's options (the card becomes a plan; nothing is booked);
 *   BOOK   — FB-17: a person books the send's partnered carrier now (one money step, the € named first);
 *   LATER  — not built yet: `comesWith` is the sentence that says when, nothing happens before it. FB-18: "Book the
 *            pallet" (BOOK_PALLET) is a BOOK fix once the market's pallet path is confirmed AND the server's pallet switch
 *            is on (`market.palletQuotes`); a person books it, never Auto.
 */
import { fbaPalletsOffWords } from './fba-booking.js'
import { FBA_AUTO_LIMIT_RANGE, euros, limitWords, type FbaAutoLimitKey, type FbaLimitCheck, type FbaLimitOverride } from './fba-limits.js'

/* ── the codes ────────────────────────────────────────────────────────────────────────────────── */

/** In card order (see the header). */
export const FBA_EXCEPTION_CODES = [
  'DATA_STALE', 'AMAZON_FEE_NONZERO', 'HAZMAT',
  'NO_FNSKU', 'NO_CASE_PACK', 'WEIGHT_UNVERIFIED', 'PREP_OWNER',
  'TERMS_NOT_ACCEPTED', 'PCP_UNAVAILABLE', 'CAPACITY',
  'OWN_FLOOR', 'STUCK_INBOUND',
  'EUR_PER_SEND', 'EUR_PER_MONTH', 'UNITS_PER_SEND', 'UNITS_PER_SKU', 'BOXES_PER_SEND', 'PALLETS_PER_SEND', 'PALLET',
  'MANUAL_BOX_COUNT', 'PLACEMENT_SPLIT', 'QUOTE_EXPIRED', 'NOT_WORKING_DAY',
] as const
export type FbaExceptionCode = (typeof FBA_EXCEPTION_CODES)[number]
export const isFbaExceptionCode = (v: unknown): v is FbaExceptionCode => typeof v === 'string' && (FBA_EXCEPTION_CODES as readonly string[]).includes(v)

/** The card's heading (the boards' words). */
export const FBA_EXCEPTION_TITLES: Readonly<Record<FbaExceptionCode, string>> = Object.freeze({
  DATA_STALE: 'Data fresh', AMAZON_FEE_NONZERO: 'Amazon fee', HAZMAT: 'Hazmat',
  NO_FNSKU: 'Not listed', NO_CASE_PACK: 'No case pack', WEIGHT_UNVERIFIED: 'Weight not verified', PREP_OWNER: 'Prep',
  TERMS_NOT_ACCEPTED: 'Partnered terms', PCP_UNAVAILABLE: 'Partnered carrier', CAPACITY: 'Capacity',
  OWN_FLOOR: 'Own stock floor', STUCK_INBOUND: 'Inbound stuck',
  EUR_PER_SEND: '€ per send', EUR_PER_MONTH: '€ per month', UNITS_PER_SEND: 'Units per send', UNITS_PER_SKU: 'Units per SKU',
  BOXES_PER_SEND: 'Boxes', PALLETS_PER_SEND: 'Pallets', PALLET: 'Pallet',
  MANUAL_BOX_COUNT: 'Manual box count', PLACEMENT_SPLIT: 'Placement', QUOTE_EXPIRED: 'Quote expired', NOT_WORKING_DAY: 'Not a working day',
})

/**
 * Who may let a send through past this code: the Owner (€ limits, the partnered terms), anyone with the FBA role, or
 * nobody (the Amazon fee is fixed at €0; dangerous goods never go partnered; Auto never books on old numbers).
 */
export const FBA_EXCEPTION_OVERRIDE: Readonly<Record<FbaExceptionCode, FbaLimitOverride>> = Object.freeze({
  DATA_STALE: 'NEVER', AMAZON_FEE_NONZERO: 'NEVER', HAZMAT: 'NEVER',
  NO_FNSKU: 'ROLE', NO_CASE_PACK: 'ROLE', WEIGHT_UNVERIFIED: 'ROLE', PREP_OWNER: 'ROLE',
  TERMS_NOT_ACCEPTED: 'OWNER', PCP_UNAVAILABLE: 'ROLE', CAPACITY: 'ROLE',
  OWN_FLOOR: 'ROLE', STUCK_INBOUND: 'ROLE',
  EUR_PER_SEND: 'OWNER', EUR_PER_MONTH: 'OWNER', UNITS_PER_SEND: 'ROLE', UNITS_PER_SKU: 'ROLE', BOXES_PER_SEND: 'ROLE',
  PALLETS_PER_SEND: 'ROLE', PALLET: 'ROLE',
  MANUAL_BOX_COUNT: 'ROLE', PLACEMENT_SPLIT: 'ROLE', QUOTE_EXPIRED: 'ROLE', NOT_WORKING_DAY: 'ROLE',
})

/** The PR that made booking, quoting and voiding real (FB-17); the fixes still to come name their own PR. */
export const FBA_EXCEPTION_LATER = 'FB-17'
/** "Split in two sends": the lead's pick is after go-live (12-15). A sentence for the screen, like the pallet words. */
export const FBA_EXCEPTION_AFTER_GO_LIVE = 'Comes after go-live'
/** Not planned in a PR yet. */
export const FBA_EXCEPTION_NOT_PLANNED = 'Comes in a later build'

/* ── the fixes ────────────────────────────────────────────────────────────────────────────────── */

export const FBA_FIX_KINDS = ['SKIP_CARD', 'SKIP_LINES', 'SET_UNITS', 'RAISE_LIMIT', 'SET_PREP_OWNER', 'ACCEPT', 'OPEN', 'QUOTE', 'BOOK', 'LATER'] as const
export type FbaFixKind = (typeof FBA_FIX_KINDS)[number]

/** Where an OPEN fix goes (the web maps it to its page). */
export type FbaFixPage = 'LISTING' | 'CASE_PACK' | 'WEIGH' | 'FBA_SETTINGS' | 'REPLENISHMENT' | 'INBOUND' | 'RUN_LOG' | 'RULE'

export interface FbaExceptionFix {
  /** Unique within the code: APPROVE_ONCE, SET_UNITS, RAISE_LIMIT, LEAVE_OUT, SKIP_TODAY, OPEN_LISTING, … */
  id: string
  kind: FbaFixKind
  /** The button. */
  words: string
  /** What it does / costs, under the button. */
  effect: string
  who: FbaLimitOverride
  /** The fix Nexus picks (blue on the card): the first. */
  picked: boolean
  /** The send stays inside every limit after it: true / false / null = not known. */
  insideLimits: boolean | null
  /** LATER: the sentence that says when it comes, or for BOOK_PALLET the pallet switch that is off ("Pallets are off
   *  for this market: …", fbaPalletsOffWords). */
  comesWith: string | null
  /** RAISE_LIMIT: the limit and its new value. */
  limitKey?: FbaAutoLimitKey
  to?: number
  /** SKIP_LINES / SET_UNITS / SET_PREP_OWNER: the SKUs (and SET_UNITS: their new units). */
  lines?: Array<{ sku: string; units?: number }>
  /** OPEN: the page. */
  page?: FbaFixPage
}

export interface FbaException {
  code: FbaExceptionCode
  title: string
  /** false = the check failed (STOP); null = a fact nobody has yet (NEEDS_PERSON). */
  pass: false | null
  state: 'STOP' | 'NEEDS_PERSON'
  override: FbaLimitOverride
  /** One sentence: what failed or what is not known. */
  words: string
  limit: number | null
  value: number | null
  /** The SKUs it is about ([] = the whole send). */
  skus: string[]
  fixes: FbaExceptionFix[]
  /** When the options this exception rests on end (Amazon's quote), ISO; null = not known. */
  expiresAt: string | null
}

/* ── the facts ────────────────────────────────────────────────────────────────────────────────── */

/** A fact as a list of SKUs: [] = none has the problem; null / undefined = not known (NEEDS_PERSON). */
type SkuList = ReadonlyArray<string> | null | undefined

export interface FbaExceptionFacts {
  /** The limit checks the send went through (`checkFbaLimits(...).checks`); absent = not checked → every limit NEEDS_PERSON. */
  checks?: ReadonlyArray<Pick<FbaLimitCheck, 'code' | 'limit' | 'value' | 'pass' | 'words'>> | null
  /** The send's active lines, for the fixes' numbers. keepFloorUnits = the most this line may send and keep the own floor. */
  lines?: ReadonlyArray<{ sku: string; units: number; keepFloorUnits?: number | null }>
  /** SKUs with no FNSKU (no Amazon listing in the market). */
  noFnsku?: SkuList
  /** SKUs with no case-pack template. */
  noCasePack?: SkuList
  /** SKUs whose case weight was never verified by weighing a case. */
  weightUnverified?: SkuList
  /** SKUs marked as dangerous goods (UN number or class). */
  hazmat?: SkuList
  /** Prep owner per SKU: AMAZON (Amazon preps and charges), unset (nobody said). */
  prep?: { amazon: ReadonlyArray<string>; unset: ReadonlyArray<string> } | null
  /** SKUs left off the send because their inbound is stuck. */
  stuckInbound?: ReadonlyArray<{ sku: string; since: string }> | null
  /** The market's FBA settings (FB-10 `marketReadiness`). */
  market?: {
    termsAccepted: boolean
    palletConfirmed: boolean
    /** FB-18: the server switch NEXUS_ENABLE_FBA_PALLET_QUOTES=1. With it AND `palletConfirmed`, "Book the pallet" is a
     *  real BOOK fix (a person, never Auto); otherwise it stays LATER. Absent = off. */
    palletQuotes?: boolean
    /** API | BARCODE_2D | MANUAL. */
    boxContentMode: string
    capacity: { month: string; stale: boolean; staleDays: number } | null
  } | null
  /** The partnered carrier's quote (FB-17): partnered = Amazon offered a partnered carrier; expiresAt = its options end. */
  carrier?: { partnered: boolean; expiresAt?: string | null } | null
  /** Amazon's placement (FB-17): how many shipments the cheapest option makes, and the most the rule allows. */
  placement?: { shipments: number; max: number } | null
  /** The Italian working-day rule (FB-17): a working day starts inside the void window. */
  workingDay?: { ok: boolean; words?: string } | null
  /** The instant the facts are from, ISO (the quote's expiry, the next month's name). Default: now. */
  now?: string
}

/* ── words ────────────────────────────────────────────────────────────────────────────────────── */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const list = (skus: ReadonlyArray<string>, n = 3) => `${skus.slice(0, n).join(', ')}${skus.length > n ? ` +${skus.length - n}` : ''}`
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const known = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** The month after the facts' instant (Europe/Rome is close enough for a month name: the 1st is never ambiguous here). */
function nextMonth(nowIso: string): { short: string; name: string } {
  const now = new Date(nowIso)
  const m = (now.getUTCMonth() + 1) % 12
  return { short: MONTHS[m], name: MONTH_NAMES[m] }
}

/** A raise that covers `value`: € a send to the next €50, € a month to the next €100, units to the next 10, the rest
 *  to the value itself (boards: €312.40 → €350, €1,538.40 → €1,600, 168 → 170). null when that is out of range. */
export function fbaRaiseTo(key: FbaAutoLimitKey, value: number): number | null {
  const step = key === 'sendEurCents' ? 5_000 : key === 'monthEurCents' ? 10_000 : key === 'sendUnits' || key === 'skuUnits' ? 10 : 1
  const to = Math.ceil(value / step) * step
  return to <= FBA_AUTO_LIMIT_RANGE[key].max ? to : null
}

/* ── fix builders ─────────────────────────────────────────────────────────────────────────────── */

const fix = (id: string, kind: FbaFixKind, words: string, effect: string, who: FbaLimitOverride, more: Partial<FbaExceptionFix> = {}): FbaExceptionFix => ({
  id, kind, words, effect, who, picked: false, insideLimits: null, comesWith: null, ...more,
})
/** Not built yet: says when it comes. */
const later = (id: string, words: string, effect: string, who: FbaLimitOverride, comesWith: string, more: Partial<FbaExceptionFix> = {}) =>
  fix(id, 'LATER', words, `${effect} · ${comesWith.charAt(0).toLowerCase()}${comesWith.slice(1)}`, who, { comesWith, ...more })
/** FB-17: ask Amazon for the send's options (the card becomes a plan; nothing is booked). */
const quote = (id: string, words: string, effect: string, who: FbaLimitOverride = 'ROLE', more: Partial<FbaExceptionFix> = {}) => fix(id, 'QUOTE', words, effect, who, more)
/** FB-17: a person books the send now (the € named first). */
const book = (id: string, words: string, effect: string, who: FbaLimitOverride, more: Partial<FbaExceptionFix> = {}) => fix(id, 'BOOK', words, effect, who, more)
const open = (id: string, page: FbaFixPage, words: string, effect: string, who: FbaLimitOverride = 'ROLE') => fix(id, 'OPEN', words, effect, who, { page })
const leaveOut = (skus: ReadonlyArray<string>, effect = 'send the rest now') =>
  fix('LEAVE_OUT', 'SKIP_LINES', `Leave ${skus.length === 1 ? 'it' : 'them'} out`, effect, 'ROLE', { lines: skus.map((sku) => ({ sku })) })
const skipToday = (effect = 'nothing is sent; the next run proposes again') => fix('SKIP_TODAY', 'SKIP_CARD', 'Skip today', effect, 'ROLE', { insideLimits: true })
const raise = (key: FbaAutoLimitKey, value: number | null): FbaExceptionFix[] => {
  const to = known(value) ? fbaRaiseTo(key, value) : null
  // A fix that raises a limit is the Owner's (F35 footnote), whatever the limit.
  return to === null ? [] : [fix('RAISE_LIMIT', 'RAISE_LIMIT', `Raise the limit to ${limitWords(key, to)}${key === 'sendEurCents' ? ' a send' : key === 'monthEurCents' ? ' a month' : key === 'skuUnits' ? ' a SKU' : ''}`, 'Owner · counts for every send from tonight', 'OWNER', { limitKey: key, to })]
}

/* ── the engine ───────────────────────────────────────────────────────────────────────────────── */

type Draft = Omit<FbaException, 'title' | 'state' | 'override' | 'fixes' | 'expiresAt' | 'limit' | 'value' | 'skus'> & {
  limit?: number | null; value?: number | null; skus?: string[]; fixes: FbaExceptionFix[]; expiresAt?: string | null
}

/**
 * The exceptions of one send, in card order, at most one per code. Empty = nothing needs a person (and only then may a
 * send ever go by itself — FB-17).
 */
export function fbaExceptionsFor(facts: FbaExceptionFacts): FbaException[] {
  const now = facts.now ?? new Date().toISOString()
  const out = new Map<FbaExceptionCode, Draft>()
  const put = (code: FbaExceptionCode, d: Draft) => { if (!out.has(code)) out.set(code, d) }
  const lines = facts.lines ?? []
  const quoteEnds = facts.carrier?.expiresAt ?? null

  /* the limit checks ─────────────────────────────────────────────────────────── */
  const checks = facts.checks
  const check = (code: string) => checks?.find((c) => c.code === code)
  const notChecked = (code: FbaExceptionCode, what: string) => put(code, { code, pass: null, words: `Limits not checked: ${what} not known`, fixes: [skipToday()] })
  if (!checks) {
    notChecked('DATA_STALE', 'the age of the FBA stock read'); notChecked('AMAZON_FEE_NONZERO', 'the Amazon fee'); notChecked('CAPACITY', 'capacity')
    notChecked('OWN_FLOOR', 'the own floor'); notChecked('EUR_PER_SEND', '€ per send'); notChecked('EUR_PER_MONTH', '€ per month')
    notChecked('UNITS_PER_SEND', 'units per send'); notChecked('UNITS_PER_SKU', 'units per SKU'); notChecked('BOXES_PER_SEND', 'boxes')
    notChecked('PALLETS_PER_SEND', 'pallets')
  }
  const open1 = (code: string) => { const c = check(code); return c && c.pass !== true ? c : undefined }
  // FB-18: "Book the pallet" is a real BOOK fix (a person, the role) only with the market's pallet path confirmed AND the
  // server's pallet switch on; otherwise it stays LATER with its words.
  const palletOff = fbaPalletsOffWords({ confirmed: facts.market?.palletConfirmed === true, quotesOn: facts.market?.palletQuotes === true })
  const bookPallet = (words: string, effect: string) => (!palletOff
    ? book('BOOK_PALLET', words, `${effect} · a person books it, never Auto`, 'ROLE')
    : fix('BOOK_PALLET', 'LATER', words, `${effect} · ${palletOff}`, 'ROLE', { comesWith: palletOff }))

  const data = open1('DATA_FRESH')
  if (data) {
    put('DATA_STALE', {
      code: 'DATA_STALE', pass: data.pass === false ? false : null, words: data.pass === false ? `${data.words}. Auto never books on old numbers.` : data.words,
      limit: data.limit, value: data.value,
      fixes: [later('RUN_NOW', 'Run now', 'reads Amazon first, then runs', 'ROLE', FBA_EXCEPTION_NOT_PLANNED), open('OPEN_RUN_LOG', 'RUN_LOG', 'Run log', 'see the failed reads'), skipToday()],
    })
  }

  const fee = open1('AMAZON_FEE')
  if (fee) {
    const amazonPrep = facts.prep?.amazon ?? []
    put('AMAZON_FEE_NONZERO', {
      code: 'AMAZON_FEE_NONZERO', pass: fee.pass === false ? false : null,
      words: fee.pass === false ? `${fee.words}. Any fee above €0 stops Auto; nothing was booked.` : `${fee.words} (Nexus reads Amazon's fees when it plans the send)`,
      limit: fee.limit, value: fee.value, skus: [...amazonPrep],
      fixes: [
        ...(amazonPrep.length ? [fix('PREP_BY_US', 'SET_PREP_OWNER', 'We prep them · €0', `sets prep owner = us for ${plural(amazonPrep.length, 'SKU')}`, 'ROLE', { lines: amazonPrep.map((sku) => ({ sku })), insideLimits: null })] : []),
        book('ACCEPT_FEE_ONCE', known(fee.value) ? `Accept ${euros(fee.value)} once` : 'Accept the fee once', 'books this send only; the €0 stop stays', 'OWNER'),
        amazonPrep.length ? leaveOut(amazonPrep, 'send the other SKUs now') : skipToday(),
      ],
    })
  }

  /* the SKUs ─────────────────────────────────────────────────────────────────── */
  const skuCode = (code: FbaExceptionCode, skus: SkuList, unknownWords: string, words: (s: ReadonlyArray<string>) => string, fixes: (s: ReadonlyArray<string>) => FbaExceptionFix[]) => {
    if (skus === null || skus === undefined) put(code, { code, pass: null, words: unknownWords, fixes: [skipToday()] })
    else if (skus.length) put(code, { code, pass: false, words: words(skus), skus: [...skus], fixes: fixes(skus) })
  }
  skuCode('HAZMAT', facts.hazmat, 'Dangerous goods not checked for these SKUs',
    (s) => `${list(s)} ${s.length === 1 ? 'is' : 'are'} dangerous goods: they never go with a partnered carrier in the EU, and Auto does not book other carriers.`,
    (s) => [quote('OWN_CARRIER', 'Book our own carrier', 'Amazon\'s options to the plan window; a person picks the carrier'), leaveOut(s, 'the rest is booked')])
  skuCode('NO_FNSKU', facts.noFnsku, 'FNSKUs not checked for these SKUs',
    (s) => `${list(s)} ${s.length === 1 ? 'has' : 'have'} no FNSKU: Amazon has no listing, so there is no plan line.`,
    (s) => [open('OPEN_LISTING', 'LISTING', 'Create the listing', 'Listings › product studio'), leaveOut(s, 'until it is listed')])
  skuCode('NO_CASE_PACK', facts.noCasePack, 'Case packs not checked for these SKUs',
    (s) => `The rule sends cartons, but ${list(s)} ${s.length === 1 ? 'has' : 'have'} no case pack.`,
    (s) => [open('OPEN_CASE_PACK', 'CASE_PACK', 'Add case pack', 'FBA › case packs'), fix('SEND_LOOSE', 'ACCEPT', 'Send loose this time', 'in a mixed carton', 'ROLE'), leaveOut(s, 'until a case pack is set')])
  skuCode('WEIGHT_UNVERIFIED', facts.weightUnverified, 'Case weights not checked for these SKUs',
    (s) => `The case weight of ${list(s)} comes from the template; nobody weighed a real case. Amazon re-rates wrong weights.`,
    (s) => [open('OPEN_WEIGH', 'WEIGH', 'Weigh one case', 'Pack & weigh'), fix('USE_TEMPLATE_WEIGHT', 'ACCEPT', 'Use the template weight', 'this send only', 'ROLE'), leaveOut(s)])
  if (facts.prep === null || facts.prep === undefined) {
    put('PREP_OWNER', { code: 'PREP_OWNER', pass: null, words: 'Prep owner not checked for these SKUs', fixes: [skipToday()] })
  } else if (facts.prep.amazon.length || facts.prep.unset.length) {
    const amazon = facts.prep.amazon
    const unset = facts.prep.unset
    const skus = [...amazon, ...unset]
    put('PREP_OWNER', {
      code: 'PREP_OWNER', pass: amazon.length ? false : null, skus,
      words: amazon.length ? `Prep owner Amazon for ${list(amazon)}: Amazon charges for the prep, and any fee above €0 stops Auto.`
        : `No prep owner set for ${list(unset)}: a person says who preps.`,
      fixes: [
        fix('PREP_BY_US', 'SET_PREP_OWNER', 'We prep them · €0', `sets prep owner = us for ${plural(skus.length, 'SKU')}`, 'ROLE', { lines: skus.map((sku) => ({ sku })) }),
        book('ACCEPT_FEE_ONCE', 'Accept the Amazon prep once', 'books this send only', 'OWNER'),
        leaveOut(skus, 'send the other SKUs now'),
      ],
    })
  }

  /* the market ───────────────────────────────────────────────────────────────── */
  const market = facts.market
  if (!market) {
    put('TERMS_NOT_ACCEPTED', { code: 'TERMS_NOT_ACCEPTED', pass: null, words: 'The market\'s FBA settings were not read', fixes: [open('OPEN_SETTINGS', 'FBA_SETTINGS', 'FBA settings', 'per market', 'OWNER'), skipToday()] })
  } else if (!market.termsAccepted) {
    put('TERMS_NOT_ACCEPTED', {
      code: 'TERMS_NOT_ACCEPTED', pass: false, words: 'The partnered-carrier terms are not ticked for this market: Auto books no partnered carrier.',
      fixes: [open('OPEN_SETTINGS', 'FBA_SETTINGS', 'Tick the terms', 'Owner · after accepting them in Seller Central', 'OWNER'), quote('OWN_CARRIER', 'Book our own carrier', 'Amazon\'s options to the plan window; a person picks the carrier'), skipToday()],
    })
  }
  if (!facts.carrier) {
    put('PCP_UNAVAILABLE', {
      code: 'PCP_UNAVAILABLE', pass: null, words: 'No partnered carrier offer read from Amazon yet',
      fixes: [quote('ASK_AMAZON', 'Read the carrier options', 'from Amazon; nothing is booked'), quote('OWN_CARRIER', 'Book our own carrier', 'Amazon\'s options to the plan window; a person picks the carrier'), skipToday()],
    })
  } else if (!facts.carrier.partnered) {
    put('PCP_UNAVAILABLE', {
      code: 'PCP_UNAVAILABLE', pass: false, words: 'Amazon offered no partnered carrier for this send.', expiresAt: quoteEnds,
      fixes: [quote('OWN_CARRIER', 'Book our own carrier', 'Amazon\'s options to the plan window; a person picks the carrier'), fix('ASK_AGAIN', 'SKIP_CARD', 'Ask again tomorrow', 'options change daily', 'ROLE')],
    })
  }
  const cap = open1('CAPACITY')
  const capMonth = market?.capacity
  if (cap || (market && (!capMonth || capMonth.stale))) {
    const nm = nextMonth(now)
    const words = !market ? cap!.words
      : !capMonth ? 'No capacity typed for this month: a send that may not fit waits for a person.'
        : capMonth.stale ? `Capacity typed ${capMonth.staleDays} d ago (older than 35 d): type it again from Seller Central.`
          : cap!.words
    put('CAPACITY', {
      code: 'CAPACITY', pass: cap?.pass === false ? false : null, words, limit: cap?.limit ?? null, value: cap?.value ?? null,
      fixes: [
        ...(cap?.pass === false ? [later('SEND_WHAT_FITS', 'Send what fits', 'the rest on the 1st', 'ROLE', FBA_EXCEPTION_NOT_PLANNED)] : []),
        fix('WAIT_MONTH', 'SKIP_CARD', `Send on 1 ${nm.short}`, `${nm.name} limit`, 'ROLE'),
        open('OPEN_SETTINGS', 'FBA_SETTINGS', 'Update the limit', 'if Seller Central changed it', 'OWNER'),
      ],
    })
  }

  /* own stock ────────────────────────────────────────────────────────────────── */
  const floor = open1('OWN_FLOOR')
  if (floor) {
    const keep = lines.filter((l) => known(l.keepFloorUnits) && l.keepFloorUnits! < l.units)
    put('OWN_FLOOR', {
      code: 'OWN_FLOOR', pass: floor.pass === false ? false : null, words: floor.words, limit: floor.limit, value: floor.value,
      skus: keep.map((l) => l.sku),
      fixes: [
        ...(keep.length ? [fix('SET_UNITS', 'SET_UNITS', keep.length === 1 ? `Send ${keep[0].keepFloorUnits} · keeps the floor` : 'Send less · keeps the floor',
          keep.map((l) => `${l.sku} ${l.units} → ${l.keepFloorUnits} u`).join(' · '), 'ROLE', { lines: keep.map((l) => ({ sku: l.sku, units: Math.max(0, Math.floor(l.keepFloorUnits!)) })), insideLimits: null })] : []),
        ...(floor.pass === false ? [fix('ACCEPT_ONCE', 'ACCEPT', 'Send anyway', 'own stock goes below the floor', 'ROLE')] : []),
        open('OPEN_REPLENISHMENT', 'REPLENISHMENT', 'Order more', 'Replenishment › suggestion'),
      ],
    })
  }
  if (facts.stuckInbound === null || facts.stuckInbound === undefined) {
    put('STUCK_INBOUND', { code: 'STUCK_INBOUND', pass: null, words: 'Stuck inbound shipments not checked', fixes: [skipToday()] })
  } else if (facts.stuckInbound.length) {
    const stuck = facts.stuckInbound
    put('STUCK_INBOUND', {
      code: 'STUCK_INBOUND', pass: false, skus: stuck.map((s) => s.sku),
      words: `${list(stuck.map((s) => `${s.sku} (since ${s.since.slice(0, 10)})`), 2)}: inbound stuck at Amazon, left off this send.`,
      fixes: [open('OPEN_INBOUND', 'INBOUND', 'Open the shipment', 'Inbound › in transit'), fix('ACCEPT_ONCE', 'ACCEPT', 'Send without them', 'they stay off this send', 'ROLE')],
    })
  }

  /* money ────────────────────────────────────────────────────────────────────── */
  const send = open1('EUR_PER_SEND')
  if (send) {
    put('EUR_PER_SEND', send.pass === false ? {
      code: 'EUR_PER_SEND', pass: false, limit: send.limit, value: send.value, expiresAt: quoteEnds,
      words: `Stopped at the price: Amazon quoted ${euros(send.value!)}; your limit is ${euros(send.limit!)} a send (${euros(send.value! - send.limit!)} over). Nothing was booked.`,
      fixes: [
        book('APPROVE_ONCE', `Approve once · book ${euros(send.value!)}`, 'this send only; the limit stays · void free until Amazon\'s deadline', 'OWNER', { insideLimits: false }),
        later('SEND_LESS', 'Send fewer cartons', `down to ${euros(send.limit!)} or less`, 'ROLE', FBA_EXCEPTION_NOT_PLANNED, { insideLimits: true }),
        ...raise('sendEurCents', send.value),
      ],
    } : {
      code: 'EUR_PER_SEND', pass: null, limit: send.limit, value: null, words: `${send.words}: Nexus asks Amazon for the carrier quote when it plans the send`,
      fixes: [quote('GET_QUOTE', 'Get the carrier quote', 'from Amazon; nothing is booked'), skipToday()],
    })
  }
  const month = open1('EUR_PER_MONTH')
  if (month) {
    const nm = nextMonth(now)
    const estimate = check('EUR_PER_SEND')?.value
    put('EUR_PER_MONTH', month.pass === false ? {
      code: 'EUR_PER_MONTH', pass: false, limit: month.limit, value: month.value, expiresAt: quoteEnds,
      words: `This send would bring the month to ${euros(month.value!)}; your limit is ${euros(month.limit!)} a month.`,
      fixes: [
        book('APPROVE_ONCE', known(estimate) ? `Approve once · ${euros(estimate)}` : 'Approve once', `the month ends at ${euros(month.value!)}`, 'OWNER', { insideLimits: false }),
        fix('WAIT_MONTH', 'SKIP_CARD', `Send on 1 ${nm.short}`, 'the new month starts at €0', 'ROLE', { insideLimits: true }),
        ...raise('monthEurCents', month.value),
      ],
    } : {
      code: 'EUR_PER_MONTH', pass: null, limit: month.limit, value: month.value, words: month.words,
      fixes: [quote('GET_QUOTE', 'Get the carrier quote', 'from Amazon; nothing is booked'), skipToday()],
    })
  }

  /* size ─────────────────────────────────────────────────────────────────────── */
  const units = open1('UNITS_PER_SEND')
  if (units) {
    put('UNITS_PER_SEND', {
      code: 'UNITS_PER_SEND', pass: units.pass === false ? false : null, limit: units.limit, value: units.value, words: units.words,
      fixes: [fix('ACCEPT_ONCE', 'ACCEPT', known(units.value) ? `Approve ${units.value} u once` : 'Approve once', 'this send only; the limit stays', 'ROLE', { insideLimits: false }), ...raise('sendUnits', units.value), skipToday()],
    })
  }
  const sku = open1('UNITS_PER_SKU')
  if (sku) {
    const max = sku.limit ?? 0
    const over = lines.filter((l) => l.units > max)
    put('UNITS_PER_SKU', {
      code: 'UNITS_PER_SKU', pass: sku.pass === false ? false : null, limit: sku.limit, value: sku.value, skus: over.map((l) => l.sku),
      words: over.length === 1 ? `The forecast needs ${over[0].units} units of ${over[0].sku}; your limit is ${max} a SKU in one send. The rest of the send is inside.` : sku.words,
      fixes: [
        ...(over.length ? [fix('SET_UNITS', 'SET_UNITS', `Send ${max} now`, `${over.map((l) => `${l.sku} ${l.units} → ${max} u`).join(' · ')} · rest next run`, 'ROLE', { lines: over.map((l) => ({ sku: l.sku, units: max })), insideLimits: null })] : []),
        fix('ACCEPT_ONCE', 'ACCEPT', known(sku.value) ? `Approve ${sku.value} once` : 'Approve once', 'this send only; the limit stays', 'ROLE', { insideLimits: false }),
        ...raise('skuUnits', sku.value),
      ],
    })
  }
  const boxes = open1('BOXES_PER_SEND')
  if (boxes) {
    put('BOXES_PER_SEND', boxes.pass === false ? {
      code: 'BOXES_PER_SEND', pass: false, limit: boxes.limit, value: boxes.value,
      words: `${plural(boxes.value!, 'box', 'boxes')}; your limit is ${plural(boxes.limit!, 'box', 'boxes')}.`,
      fixes: [
        bookPallet('Book 1 pallet', 'one pallet may carry it all for less'),
        fix('ACCEPT_ONCE', 'ACCEPT', `Approve ${plural(boxes.value!, 'box', 'boxes')} once`, 'this send only; the limit stays', 'ROLE', { insideLimits: false }),
        later('SPLIT', 'Split in two sends', 'two days apart', 'ROLE', FBA_EXCEPTION_AFTER_GO_LIVE),
      ],
    } : {
      code: 'BOXES_PER_SEND', pass: null, limit: boxes.limit, value: null, words: boxes.words,
      fixes: [open('OPEN_CASE_PACK', 'CASE_PACK', 'Add case packs', 'so Nexus can count the boxes'), skipToday()],
    })
  }
  const pallets = open1('PALLETS_PER_SEND')
  if (pallets && (pallets.pass === false || !known(pallets.value))) {
    put('PALLETS_PER_SEND', {
      code: 'PALLETS_PER_SEND', pass: pallets.pass === false ? false : null, limit: pallets.limit, value: pallets.value,
      words: pallets.pass === false ? pallets.words : `${pallets.words} (parcel or pallet is known once Amazon quotes)`,
      fixes: pallets.pass === false
        ? [later('SPLIT', 'Split in two sends', 'two days apart', 'ROLE', FBA_EXCEPTION_AFTER_GO_LIVE), fix('ACCEPT_ONCE', 'ACCEPT', `Approve ${plural(pallets.value!, 'pallet')} once`, 'this send only', 'ROLE', { insideLimits: false }), ...raise('sendPallets', pallets.value)]
        : [skipToday()],
    })
  } else if (pallets) {
    // Within the limit, a pallet always goes to a person (O11); unconfirmed pallet path stops.
    const unconfirmed = market && !market.palletConfirmed
    put('PALLET', {
      code: 'PALLET', pass: unconfirmed ? false : null, limit: pallets.limit, value: pallets.value,
      words: unconfirmed ? `${pallets.words}; the pallet path is not confirmed for this market.` : pallets.words,
      fixes: [bookPallet('Book the pallet', 'a person confirms'), ...(unconfirmed ? [open('OPEN_SETTINGS', 'FBA_SETTINGS', 'Confirm the pallet path', 'Owner', 'OWNER')] : []), skipToday()],
    })
  }

  /* how it goes ──────────────────────────────────────────────────────────────── */
  if (market && market.boxContentMode !== 'API' && market.boxContentMode !== 'BARCODE_2D') {
    put('MANUAL_BOX_COUNT', {
      code: 'MANUAL_BOX_COUNT', pass: false, words: 'Box contents would be counted by hand at Amazon (a fee per unit).',
      fixes: [open('OPEN_SETTINGS', 'FBA_SETTINGS', 'Send box contents by API', 'FBA settings › box content'), fix('ACCEPT_ONCE', 'ACCEPT', 'Accept once', 'this send only', 'ROLE')],
    })
  } else if (!market) {
    put('MANUAL_BOX_COUNT', { code: 'MANUAL_BOX_COUNT', pass: null, words: 'Box content mode not read', fixes: [skipToday()] })
  }
  if (!facts.placement) {
    put('PLACEMENT_SPLIT', {
      code: 'PLACEMENT_SPLIT', pass: null, words: 'Amazon\'s placement options not read yet: Nexus asks Amazon when it plans the send',
      fixes: [quote('ASK_AMAZON', 'Read the placement options', 'from Amazon; nothing is booked'), skipToday()],
    })
  } else if (facts.placement.shipments > facts.placement.max) {
    put('PLACEMENT_SPLIT', {
      code: 'PLACEMENT_SPLIT', pass: false, limit: facts.placement.max, value: facts.placement.shipments, expiresAt: quoteEnds,
      words: `Every option Amazon gave splits into ${plural(facts.placement.shipments, 'shipment')}; Auto allows at most ${facts.placement.max}.`,
      fixes: [
        book('APPROVE_SPLIT', `Approve ${plural(facts.placement.shipments, 'shipment')}`, 'books it once', 'ROLE'),
        fix('ASK_AGAIN', 'SKIP_CARD', 'Ask again tomorrow', 'options change daily', 'ROLE'),
        open('OPEN_RULE', 'RULE', `Let it go to ${facts.placement.shipments}`, 'change the rule'),
      ],
    })
  }
  if (facts.carrier?.expiresAt && new Date(facts.carrier.expiresAt).getTime() <= new Date(now).getTime()) {
    put('QUOTE_EXPIRED', {
      code: 'QUOTE_EXPIRED', pass: false, expiresAt: facts.carrier.expiresAt, words: `Amazon's options ended ${facts.carrier.expiresAt.slice(0, 16).replace('T', ' ')} UTC; nothing was booked.`,
      fixes: [quote('REQUOTE', 'Ask Amazon again', 'new options, new prices; nothing is booked'), skipToday()],
    })
  }
  if (!facts.workingDay) {
    put('NOT_WORKING_DAY', {
      code: 'NOT_WORKING_DAY', pass: null, words: 'Not checked yet: Auto books only when a working day starts inside Amazon\'s void window.',
      fixes: [skipToday()],
    })
  } else if (!facts.workingDay.ok) {
    put('NOT_WORKING_DAY', {
      code: 'NOT_WORKING_DAY', pass: false, words: facts.workingDay.words ?? 'No working day starts inside the 24 h void window.',
      fixes: [book('BOOK_NOW', 'Book now', 'a person books it; the void window is Amazon\'s', 'ROLE'), skipToday()],
    })
  }

  return FBA_EXCEPTION_CODES.flatMap((code): FbaException[] => {
    const d = out.get(code)
    if (!d) return []
    const fixes = d.fixes.map((f, i) => ({ ...f, picked: i === 0 }))
    return [{
      code, title: FBA_EXCEPTION_TITLES[code], pass: d.pass, state: d.pass === false ? 'STOP' : 'NEEDS_PERSON', override: FBA_EXCEPTION_OVERRIDE[code],
      words: d.words, limit: d.limit ?? null, value: d.value ?? null, skus: d.skus ?? [], fixes, expiresAt: d.expiresAt ?? null,
    }]
  })
}

/** The one code the card shows: the first STOP in card order, else the first NEEDS_PERSON; null = none. */
export function primaryException<T extends Pick<FbaException, 'code' | 'pass'>>(exceptions: readonly T[]): T | null {
  const ordered = [...exceptions].sort((a, b) => FBA_EXCEPTION_CODES.indexOf(a.code) - FBA_EXCEPTION_CODES.indexOf(b.code))
  return ordered.find((e) => e.pass === false) ?? ordered[0] ?? null
}

/** The codes that come from the limit check (the rest come from the card's facts). */
export const FBA_LIMIT_EXCEPTION_CODES: readonly FbaExceptionCode[] = [
  'DATA_STALE', 'AMAZON_FEE_NONZERO', 'CAPACITY', 'OWN_FLOOR', 'EUR_PER_SEND', 'EUR_PER_MONTH', 'UNITS_PER_SEND', 'UNITS_PER_SKU',
  'BOXES_PER_SEND', 'PALLETS_PER_SEND', 'PALLET',
]

/** Exceptions as stored (FbaAutomationProposal.exceptions): the well-formed ones, in card order. */
export function fbaExceptionsOf(stored: unknown): FbaException[] {
  if (!Array.isArray(stored)) return []
  return (stored as FbaException[])
    .filter((e) => e && typeof e === 'object' && isFbaExceptionCode(e.code) && Array.isArray(e.fixes))
    .sort((a, b) => FBA_EXCEPTION_CODES.indexOf(a.code) - FBA_EXCEPTION_CODES.indexOf(b.code))
}
