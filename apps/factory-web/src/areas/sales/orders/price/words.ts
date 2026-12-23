import { useMemo } from 'react'
import type { Locale } from '../../../../lib/i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../../../../lib/i18n/messages'
import { useLocale, useReader } from '../../../../lib/i18n/provider'

/** The words of the price of one order (`messages/<locale>/order-price.json`), read straight from the catalogue: every page that opens the window. */
export const PRICE_NS = 'order-price'

export const priceWordsFor = (locale: Locale, reader: Reader = 'office'): Translate => createTranslator(locale, catalogueFor(locale, PRICE_NS, reader))

export function usePriceWords(): Translate {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => priceWordsFor(locale, reader), [locale, reader])
}
