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
