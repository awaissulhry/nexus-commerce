/** The words of the line "Nexus does not answer". Pure. */
import type { Lost } from '@/lib/auth/connection'

/** How long "Nexus answers again" stays. */
export const BACK_MS = 4_000
/** The clock of the shop, as on every page. */
const CLOCK = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' })

export interface NoAnswerWords { title: string; /** How old the page is. */ age: string | null; next: string | null }
export function noAnswerWords(lost: Pick<Lost, 'lastGood' | 'trying' | 'offline'> | null, seconds: number | null, clock = (at: number) => CLOCK.format(at)): NoAnswerWords {
  if (!lost) return { title: 'Nexus answers again.', age: null, next: null }
  return {
    title: lost.offline ? 'This device has no internet. Nexus goes on by itself when it is back.' : 'Nexus does not answer. It tries again by itself.',
    age: lost.lastGood === null ? null : `You see the page of ${clock(lost.lastGood)}. What you typed stays.`,
    next: lost.trying || !seconds ? 'Trying now…' : `Next try in ${seconds} s.`,
  }
}

/** "19:12", on the clock of the shop: when the rows on the page were read. */
export const readTime = (at: number | null): string => (at === null ? 'before' : CLOCK.format(at))

/** Nexus did not answer at all: the browser's own "Failed to fetch", or the number of a proxy. */
export const isSilence = (message: string): boolean =>
  /^(TypeError: )?(Failed to fetch|NetworkError|Load failed)|^(HTTP 50[0234]|Request failed \(50[0234]\))\.?$/i.test(message)

/**
 * A list that could not be read, in words for a person. The browser's own "Failed to fetch" and the number of a proxy ("HTTP 502")
 * mean the same: Nexus did not answer, and the page reads again by itself.
 */
export function readFailure(message: string): { /** Where rows should stand. */ page: string; /** Under the rows that stay. */ strip: string } {
  return isSilence(message)
    ? { page: 'Nexus did not answer. It reads again by itself as soon as it does.', strip: 'Nexus did not answer.' }
    : { page: `The server said: ${message}`, strip: `Could not refresh (${message}).` }
}
