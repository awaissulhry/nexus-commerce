import { useMemo } from 'react'
import type { Locale } from '../i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../i18n/messages'
import { useLocale, useReader } from '../i18n/provider'
import { readsLists } from '../i18n/program-lists'

/**
 * N14 — the words of "Things that wait" (`messages/<locale>/order-waits.json`), read straight from the catalogue as
 * lib/record-picture/words.ts reads its own (both doors and both lists, no provider needed); outside (the portal) `outside-words.json` ›
 * `order-waits.*` wins key by key ("voi").
 */
export const WAITS_NS = 'order-waits'
readsLists(WAITS_NS)

const CACHE = new Map<string, Translate>()

export function waitsWordsFor(locale: Locale, reader: Reader = 'office'): Translate {
  const key = `${locale}:${reader}`
  let t = CACHE.get(key)
  if (!t) {
    t = createTranslator(locale, catalogueFor(locale, WAITS_NS, reader))
    CACHE.set(key, t)
  }
  return t
}

export function useWaitsWords(): Translate {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => waitsWordsFor(locale, reader), [locale, reader])
}
