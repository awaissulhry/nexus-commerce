import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { TAKE_BACK_WORDS, type TakeBackRefusal } from '@nexus/factory-domain/sales/portal-ordering/take-back'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import type { OwnColumn, OwnValue } from '../../../../lib/order-lines/schema'
import type { OrderRow, SheetWaitKind } from '../api'
import type { DraftRequest } from '../../neworder/api'

/**
 * owb-po7.2 + po7.3 (design § 5b, § 5h, § 5zj A; prototype sheet.js `newsChips`, `sheetBulk`, portal.js `draftsBar`, `sentBanner`) —
 * the customer's orders sheet, pure: the drafts (a bin each, "Delete the drafts", "Send…"), what the bulk bar may do with the rows
 * picked, the line after Send with "Take it back" while the factory has not confirmed, withdrawn rows behind a chip, the "Waits · news"
 * chips and where each one leads, the picture's door and the Details of a row. No price anywhere. No React, no API.
 */

/** A row's ONE page: its order, or its request (a draft or a sent order, until the factory confirms). */
export type RowPage = { readonly kind: 'order' | 'request'; readonly id: string }

/** The row's page: the server's `page`, else from its kind (an older answer: an ORDER opens its order; a request has none). */
export function pageOf(row: Pick<OrderRow, 'kind' | 'id' | 'page'>): RowPage | null {
  if (row.page) return row.page
  return row.kind === 'ORDER' ? { kind: 'order', id: row.id } : null
}

/** The drafts of the read (the drafts bar, Send…, Delete the drafts), in the read's order. */
export const draftsOf = (rows: readonly OrderRow[]): OrderRow[] => rows.filter((row) => row.kind === 'DRAFT')

/** How many withdrawn rows the chip "Withdrawn" shows again. */
export const withdrawnCount = (rows: readonly OrderRow[]): number => rows.filter((row) => row.life === 'WITHDRAWN').length

/** What the bulk bar may do with the rows picked: Send (drafts the reader may send) · Delete the drafts (drafts the reader may delete). */
export function bulkOf(rows: readonly OrderRow[], picked: readonly string[]): { readonly send: readonly OrderRow[]; readonly remove: readonly OrderRow[] } {
  const chosen = rows.filter((row) => picked.includes(row.id) && row.kind === 'DRAFT')
  return { send: chosen.filter((row) => row.may?.send ?? true), remove: chosen.filter((row) => row.may?.delete ?? true) }
}

/** A row's name in the sheet's words: its subject, else its PO, else null (the host says "No subject yet"). */
export const rowTitleOf = (row: Pick<OrderRow, 'subject' | 'customerRef'>): string | null => row.subject?.trim() || row.customerRef?.trim() || null

/**
 * owr-s2-31 (look S2-23b: Home said "Your order" where the Sheet and the List said "Your order 12"; Home "Your order" where they said
 * "Draft") — a row's ONE name on Home, the Sheet and the List: the customer's own number when the row has one ("Your order 12": an
 * order's, and a sent order's, given at its Send — design core.js:352 `portalNo`); else a draft is "Draft" (D7: no number before
 * Send) and any other row "Your order" (sent before the number existed). Each page says DRAFT and YOUR_ORDER in its own words.
 */
export type RowName = { readonly kind: 'NUMBER'; readonly words: string } | { readonly kind: 'YOUR_ORDER' } | { readonly kind: 'DRAFT' }
export function rowNameOf(row: { readonly kind: 'ORDER' | 'REQUEST' | 'DRAFT'; readonly yourNumber?: { readonly words: { readonly it: string; readonly en: string } } | null }, locale: 'it' | 'en'): RowName {
  if (row.yourNumber) return { kind: 'NUMBER', words: row.yourNumber.words[locale] }
  return row.kind === 'DRAFT' ? { kind: 'DRAFT' } : { kind: 'YOUR_ORDER' }
}

/** What the line after Send reads of an order. */
export type SentRow = Pick<OrderRow, 'id' | 'kind' | 'life' | 'subject' | 'customerRef' | 'yourNumber' | 'remakeOf' | 'page'> & { readonly may?: { readonly takeBack: boolean } | undefined }

/** Orders just sent that the list does not hold (a filter, a tab's own rows, more orders than one page): each is read by itself, so the line keeps its name. */
export const sentElsewhere = (rows: readonly Pick<OrderRow, 'id'>[], sentIds: readonly string[]): string[] => sentIds.filter((id) => !rows.some((row) => row.id === id))

/** Such an order from its own page's read; null: it is a draft again, or was withdrawn or refused. */
export function sentRowOf(request: Pick<DraftRequest, 'id' | 'status' | 'subject' | 'customerRef' | 'yourNumber' | 'remakeOf' | 'may' | 'salesOrder'>): SentRow | null {
  if (request.status === 'DRAFT' || request.status === 'WITHDRAWN' || request.status === 'REFUSED') return null
  return {
    id: request.id,
    kind: 'REQUEST',
    life: 'SENT',
    subject: request.subject ?? null,
    customerRef: request.customerRef,
    yourNumber: request.yourNumber,
    remakeOf: request.remakeOf ?? null,
    may: { takeBack: request.may?.takeBack === true },
    // The factory confirmed it meanwhile: its page is the order's.
    page: request.salesOrder ? { kind: 'order', id: request.salesOrder.id } : { kind: 'request', id: request.id },
  }
}

/**
 * The line after Send: the orders just sent and which of them may still be taken back (the factory has not confirmed: the row is
 * still a REQUEST and the server says `may.takeBack`). Gone when none of them is in the read any more as a request. owr-s2-6 (P16,
 * prototype portal.js `sentBanner`): ONE order sent — its page, for "Open the order" (several: none, as the design's line).
 */
export function sentLineOf(
  rows: readonly SentRow[],
  sentIds: readonly string[],
  locale: 'it' | 'en' = 'en',
): { readonly ids: readonly string[]; readonly titles: readonly (string | null)[]; readonly numbers: readonly (string | null)[]; readonly remakeOf: string | null; readonly takeBack: readonly string[]; readonly page: RowPage | null } | null {
  // PR-16: a row withdrawn meanwhile (the read keeps it under ‹Withdrawn›) is no longer one the factory has: as if gone from the read.
  const sent = rows.filter((row) => sentIds.includes(row.id) && row.life !== 'WITHDRAWN')
  if (sentIds.length === 0) return null
  const one = sentIds.length === 1 ? (sent.find((row) => row.id === sentIds[0]) ?? null) : null
  const rowOf = (id: string) => sent.find((entry) => entry.id === id)
  return {
    ids: sentIds,
    titles: sentIds.map((id) => {
      const row = rowOf(id)
      return row ? rowTitleOf(row) : null
    }),
    // owr-portal-fa (L2; prototype portal.js:130-132 `portalNo(o)`): each one's own number ("Your order 7", given at its Send); null: none read.
    numbers: sentIds.map((id) => rowOf(id)?.yourNumber?.words[locale] ?? null),
    // owr-portal-fa (L2; portal.js:132 "…, as a remake of Your order 13"): ONE order sent that remakes a past one — that order's number.
    remakeOf: one?.remakeOf ? one.remakeOf.yourNumber.words[locale] : null,
    takeBack: sent.filter((row) => row.kind === 'REQUEST' && (row.may?.takeBack ?? false)).map((row) => row.id),
    page: one ? pageOf(one) : null,
  }
}

/**
 * PR-22 (video helper 12-21) — why the API refused a Take it back, in the READER's language: the answer names its refusal
 * (`refusal/<ANSWERED|STARTED|NOT_SENT|WITHDRAWN>`, the domain's TAKE_BACK_WORDS — the same pair the API chose its sentence from);
 * null when it names none (a version clash, the network): the page's own words then.
 */
export function takeBackRefusalOf(error: unknown, locale: 'it' | 'en'): string | null {
  if (!isApiError(error)) return null
  for (const issue of error.issues) {
    const key = issuePath(issue).replace(/^refusal[/.]/, '')
    if (key !== issuePath(issue) && Object.hasOwn(TAKE_BACK_WORDS, key)) return TAKE_BACK_WORDS[key as TakeBackRefusal][locale]
  }
  return null
}

/**
 * PR-22 — after Take it back of several sent orders, ONE answer per order: which went back and why each refused one was refused (one: its
 * words; several: "<its number or title>: <words>" each). Nothing is hidden: the green line keeps naming the orders that are still with the
 * factory (with why), the notice says how many are drafts again.
 */
export function takeBackOutcomeOf(
  answers: readonly { readonly id: string; readonly refused: string | null }[],
  rows: readonly SentRow[],
  locale: 'it' | 'en' = 'en',
): { readonly wentBack: readonly string[]; readonly refused: number; readonly why: string | null } {
  const refused = answers.filter((answer) => answer.refused !== null)
  const nameOf = (id: string) => {
    const row = rows.find((entry) => entry.id === id)
    return row?.yourNumber?.words[locale] ?? (row ? rowTitleOf(row) : null)
  }
  const why =
    refused.length === 0
      ? null
      : refused.length === 1
        ? refused[0]!.refused
        : refused.map((answer) => { const name = nameOf(answer.id); return name ? `${name}: ${answer.refused}` : answer.refused }).join(' · ')
  return { wentBack: answers.filter((answer) => answer.refused === null).map((answer) => answer.id), refused: refused.length, why }
}

/** owr-portal-fa (L2; prototype portal.js:128 `long = subject.length > 60`): a subject longer than 60 is cut at 59 with "…" (the line then ends without its full stop). */
export function sentSubjectOf(subject: string): { readonly words: string; readonly cut: boolean } {
  return subject.length > 60 ? { words: `${subject.slice(0, 59)}…`, cut: true } : { words: subject, cut: false }
}

/**
 * owr-portal-fa (H1; prototype app.js:148 `draftSend` → `UI.sentNote = id`, the page under the window is Orders): the New order window's
 * Close after a Send lands on Orders with `?sent=<id>` — the green line names that order. The ids the address holds (comma-separated,
 * at most 20; none: an empty list).
 */
export const SENT_TERM = 'sent'
export function sentIdsOfAddress(value: string | null | undefined): string[] {
  return [...new Set((value ?? '').split(',').map((id) => id.trim()).filter((id) => /^[A-Za-z0-9_-]{1,64}$/.test(id)))].slice(0, 20)
}

/** Where a "Waits · news" chip leads: the order's chat · the design window · the order (the label, an ask, a detail, late). */
export type WaitDoor = 'chat' | 'design' | 'page'

export interface WaitChip {
  readonly kind: SheetWaitKind
  /** A word key of the orders catalogue (`waits.<KIND>`), with its count. */
  readonly key: string
  readonly count: number | null
  readonly tone: 'info' | 'warning' | 'danger' | 'neutral'
  readonly door: WaitDoor
}

const WAIT_FACE: Readonly<Record<SheetWaitKind, { tone: WaitChip['tone']; door: WaitDoor }>> = {
  NEW_MESSAGES: { tone: 'info', door: 'chat' },
  DESIGN_APPROVAL: { tone: 'warning', door: 'design' },
  SEND_LABEL: { tone: 'warning', door: 'page' },
  ASKED: { tone: 'neutral', door: 'page' },
  OPEN_DETAILS: { tone: 'warning', door: 'page' },
  LATE: { tone: 'danger', door: 'page' },
}

/** The chips of a row's `waits` in the design's order ("1 new" · "Design: your yes?" · "Send the shipping label" · "n asked" · "n open" · "Late"). */
export function waitChipsOf(waits: OrderRow['waits']): WaitChip[] {
  const order: readonly SheetWaitKind[] = ['NEW_MESSAGES', 'DESIGN_APPROVAL', 'SEND_LABEL', 'ASKED', 'OPEN_DETAILS', 'LATE']
  return order.flatMap((kind) => {
    const wait = (waits ?? []).find((entry) => entry.kind === kind)
    if (!wait || (wait.count !== null && wait.count <= 0)) return []
    return [{ kind, key: `waits.${kind}`, count: wait.count, ...WAIT_FACE[kind] }]
  })
}

/** The picture's door of a row: its record (order or request) when the reader may change it (never on a withdrawn row); else null. */
export function pictureDoorOf(row: Pick<OrderRow, 'kind' | 'id' | 'page' | 'may' | 'life'>): RowPage | null {
  if (!row.may?.picture || row.life === 'WITHDRAWN') return null
  return pageOf(row)
}

/** The life word a row's chip draws (never today's `chip`): the server's life, else from its kind (an older answer). */
export function lifeOf(row: Pick<OrderRow, 'life' | 'kind'>): OrderLife | null {
  if (row.life) return row.life
  return row.kind === 'DRAFT' ? 'DRAFT' : row.kind === 'REQUEST' ? 'SENT' : null
}

/** A row's Details: the own columns it uses (in the page's order) and every line's values (the chips read them). */
export function detailsOf(row: Pick<OrderRow, 'lines' | 'ownColumnIds'>, columns: readonly OwnColumn[]): { readonly columns: readonly OwnColumn[]; readonly lines: readonly Readonly<Record<string, OwnValue['value']>>[] } {
  const ids = row.ownColumnIds ?? []
  return {
    columns: columns.filter((column) => ids.includes(column.id)),
    lines: (row.lines ?? []).map((line) => Object.fromEntries(Object.entries(line.ownValues).map(([columnId, value]) => [columnId, value.value]))),
  }
}
