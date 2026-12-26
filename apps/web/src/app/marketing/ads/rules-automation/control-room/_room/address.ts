/**
 * The address of the Control room. Old links stay good: the server writes some of them into its questions (`?tab=levers`), and people
 * kept others. What moved to a page of its own is said in `goes`, and the page goes there. Pure (`address.vitest.test.ts`).
 */
import { ADS, type Show } from './model'

export const ROOM_TABS = ['helpers', 'campaigns', 'next', 'map', 'limits'] as const
export type RoomTab = (typeof ROOM_TABS)[number]

const TAB: Readonly<Record<string, RoomTab>> = {
  helpers: 'helpers', campaigns: 'campaigns', next: 'next', map: 'map', limits: 'limits',
  // The names of before.
  who: 'helpers', levers: 'helpers', today: 'helpers', guardrails: 'campaigns', foresight: 'next', strategy: 'limits',
}
const SHOW: Readonly<Record<string, Exclude<Show, null>>> = { alone: 'AUTO', auto: 'AUTO', asks: 'ASK', ask: 'ASK', quiet: 'quiet' }
export const showOf = (word: string | null): Show => SHOW[(word ?? '').toLowerCase()] ?? null
export const showWord = (s: Show): string | null => (s === 'AUTO' ? 'alone' : s === 'ASK' ? 'asks' : s)

/** Where an old link leads now; null: it is a tab of this page. */
export function goesTo(p: URLSearchParams): string | null {
  const tab = p.get('tab')
  return (tab === 'activity' || (tab === 'history' && p.get('view') !== 'next')) ? `${ADS}/changelog` : null
}
export const tabOf = (p: URLSearchParams): RoomTab => (p.get('tab') === 'history' ? 'next' : TAB[p.get('tab') ?? ''] ?? 'helpers')
/** An old link in the words of today. */
export function readRoom(p: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(p), tab = tabOf(p)
  if (goesTo(p)) return next
  if (tab === 'helpers') next.delete('tab'); else next.set('tab', tab)
  if (tab !== 'limits') next.delete('view')
  return next
}
