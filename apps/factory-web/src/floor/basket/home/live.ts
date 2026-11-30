/**
 * owr-s5-2 step 1 (plan.md § 1 "Floor": live Do this first · Will be late; R4 § 6) — the live types the phone's basket home reads
 * again on: a team leader set or cleared Do this first, or told Will be late (factory-domain production/events.ts; the floor
 * receives them with floor.work, at its own site only). A message is a hint: the home reads its lists again (nothing is replayed);
 * after a break in the stream it reads everything again (useLiveChanges' onReconnect).
 */
export const HOME_LIVE_TYPES = ['production.basket_flag_changed', 'production.basket_late_told'] as const

/** True for a live change the basket home reads its lists again on. */
export const homeReadsAgainOn = (type: string): boolean => (HOME_LIVE_TYPES as readonly string[]).includes(type)
