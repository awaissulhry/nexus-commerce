import { useMemo } from 'react'
import type { Locale } from '../i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../i18n/messages'
import { useLocale, useReader } from '../i18n/provider'
import { LINES_GRID_NS } from '../lines-grid/model'
import { unclearIn } from '../lines-grid/numbers'
import type { Door } from './model'
import { readsLists } from '../i18n/program-lists'

/**
 * s4 (N28) — the returns sheet's own words (`messages/<locale>/returns-grid.json`), read straight from the catalogue as the lines table
 * reads its own (lib/order-lines/words.ts): a page mounts the sheet without loading a namespace. Where the two doors say it differently the
 * key ends in `.portal` ("voi", "the factory") or `.office` (impersonal); every other key is neutral and read by both.
 */
export const RETURNS_GRID_NS = 'returns-grid'
readsLists(LINES_GRID_NS, RETURNS_GRID_NS)

const CACHE = new Map<string, Translate>()

export function returnsWordsFor(locale: Locale, reader: Reader = 'office'): Translate {
  const key = `${locale}:${reader}`
  let words = CACHE.get(key)
  if (!words) {
    words = createTranslator(locale, catalogueFor(locale, RETURNS_GRID_NS, reader))
    CACHE.set(key, words)
  }
  return words
}

/** What to write instead of a number that can be read two ways ("1.200"), in the lines grid's own words. */
export const unclearWords = (read: { readonly whole: string; readonly decimal: string }, door: Door, locale: Locale): string => unclearIn(createTranslator(locale, catalogueFor(locale, LINES_GRID_NS, door === 'portal' ? 'outside' : 'office')), read, locale)

export function useReturnsWords(): { readonly t: Translate; readonly locale: Locale } {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => ({ t: returnsWordsFor(locale, reader), locale }), [locale, reader])
}
