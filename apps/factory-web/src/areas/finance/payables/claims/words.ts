import type { Locale } from '../../../../lib/i18n/locales'
import { money } from '../../_shared/model'

type Words = (key: string, params?: Record<string, string | number>) => string
export interface ClaimSum {
  readonly net?: number | null | undefined
  readonly gross?: number | null | undefined
}

/** What a claim asks, with VAT when its goods have one rate, else without; null: no sum was written, or this reader sees none. */
export const claimSum = (claim: ClaimSum, currency: string, locale: Locale, t: Words): string | null =>
  typeof claim.gross === 'number' ? t('claims.withVat', { amount: money(claim.gross, currency, locale) }) : typeof claim.net === 'number' ? t('claims.withoutVat', { amount: money(claim.net, currency, locale) }) : null

/** A claim beside the invoice of its order, in one sentence: with the supplier, or they said yes. */
export function claimWords(claim: ClaimSum & { readonly number: string; readonly status: string }, currency: string, locale: Locale, t: Words): string {
  const amount = claimSum(claim, currency, locale, t)
  return t(`claims.${claim.status}${amount === null ? 'Plain' : ''}`, { number: claim.number, amount: amount ?? '' })
}

/** What a credit note does with a claim that was kept back already: it is settled with that payment, and gives so much more or less. */
export function keptWords(kept: { readonly invoice: string; readonly amount?: number | undefined; readonly open?: number | undefined }, currency: string, locale: Locale, t: Words): string {
  const parts = [kept.amount === undefined ? t('claims.keptPlain', { invoice: kept.invoice }) : t('claims.kept', { invoice: kept.invoice, amount: money(kept.amount, currency, locale) })]
  // Two cents are the rounding of their lines and ours.
  if (kept.open !== undefined && Math.abs(kept.open) > 2) parts.push(t(kept.open > 0 ? 'claims.keptRest' : 'claims.keptMore', { amount: money(Math.abs(kept.open), currency, locale) }))
  return parts.join(' ')
}
