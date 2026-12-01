import type { BasketHome } from '../api'

/**
 * owr-s5-26 step 7 (look W-84; the prototype keeps its home's lists with no network, and ONE foot line says so: P/fplus.js:103 fNet) —
 * ONE kept home read per person on this device, in page memory only, as Me's profile and My day (me/api.ts keptProfileOf, keptDayOf):
 * the home opened, or the network lost, draws the last lists read for THIS person on this visit, and the frame's foot line says there is
 * no network (owr-s5-25 step 7). Never another person's; nothing is sent; nothing is written to the device's storage (a reload forgets it).
 * Nothing read yet on this visit: the home's own "No network: the baskets show when it is back." (as before).
 */
let kept: { readonly person: string; readonly home: BasketHome; readonly at: number } | null = null

/** Keep this person's home read (the lists the home drew, and when they were read). */
export function keepHome(person: string, home: BasketHome, at: number): void {
  kept = { person, home, at }
}

/** The home with no network: this person's last lists read on this visit (when they were read: its pictures' age), else the offline state. */
export function offlineHomeOf(person: string | null): { readonly state: 'ready'; readonly home: BasketHome; readonly at: number } | { readonly state: 'offline' } {
  return person && kept?.person === person ? { state: 'ready', home: kept.home, at: kept.at } : { state: 'offline' }
}
