'use client'

import { useEffect } from 'react'
import { bringWordLists } from '../../../../lib/i18n/bring'
import { useLocale } from '../../../../lib/i18n/provider'
import type { RecordTab } from '../../../parties/_shared/model'
import { MONEY_TAB_NAMESPACES } from './money/model'
import { QUOTES_TAB_WORDS } from './quotes-tab/words'

/** The tabs with many word lists of their own. They stand on the page only when the customer is read, so the server's page cannot name their lists. */
export const TAB_WORDS: Readonly<Partial<Record<RecordTab, readonly string[]>>> = { quotes: QUOTES_TAB_WORDS, money: MONEY_TAB_NAMESPACES }

/** Asks for the words of the tab on the page while the customer is still read, not after it. What does not come is asked again by the part that draws with it. */
export function useTabWords(tab: RecordTab): void {
  const language = useLocale()
  useEffect(() => {
    const lists = TAB_WORDS[tab]
    if (lists) void bringWordLists(language, lists).catch(() => undefined)
  }, [language, tab])
}
