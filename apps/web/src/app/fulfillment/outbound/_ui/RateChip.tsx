'use client'

/**
 * Outbound v2 — the rate a shipment will be bought at (P1 §1b): DS IdentityCell, title "Carrier · service", sub
 * "€6.20 · by rule" / "cheapest" (+ "read 5 min ago"). No image column. Words in `rateChipWords.ts`.
 */
import { IdentityCell } from '@/design-system/grid'
import type { Money } from './moneyButtonWords'
import { rateSub, rateTitle, type RateWhy } from './rateChipWords'

export interface RateChipProps {
  carrier: string
  service?: string | null
  amount: Money
  why: RateWhy
  /** When the rate was read from the carrier. */
  readAt?: string | number | Date | null
  /** The clock for "read … ago"; default now. */
  now?: number
}

export function RateChip({ carrier, service, amount, why, readAt, now }: RateChipProps) {
  const title = rateTitle(carrier, service)
  return <IdentityCell noImage title={title} titleAttr={title} sub={rateSub(amount, why, readAt, now ?? Date.now())} />
}
