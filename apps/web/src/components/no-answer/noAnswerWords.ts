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
