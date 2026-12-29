import { useSyncExternalStore } from 'react'
import { twice } from '../ahead/twice'

/**
 * Whether the table's program is here. It is the largest program of the factory, and a phone draws its lists as cards: there it is never asked for. On a
 * wide screen it comes early: with the page itself when a link opened it (`tableWithPage`), as the programs of a page with a list begin (below), and
 * otherwise when the first page stands and is quiet (TableLater.tsx).
 */
type Program = typeof import('./table-program')
let here: Program | null = null
let coming: Promise<Program> | null = null
const tellers = new Set<() => void>()

export const tableProgram = (): Program | null => here

/** Asks for it once; one that did not come may be asked for again. */
export function bringTable(): Promise<Program> {
  coming ??= twice(() => import('./table-program'))().then(
    (program) => {
      here = program
      for (const tell of [...tellers]) tell()
      return program
    },
    (error: unknown) => {
      coming = null
      throw error
    },
  )
  return coming
}

const listen = (tell: () => void) => {
  tellers.add(tell)
  return () => void tellers.delete(tell)
}
/** The server never has it, and the browser's first drawing over the server's page says the same. */
export const useTableHere = (): boolean => useSyncExternalStore(listen, () => here !== null, () => false)

/** From here on a list is a table, not cards: the design system's CARD_LIST_BELOW (table.vitest.test.ts holds it; this file is in every page, so it takes nothing along). */
export const TABLE_FROM = 720
type Screen = Pick<Window, 'matchMedia' | 'location' | 'navigator'>
const wide = (page: Screen) => page.matchMedia(`(min-width: ${TABLE_FROM}px)`).matches
/** A person who asked their browser to save data pays for what they open alone. */
const saves = (page: Screen) => (page.navigator as Navigator & { connection?: { saveData?: boolean } } | undefined)?.connection?.saveData === true

/** For later, on a wide screen: a list that does not come says so itself. */
export function tableAhead(page: Screen = window): void {
  if (wide(page) && !saves(page)) void bringTable().catch(() => undefined)
}

/** A page of the office or the portal behind the first one: nearly each has a table. The first pages have none, and the doors and the floor need none. */
const BEHIND_THE_FIRST = /^\/(?:w\/[^/]+\/(?!home(?:\/|$))|p\/(?!(?:signin|unsubscribe|welcome)(?:\/|$))[^/]+\/)./
/** As the very first programs of a page begin (instrumentation-client.ts): it comes beside the page's own, not after them. */
export function tableWithPage(page: Screen = window): void {
  if (BEHIND_THE_FIRST.test(page.location.pathname)) tableAhead(page)
}
