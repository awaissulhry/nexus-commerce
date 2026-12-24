import { useMemo } from 'react'
import type { Locale } from '../../../../lib/i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../../../../lib/i18n/messages'
import { readsLists } from '../../../../lib/i18n/program-lists'
import { useLocale, useReader } from '../../../../lib/i18n/provider'

/** The words of "What does it cost?" (`messages/<locale>/first-price.json`), read straight from the catalogue: every page that opens the window. */
export const FIRST_PRICE_NS = 'first-price'
readsLists(FIRST_PRICE_NS)

export const firstPriceWordsFor = (locale: Locale, reader: Reader = 'office'): Translate => createTranslator(locale, catalogueFor(locale, FIRST_PRICE_NS, reader))

export function useFirstPriceWords(): Translate {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => firstPriceWordsFor(locale, reader), [locale, reader])
}
