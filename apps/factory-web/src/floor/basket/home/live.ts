/**
 * owr-s5-2 step 1 (plan.md § 1 "Floor": live Do this first · Will be late; R4 § 6) — the live types the phone's basket home reads
 * again on: a team leader set or cleared Do this first, or told Will be late (factory-domain production/events.ts; the floor
 * receives them with floor.work, at its own site only). A message is a hint: the home reads its lists again (nothing is replayed);
 * after a break in the stream it reads everything again (useLiveChanges' onReconnect).
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C41): the quality inspector sent baskets back (production.basket_sent_back,
 * ids only) — the team leader is told: the leader's home (leader/LeaderHome.tsx) reads its lists again on the same types as this home.
 * production.design_on_floor_changed: baskets show another design than the one they were printed with ("New design").
 * S5 N25 (owner round 2026-12-17): a give changed (dispatch.assignment_changed) — the worker's home shows "Given to you" at once.
 */
export const HOME_LIVE_TYPES = ['production.basket_flag_changed', 'production.basket_late_told', 'production.basket_sent_back', 'production.design_on_floor_changed', 'dispatch.assignment_changed'] as const

/** True for a live change the basket home reads its lists again on. */
export const homeReadsAgainOn = (type: string): boolean => (HOME_LIVE_TYPES as readonly string[]).includes(type)

/**
 * owr-a-gh2 (glitch hunt 2026-12-07, row A2) — the team leader's home shows the team's open calls in For you (the team read,
 * api production/baskets/team.ts: the open help calls of its stations), so it reads its lists again when a call is raised, answered,
 * changed or rung again (a worker's Call for help, a locked basket's "Ask the team leader": factory-domain andon/events.ts), and when a basket's
 * give changed (with the workers' home, above): before, a call reached the leader's phone only with the next tap or reload. Each
 * is a declared event the floor receives (floor.work), at its own site only.
 */
export const LEADER_LIVE_TYPES = [...HOME_LIVE_TYPES, 'help_call.raised', 'help_call.answered', 'help_call.changed', 'help_call.rung', 'production.basket_late_changed', 'dispatch.handover_written', 'dispatch.handover_changed'] as const

// The office answered "will be late", and the next leader read the note: the leader's phone says it at once.
/** A new count was asked for or answered (the floor receives these two with production.scan; without it the next read says it). */
export const COUNT_LIVE_TYPES = ['production.scan_correction_requested', 'production.scan_correction_decided'] as const
/** True for a live change the team leader's home reads its lists again on. */
export const leaderReadsAgainOn = (type: string): boolean => (LEADER_LIVE_TYPES as readonly string[]).includes(type) || (COUNT_LIVE_TYPES as readonly string[]).includes(type)
