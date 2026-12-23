import { useMemo } from 'react'
import { twoLanguages } from '@nexus/factory-domain/threads/two-languages'
import { bringWordLists } from '../../../../lib/i18n/bring'
import { LOCALES, type Locale } from '../../../../lib/i18n/locales'
import { catalogueFor, createTranslator, OUTSIDE_WORDS, type Reader, type Translate } from '../../../../lib/i18n/messages'
import { useLocale, useReader } from '../../../../lib/i18n/provider'
import { readsLists } from '../../../../lib/i18n/program-lists'

/**
 * owb-of5 — the order workflow's own office words (messages/<locale>/order-record-flow.json): the band's ONE act, its tags and Back,
 * the Overview's new parts (the mockup, the next box, Restrict, the order as it was written), the Confirm window's promise and open
 * details, and the later tabs' new rows (owb-of6, owb-of7). Read straight from the catalogue as the window frame reads its own
 * (lib/window-shell/words.ts): the order page, the draft page and the Design desk say them without loading the namespace.
 */
export const ORDER_FLOW_NS = 'order-record-flow'
readsLists(ORDER_FLOW_NS)

const CACHE = new Map<string, Translate>()

export function flowWordsFor(locale: Locale, reader: Reader): Translate {
  const key = `${locale}:${reader}`
  let words = CACHE.get(key)
  if (!words) {
    words = createTranslator(locale, catalogueFor(locale, ORDER_FLOW_NS, reader))
    CACHE.set(key, words)
  }
  return words
}

/**
 * The question of a design that asks for approval, in both languages of the app: who reads it reads their own one, whatever the customer's language is
 * (the customer's page and the mail take it apart with `inLanguage`, as the office's pages do).
 */
export const designQuestion = (number: string): string => {
  const key = number ? 'design.question' : 'design.questionNew' // a new order has no number yet: its question names none
  return twoLanguages({ it: flowWordsFor('it', 'outside')(key, { number }), en: flowWordsFor('en', 'outside')(key, { number }) })
}

/** The word lists of `designQuestion`: brought before the ask is sent. */
export const bringDesignWords = (): Promise<unknown> => Promise.all(LOCALES.map((locale) => bringWordLists(locale, [ORDER_FLOW_NS, OUTSIDE_WORDS])))

/** The flow's words in the page's language. */
export function useFlowWords(): Translate {
  const locale = useLocale()
  const reader = useReader()
  return useMemo(() => flowWordsFor(locale, reader), [locale, reader])
}
