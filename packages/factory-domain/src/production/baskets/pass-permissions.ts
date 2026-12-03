import type { Permission } from '../../core/permissions'
import { definePermissions } from '../../auth/permissions/registry'

/**
 * owr-s5-c15-fold (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C12, C13, C19). These rights come from the Owner's override rule
 * (2026-12-03/04: "in manufacturing, everything should be able to be overridden": a business stop is a warning a person may pass with a
 * reason, audited), NOT from the prototype (P shows only the "On hold" chip on the floor). The lead d3 (12-04) kept them narrow: a floor
 * role never holds workorders.release, workorders.hold or quality.holds.release; the office keeps release, hold and lift.
 *
 *   quality.holds.pass           let ONE basket work on under ONE standing quality hold (of the basket or of its work order), with a
 *                                reason: the hold stays ACTIVE for everything else (POST /production/baskets/:bundleId/pass, code
 *                                QUALITY_HOLD). Office holders of quality.holds.release may pass it too.
 *   production.holds.pass        the same under a PRODUCTION hold of the work order (code WORK_ORDER_ON_HOLD); never a customer's pause
 *                                (BRAND, C14 stays). Office holders of workorders.hold may pass it too.
 *   quality.firstpiece.override  let a run work on while its first piece waits (or was rejected), with a reason (code
 *                                FIRST_PIECE_PENDING): "Run on, first piece pending".
 *
 * Checked with can() against the work order's company and site; a floor device at its own site only (can() pins it, row-level
 * security too). Shared with the floor (FLOOR_SHARED_PERMISSIONS).
 */
export const QUALITY_HOLDS_PASS_DEFINITIONS = definePermissions('quality', {
  'holds.pass': {
    risk: 'write',
    description: 'Let one basket work on under a quality hold, with a reason (the hold stays for everything else: packing, release, shipping, the other baskets).',
  },
  'firstpiece.override': {
    risk: 'write',
    description: 'Let a run work on while its first piece is not approved yet (or was rejected), with a reason: "Run on, first piece pending".',
  },
})

export const PRODUCTION_HOLDS_PASS_DEFINITIONS = definePermissions('production', {
  'holds.pass': {
    risk: 'write',
    description: "Let one basket work on under a production hold of its work order, with a reason (never a customer's pause; the hold stays for everything else).",
  },
})

export const QUALITY_HOLDS_PASS = 'quality.holds.pass' satisfies Permission
export const QUALITY_FIRSTPIECE_OVERRIDE = 'quality.firstpiece.override' satisfies Permission
export const PRODUCTION_HOLDS_PASS = 'production.holds.pass' satisfies Permission

export const HOLD_PASS_PERMISSIONS: readonly Permission[] = Object.freeze([QUALITY_HOLDS_PASS, QUALITY_FIRSTPIECE_OVERRIDE, PRODUCTION_HOLDS_PASS])

/** What a floor role may hold of them (FLOOR_SHARED_PERMISSIONS): all three, at its own site. */
export const HOLD_PASS_FLOOR_PERMISSIONS: readonly Permission[] = Object.freeze([QUALITY_HOLDS_PASS, QUALITY_FIRSTPIECE_OVERRIDE, PRODUCTION_HOLDS_PASS])

/** The role templates (roles/templates addedFor; the Owner from every()): the office's quality inspector runs on a first piece. */
export const HOLD_PASS_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  quality_inspector: [QUALITY_FIRSTPIECE_OVERRIDE],
})

/** The floor templates: the team leader passes all three; the floor inspector a quality hold and a first piece. */
export const HOLD_PASS_FLOOR_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  team_leader: [QUALITY_HOLDS_PASS, PRODUCTION_HOLDS_PASS, QUALITY_FIRSTPIECE_OVERRIDE],
  floor_inspector: [QUALITY_HOLDS_PASS, QUALITY_FIRSTPIECE_OVERRIDE],
})
