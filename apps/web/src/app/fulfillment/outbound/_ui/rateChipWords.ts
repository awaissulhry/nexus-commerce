/**
 * Outbound v2 — the words of a chosen rate (P1 §1b RateChip). Two forms (lead ruling 2026-12-10, each screen matches
 * ITS board):
 *   'queue' (O02 / O02b)   title "€5.92 · Poste Italiane Crono"   sub "Amazon Buy Shipping · IT-MAIN" (carrier · warehouse)
 *   'money' (O18 money)    title "€6.20"                          sub 'rule “Small parcels IT”' or "rate"
 * Framework-free: the tests import it in Node.
 */
import { moneyWords } from '../_queue/queueModel'
import type { Money } from './moneyButtonWords'

export type RateForm = 'queue' | 'money'

/** Why this rate: a shipping rule picked it (its name), or it is the cheapest the carriers answered. */
export type RateWhy = { kind: 'rule'; name: string } | { kind: 'cheapest' }

export interface RateWordsInput {
  amount: Money
  service?: string | null
  carrier: string
  warehouse?: string | null
  why: RateWhy
}

/** queue: "€5.92 · Poste Italiane Crono" (no service → the price alone); money: "€6.20". */
export function rateTitle(r: RateWordsInput, form: RateForm): string {
  const price = moneyWords(r.amount.value, r.amount.currency)
  const service = r.service?.trim()
  return form === 'queue' && service ? `${price} · ${service}` : price
}

/** queue: "carrier · warehouse" (no warehouse → the carrier); money: 'rule “name”' or "rate". */
export function rateSub(r: RateWordsInput, form: RateForm): string {
  if (form === 'money') return r.why.kind === 'rule' ? `rule “${r.why.name}”` : 'rate'
  const warehouse = r.warehouse?.trim()
  return warehouse ? `${r.carrier} · ${warehouse}` : r.carrier
}
