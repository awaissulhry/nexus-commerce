/** A text of Rules filled for one return. A field that nobody knows falls away; nothing with a curly bracket ever reaches a buyer. Pure. */
import type { ReturnRow } from '@nexus/shared/returns'
import { cash } from './words'

const LANGUAGE: Record<string, string> = { IT: 'it', SM: 'it', DE: 'de', AT: 'de', FR: 'fr', BE: 'fr', LU: 'fr', ES: 'es' }
export const languageOf = (country: string | null): string => LANGUAGE[country ?? ''] ?? 'en'
export function fillText(text: string, row: Pick<ReturnRow, 'buyer' | 'order' | 'back' | 'toPay' | 'paid' | 'wants'>, labelUrl: string | null): string {
  const money = row.back ?? row.toPay ?? row.paid
  const known: Record<string, string | null> = { name: row.buyer?.split(' ')[0] ?? null, order: row.order?.number ?? null, amount: money ? cash(money) : null, label: labelUrl ? `${labelUrl} ` : null, size: row.wants }
  return text.replace(/\{(\w+)\}/g, (_whole, field: string) => known[field] ?? '').replace(/ {2,}/g, ' ').replace(/ ([,.])/g, '$1').trim()
}
