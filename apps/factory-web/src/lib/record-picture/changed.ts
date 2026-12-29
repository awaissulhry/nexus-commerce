import type { Locale } from '../i18n/locales'
import { whenWords } from '../i18n/when'
import type { PictureSource } from './model'
import { pictureChanged } from './cache'

/**
 * N9 (owner round 2026-12-17, Session 3 PR 2; plan "5. The picture"; contract § 9.1, § 9.4) — who chose the order's picture and when ("Changed
 * by Bianca Brand · 16 Dec 2026, 10:42"), and the two live events that say somebody chose another one: the page reads its order again, and
 * every small picture of it on the page with it. The event carries no file and no person.
 */
export interface PictureChange {
  readonly name: string
  readonly at: string
}

/** `factory`: the customer's side reads no name of ours (the server says "The factory"): the window says it in the reader's language. */
export const changedWords = (change: PictureChange | null | undefined, locale: Locale): { readonly name: string; readonly when: string; readonly factory?: true } | null =>
  change ? { name: change.name, when: whenWords(change.at, locale), ...(change.name === 'The factory' ? { factory: true as const } : {}) } : null

/** The order (or the Draft / Sent order) whose picture changed; null: another event. */
export function pictureSetOf(change: { readonly type: string; readonly fields: Readonly<Record<string, unknown>> }): { readonly record: 'order' | 'request'; readonly id: string } | null {
  const record = change.type === 'sales_order.picture_set' ? 'order' : change.type === 'portal_order_request.picture_set' ? 'request' : null
  const id = record === 'order' ? change.fields.orderId : record === 'request' ? change.fields.requestId : null
  return record && typeof id === 'string' ? { record, id } : null
}

const SOURCE: Readonly<Record<'office' | 'portal', Readonly<Record<'order' | 'request', PictureSource>>>> = { office: { order: 'order', request: 'portalOrder' }, portal: { order: 'customerOrder', request: 'customerRequest' } }

/** Every small picture of that order drawn on this page reads again; answers whose picture it was (null: another event). */
export function pictureSetSeen(door: 'office' | 'portal', change: { readonly type: string; readonly fields: Readonly<Record<string, unknown>> }): { readonly record: 'order' | 'request'; readonly id: string } | null {
  const set = pictureSetOf(change)
  if (set) pictureChanged(SOURCE[door][set.record], set.id)
  return set
}
