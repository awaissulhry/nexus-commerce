import type { Permission } from '../../core/permissions'
import { definePermissions } from '../../auth/permissions/registry'
import { INVENTORY_ISSUE_OVER } from '../permissions'
import { INVENTORY_SHADE_OVERRIDE } from '../reservations/permissions'

/**
 * owr-ov-f — the rights flow F's overrides name (design/finish-audit-2026-12-03 BLOCKS F16, F20, F22, F26, F27, F30; the Owner
 * 2026-12-04: "in manufacturing, everything should be able to be overridden"). Each lets its holder pass ONE business stop with a
 * reason, kept on the act's audit row (the override kit, core/overrides.ts); none passes a wall, the law (REACH Cr VI, PPE
 * Reg. (EU) 2016/425), a money rule or the four eyes. Checked with can() over the act's company and site.
 *
 *   inventory.receive.override       goods against an order received in full, closed or declined, or a line cancelled or
 *                                    closed short (F16); another article or colour against an order line (F20)
 *   inventory.issue.override         a late issue to a COMPLETED work order (F26; never CLOSED: it takes no cost)
 *   inventory.substitution.override  a substitute that is no alternate of the BOM line, or the line's material in another
 *                                    colour, asked and approved at once with the reason (F27; never one's own yes)
 *   inventory.reserve.override       stock reserved for another order taken anyway: that reservation lowered or released (F30)
 *   quality.lots.override            a lot in plain quarantine or blocked used under concession (F22; never REJECTED, a Cr VI
 *                                    result that is not a PASS, a PPE part)
 */
export const FLOW_F_OVERRIDE_DEFINITIONS = [
  ...definePermissions('inventory', {
    'receive.override': { risk: 'write', description: 'Receive goods anyway, with a reason: against an order received in full, closed or declined, a line cancelled or closed short, or another article or colour against a line.' },
    'issue.override': { risk: 'write', description: 'Issue stock to a completed work order anyway (a late issue), with a reason; never to a closed one.' },
    'substitution.override': { risk: 'write', description: "Use a material that is no alternate of the BOM line, or the line's material in another colour, with a reason; never approves one's own request." },
    'reserve.override': { risk: 'write', description: "Take stock reserved for another order anyway, with a reason: that order's reservation is lowered or released." },
  }),
  ...definePermissions('quality', {
    'lots.override': { risk: 'write', description: 'Use a lot that is in quarantine or blocked under concession, with a reason; never a rejected lot, one without its chromium VI PASS, or a PPE part.' },
  }),
]

export const INVENTORY_RECEIVE_OVERRIDE = 'inventory.receive.override' satisfies Permission
export const INVENTORY_ISSUE_OVERRIDE = 'inventory.issue.override' satisfies Permission
export const INVENTORY_SUBSTITUTION_OVERRIDE = 'inventory.substitution.override' satisfies Permission
export const INVENTORY_RESERVE_OVERRIDE = 'inventory.reserve.override' satisfies Permission
export const QUALITY_LOTS_OVERRIDE = 'quality.lots.override' satisfies Permission

export const FLOW_F_OVERRIDE_PERMISSIONS: readonly Permission[] = Object.freeze([INVENTORY_RECEIVE_OVERRIDE, INVENTORY_ISSUE_OVERRIDE, INVENTORY_SUBSTITUTION_OVERRIDE, INVENTORY_RESERVE_OVERRIDE, QUALITY_LOTS_OVERRIDE])

/** The role templates that hold them (the owner holds every office permission). */
export const FLOW_F_OVERRIDE_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  warehouse: [INVENTORY_RECEIVE_OVERRIDE, INVENTORY_ISSUE_OVERRIDE],
  buyer: [INVENTORY_RECEIVE_OVERRIDE],
  production_manager: [INVENTORY_ISSUE_OVERRIDE, INVENTORY_SUBSTITUTION_OVERRIDE, INVENTORY_RESERVE_OVERRIDE],
  planner: [INVENTORY_RESERVE_OVERRIDE],
  quality_inspector: [QUALITY_LOTS_OVERRIDE],
})

/**
 * owr-ov-ffloor (the lead, 2026-12-04, on the precedent of the floor holds: NARROW pass rights to floor roles, never a release,
 * hold, lift or broad manage right): the floor rights flow F's floor sheet (FloorDoItAnyway) asks for. The team leader passes F22
 * (a lot under concession), F26 (a late issue), F27 (another material), F28 (an over-issue), F29 (another shade) and F30
 * (stock reserved for another order); the floor inspector F22 too. F23 (quality.holds.release) and F33 (inventory.counts.manage)
 * stay office rights: the floor keeps today's refusal there. Operators and cutting operators hold none: their team leader acts.
 */
export const FLOW_F_FLOOR_PERMISSIONS: readonly Permission[] = Object.freeze([QUALITY_LOTS_OVERRIDE, INVENTORY_ISSUE_OVERRIDE, INVENTORY_SUBSTITUTION_OVERRIDE, INVENTORY_ISSUE_OVER, INVENTORY_SHADE_OVERRIDE, INVENTORY_RESERVE_OVERRIDE])

/** The floor role templates that hold them. */
export const FLOW_F_FLOOR_OVERRIDE_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  team_leader: FLOW_F_FLOOR_PERMISSIONS,
  floor_inspector: [QUALITY_LOTS_OVERRIDE],
})
