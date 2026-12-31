'use client'

import { Activity, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useFloorLanguage } from '../lib/floor-words/provider'
import { useListsHere } from '../lib/i18n/lists'
import { WordsAround } from '../lib/i18n/words-around'
import { messagesFor, type LocaleMessages } from '../lib/i18n/messages'
import { I18nProvider, useLocale } from '../lib/i18n/provider'

/**
 * Adds a screen's own catalogues (`messages/<locale>/<namespace>.json`) to the page's, in the page's language. The
 * layouts load `shell` only; a screen that is its own catalogue (the record panels' `records`, Home's `home`) brings it
 * here, so the same view works inside the Office and in the design index. In the browser these are the page's word lists: what stands
 * inside is drawn when they are here (lib/i18n/lists.tsx).
 *
 * The first of them around a page waits for the lists its programs read by themselves too; one inside it for its own only (`WordsAround`). Else the frame of
 * a record, drawn the moment the record is read, waited for the lists of a window that was fetched ahead meanwhile, and the page went blank for as long. A
 * part whose program comes later stands for itself again (lib/ahead).
 */
export function WithMessages({ namespaces, children }: { namespaces: readonly string[]; children?: ReactNode }) {
  const locale = useLocale()
  // owr-a-ur10: on the floor in Urdu the page's locale is Urdu's base (English), so the screen's own catalogues are read in Urdu
  // (Urdu over English, key by key), as the floor app reads its own — never English over the floor's Urdu.
  const words = useFloorLanguage() === 'ur' ? 'ur' : locale
  // The list's text is the dependency: a caller may pass a new array with the same names on every render.
  const key = namespaces.join(',')
  const lists = useMemo(() => key.split(','), [key])
  const here = useListsHere(words, lists, { alone: useContext(WordsAround) })
  // Another language or other lists later: the words that stand there stay until the new ones are here.
  const said = useRef<LocaleMessages>({})
  const messages = useMemo<LocaleMessages>(() => (here ? messagesFor(words, lists) : said.current), [here, words, lists])
  useEffect(() => void (said.current = messages), [messages])
  // Drawn for the first time without its words: what stands inside is made out of sight (React Activity: no effect runs, nothing shows), so its own inner
  // parts name their lists now, and all of them come together instead of one after the other.
  const [came] = useState(!here)
  const inside = (
    <I18nProvider locale={locale} messages={messages}>
      <WordsAround.Provider value={true}>{children}</WordsAround.Provider>
    </I18nProvider>
  )
  return came ? <Activity mode={here ? 'visible' : 'hidden'}>{inside}</Activity> : inside
}
