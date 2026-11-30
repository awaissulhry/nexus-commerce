'use client'

import { useFloorLanguage } from '../lib/floor-words/provider'
import { useLocale } from '../lib/i18n/provider'

/**
 * owr-s5-4 step 1 — the language a floor view formats numbers, dates and times in (floor/format.ts): the floor's own (Urdu where the
 * site offers it), else the page's. The floor app's words speak Urdu over English (their base, for plurals); the formats now speak Urdu.
 */
export function useFloorFormatLocale(): string {
  const floor = useFloorLanguage()
  const page = useLocale()
  return floor ?? page
}
