/**
 * Whose clock a page speaks. Two questions, never one:
 *
 * - `pageTimeZone()`: the clock a TIME is shown and typed in. The company's of the page in the office and the portal, the
 *   site's on the floor, the sender's on a link: never the reader's own. The frame sets it from its session before anything
 *   under it draws (`setPageTimeZone`), and every writer of times in format.ts reads it, so a page names a zone only when it
 *   has a better one (the site a plan is for).
 * - `SERVER_DAY_ZONE`: the zone the server counts "today" in. A day that is offered, checked or sent must be the server's day,
 *   or the page offers one that is refused. It follows the company the day the server does.
 *
 * No other file of the web names a zone (scripts/factory/check-one-clock.mjs).
 */

export const DEFAULT_TIME_ZONE = 'Europe/Rome'

export const SERVER_DAY_ZONE = DEFAULT_TIME_ZONE

let shown: string | null = null

/** A name `Intl` knows; a zone nobody can read would stop every page that shows a time. */
export function knownTimeZone(zone: string | null | undefined): zone is string {
  if (!zone) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/**
 * The clock of everything the frame draws from now on. Only in the browser: one tab shows one company, while the server draws for
 * many at once (what it draws with a time names its zone itself: areas/me).
 */
export function setPageTimeZone(zone: string | null | undefined): void {
  if (typeof window === 'undefined') return
  shown = knownTimeZone(zone) ? zone : null
}

export const pageTimeZone = (): string => shown ?? DEFAULT_TIME_ZONE

let plant: string | null = null

/** The clock of the plant that is chosen at the top of the office (or the only one there is), set by the frame beside the page's. */
export function setPlantTimeZone(zone: string | null | undefined): void {
  if (typeof window === 'undefined') return
  plant = knownTimeZone(zone) ? zone : null
}

/** The clock of the chosen plant; with none chosen, the page's: people work, and goods are held and leave, on the day of their plant. */
export const plantTimeZone = (): string => plant ?? pageTimeZone()

let plants: ReadonlyMap<string, string> = new Map()

/** The clock of every plant the reader has, set by the frame: a window about one thing asks for the day of the plant it is of. */
export function setPlants(sites: readonly { readonly id: string; readonly timeZone?: string | null | undefined }[]): void {
  if (typeof window === 'undefined') return
  plants = new Map(sites.flatMap((site) => (knownTimeZone(site.timeZone) ? [[site.id, site.timeZone] as const] : [])))
}

/** The day it is at this plant; of no plant, or one the reader does not have: the day given (what the list said). */
export function dayAtPlant(siteId: string | null | undefined, otherwise: string): string {
  const zone = siteId ? plants.get(siteId) : undefined
  return zone ? dayIn(zone, new Date()) : otherwise
}

const dayIn = (zone: string, at: Date | string | number): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at instanceof Date ? at : new Date(at))

/** The server's "today" (`2026-12-23`): the day a page offers, starts a period with or takes the year of. */
export const serverDayOf = (at: Date | string | number = new Date()): string => dayIn(SERVER_DAY_ZONE, at)

export const serverYear = (at: Date | string | number = new Date()): number => Number(serverDayOf(at).slice(0, 4))

/** The year it is at the company of the page: the agreed prices of this year. */
export const pageYear = (at: Date | string | number = new Date()): number => Number(pageDayOf(at).slice(0, 4))

/** The day it is at the chosen plant: what a window about its people or its goods offers. */
export const plantDayOf = (at: Date | string | number = new Date()): string => dayIn(plantTimeZone(), at)

/** The day of a moment on the page's clock (`2026-12-23`): for words such as "today" and "yesterday" beside a time that is shown. */
export const pageDayOf = (at: Date | string | number): string => dayIn(pageTimeZone(), at)
