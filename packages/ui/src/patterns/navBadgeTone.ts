/**
 * owr-b-7 (D8, the Owner's yes 2026-11-29: "ADD only …; change nothing that exists") — the colours a sub-sidebar count may
 * take: the order-workflow design's coloured counts (prototype `ui.js` `pageCount`, `v2.css` `.subcol .lk .n`). Each is the
 * tone's ground and text (`--nds-grid-tone-<tone>-bg|fg`, light and dark; AAA on every tone, tokens/groupTones.vitest), drawn
 * by `patterns.css` (`.nds-nav-count-<tone>`). A row without a tone keeps today's neutral count, byte for byte.
 *
 * A plain module (no 'use client'), so the Node-tested manifest helpers (shell/area-nav.ts) and the server can read the list.
 */
export const NAV_BADGE_TONES = ['blue', 'yellow', 'emerald', 'slate', 'red'] as const

/** The colour of a row's count: blue, yellow, emerald, slate or red. */
export type NavBadgeTone = (typeof NAV_BADGE_TONES)[number]
