/**
 * A dismissed suggestion (server rule: 14 days, or until the SKU turns more urgent). The list read says which rows are
 * dismissed (`dismissed`); this file says what the pages do with it and in which words.
 */
import { shortDay } from '../_window/skuWindowModel'

export interface Dismissed { at: string; until: string }

/** The SKU waits for a decision: it needs an order and nobody dismissed it. Every list, sum and "Draft all" uses this. */
export const waitsForOrder = (r: { needsReorder: boolean; dismissed?: Dismissed | null }): boolean => r.needsReorder && !r.dismissed

/** What a dismissal does, the same words everywhere. */
export const DISMISS_RULE = 'It comes back after 14 days, or sooner if it turns more urgent.'
export const DISMISS_RULE_MANY = 'They come back after 14 days, or sooner if they turn more urgent.'

/** "Dismissed until 29 Dec" */
export const dismissedUntil = (d: Dismissed): string => `Dismissed until ${shortDay(d.until)}`

export interface RestoreAnswer { restored?: number; alreadyOpen?: number; failed?: unknown[]; error?: string }

/** "2 suggestions are back in To decide" (+ "· 1 was already there" "· 1 not brought back"). */
export function restoredWords(b: RestoreAnswer): string {
  const n = b.restored ?? 0
  const parts = [`${n} ${n === 1 ? 'suggestion is' : 'suggestions are'} back in To decide`]
  if (b.alreadyOpen) parts.push(`${b.alreadyOpen} ${b.alreadyOpen === 1 ? 'was' : 'were'} already there`)
  if (b.failed?.length) parts.push(`${b.failed.length} not brought back`)
  return parts.join(' · ')
}
