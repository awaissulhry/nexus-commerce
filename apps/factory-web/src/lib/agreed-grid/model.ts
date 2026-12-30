import { Dec } from '@nexus/factory-domain/tax/decimal'
import { AGREED_WORDS } from '@nexus/factory-domain/pricing/agreed'
import { isApiError } from '../api/errors'
import { decimalOf, decimalSumOf, type Unclear } from '../prices-sheet/decimal-sum'
import type { AgreedCell, AgreedChoice, AgreedRef, AgreedRow, AgreedSheet, AgreedStep } from './schema'

/**
 * owr-s4-3 step 3.1 — THE AGREED GRID's rules, pure (no React, no fetch): which rows the grid draws, the words of a quantity step and of
 * each chip, what a typed price, wish, step or percent is (the prototype's `plSet`, `plAsk`, `plBreak`, `plBulkPct`, core.js 690-743), what
 * the bulk acts reach, and the toast of every act (app.js 99, 201-202, 218, 278 — word for word, in `messages/<locale>/agreed-prices.json`).
 * ONE part for both doors: the office types the factory's prices and the steps; the customer never sets a price — it asks, or says yes
 * to an offer. The part (`view/AgreedGrid.tsx`) draws these; each door maps an act to its own call.
 */

/** The part's own words (`messages/<locale>/agreed-prices.json`). */
export const NS = 'agreed-prices'

export type AgreedDoor = 'office' | 'portal'

/**
 * What the person may do on the grid. `price`: the office types prices and steps and agrees to an asked price (pricelists.manage AND
 * the price grain). `yes` / `ask`: the customer says yes to an offer / asks for a price (the read's `may`, lead 68 answer 1:
 * portal.salesOrders.ask + the partner price grain). Nobody else changes anything: the grid reads only.
 */
export interface AgreedMay {
  readonly price: boolean
  readonly yes: boolean
  readonly ask: boolean
}

export const READ_ONLY: AgreedMay = Object.freeze({ price: false, yes: false, ask: false })

/** A price is more than 0 and 6 digits at most (server A rule, design round 36 QA W1-28). */
export const PRICE_MAX = '999999'

export const refKey = (ref: AgreedRef): string => `${ref.styleId}:${ref.materialValueId ?? ''}`
export const sameRef = (a: AgreedRef, b: AgreedRef): boolean => a.styleId === b.styleId && (a.materialValueId ?? null) === (b.materialValueId ?? null)
/** One cell of one row: the key the "Ask" field opens by. */
export const cellKey = (ref: AgreedRef, stepId: string): string => `${refKey(ref)}|${stepId}`

// ---- the rows -----------------------------------------------------------------------------------------------------------------

/** The last row ("Add this product" / "Ask the factory for a price"). */
export const ADD_ROW_KEY = 'add'

/** P = a product in a material · N = the last row with its two pickers. */
export interface GridRow {
  readonly key: string
  readonly kind: 'P' | 'N'
  readonly row: AgreedRow | null
}

/** The rows: one per product + material, in the read's order, then the last row when the person may add (else none). */
export function gridRowsOf(sheet: AgreedSheet, withAdd: boolean): GridRow[] {
  const rows: GridRow[] = sheet.rows.map((row) => ({ key: refKey(row), kind: 'P', row }))
  if (withAdd) rows.push({ key: ADD_ROW_KEY, kind: 'N', row: null })
  return rows
}

/** Who may add a row: the office types the prices (it adds a product), the customer asks (it asks for a new product's price). */
export const mayAdd = (door: AgreedDoor, may: AgreedMay): boolean => (door === 'office' ? may.price : may.ask)
/** Who may add a quantity step: the same people (the customer's new step is an ask on every cell, prototype `plAddTier`). */
export const mayAddStep = mayAdd
/** Who may tick rows: anybody with a bulk act at this door. */
export const mayTick = (door: AgreedDoor, may: AgreedMay): boolean => (door === 'office' ? may.price : may.yes || may.ask)

// ---- the words of a step ------------------------------------------------------------------------------------------------------

export interface Words {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

/** "1 – 50", "51 – 100", "101 and more" (prototype `tierWord`). */
export function stepWordsOf(step: Pick<AgreedStep, 'from' | 'upTo'>): Words {
  return step.upTo === null ? { key: 'step.open', params: { from: step.from } } : { key: 'step.range', params: { from: step.from, upTo: step.upTo } }
}

/**
 * A step may be taken out only while more than two remain, and never the last (open) one (prototype `head`, `plDelTier`).
 * gh-s4 (glitch hunt AP-4): nor while any row has a price or an ask at it — the server keeps such a step ("change where it ends
 * instead"), and its × then only said "Somebody changed these prices just now".
 */
export const mayTakeOut = (steps: readonly AgreedStep[], step: AgreedStep, rows: readonly Pick<AgreedRow, 'cells'>[] = []): boolean =>
  steps.length > 2 && step.upTo !== null && !rows.some((row) => row.cells.some((cell) => cell.stepId === step.id && (cell.price !== null || cell.ask !== null)))

// ---- the chips ----------------------------------------------------------------------------------------------------------------

export type ChipTone = 'success' | 'info' | 'warning'

export interface Chip extends Words {
  readonly id: 'agreed' | 'offers' | 'asks' | 'offer' | 'ask'
  readonly tone: ChipTone
  /** The words on hover. */
  readonly tip?: string
  /** The ask's wished price (the view writes it in euros), when the chip says one. */
  readonly wish?: string
}

/** The card's top bar: "✓ n agreed" always; "n wait for the customer's yes" / "n new — your yes?" (a reader who may not say it: whose yes it waits for) and the asks only when there are some. */
export function barChipsOf(counts: AgreedSheet['counts'], door: AgreedDoor, readOnly = false): Chip[] {
  const chips: Chip[] = [{ id: 'agreed', tone: 'success', key: 'bar.agreed', params: { count: counts.agreed } }]
  if (counts.offers > 0) chips.push({ id: 'offers', tone: 'info', key: readOnly ? 'bar.offers.reads' : `bar.offers.${door}`, params: { count: counts.offers } })
  if (counts.asks > 0) chips.push({ id: 'asks', tone: 'warning', key: `bar.asks.${door}`, params: { count: counts.asks } })
  return chips
}

/** A cell's chips: "✓ agreed" or the offer ("waits for yes" / "new"), then the customer's ask ("price asked" / "asked € n"). */
export function cellChipsOf(cell: AgreedCell, door: AgreedDoor): Chip[] {
  const chips: Chip[] = []
  // The customer's own ask says it all on its cell: its price is agreed, as the lock says.
  if (cell.state === 'AGREED' && !(door === 'portal' && cell.ask)) chips.push({ id: 'agreed', tone: 'success', key: 'cell.agreed', tip: 'cell.agreedTip' })
  else if (cell.state === 'OFFER' && cell.yesWaits) chips.push({ id: 'agreed', tone: 'success', key: 'cell.yesWaits', tip: 'cell.yesWaitsTip' })
  else if (cell.state === 'OFFER') chips.push({ id: 'offer', tone: 'info', key: `cell.offer.${door}`, tip: 'cell.offerTip' })
  if (cell.ask) chips.push(cell.ask.wish === null ? { id: 'ask', tone: 'warning', key: 'cell.askNone', tip: 'cell.askTip' } : { id: 'ask', tone: 'warning', key: 'cell.askWish', tip: 'cell.askTip', wish: cell.ask.wish })
  return chips
}

/** What counts while something waits: the price agreed before beside a new one, or the price of today beside the customer's ask; null: nothing waits. */
export function countsOf(cell: Pick<AgreedCell, 'price' | 'state' | 'standing' | 'ask' | 'yesWaits'>): { readonly price: string; readonly until: 'yes' | 'answer' } | null {
  // Their yes is given and only waits its seconds: nothing is asked of them any more.
  if (cell.yesWaits) return null
  if (cell.state === 'OFFER' && cell.standing) return { price: cell.standing, until: 'yes' }
  if (cell.ask && cell.price !== null) return { price: cell.price, until: 'answer' }
  return null
}

/** The office's tick on a cell: only when the customer wished a price (prototype `clipb yes`). */
export const mayAccept = (cell: AgreedCell): boolean => cell.ask !== null && cell.ask.wish !== null

// ---- what a person types ------------------------------------------------------------------------------------------------------

export type Typed<V> = { readonly kind: 'empty' } | { readonly kind: 'bad' } | Unclear | { readonly kind: 'value'; readonly value: V }

/** In range for a price: more than 0, at most 999,999 (Decimal compare, never a JavaScript number). */
function priceInRange(value: string): boolean {
  const amount = decimalOf(value)
  return amount !== null && amount.greaterThan(0) && amount.lessThanOrEqualTo(PRICE_MAX)
}

/**
 * A typed price (office): empty takes the price out; a number or a sum like `=500+20` is the price; anything else, 0, a negative or more
 * than 6 digits is refused ("Type a number, or a sum like =500+20.") and the typed text stays (prototype `plSet` → 'bad'); so is a number that can be read two ways.
 */
export function priceTyped(text: string): Typed<string> {
  const sum = decimalSumOf(text)
  return sum.kind === 'value' && !priceInRange(sum.value) ? { kind: 'bad' } : sum
}

/** A typed wish (portal "your wish"): empty asks with no price ("price asked"); else a price as above ("Type a number, or leave it empty."). */
export const wishTyped = priceTyped

/**
 * A typed step (office head "1 – [50] pieces"): a whole number of pieces more than the step before it and less than the next one (the
 * open last step sets no upper limit). Same as now: nothing to save (prototype `plBreak`).
 */
export function stepTyped(text: string, steps: readonly AgreedStep[], index: number): { readonly kind: 'bad' } | { readonly kind: 'same' } | Unclear | { readonly kind: 'value'; readonly upTo: number } {
  const step = steps[index]
  const sum = decimalSumOf(text)
  if (!step || step.upTo === null || sum.kind === 'bad' || sum.kind === 'empty') return { kind: 'bad' }
  if (sum.kind === 'unclear') return sum
  const upTo = Number.parseInt(new Dec(sum.value).toDecimalPlaces(0, Dec.ROUND_HALF_UP).toFixed(0), 10)
  const lo = index === 0 ? 0 : (steps[index - 1]?.upTo ?? 0)
  const hi = steps[index + 1]?.upTo ?? null
  if (!(upTo > lo) || (hi !== null && upTo >= hi)) return { kind: 'bad' }
  return upTo === step.upTo ? { kind: 'same' } : { kind: 'value', upTo }
}

/**
 * The bulk percent ("+5" %): a number of percent, not 0 ("Type a number of percent, for example 5 or -3."), from −99 to 1000 ("Type a
 * change from -99 to 1000 percent. A change of -100 leaves no price."). Sent as a plain decimal string; the server raises the prices.
 */
export function percentTyped(text: string): { readonly kind: 'bad' } | { readonly kind: 'low' } | { readonly kind: 'value'; readonly pct: string } {
  const source = text.trim().replace(/%$/, '').trim().replace(',', '.').replace(/^\+/, '')
  if (!/^-?\d+(\.\d+)?$/.test(source)) return { kind: 'bad' }
  const pct = new Dec(source)
  if (pct.isZero()) return { kind: 'bad' }
  if (pct.lessThanOrEqualTo(-100) || pct.greaterThan(1000)) return { kind: 'low' }
  return { kind: 'value', pct: pct.toString() }
}

// ---- the bulk acts' reach -----------------------------------------------------------------------------------------------------

export interface CellPick {
  readonly ref: AgreedRef
  readonly stepId: string
  readonly version: number
}

/** The ticked rows, in the sheet's order. */
export const tickedRowsOf = (sheet: AgreedSheet, keys: readonly string[]): AgreedRow[] => sheet.rows.filter((row) => keys.includes(refKey(row)))

const refOf = (row: AgreedRow): AgreedRef => ({ styleId: row.styleId, materialValueId: row.materialValueId })

/** Every offer of these rows: what "Yes to the new prices" / "Yes to all n new prices" agree to. */
export function offersOf(rows: readonly AgreedRow[]): CellPick[] {
  return rows.flatMap((row) => row.cells.filter((cell) => cell.state === 'OFFER' && !cell.yesWaits).map((cell) => ({ ref: refOf(row), stepId: cell.stepId, version: cell.version ?? 0 })))
}

/** Every priced cell of these rows with no open ask: what "Ask for a better price" asks for (prototype `plBulkAsk`). */
export function askableOf(rows: readonly AgreedRow[]): Array<{ readonly ref: AgreedRef; readonly stepId: string }> {
  return rows.flatMap((row) => row.cells.filter((cell) => cell.price !== null && cell.ask === null).map((cell) => ({ ref: refOf(row), stepId: cell.stepId })))
}

/** Every asked price of these rows the office can agree to (a wish): "Agree to the asked prices". */
export function wishAsksOf(rows: readonly AgreedRow[]): string[] {
  return rows.flatMap((row) => row.cells.flatMap((cell) => (cell.ask && cell.ask.wish !== null ? [cell.ask.id] : [])))
}

/** The ticked rows that hold a price: "Change the prices" changes those (none: "No price to change…", prototype `plBulkPct`). */
export function pricedRefsOf(rows: readonly AgreedRow[]): AgreedRef[] {
  return rows.filter((row) => row.cells.some((cell) => cell.price !== null)).map(refOf)
}

// ---- the last row's two pickers ----------------------------------------------------------------------------------------------

/** One product of the add row's picker: its name, the option's words and the picker's title. */
export interface ProductChoice {
  readonly styleId: string
  readonly product: string
  /** The option's words: the name; "<name> · <code>" only when another product of the list has the same name. */
  readonly words: string
  /** The picker's title while it is picked: "<code> · <name>", as the saved row's title (the name alone without a code). */
  readonly title: string
}

/**
 * The products of the pickers, once each, in the read's order. owr-s4-ns-16b (no-stops 16-b; walk W18's long names): two products
 * of one name (case and spaces aside) say their code in the option, so the right one can be picked; any other keeps the design's
 * short words (prototype sheet.js:257). The title says the code too, as the saved row's does.
 */
export function productChoicesOf(choices: readonly AgreedChoice[]): ProductChoice[] {
  const seen = new Set<string>()
  const products = choices.flatMap((choice) => {
    if (seen.has(choice.styleId)) return []
    seen.add(choice.styleId)
    const code = choice.productCode?.trim() && choice.productCode.trim() !== choice.product.trim() ? choice.productCode.trim() : null
    return [{ styleId: choice.styleId, product: choice.product, code }]
  })
  const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()
  const names = new Map<string, number>()
  for (const entry of products) names.set(nameKey(entry.product), (names.get(nameKey(entry.product)) ?? 0) + 1)
  return products.map(({ styleId, product, code }) => ({
    styleId,
    product,
    words: code && (names.get(nameKey(product)) ?? 0) > 1 ? `${product} · ${code}` : product,
    title: code ? `${code} · ${product}` : product,
  }))
}

/** The materials of one product (a product with no leather has one choice: null). */
export function materialChoicesOf(choices: readonly AgreedChoice[], styleId: string | null): Array<{ readonly materialValueId: string | null; readonly material: string | null }> {
  return choices.filter((choice) => choice.styleId === styleId).map((choice) => ({ materialValueId: choice.materialValueId, material: choice.material }))
}

/**
 * What the two pickers hold: the person's pick when it is a choice, else the first product and its first material. owr-s4-14a (look S4
 * K9, A1 / A8 / A14; prototype js/sheet.js:260 — the pickers stand on a product and its leather from the start, the button adds on a
 * press): with the card's rows (`taken`), the first product + material NOT on the card yet stands picked — a product the person picks
 * takes its first material not on the card. When every choice is on the card already, the first one stands picked, as the design draws
 * it (a press says "This product is in the list already."). No choice at all: null (both pickers "—").
 */
export function pickOf(choices: readonly AgreedChoice[], pick: { readonly styleId: string | null; readonly materialValueId: string | null }, taken: readonly AgreedRef[] = []): AgreedRef | null {
  const products = productChoicesOf(choices)
  const free = (ref: AgreedRef): boolean => !taken.some((row) => sameRef(row, ref))
  const firstFree = choices.find((choice) => free(choice))
  const product = products.find((choice) => choice.styleId === pick.styleId) ?? products.find((choice) => choice.styleId === firstFree?.styleId) ?? products[0]
  if (!product) return null
  const materials = materialChoicesOf(choices, product.styleId)
  const material = materials.find((choice) => choice.materialValueId === pick.materialValueId) ?? materials.find((choice) => free({ styleId: product.styleId, materialValueId: choice.materialValueId })) ?? materials[0]
  return { styleId: product.styleId, materialValueId: material?.materialValueId ?? null }
}

/** The product is in the list already ("This product is in the list already."). */
export const hasRow = (sheet: AgreedSheet, ref: AgreedRef): boolean => sheet.rows.some((row) => sameRef(row, ref))

// ---- the acts and their answers -----------------------------------------------------------------------------------------------

/** Every change the grid asks its door for. The door calls its route and hands back the customer's sheet as it is now. */
export type AgreedAct =
  | { readonly kind: 'price'; readonly ref: AgreedRef; readonly stepId: string; readonly price: string | null; readonly version: number | null }
  | { readonly kind: 'takeBack'; readonly ref: AgreedRef; readonly stepId: string; readonly version: number }
  | { readonly kind: 'undoAccept'; readonly askIds: readonly string[] }
  | { readonly kind: 'stepUpTo'; readonly stepId: string; readonly upTo: number; readonly version: number }
  | { readonly kind: 'stepOut'; readonly stepId: string; readonly version: number }
  | { readonly kind: 'stepAdd' }
  | { readonly kind: 'rowAdd'; readonly ref: AgreedRef }
  | { readonly kind: 'percent'; readonly refs: readonly AgreedRef[]; readonly pct: string }
  | { readonly kind: 'accept'; readonly askIds: readonly string[]; readonly bulk: boolean }
  | { readonly kind: 'yes'; readonly cells: readonly CellPick[]; readonly scope: 'one' | 'all' | 'ticked' }
  /** The customer takes back an ask nobody answered. */
  | { readonly kind: 'askBack'; readonly askIds: readonly string[] }
  | { readonly kind: 'ask'; readonly cells: ReadonlyArray<{ readonly ref: AgreedRef; readonly stepId: string }>; readonly wish: string | null; readonly bulk: boolean }

export type AgreedActKind = AgreedAct['kind']

/** Why an act was refused, in words the person reads (`refused.*`). */
export type RefusalWhy = 'price' | 'priceStays' | 'step' | 'wish' | 'percent' | 'percentRange' | 'duplicate' | 'notOffered' | 'forbidden' | 'stale' | 'gone' | 'offline' | 'failed'

/** The door's answer: done (how many it changed, agreed or asked) or refused (why). */
export type AgreedAnswer = { readonly ok: true; readonly count: number; /** The office's way back of it. */ readonly back?: AgreedAct | null; /** The door said it itself (its message has the Undo): no toast here. */ readonly said?: boolean } | { readonly ok: false; readonly why: RefusalWhy }

/** What the person typed was refused by the server: the act's own words (the typed value stays). */
const INVALID_WHY: Partial<Record<AgreedActKind, RefusalWhy>> = { price: 'price', stepUpTo: 'step', ask: 'wish', percent: 'percent' }

/**
 * An error of the door's call, as the reason the person reads. Never a 500 page: every refusal is words. owr-s4-2's final Shape: a row
 * already in the list is a 409 `conflict` (no DUPLICATE code; the web's own check runs first). The customer's "Quantity step" works
 * (owr-s4-9, walk 17); its 409 (a second press, or a step added just now) is "stale": the prices are read again.
 */
export function refusalWhyOf(error: unknown, act: AgreedActKind): RefusalWhy {
  if (!isApiError(error)) return 'failed'
  if (error.kind === 'forbidden' || error.kind === 'signed_out') return 'forbidden'
  if (error.kind === 'conflict') {
    if (act === 'rowAdd' || error.code === 'DUPLICATE') return 'duplicate'
    return 'stale'
  }
  if (error.kind === 'not_found') return 'gone'
  // gh-s4 (glitch hunt AP-5): a row whose product or leather was archived since its prices were typed is no choice any more: said so,
  // never "Type a number" (the server's words: AGREED_WORDS.notAChoice).
  if (error.kind === 'invalid' && error.english === AGREED_WORDS.notAChoice.en) return 'notOffered'
  if (error.kind === 'invalid') return INVALID_WHY[act] ?? 'failed'
  if (error.kind === 'unavailable' || error.kind === 'rate_limited') return 'offline'
  return 'failed'
}

export type ToastTone = 'success' | 'info' | 'warning' | 'danger'

export interface Toast extends Words {
  readonly tone: ToastTone
}

/** The words of a refusal; "Shown to people who see prices." (office) / "Prices are not part of your access." (portal) for a 403. */
export function refusalToastOf(why: RefusalWhy, door: AgreedDoor): Toast {
  const typed = why === 'price' || why === 'priceStays' || why === 'step' || why === 'wish' || why === 'percent' || why === 'percentRange' || why === 'duplicate' || why === 'notOffered'
  return { key: why === 'forbidden' ? `refused.forbidden.${door}` : `refused.${why}`, tone: typed ? 'warning' : 'danger' }
}

/** owr-s4-14a (K9): the last row's button is never faded; pressed with no product to pick (no choice at all) it says so. */
export const NO_CHOICE_TOAST: Toast = { key: 'add.noChoice', tone: 'info' }

/**
 * How the office takes an act back. A new price on an agreed one: taken back (the yes from before is there). A price that waited already:
 * the number from before typed again. A yes to an ask: the price is what it was and the ask waits again, only where there was a price.
 * None for a first price: no price is ever deleted.
 */
export function wayBackOf(act: AgreedAct, before: AgreedSheet, after: AgreedSheet): AgreedAct | null {
  const cellIn = (sheet: AgreedSheet, ref: AgreedRef, stepId: string) => sheet.rows.find((row) => sameRef(row, ref))?.cells.find((cell) => cell.stepId === stepId)
  if (act.kind === 'price') {
    const was = cellIn(before, act.ref, act.stepId)
    const is = cellIn(after, act.ref, act.stepId)
    if (!was || was.price === null || !is || is.version === null || is.state !== 'OFFER') return null
    return was.state === 'AGREED' ? { kind: 'takeBack', ref: act.ref, stepId: act.stepId, version: is.version } : { kind: 'price', ref: act.ref, stepId: act.stepId, price: was.price, version: is.version }
  }
  if (act.kind === 'accept') {
    const cells = before.rows.flatMap((row) => row.cells).filter((cell) => cell.ask !== null && act.askIds.includes(cell.ask.id))
    return cells.length > 0 && cells.every((cell) => cell.price !== null) ? { kind: 'undoAccept', askIds: act.askIds } : null
  }
  return null
}

/** The toast of an act, word for word from the design (app.js): its success, or "nothing to do", or its refusal. */
export function toastOf(act: AgreedAct, answer: AgreedAnswer, door: AgreedDoor): Toast {
  if (!answer.ok) return refusalToastOf(answer.why, door)
  const count = answer.count
  switch (act.kind) {
    case 'price':
      return { key: 'toast.priceSaved', tone: 'success' }
    case 'takeBack':
      return { key: 'toast.takenBack', tone: 'success' }
    case 'undoAccept':
      return { key: 'toast.undone', tone: 'success' }
    case 'stepUpTo':
      return { key: 'toast.stepSaved', tone: 'success' }
    case 'stepOut':
      return { key: 'toast.stepOut', tone: 'success' }
    case 'stepAdd':
      return { key: 'toast.stepAdd', tone: 'success' }
    case 'rowAdd':
      return { key: `toast.rowAdded.${door}`, tone: 'success' }
    case 'percent':
      return count > 0 ? { key: 'toast.percentDone', params: { count }, tone: 'success' } : { key: 'toast.percentNone', tone: 'info' }
    case 'accept':
      if (!act.bulk) return count > 0 ? { key: 'toast.agreed', tone: 'success' } : { key: 'toast.nothingHere', tone: 'info' }
      return count > 0 ? { key: 'toast.agreedMany', params: { count }, tone: 'success' } : { key: 'toast.nothingTicked', tone: 'info' }
    case 'yes':
      if (act.scope === 'one') return count > 0 ? { key: 'toast.agreed', tone: 'success' } : { key: 'toast.nothingHere', tone: 'info' }
      if (act.scope === 'all') return count > 0 ? { key: 'toast.allAgreed', params: { count }, tone: 'success' } : { key: 'toast.noOffer', tone: 'info' }
      return count > 0 ? { key: 'toast.agreedMany', params: { count }, tone: 'success' } : { key: 'toast.nothingTicked', tone: 'info' }
    case 'askBack':
      return { key: 'toast.askBack', tone: 'success' }
    case 'ask':
      if (!act.bulk) return { key: 'toast.asked', tone: 'success' }
      return count > 0 ? { key: 'toast.askedMany', params: { count }, tone: 'success' } : { key: 'toast.nothingToAsk', tone: 'info' }
  }
}

/** Every toast key the grid may show (a test holds each in English AND Italian). */
export const TOAST_KEYS: readonly string[] = Object.freeze([
  'toast.priceSaved',
  'toast.takenBack',
  'toast.undone',
  'toast.stepSaved',
  'toast.stepOut',
  'toast.stepAdd',
  'toast.rowAdded.office',
  'toast.rowAdded.portal',
  'toast.percentDone',
  'toast.percentNone',
  'toast.agreed',
  'toast.nothingHere',
  'toast.agreedMany',
  'toast.nothingTicked',
  'toast.allAgreed',
  'toast.noOffer',
  'toast.asked',
  'toast.askedMany',
  'toast.nothingToAsk',
  'toast.askBack',
  'refused.price',
  'refused.priceStays',
  'refused.step',
  'refused.wish',
  'refused.percent',
  'refused.percentRange',
  'refused.duplicate',
  'refused.notOffered', // gh-s4 (AP-5)
  'refused.forbidden.office',
  'refused.forbidden.portal',
  'refused.stale',
  'refused.gone',
  'refused.offline',
  'refused.failed',
])

// ---- the keys (ONE ⓘ in the foot) --------------------------------------------------------------------------------------------

/** The grid's keys (prototype `selKeys`: "Click a box to select a row · Shift + click selects a range · the top box selects all · the actions show above the grid"). */
export const AGREED_KEYS: ReadonlyArray<{ readonly keys: readonly string[]; readonly id: string }> = Object.freeze([
  { keys: ['click'], id: 'select' },
  { keys: ['⇧', 'click'], id: 'range' },
  { keys: ['click'], id: 'all' },
  { keys: ['Tab'], id: 'tab' },
  { keys: ['↵'], id: 'enter' },
  { keys: ['Esc'], id: 'esc' },
])

/** The widths (px) of the prototype's grid (`priceGrid`: product 230, a step 238 office / 232 portal, "Lines that use it" 110; the longest Italian words need 256 and 128); the
 * product column's most (`productWide`, owr-gh-s2-s4v-planning, below). */
export const WIDTHS = Object.freeze({ product: 230, productWide: 300, productPhone: 130, stepOffice: 238, stepPortal: 256, stepPhone: 176, lines: 128 })

/** What a grid's room takes before its product column: the card's two 1 px borders and the 43 px tick column. */
const ROOM_EDGES_PX = 2 + 43

/** The grid's own room, in steps of 8 px (a resize re-draws the columns only when that moves). */
export const roomOf = (width: number): number => Math.max(0, Math.floor(width / 8) * 8)

/** Under this room (a phone; with more the usual product and one whole step stand beside each other) the product stands beside ONE step, and stays there while the steps slide: a price is never typed without seeing for which product. */
const PHONE_ROOM_PX = 520
/** The office on a phone (not measured yet, 0, is no phone; the customer's phone has cards, no table). */
export const isPhoneRoom = (room: number, door: 'office' | 'portal'): boolean => door === 'office' && room > 0 && room < PHONE_ROOM_PX
/** A step's least width; on a phone what the product leaves of the card. */
export const stepWidthOf = (room: number, door: 'office' | 'portal'): number =>
  isPhoneRoom(room, door) ? Math.max(WIDTHS.stepPhone, room - ROOM_EDGES_PX - WIDTHS.productPhone) : door === 'office' ? WIDTHS.stepOffice : WIDTHS.stepPortal

/**
 * owr-gh-s2-s4v-planning (visual review V03-P05 / V13-P11): the product column's width in the grid's own room — the design's 230, plus
 * what the card has to spare beside its steps at their least and "Lines that use it", up to 300. At 1440 with three steps (~1,310 px of
 * room) it is 300: "Race suit No. 46" with its leather and the add row's "Touring jacket" fit whole, where 230 read "Race suit No.…" twice;
 * a card whose steps already pass its width keeps 230 (so the column never makes a grid scroll that did not), a phone has 130. A fixed column
 * (AgreedGrid.tsx): NexusGrid hands a resizable column's `width` to AG only once, as `initialWidth`, so a width that follows the room is
 * a fixed one.
 */
export const productWidthOf = (room: number, steps: number, door: 'office' | 'portal'): number =>
  isPhoneRoom(room, door) ? WIDTHS.productPhone : Math.max(WIDTHS.product, Math.min(WIDTHS.productWide, room - ROOM_EDGES_PX - steps * stepWidthOf(room, door) - WIDTHS.lines))

/** owr-s4-13 (look S4 K4): a product row is the design's 46 px (prototype css/v2.css:658 `.sheet.pl td{height:46px}`), not the DS media
 * row's 52 — the 32 px picture and a cell's two rows of chips (row gap 3) still fit; the last ("add") row is 50 px (v2.css:667
 * `.sheet.pl tr.N td{height:50px}`). */
export const AGREED_ROW_PX = 46
export const AGREED_ADD_ROW_PX = 50
/** A row with something that waits says under its price which one counts. */
export const AGREED_WAITS_ROW_PX = 66

/** The same in the office on a phone, where a field is 44 px high: the name on two lines over its material, and in a step what is agreed over its price. `waits`:
 * under the price also which one counts until the answer, and the press that says yes. `head`: the field of a step in the heads' row. */
export const AGREED_PHONE_PX = Object.freeze({ row: 76, add: 100, waits: 152, head: 54 })

/** A row's height by its kind (the grid's `getRowHeight`; the agreed grid has no pinned row). The customer's new price has its word over its price and two buttons. */
export const agreedRowHeightOf = (row: (Pick<GridRow, 'kind'> & Partial<Pick<GridRow, 'row'>>) | undefined, door: 'office' | 'portal' | 'phone' = 'office'): number => {
  const phone = door === 'phone'
  if (row?.kind === 'N') return phone ? AGREED_PHONE_PX.add : AGREED_ADD_ROW_PX
  const waits = row?.row?.cells.some((cell) => countsOf(cell) !== null || mayAccept(cell) || (door === 'portal' && cell.state === 'OFFER'))
  if (phone) return waits ? AGREED_PHONE_PX.waits : AGREED_PHONE_PX.row
  return waits ? AGREED_WAITS_ROW_PX : AGREED_ROW_PX
}
