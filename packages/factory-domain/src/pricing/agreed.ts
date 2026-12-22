import { Dec, type Decimal } from '../tax/decimal'
import { PORTAL_AGREED_FILTERS } from '../views/filters/lists/portal' // N33
import { rowTest, type Ask } from '../views/filters/spec' // N33

/**
 * owr-s4-2 step 2.1 — THE AGREED PRICES' RULES, pure (no database): what a typed price, a quantity step, a percent and a wish may be,
 * which steps a customer's year starts with, where a new step starts, what state a typed price takes, and the words of every refusal
 * in English and Italian (the design's words: prototype core.js `plSet`, `plBreak`, `plAddTier`, `plDelTier`, `plBulkPct`, `plAsk`;
 * app.js 99, 201-202, 218, 278; apps/factory-web messages agreed-prices.json "refused.*", word for word). apps/factory-api
 * modules/pricing applies them before every write; the database's guards (…_owr_book_prices_guards) have the last word.
 *
 *   A price          more than 0 and at most 999,999 per piece, at most 6 decimals (Decimal(18,6)): "Type a number, or a sum like
 *                    =500+20." (the sum itself is worked out on typing; only its result is kept — S4 lead answer 5).
 *   The steps        a customer's year holds at least two quantity steps; the first starts at 1 piece and each next one starts later
 *                    than the one before ("A step must be more than the step before it and less than the next one."). A step's
 *                    "up to" is the next step's first quantity − 1; the last step is open ("101 and more").
 *   A new step       after the last one: its first quantity is the last step's + 50, or + 100 from 101 pieces on (plAddTier). The
 *                    customer adds one too (owr-s4-9, walk 17): the same quantity, and an ask with no wish on every row at it.
 *   A step out       only while more than two remain, never the open last one; its quantities go to the step after it (plDelTier).
 *   A percent        above −100 (the design's words: "from -99") and at most 1000, never 0 (raiseByPct of the pricelists).
 *   A typed price    is the factory's OFFER; it is AGREED at once when it equals the customer's open wish on that cell (plSet). A
 *                    tick on an asked price agrees the wish (plYes).
 */

/** A price is at most this much per piece (design round 36, QA W1-28). */
export const AGREED_PRICE_MAX = '999999'

/** The steps a customer's year starts with: "1 – 50 · 51 – 100 · 101 and more" (prototype plistOf: breaks [50, 100, null]). */
export const DEFAULT_STEP_FROMS: readonly number[] = Object.freeze([1, 51, 101])

/** A customer's year keeps at least this many steps. */
export const MIN_STEPS = 2

/** Agreed prices are in euros only (S4 lead answer 7). */
export const AGREED_CURRENCY = 'EUR' as const

/** The years an agreed price may name (the database's range check). */
export const AGREED_YEAR_MIN = 2000
export const AGREED_YEAR_MAX = 2999

type Words = { readonly en: string; readonly it: string }

/** How long our yes to an asked price is taken back: a slip of the finger is seen at once; later the customer counts on it. */
export const YES_UNDO_MINUTES = 10
export const yesMayBeUndone = (answeredAt: Date | null, now: Date): boolean => answeredAt !== null && now.getTime() - answeredAt.getTime() <= YES_UNDO_MINUTES * 60_000

/** Every refusal of the agreed prices, in the person's words (English for the office; the portal person's language there). */
export const AGREED_WORDS = Object.freeze({
  price: { en: 'Type a number, or a sum like =500+20.', it: 'Serve un numero, o una somma come =500+20.' },
  step: { en: 'A step must be more than the step before it and less than the next one.', it: 'Uno scaglione deve essere più grande di quello prima e più piccolo di quello dopo.' },
  twoSteps: { en: 'The prices keep at least two quantity steps.', it: 'I prezzi tengono almeno due scaglioni di quantità.' },
  lastStep: { en: 'The last quantity step stays: it holds every bigger quantity.', it: "L'ultimo scaglione resta: tiene ogni quantità più grande." },
  stepHasPrices: { en: 'This quantity step has prices or asks: it stays. Change where it ends instead.', it: 'Questo scaglione ha prezzi o richieste: resta. Cambia invece dove finisce.' },
  duplicate: { en: 'This product is in the list already.', it: "Questo prodotto è già nell'elenco." },
  percent: { en: 'Type a number of percent, for example 5 or -3.', it: 'Serve una percentuale, per esempio 5 o -3.' },
  percentRange: { en: 'Type a change from -99 to 1000 percent. A change of -100 leaves no price.', it: 'La variazione va da -99 a 1000 per cento. Con -100 non resta nessun prezzo.' },
  wish: { en: 'Type a number, or leave it empty.', it: 'Serve un numero, oppure il campo vuoto.' },
  keepsPrice: { en: 'A price stays once it is typed: type another price instead.', it: 'Un prezzo scritto resta: scrivine un altro al suo posto.' },
  material: { en: 'Choose the material: an agreed price is for a product in one material.', it: 'Scegli il materiale: un prezzo concordato vale per un prodotto in un materiale.' },
  notAChoice: { en: 'This product in this material cannot get an agreed price for this customer.', it: 'Questo prodotto in questo materiale non può avere un prezzo concordato per questo cliente.' },
  notAChoicePortal: { en: 'This product in this material is not one you can ask a price for.', it: 'Per questo prodotto in questo materiale non potete chiedere un prezzo.' },
  stale: { en: 'Somebody changed these prices just now. They are read again.', it: 'Qualcuno ha appena cambiato questi prezzi. Vengono letti di nuovo.' },
  gone: { en: 'This price is not here any more. The prices are read again.', it: "Questo prezzo non c'è più. I prezzi vengono letti di nuovo." },
  tooLate: { en: 'This yes is older than ten minutes: the customer counts on it. Type a new price instead: it is an offer.', it: 'Questo sì ha più di dieci minuti: il cliente ci conta. Scrivi invece un prezzo nuovo: è un’offerta.' },
  nothingBefore: { en: 'Nothing was agreed before this price: type another price instead.', it: 'Prima di questo prezzo non era concordato niente: scrivi un altro prezzo.' },
  yesWaits: { en: 'A yes to this price waits already.', it: 'Per questo prezzo c’è già un sì in attesa.' },
  yesFinal: { en: 'The factory has your yes already. Ask for a better price to change it.', it: 'La fabbrica ha già ricevuto il vostro sì. Chiedete un prezzo migliore per cambiarlo.' },
  askGone: { en: 'The factory answered this already. The prices are read again.', it: 'La fabbrica ha già risposto. I prezzi vengono letti di nuovo.' },
  notAnOffer: { en: 'This price does not wait for your yes.', it: 'Questo prezzo non attende il vostro sì.' },
  /** owr-s4-9: the customer's "Quantity step" on a screen that is not the latest (a second press, or somebody added a step just now). */
  stepTaken: { en: 'This quantity step is there already. The prices are read again.', it: 'Questo scaglione di quantità c’è già. I prezzi vengono letti di nuovo.' },
  /** The customer asks on a step the factory has not saved yet (a year it never started). */
  portalNoSteps: { en: 'The factory has not set the quantity steps of this year yet. Ask for the product with "Ask the factory for a price".', it: 'La fabbrica non ha ancora fissato gli scaglioni di quest’anno. Chiedete il prodotto con "Chiedi un prezzo alla fabbrica".' },
  company: { en: 'Choose the company first: an agreed price belongs to the company that sells.', it: "Scegli prima l'azienda: un prezzo concordato appartiene all'azienda che vende." },
  forbiddenOffice: { en: 'Shown to people who see prices.', it: 'Visibile solo a chi vede i prezzi.' },
  forbiddenPortal: { en: 'Prices are not part of your access.', it: 'I prezzi non fanno parte del vostro accesso.' },
  readsOnlyPortal: { en: 'A colleague who orders for you says yes or asks (a Buyer or your Admin).', it: 'Dice sì o chiede un collega che ordina per voi (un Buyer o il vostro Admin).' },
} satisfies Record<string, Words>)

export type AgreedWordKey = keyof typeof AGREED_WORDS

const PLAIN = /^\d+(\.\d{1,6})?$/

/** A typed price as a Decimal, or null when it is not one (not plain, 0 or less, more than 999,999, more than 6 decimals). */
export function agreedPriceOf(text: string | null | undefined): Decimal | null {
  if (typeof text !== 'string' || !PLAIN.test(text.trim())) return null
  const value = new Dec(text.trim())
  return value.greaterThan(0) && value.lessThanOrEqualTo(AGREED_PRICE_MAX) ? value : null
}

/** The refusal of a typed price, or null when it is a price. */
export const priceProblem = (text: string | null | undefined): AgreedWordKey | null => (agreedPriceOf(text) === null ? 'price' : null)

/** The refusal of a typed wish (null: no wish, "price asked"), or null. */
export const wishProblem = (text: string | null | undefined): AgreedWordKey | null => (text === null || text === undefined ? null : agreedPriceOf(text) === null ? 'wish' : null)

/** Two prices are the same amount (Decimal, never a JavaScript number). */
export const samePrice = (a: string | Decimal | null | undefined, b: string | Decimal | null | undefined): boolean =>
  a !== null && a !== undefined && b !== null && b !== undefined && new Dec(a.toString()).equals(new Dec(b.toString()))

/** A price as the database keeps it and the screens read it: plain, without trailing zeros ("420", "12.5"). */
export function priceText(value: string | Decimal): string {
  const text = new Dec(value.toString()).toDecimalPlaces(6, Dec.ROUND_HALF_UP).toFixed(6)
  return text.replace(/\.?0+$/, '')
}

// ---- the quantity steps ---------------------------------------------------------------------------------------------------------

/** The steps are right: at least two, the first from 1 piece, each next one later (whole pieces). */
export function stepsProblem(froms: readonly number[]): AgreedWordKey | null {
  if (froms.length < MIN_STEPS) return 'twoSteps'
  if (froms[0] !== 1) return 'step'
  for (let index = 0; index < froms.length; index++) {
    const from = froms[index]!
    if (!Number.isInteger(from) || from < 1) return 'step'
    if (index > 0 && from <= froms[index - 1]!) return 'step'
  }
  return null
}

/** A step's "up to": the next step's first quantity − 1; null for the open last one. */
export const upToOf = (froms: readonly number[], index: number): number | null => (index + 1 < froms.length ? froms[index + 1]! - 1 : null)

/** The steps after "step `index` ends at `upTo`": the next step starts at upTo + 1 (plBreak); refused when they are not right. */
export function stepsWithUpTo(froms: readonly number[], index: number, upTo: number): { readonly froms: number[] } | { readonly problem: AgreedWordKey } {
  if (index < 0 || index + 1 >= froms.length || !Number.isInteger(upTo)) return { problem: 'step' }
  const next = [...froms]
  next[index + 1] = upTo + 1
  const problem = stepsProblem(next)
  return problem ? { problem } : { froms: next }
}

/** The first quantity of a new step after the last one: + 50, or + 100 once the last step starts above 100 pieces (plAddTier). */
export function nextStepFrom(froms: readonly number[]): number {
  const last = froms.length === 0 ? 1 : froms[froms.length - 1]!
  return last + (last - 1 >= 100 ? 100 : 50)
}

/** May step `index` be taken out: more than two steps, and never the open last one (plDelTier, the grid's ×). */
export function stepOutProblem(count: number, index: number): AgreedWordKey | null {
  if (count <= MIN_STEPS) return 'twoSteps'
  if (index < 0 || index >= count) return 'step'
  if (index === count - 1) return 'lastStep'
  return null
}

/** The steps after step `index` is taken out: the step after it starts where it started (its quantities go there). */
export function stepsWithout(froms: readonly number[], index: number): number[] {
  const next = [...froms]
  const start = next[index]!
  next.splice(index, 1)
  if (index < next.length) next[index] = start
  return next
}

/** "1 – 50", the last open "101+" (figures only; the web words them "101 and more"). */
export const stepFigures = (from: number, upTo: number | null): string => (upTo === null ? `${from}+` : `${from} – ${upTo}`)

// ---- the percent ----------------------------------------------------------------------------------------------------------------

/**
 * The refusal of a typed percent: a number, not 0 ("percent"); above −100 and at most 1000 ("percentRange": −100 leaves no price).
 * The same limits as the grid's own check (apps/factory-web lib/agreed-grid percentTyped), so a percent the screen sends is taken.
 */
export function percentProblem(text: string | null | undefined): AgreedWordKey | null {
  const source = typeof text === 'string' ? text.trim() : ''
  if (!/^-?\d+(\.\d+)?$/.test(source)) return 'percent'
  const pct = new Dec(source)
  if (pct.isZero()) return 'percent'
  if (pct.lessThanOrEqualTo(-100) || pct.greaterThan(1000)) return 'percentRange'
  return null
}

// ---- the state of a price -------------------------------------------------------------------------------------------------------

export type AgreedState = 'OFFER' | 'AGREED'

/** The state a typed price takes: AGREED when it is the customer's open wish on that cell, else the factory's OFFER (plSet). */
export const stateOfTyped = (price: string | Decimal, wish: string | Decimal | null | undefined): AgreedState => (samePrice(price, wish) ? 'AGREED' : 'OFFER')

/** The year an agreed price of a day belongs to (its calendar year, "Agreed prices 2027"). */
export const yearOf = (day: string): number => Number.parseInt(day.slice(0, 4), 10)

/** A year an agreed price may name. */
export const isAgreedYear = (year: number): boolean => Number.isInteger(year) && year >= AGREED_YEAR_MIN && year <= AGREED_YEAR_MAX

/** The words of a refusal in the person's language. */
export const agreedWords = (key: AgreedWordKey, locale: 'en' | 'it' = 'en'): string => AGREED_WORDS[key][locale]

/** What `sheetOfRows` reads of a sheet: its rows (a product in a leather, a cell per step), their counts, the choices of a new row. */
type SheetRow = { readonly styleId: string; readonly materialValueId: string | null; readonly cells: readonly { readonly state: string | null; readonly ask: unknown }[] }
type SheetChoice = { readonly styleId: string; readonly materialValueId: string | null }
interface SheetParts {
  readonly rows: readonly SheetRow[]
  readonly counts: { readonly agreed: number; readonly offers: number; readonly asks: number }
  readonly choices: readonly SheetChoice[]
}

/** N33: what a filter bar keeps of a sheet: a row, and a choice of the new row (a product + leather not in the list yet). */
export interface SheetKeep {
  readonly row: (row: SheetRow) => boolean
  readonly choice: (choice: SheetChoice) => boolean
}

/**
 * N33, both doors: a sheet under a filter bar: the rows it keeps, the counts those rows say, and only the choices for a new row it keeps.
 * `also`: rows kept beside them. The office's products (`sheetOfProducts`) and the portal's bar (`portalAgreedSheet`) are two keeps of it.
 */
export function sheetOfRows<Sheet extends SheetParts>(sheet: Sheet, keep: SheetKeep, also: (row: SheetRow) => boolean = () => false): Sheet {
  const rows = sheet.rows.filter((row) => keep.row(row) || also(row))
  const count = (has: (cell: SheetRow['cells'][number]) => boolean) => rows.reduce((total, row) => total + row.cells.filter(has).length, 0)
  const counts = { agreed: count((cell) => cell.state === 'AGREED'), offers: count((cell) => cell.state === 'OFFER'), asks: count((cell) => cell.ask !== null) }
  return { ...sheet, rows, counts, choices: sheet.choices.filter((choice) => keep.choice(choice)) }
}

/** N33: a sheet under the filter bar's products: their rows, the counts those rows say, and only their choices for a new row. `also`: rows kept beside them. */
export const sheetOfProducts = <Sheet extends SheetParts>(sheet: Sheet, products: readonly string[], also: (row: SheetRow) => boolean = () => false): Sheet =>
  sheetOfRows(sheet, { row: (row) => products.includes(row.styleId), choice: (choice) => products.includes(choice.styleId) }, also)

/**
 * N33 — the customer's Agreed prices under its filter bar (PORTAL_AGREED_FILTERS), ONE rule for the API's read and the web's act answers:
 * a row by its product, its leather (NONE: a row without one) and whether one of its cells waits for the factory's answer to an ask
 * (`asked`). A choice of the new row is kept as the row it would make: its product, its leather, and asked (a row the customer adds asks
 * the factory for each of its prices), so a row added under the bar always stays in it. No ask: the sheet as it is.
 */
export function portalAgreedKeep(asks: ReadonlyMap<string, Ask>): SheetKeep {
  const product = (row: SheetChoice) => row.styleId
  const material = (row: SheetChoice) => row.materialValueId ?? 'NONE'
  return {
    row: rowTest<typeof PORTAL_AGREED_FILTERS, SheetRow>(PORTAL_AGREED_FILTERS, asks, { product, material, asked: (row) => (row.cells.some((cell) => cell.ask !== null && cell.ask !== undefined) ? 'yes' : 'no') }, ''),
    choice: rowTest<typeof PORTAL_AGREED_FILTERS, SheetChoice>(PORTAL_AGREED_FILTERS, asks, { product, material, asked: () => 'yes' }, ''),
  }
}

/** The customer's sheet under its bar (`portalAgreedKeep`); the sheet itself while the term asks nothing. */
export const portalAgreedSheet = <Sheet extends SheetParts>(sheet: Sheet, asks: ReadonlyMap<string, Ask>): Sheet => (asks.size === 0 ? sheet : sheetOfRows(sheet, portalAgreedKeep(asks)))
