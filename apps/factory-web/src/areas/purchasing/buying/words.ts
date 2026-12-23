import { useMemo } from 'react'
import type { Locale } from '../../../lib/i18n/locales'
import { catalogueFor, createTranslator, type Translate } from '../../../lib/i18n/messages'
import { useLocale } from '../../../lib/i18n/provider'
import { readsLists } from '../../../lib/i18n/program-lists'

/**
 * Buying's words, read straight from their catalogue: its windows open from pages of other areas too (the stock, the deliveries), and none
 * of those has to load a namespace for them.
 */
const NS = 'buying-now'
readsLists(NS)
const CACHE = new Map<Locale, Translate>()

export function buyingWordsFor(locale: Locale): Translate {
  let words = CACHE.get(locale)
  if (!words) {
    words = createTranslator(locale, catalogueFor(locale, NS, 'office'))
    CACHE.set(locale, words)
  }
  return words
}

export function useBuyingWords(): Translate {
  const locale = useLocale()
  return useMemo(() => buyingWordsFor(locale), [locale])
}
