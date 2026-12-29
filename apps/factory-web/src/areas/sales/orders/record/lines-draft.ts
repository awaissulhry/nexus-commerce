import type { AmendLineInput, Followed, Order, OrderLine } from '../api'
import type { Phrase } from '../model'
import { AUTOMATIC_REASONS, type AutomaticReasonKind } from '@nexus/factory-domain/sales/amendments/reasons' // F-OL-03
import { LINE_HAS_OPEN_ASK, lineHasOpenAskWords } from '@nexus/factory-domain/sales/change-requests/line-fields' // s2-lines-tabs
import { bringWordLists } from '../../../../lib/i18n/bring'
import { catalogueFor, createTranslator, OUTSIDE_WORDS } from '../../../../lib/i18n/messages' // F-OL-08: the customer's own words
import type { Locale } from '../../../../lib/i18n/locales'
import { warningWordsIn, type OverrideWarning } from '../../../../lib/window-shell/override'
import { readsLists } from '../../../../lib/i18n/program-lists'

readsLists('orders')

/**
 * F-OL-01 (Order LINES lane) — a change of an order's lines, pure: its goods lines and their sizes, what one typed line sends, and the
 * choices of the Review window (both hosts: the order's Lines tab, the orders sheet). A line nobody touched goes as `{ id }`
 * (unchanged), so another person's change is never put back. No fetching, no React.
 */

const phrase = (key: string, params?: Record<string, string | number>): Phrase => (params ? { key, params } : { key })

/** The goods lines of the order (a charge is its own block, never a row). */
export const goodsLines = (order: Pick<Order, 'lines'>): Order['lines'] => [...order.lines].filter((line) => line.kind !== 'FEE').sort((a, b) => a.seq - b.seq)

/** The order's own pieces of a line by size (a made-to-measure unit has none). */
export function baseSizesOf(line: Pick<OrderLine, 'sizes'>): Record<string, number> {
  return Object.fromEntries(line.sizes.flatMap((size) => (size.size === null ? [] : [[size.size, size.quantity]])))
}

/** What of a line's sizes is typed away from the order: each size that moves, its pieces before and after (a size not named is 0). */
export function movedSizesOf(line: Pick<OrderLine, 'sizes'>, sizes: Readonly<Record<string, number>>): { readonly size: string; readonly before: number; readonly after: number }[] {
  const base = baseSizesOf(line)
  return [...new Set([...Object.keys(base), ...Object.keys(sizes)])].map((size) => ({ size, before: base[size] ?? 0, after: sizes[size] ?? 0 })).filter((size) => size.before !== size.after)
}

/** The sizes of one line typed, as the amendment takes them: every other line as it is; with no piece left the line goes out. */
export function bodyLinesOf(order: Pick<Order, 'lines'>, lineId: string, sizes: Readonly<Record<string, number>>): AmendLineInput[] {
  return goodsLines(order).flatMap((line): AmendLineInput[] => {
    if (line.id !== lineId || line.kind !== 'SIZE_GRID' || line.closedShort || movedSizesOf(line, sizes).length === 0) return [{ id: line.id }]
    const typed = Object.entries(sizes).filter(([, quantity]) => quantity > 0).map(([size, quantity]) => ({ size, quantity }))
    return typed.length > 0 ? [{ id: line.id, sizes: typed }] : []
  })
}

// ---- the Review window's choices ---------------------------------------------------------------------------------------------

/**
 * The reason the save sends: the typed "Why (if you want)" words (prototype rec.js:397, ONE free box); nothing typed → none (the server
 * writes its automatic words, B-OL-004). owr-s2-fl1 (full list row 17, the Owner's yes 2026-12-02): the quick picks are gone — the design
 * has none (end list 23), and since owr-s2-42 no screen drew them.
 */
export function reasonOf(words: string): string | undefined {
  const typed = words.trim()
  return typed ? typed.slice(0, 1000) : undefined
}

/**
 * The tick "Ask {customer} to accept the new order" before the person touches it (F10; ol-s1's preview): a price reader — on only
 * when what the customer pays goes up (`totalUp`, the price grain only); Sales — on whenever the amount changes (`amountChanges`;
 * never told which way it moved: the money wall). `diff.reacceptanceNeeded` only says the net changed: never the default.
 */
export function askDefaultOf(preview: { readonly amountChanges?: boolean; readonly totalUp?: boolean } | null, seesPrices: boolean): boolean {
  if (!preview) return false
  return seesPrices ? preview.totalUp === true : preview.amountChanges === true
}

// ---- F-OL-03: the notice after a save ("Saved · WO-0311 changed · WO-0312 waits for production — decide on this page") ----------

/**
 * The words after Save changes: the work orders that followed in the same command and those that wait (B-OP-012's answer), and
 * F-OC-304 (lead W3 answer 1) where the customer's ask really went, once it went — by e-mail, or in its portal only (no e-mail
 * address on file); not asked, or the ask could not be sent (its own banner says so): the save alone. Never an amendment number,
 * never an amount.
 */
export function savedNotice(followed: Followed, asked: 'email' | 'portal' | 'link' | 'afterYes' | null, customer = ''): Phrase {
  const numbers = (entries: readonly { readonly number: string | null }[]) => entries.map((entry) => entry.number ?? 'WO-…').join(', ')
  const changed = numbers(followed.applied)
  const waits = numbers(followed.waiting)
  const which = changed && waits ? 'both' : changed ? 'changed' : waits ? 'waits' : 'plain'
  const params = { ...(changed ? { changed } : {}), ...(waits ? { waits } : {}) }
  if (asked === null) return phrase(`save.done.${which}`, params)
  // gh-s1-ask-links: `link` (no e-mail went) is asked in the portal — the notice shows the link once beside these words.
  return phrase(`changesTab.saved.${which}${asked === 'email' ? 'Email' : asked === 'afterYes' ? 'AfterYes' : 'Portal'}`, { ...params, customer })
}

/** A change fee as typed (price readers, a priced change): empty, or 0 and more with at most 2 decimals (0 allowed: B-OL-016). */
export const feeProblem = (fee: string): boolean => fee.trim() !== '' && !/^\d{1,12}([.,]\d{1,2})?$/.test(fee.trim())
// ---- end F-OL-03

/**
 * s2-lines-tabs: a save of a line the customer's own change or cancel waits on (409 `override/LINE_HAS_OPEN_ASK`) is asked in the ONE "Do it
 * anyway…" window; its words, of the lines the server names, in the reader's language. Any other warning: as the server says it.
 */
export function openAskWordsOf(warning: OverrideWarning, locale: Locale): string {
  const lines = warning.code === LINE_HAS_OPEN_ASK ? (/^Lines? ([\d, ]+):/.exec(warning.words)?.[1]?.split(',') ?? []) : []
  return lines.length > 0 ? lineHasOpenAskWords(lines.map(Number))[locale] : warningWordsIn(warning, locale)
}

// ---- F-OL-03 (ol-s1, B-OL-004): a reason nobody typed is the server's automatic words, stored in English: said in the reader's words ----
/** The stored reason in this app's words when it is the server's automatic one ("Changed on the order page." → lines.autoReason.amend); null: typed (shown as typed). */
export function autoReasonOf(reason: string | null | undefined): Phrase | null {
  const stored = typeof reason === 'string' ? reason.trim() : ''
  const kind = (Object.keys(AUTOMATIC_REASONS) as AutomaticReasonKind[]).find((entry) => AUTOMATIC_REASONS[entry] === stored)
  return kind ? phrase(`lines.autoReason.${kind}`) : null
}
// ---- end F-OL-03

// ---- F-OL-08 (Order LINES lane): the question the customer reads ---------------------------------------------------------------

/** The language the customer reads this order in (the order's own; the portal speaks Italian or English). */
export const customerLocaleOf = (order: Pick<Order, 'language'>): Locale => (order.language === 'en' ? 'en' : 'it')

/** The word lists of `customerQuestionOf`, in the customer's language: brought before a save that ends with the question. */
export const bringCustomerWords = (order: Pick<Order, 'language'>): Promise<void> => bringWordLists(customerLocaleOf(order), ['orders', OUTSIDE_WORDS])

/**
 * The question "accept the new order" (REVISED_ORDER) as the CUSTOMER reads it: the words typed in Review and save as they are; none
 * typed, the default in the order's language and in the words an outside reader gets (the portal says "voi", never the office "tu")
 * — never the office person's own language.
 */
export function customerQuestionOf(order: Pick<Order, 'language' | 'number'>, typed: string): string {
  const words = typed.trim()
  if (words !== '') return words
  const locale = customerLocaleOf(order)
  return createTranslator(locale, catalogueFor(locale, 'orders', 'outside'))('review.question', { number: order.number })
}
// ---- end F-OL-08
