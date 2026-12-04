/**
 * owr-s5-2 step 1 (plan.md § 1 "Floor": live Do this first · Will be late; R4 § 6) — the live types the phone's basket home reads
 * again on: a team leader set or cleared Do this first, or told Will be late (factory-domain production/events.ts; the floor
 * receives them with floor.work, at its own site only). A message is a hint: the home reads its lists again (nothing is replayed);
 * after a break in the stream it reads everything again (useLiveChanges' onReconnect).
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C41): the quality inspector sent baskets back (production.basket_sent_back,
 * ids only) — the team leader is told: the leader's home (leader/LeaderHome.tsx) reads its lists again on the same types as this home.
 */
export const HOME_LIVE_TYPES = ['production.basket_flag_changed', 'production.basket_late_told', 'production.basket_sent_back'] as const

/** True for a live change the basket home reads its lists again on. */
export const homeReadsAgainOn = (type: string): boolean => (HOME_LIVE_TYPES as readonly string[]).includes(type)
