import { overrideWarningsOf, type OverrideWarning } from '../../lib/window-shell/override'

/**
 * owr-s5-ov-c3b-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C23; build/notes/owr-s5-ov-c3b-web-design.md, main's yes of
 * 2026-12-04) — the crew on a station tablet holds the site's crew size (FloorSettings.crewMaxMembers, 4 by default; the API's `crew.max`).
 * A full crew is the override kit's CREW_FULL: the team leader signed in (floor.lead at the site) adds one more with a reason through
 * BASE's floor "Do it anyway…" window (the join sent again with `override`); anyone else waits, in words that name the way. Pure.
 */

/** The codes the crew's join knows words for (floor `anyway.<CODE>`): any other stays the refusal as today. */
export const CREW_ANYWAY_CODES: readonly string[] = ['CREW_FULL']

/** The crew's size when Add a person waits for this person; null: Add opens (a crew not full, no crew yet, or a team leader). */
export function crewAddHeld(crew: { readonly members: readonly unknown[]; readonly max: number } | null | undefined, lead: boolean): number | null {
  if (!crew || lead) return null
  return crew.members.length >= crew.max ? crew.max : null
}

/**
 * The join's warnings when the API stopped it with the kit's CREW_FULL only (409, every issue `override/CREW_FULL`: a team leader's);
 * null: the refusal as today (`check/CREW_FULL` for anyone else, another tablet's crew, any other code).
 */
export function crewAnywayOf(error: unknown): OverrideWarning[] | null {
  const warnings = overrideWarningsOf(error)
  if (!warnings || !warnings.every((warning) => CREW_ANYWAY_CODES.includes(warning.code))) return null
  return warnings
}
