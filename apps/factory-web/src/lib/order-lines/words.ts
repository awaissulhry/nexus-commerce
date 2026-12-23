import { useMemo } from 'react'
import type { Locale } from '../i18n/locales'
import { catalogueFor, createTranslator, type Reader, type Translate } from '../i18n/messages'
import { useLocale, useReader } from '../i18n/provider'
import { readsLists } from '../i18n/program-lists'

/**
 * owb-po3 — the words of "Columns of your own" (`messages/<locale>/order-lines.json`), read straight from the catalogue as the window frame
 * reads its own (lib/window-shell/words.ts): a host mounts the window or the chips without loading a namespace.
 */
export const ORDER_LINES_NS = 'order-lines'
readsLists(ORDER_LINES_NS)

const CACHE = new Map<string, Translate>()

function linesWordsFor(locale: Locale, reader: Reader): Translate {
  const key = `${locale}:${reader}`
  let words = CACHE.get(key)
  if (!words) {
    words = createTranslator(locale, catalogueFor(locale, ORDER_LINES_NS, reader))
    CACHE.set(key, words)
  }
  return words
}

export function useLinesWords(): { readonly t: Translate; readonly locale: Locale } {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => ({ t: linesWordsFor(locale, reader), locale }), [locale, reader])
}
