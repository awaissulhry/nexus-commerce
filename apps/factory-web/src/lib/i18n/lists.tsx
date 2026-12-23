'use client'

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useServerInsertedHTML } from 'next/navigation'
import { listsComing, listsReady, loadLists, namedByThePage, noteListsInto, onList, programLists, readListsFrom } from '#word-lists'
import { listNames } from './bring'
import type { FloorLocale, Locale } from './locales'
import { useLocale } from './provider'

/**
 * The page and its word lists (word-lists.browser.ts): the browser has only the lists that a page names.
 *
 *   WordLists       once, around every page: the server writes a line into the page that asks for the lists it used, so they come while the
 *                   programs come; the browser takes the page over (hydration) when they are here, and those that its programs read by themselves
 *                   (program-lists.ts). The page itself is readable before.
 *   bringWordLists  (bring.ts) brings lists inside a press that waits anyway (the words of a question in the customer's language).
 *   WordListsLater  brings the lists a door's parts share when the page is quiet, so a window that opens has them.
 *   ProgramLists    (ProgramLists.tsx) in the layout of each door: the lists that the page's programs read by themselves are named too, so a page that
 *                   can be pressed misses no word, also when the network is gone by then.
 *   useListsHere    for a part that adds lists (record-panels/i18n.tsx `WithMessages`): false while they are on their way, with those of programs that came
 *                   since (a page opened by a click).
 *
 * What does not come is said on the page by one line (words-line.tsx) and asked again.
 */

/** The names of the page being made on the server, one set for each request; null in the browser. */
const Named = createContext<Set<string> | null>(null)

const nothing = () => () => undefined
/** Whether this is the browser's first drawing over the server's page: what it draws must be what the server drew. */
const useTakingOver = () => useSyncExternalStore(nothing, () => false, () => true)

/** The line in the page that asks for its lists: `__fwWords` takes each with its words on their way (word-lists.browser.ts). */
export const askingLine = (version: string, names: readonly string[]): string =>
  `(function(w,n){n.forEach(function(x){var p=fetch("/words/${version}/"+x+".json",self.AbortSignal&&AbortSignal.timeout?{signal:AbortSignal.timeout(2e4)}:{}).then(function(r){if(!r.ok)throw r.status;return r.json()});p.catch(function(){});w.push([x,p,${JSON.stringify(version)}])})})(self.__fwWords=self.__fwWords||[],${JSON.stringify(names).replace(/</g, '\\u003c')})`

/** The language a page speaks, by the lists its server used: a part that searches in two languages names a list or two of the other one. */
export function languageOfPage(named: readonly string[]): FloorLocale | null {
  const count = (language: FloorLocale) => named.filter((name) => name.startsWith(`${language}/`)).length
  if (named.length === 0) return null
  return count('ur') > 0 ? 'ur' : count('it') > count('en') ? 'it' : 'en'
}
/** The page's lists, and in its language those its programs read by themselves. */
function everyListOf(named: readonly string[]): readonly string[] {
  const language = languageOfPage(named)
  return language === null ? named : [...new Set([...named, ...listNames(language, programLists())])]
}

export function WordLists({ version, children }: { /** The version of the app's words (word-version.ts). */ readonly version: string; children: ReactNode }) {
  const [named] = useState(() => (typeof window === 'undefined' ? new Set<string>() : null))
  const [sent] = useState(() => new Set<string>())
  useServerInsertedHTML(() => {
    const fresh = [...(named ?? [])].filter((name) => !sent.has(name))
    if (fresh.length === 0) return null
    for (const name of fresh) sent.add(name)
    // Names of files of this app, never a word or a person's value.
    return <script dangerouslySetInnerHTML={{ __html: askingLine(version, fresh) }} />
  })
  noteListsInto(named)
  readListsFrom(version)
  const takingOver = useTakingOver()
  const wait = typeof window === 'undefined' || !takingOver ? null : listsComing(everyListOf(namedByThePage()))
  if (wait) throw wait
  return <Named.Provider value={named}>{children}</Named.Provider>
}

/** On the server: these lists are the page's too. */
export function useListsNamed(lists: readonly string[]): void {
  const named = useContext(Named)
  const language = useLocale()
  if (named) for (const name of listNames(language, lists)) named.add(name)
}

/**
 * False while one of the lists is on its way; the part draws again when all are here. With them come the lists that the page's programs read by
 * themselves; `alone`: not those, for one list in a language that is not the page's (words-in.ts).
 */
export function useListsHere(language: Locale | FloorLocale, lists: readonly string[], { alone = false }: { readonly alone?: boolean } = {}): boolean {
  // The programs that are here when it is drawn first; one that comes later has its own parts, which bring theirs.
  const [programs] = useState(programLists)
  const names = listNames(language, alone ? lists : [...lists, ...programs])
  // The page being made now: what it reads from here on is noted as its own.
  noteListsInto(useContext(Named))
  const takingOver = useTakingOver()
  const here = () => listsReady(names)
  const ready = useSyncExternalStore(onList, here, here)
  if (ready) return true
  const wait = listsComing(names)
  // Over the server's page nothing may be left out: it waits as it stands.
  if (takingOver && wait) throw wait
  return false
}

/** Brings lists when the page is quiet. What does not come is asked again later (word-lists.browser.ts). */
export function WordListsLater({ languages, lists }: { /** Left out: the page's. */ readonly languages?: readonly (Locale | FloorLocale)[]; readonly lists: readonly string[] }) {
  const own = useLocale()
  const key = `${(languages ?? [own]).join(',')}|${lists.join(',')}`
  useEffect(() => {
    const [said, named] = key.split('|') as [string, string]
    const bring = () => {
      for (const language of said.split(',') as (Locale | FloorLocale)[]) void loadLists(listNames(language, named.split(',')))?.catch(() => undefined)
    }
    // Safari has no requestIdleCallback.
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(bring, { timeout: 5000 })
      return () => cancelIdleCallback(id)
    }
    const timer = setTimeout(bring, 1500)
    return () => clearTimeout(timer)
  }, [key])
  return null
}
