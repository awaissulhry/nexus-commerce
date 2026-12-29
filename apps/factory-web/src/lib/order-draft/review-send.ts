import type { Locale } from '../i18n/locales'
import { isApiError } from '../api/errors'
import { customLinesOf, holdsNothing, lineCountOf, sendRefusedOf, type HoldFacts, type WordsKit } from './model'
import type { DraftRecord } from './schema'

/**
 * owb-po3.4 (design § 5h "Send… opens Review and send", prototype sheet.js `sendModal`) — "Review and send", pure: ONE card per draft
 * (one or many): its lines and pieces, its price (agreed, agreed for a part, or "the factory answers" — money only), its open points as
 * WARNINGS (never a stop), and after a send of many, each draft's answer (sent, or refused with the server's words). The orders sheet
 * (po7) and the order band (web B) open the window; the New order window sends straight away. No React, no API.
 */

/** A draft's price in the review: today's list price for all its lines, for a part, or none (the factory answers). */
export type ReviewPrice = { readonly kind: 'AGREED'; readonly amount: string } | { readonly kind: 'PART'; readonly amount: string } | { readonly kind: 'FACTORY' }

export interface ReviewDraft {
  readonly id: string
  readonly version: number
  readonly title: string
  readonly lines: number
  readonly pieces: number
  /** No line, no word and no file: said as it is (never a stop). Absent: something is in it. */
  readonly nothing?: boolean
  /** The day wanted (YYYY-MM-DD), or null. */
  readonly wanted: string | null
  /** Details still open (the server's Still open count). */
  readonly open: number
  /** Money only (a reader with the price grain); null: no price block, no amount. */
  readonly price: ReviewPrice | null
  /** owr-s2-3 (walk 33): the draft's own note now (a note to the factory typed in the window joins it at Send); null: none. */
  readonly note?: string | null
  /** owr-portal-fa (L6; prototype sheet.js:138 `portalNo(o)` above the subject): the draft's own number in the reader's words (a draft
   * taken back keeps its "Your order 7"); null or absent: none yet (D7: "Your order"). */
  readonly number?: string | null
  /** owr-portal-fa (L6; sheet.js:138 `o.subject.trim() ? … : <input data-sendsub>`): the draft has a subject of its own; false: the card asks
   * for one ("Give it a subject"), typed in the window and saved at Send. Absent: true (as before). */
  readonly hasSubject?: boolean
  /** owr-portal-fa (L6; sheet.js:138 `${qty} × ${KIND_WORD[kind]} · ${leather}` joined by " · "): what the lines hold ("2 × Alpha race suit ·
   * Cowhide black · 1 × …"); '' or absent: no line. */
  readonly items?: string
  /** owr-portal-fa (L2; portal.js:128 `listed`): the lines that have the agreed price now (money only; 0 without the price grain). */
  readonly listed?: number
  /** owr-portal-fa (L6; sheet.js:139 `For your customer: <name>`): the brand's customer the draft is for; null or absent: none (or no book). */
  readonly forCustomer?: string | null
  /** What says whether it may be sent: the window says each reason with its line before the press. Absent: not known here. */
  readonly holds?: HoldFacts
}

/** owr-portal-fa (L6): one line of the card's items line — "2 × Alpha race suit · Cowhide black" (pieces × the product, then its material). */
const itemOf = (pieces: number, what: string | null | undefined, material: string | null | undefined): string | null => {
  const product = what?.trim() ?? ''
  if (product === '' && pieces <= 0) return null
  return [`${pieces} × ${product === '' ? '—' : product}`, material?.trim() || null].filter((part): part is string => part !== null).join(' · ')
}

/**
 * owr-s2-3 (walk 33; prototype sheet.js sendModal "A note to the factory (if you want)"): the draft's note once the window's note joins
 * it — after a blank line under the note it had; nothing typed: null (the note stays as it is, nothing is saved).
 */
export function joinedNoteOf(before: string | null | undefined, typed: string, max = 1000): string | null {
  const add = typed.trim()
  if (add === '') return null
  const now = (before ?? '').trim()
  return (now === '' ? add : `${now}\n\n${add}`).slice(0, max)
}

/** A draft of the record as the review reads it (the record's list prices only when it came with the price grain). */
export function reviewDraftOf(record: DraftRecord, title: string, locale: Locale = 'en'): ReviewDraft {
  const request = record.request
  let price: ReviewPrice | null = null
  let listedCount = 0
  if (record.seesPrices) {
    const listed = request.lines.filter((line) => line.priceNow !== null && line.priceNow !== undefined && line.pieces > 0)
    listedCount = listed.length
    const amount = listed.reduce((sum, line) => sum + Number(line.priceNow) * line.pieces, 0)
    const all = lineCountOf(request)
    price = listed.length === 0 ? { kind: 'FACTORY' } : { kind: listed.length === all && customLinesOf(request).length === 0 ? 'AGREED' : 'PART', amount: amount.toFixed(2) }
  }
  const items = [
    ...request.lines.map((line) => ({ seq: line.seq, words: itemOf(line.pieces, line.style.name, line.material?.trim() || line.colourway?.name || null) })),
    ...customLinesOf(request).map((line) => ({ seq: line.seq, words: itemOf(line.pieces, line.description?.trim() || line.style?.name || line.garmentType?.words[locale] || null, line.material?.trim() || line.colourText?.trim() || line.colourway?.name || null) })),
  ]
    .sort((a, b) => a.seq - b.seq)
    .map((entry) => entry.words)
    .filter((words): words is string => words !== null)
    .join(' · ')
  return {
    id: request.id,
    version: request.version,
    title,
    lines: lineCountOf(request),
    pieces: request.summary.pieces,
    nothing: holdsNothing(request),
    wanted: request.requestedDate,
    open: request.stillOpen?.openCount ?? 0,
    price,
    note: request.note,
    number: request.yourNumber?.words[locale] ?? null,
    hasSubject: (request.subject ?? '').trim() !== '',
    items,
    listed: listedCount,
    holds: { problems: request.problems, lines: request.lines, customLines: request.customLines },
  }
}

/**
 * Why a press in the window did nothing, in words; null: nothing was refused. A no of the server is said as it is, never as "try again in a moment"; that a second
 * press sends nothing twice is said only when no answer came.
 */
export function refusedWordsOf(error: unknown, facts: HoldFacts | null, kit: WordsKit, press: 'SEND' | 'PRICES'): readonly string[] | null {
  if (error === undefined || error === null) return null
  const said = sendRefusedOf(error, facts, kit)
  if (said) return said
  const kind = isApiError(error) ? error.kind : null
  if (kind === 'unavailable') return [kit.t(press === 'SEND' ? 'review.noAnswer' : 'refusal.other')]
  return [kit.t(kind === 'conflict' || kind === 'not_found' || kind === 'invalid' ? 'review.changed' : 'refusal.other')]
}

/**
 * One draft after a press that did not send it, or whose answer never came: as it stands now (`record`: read again; null: not read). `gone`: it is no draft any
 * more; `sent`: it went after all, or a colleague sent it. What was typed for the factory stays typed, unless the draft holds it already.
 */
export function afterSend(before: ReviewDraft, typed: string, record: DraftRecord | null, locale: Locale): { readonly gone: boolean; readonly sent: boolean; readonly draft: ReviewDraft; readonly note: string } {
  if (!record) return { gone: false, sent: false, draft: before, note: typed }
  const kept = typed.trim() !== '' && (record.request.note ?? '').trim().endsWith(typed.trim())
  return { gone: record.request.status !== 'DRAFT', sent: record.request.status === 'SENT', draft: { ...before, ...reviewDraftOf(record, before.title, locale) }, note: kept ? '' : typed }
}

/**
 * owr-portal-fa (the lead's fix; prototype sheet.js:144 `${cant ? 'disabled' : ''}` on "Send to the factory"): why the window's Send waits.
 * A reader who may not order (`noSend`) never gets a live Send, whatever the host passes — the DS's held button (aria-disabled, its reason
 * said on hover, focus and to a screen reader; a press and ⌘ / Ctrl + Enter do nothing; the base never uses a bare `disabled`); else the
 * host's reason (offline, a busy read), or null: Send acts.
 */
export function reviewSendHeldOf(model: { readonly held: string | null; readonly noSend?: { readonly names: string | null } | null }, cantWords: string): string | null {
  return model.noSend ? (model.held ?? cantWords) : model.held
}

/** A card's list: what is there (ok) and what is open (a warning, never a stop), as word keys with their figures. */
export function reviewPointsOf(draft: ReviewDraft): readonly { readonly ok: boolean; readonly key: string; readonly params?: Readonly<Record<string, string | number>> }[] {
  return [
    draft.lines > 0 ? { ok: true, key: 'review.lines', params: { lines: draft.lines, pieces: draft.pieces } } : { ok: false, key: draft.nothing ? 'review.nothingInIt' : 'review.noLines' },
    draft.wanted ? { ok: true, key: 'review.wanted', params: { day: draft.wanted } } : { ok: false, key: 'review.noWanted' },
    draft.open > 0 ? { ok: false, key: 'review.open', params: { count: draft.open } } : { ok: true, key: 'review.nothingOpen' },
    // owr-portal-fa (L6; prototype sheet.js:139 `cc ? ok('For your customer: …')`): the brand's customer, when the draft is for one.
    ...(draft.forCustomer ? [{ ok: true, key: 'review.forCustomer', params: { name: draft.forCustomer } }] : []),
  ]
}

/** One draft's answer of a send of many (`POST …/bulk-send`): sent, or refused with the server's words (EN + IT). */
export interface SendAnswer {
  readonly id: string
  readonly ok: boolean
  readonly words: { readonly en: string; readonly it: string } | null
}

/** The answers in words: how many went, and each refused draft by its title with why (the server's words in the page's language). */
export function sendResultsOf(answers: readonly SendAnswer[], drafts: readonly Pick<ReviewDraft, 'id' | 'title'>[], locale: Locale, otherwise: string): { readonly sent: number; readonly refused: readonly { readonly id: string; readonly title: string; readonly words: string }[] } {
  const titleOf = (id: string) => drafts.find((draft) => draft.id === id)?.title ?? id
  return {
    sent: answers.filter((answer) => answer.ok).length,
    refused: answers.filter((answer) => !answer.ok).map((answer) => ({ id: answer.id, title: titleOf(answer.id), words: answer.words ? answer.words[locale] : otherwise })),
  }
}
