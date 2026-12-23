import { COMMON_EMERGENCY_NUMBER } from '@nexus/factory-domain/safety/incidents/emergency'
import { readCookie } from '../../lib/cookies'
import { isFloorLocale, LOCALE_COOKIE, type FloorLocale } from '../../lib/i18n/locales'
import { keptSiteNumber } from '../frame/site-number'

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
