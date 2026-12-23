import { useMemo } from 'react'
import type { Locale } from '../../../lib/i18n/locales'
import { catalogueFor, createTranslator, type Translate } from '../../../lib/i18n/messages'
import { useLocale } from '../../../lib/i18n/provider'
import { readsLists } from '../../../lib/i18n/program-lists'

/** The words of Stock (its tabs, the deliveries, the windows), read straight from their catalogue: the windows open from other areas too. */
const NS = 'stock-now'
readsLists(NS)
const CACHE = new Map<Locale, Translate>()

export function stockWordsFor(locale: Locale): Translate {
  let words = CACHE.get(locale)
  if (!words) {
    words = createTranslator(locale, catalogueFor(locale, NS, 'office'))
    CACHE.set(locale, words)
  }
  return words
}

export function useStockWords(): Translate {
  const locale = useLocale()
  return useMemo(() => stockWordsFor(locale), [locale])
}
