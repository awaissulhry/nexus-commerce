'use client'

/**
 * Outbound v2 — the rate a shipment will be bought at (P1 §1b): DS IdentityCell, no image column. Words and the two
 * board forms in `rateChipWords.ts`: 'queue' (O02 / O02b) "€x · service" over "carrier · IT-MAIN"; 'money' (O18 money
 * cell, right-aligned by its column) "€x" over 'rule “name”' or "rate".
 */
import { IdentityCell } from '@/design-system/grid'
import { rateSub, rateTitle, type RateForm, type RateWordsInput } from './rateChipWords'

export interface RateChipProps extends RateWordsInput {
  form: RateForm
}

export function RateChip({ form, ...rate }: RateChipProps) {
  const title = rateTitle(rate, form)
  return <IdentityCell noImage title={title} titleAttr={title} sub={rateSub(rate, form)} />
}
