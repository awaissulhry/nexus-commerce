/**
 * Outbound v2 — the words of the chosen rate (P1 §1b RateChip): title "DHL · Paket", sub "€6.20 · by rule" or
 * "€6.20 · cheapest" (+ " · read 5 min ago"). Framework-free: the tests import it in Node.
 */
import { moneyWords } from '../_queue/queueModel'
import type { Money } from './moneyButtonWords'

export type RateWhy = 'rule' | 'cheapest'

export const RATE_WHY_WORDS: Readonly<Record<RateWhy, string>> = { rule: 'by rule', cheapest: 'cheapest' }

/** "DHL · Paket"; a missing service leaves the carrier alone. */
export function rateTitle(carrier: string, service?: string | null): string {
  return service ? `${carrier} · ${service}` : carrier
}

/** "read just now" / "read 5 min ago" / "read 2 h ago" / "read 3 days ago"; '' for an unknown time. */
export function readAgoWords(readAt: string | number | Date | null | undefined, now: number): string {
  if (readAt === null || readAt === undefined) return ''
  const at = new Date(readAt).getTime()
  if (!Number.isFinite(at)) return ''
  const min = Math.max(0, Math.floor((now - at) / 60_000))
  if (min < 1) return 'read just now'
  if (min < 60) return `read ${min} min ago`
  const h = Math.floor(min / 60)
  if (h < 24) return `read ${h} h ago`
  const d = Math.floor(h / 24)
  return `read ${d} ${d === 1 ? 'day' : 'days'} ago`
}

/** "€6.20 · by rule · read 5 min ago". */
export function rateSub(amount: Money, why: RateWhy, readAt: string | number | Date | null | undefined, now: number): string {
  return [moneyWords(amount.value, amount.currency), RATE_WHY_WORDS[why], readAgoWords(readAt, now)].filter(Boolean).join(' · ')
}
