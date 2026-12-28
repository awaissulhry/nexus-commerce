/**
 * The address of the Control room. Old links stay good: the server writes some of them into its questions (`?tab=levers`), and people
 * kept others. What moved to a page of its own is said in `goesTo`, and the page goes there: what happened is in the change log, the
 * limits are in the Ads settings, the protected words are at Negative targeting. Pure (`address.vitest.test.ts`).
 */
import { ALONE } from '@nexus/shared/ads-manager'
import type { AddressChange } from '../../../_today/useAddress'
import { ADS, type Show } from './model'

export const ROOM_TABS = ['helpers', 'campaigns', 'next', 'map'] as const
export type RoomTab = (typeof ROOM_TABS)[number]

const TAB: Readonly<Record<string, RoomTab>> = {
  helpers: 'helpers', campaigns: 'campaigns', next: 'next', map: 'map',
  // The names of before.
  who: 'helpers', levers: 'helpers', today: 'helpers', guardrails: 'campaigns', foresight: 'next',
}
const SHOW: Readonly<Record<string, Exclude<Show, null>>> = { alone: 'AUTO', auto: 'AUTO', asks: 'ASK', ask: 'ASK', quiet: 'quiet' }
export const showOf = (word: string | null): Show => SHOW[(word ?? '').toLowerCase()] ?? null
export const showWord = (s: Show): string | null => (s === 'AUTO' ? 'alone' : s === 'ASK' ? 'asks' : s)

/** The campaigns whose bids nobody sets: what the number on top asks the server, and the list that a press on it opens, with this one filter. */
export const ALONE_ASK: Readonly<Record<string, string>> = { level: 'campaigns', status: ALONE.status.join(), who: ALONE.who.join(), kind: ALONE.kind.join(), sort: 'spend', size: '25' }
export const ALONE_LIST = { tab: 'campaigns', gap: 'none', by: null, gr: null, may: null, po: null, pr: null, st: null, shop: null, f: null, show: null, view: null, open: null, in: null, box: null, win: null } as const satisfies AddressChange
/** Where an old link leads now; null: it is a tab of this page. */
export function goesTo(p: URLSearchParams): string | null {
  const tab = p.get('tab'), view = p.get('view'), market = p.get('market')
  if (tab === 'activity' || (tab === 'history' && view !== 'next')) return `${ADS}/changelog`
  if (tab !== 'limits' && tab !== 'strategy') return null
  if (tab === 'limits' && view === 'terms') return `${ADS}/rules-automation/negative-targeting?protected=1`
  if (tab === 'limits' && view === 'server') return `${ADS}/settings?tab=automation`
  // The strategy of one market: its own line of the table opens.
  return `${ADS}/settings?tab=limits${view !== 'brakes' && market && /^[A-Z]{2}$/.test(market) ? `&open=${market}` : ''}`
}
export const tabOf = (p: URLSearchParams): RoomTab => (p.get('tab') === 'history' ? 'next' : TAB[p.get('tab') ?? ''] ?? 'helpers')
/** An old link in the words of today. */
export function readRoom(p: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(p), tab = tabOf(p)
  if (goesTo(p)) return next
  // It was a window of its own until 28 December 2026.
  if (p.get('win') === 'nobody') { next.delete('win'); next.set('tab', 'campaigns'); next.set('gap', 'none'); return next }
  if (tab === 'helpers') next.delete('tab'); else next.set('tab', tab)
  next.delete('view')
  return next
}
