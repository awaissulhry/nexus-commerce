import { COMMON_EMERGENCY_NUMBER } from '@nexus/factory-domain/safety/incidents/emergency'
import { readCookie } from '../../lib/cookies'
import { isFloorLocale, LOCALE_COOKIE, type FloorLocale } from '../../lib/i18n/locales'
import { keptSiteNumber } from '../frame/site-number'
import { loadSelf } from '../own-load'

/**
 * The language of the page that stands when the floor broke. FloorApp writes the one it speaks on the document, which stays when everything in it
 * is gone; before it did, the language this device was used in last. It never fails: a page that says what is wrong can not break itself.
 */
export const SPEAKS = 'floorSpeaks'

const SOURCES: readonly (() => unknown)[] = [
  () => document.documentElement.dataset[SPEAKS],
  () => readCookie(LOCALE_COOKIE),
  () => document.documentElement.lang,
  () => navigator.language.slice(0, 2).toLowerCase(),
]

export function languageHere(): FloorLocale {
  for (const source of SOURCES) {
    try {
      const said = source()
      if (isFloorLocale(said)) return said
    } catch {
      // This one is broken: the next.
    }
  }
  return 'en'
}

/** FloorApp writes the number it shows now on the document too (the newest of this visit: tasks/help/kept.ts numberHere). */
export const NUMBER = 'floorNumber'

/**
 * Here too: a report of the person at the screen waits, or a photo, and is written nowhere (tasks/incident/unsent.ts). It goes in a moment, when the server
 * answers. A page whose code is gone waits for it, but not for ever: it shows no call for help.
 */
export const HOLDS_MS = 2 * 60_000
export const HOLDS = 'floorHolds'
export const holdsNow = (): boolean => document.documentElement.dataset[HOLDS] === 'true'

/** The number to call: the one every page of this visit showed, else the one this device kept, else the one every phone knows. */
export function numberNow(): string {
  try {
    return document.documentElement.dataset[NUMBER] || keptSiteNumber(null) || COMMON_EMERGENCY_NUMBER
  } catch {
    return COMMON_EMERGENCY_NUMBER
  }
}

/** Is this address the floor's? */
export const isFloorPath = (path: string | null | undefined): boolean => /^\/floor(?:[/?#]|$)/.test(path ?? '')

/** A second "Try again" soon after the first: drawing the same page again did not help, so the page is loaded anew. */
export const AGAIN_SOON_MS = 20_000

/** The code of a page did not come (each bundler's own words for it): the network went while the page opened, or the server has a newer program. Nothing broke. */
export const codeMissing = (error: { readonly name?: string; readonly message?: string } | null | undefined): boolean => /ChunkLoadError|Failed to load chunk|Loading (?:CSS )?chunk|dynamically imported module|Importing a module script failed/i.test(`${error?.name ?? ''} ${error?.message ?? ''}`)

/** Does the server give pages now? Its own small question: this page needs nothing that may be the broken thing. */
export const answersNow = (): Promise<boolean> =>
  fetch('/floor/version', { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(2_500) }).then(
    (answer) => answer.status < 500,
    () => false,
  )

const LOADED_KEY = 'floorLoadedAnew'
/** Load the page anew for it, once in a while: where that did not help, a person decides (the page says that something went wrong). True: it is on its way. */
export function loadAnew(now: number, page: { readonly sessionStorage: Pick<Storage, 'getItem' | 'setItem'>; readonly location: { reload(): void } } = window): boolean {
  try {
    if (now - Number(page.sessionStorage.getItem(LOADED_KEY) ?? 0) < AGAIN_SOON_MS) return false
    page.sessionStorage.setItem(LOADED_KEY, String(now))
  } catch {
    // Nothing is remembered here: a page that may load itself for ever is worse than one press.
    return false
  }
  loadSelf(() => page.location.reload())
  return true
}
