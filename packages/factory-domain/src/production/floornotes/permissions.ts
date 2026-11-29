import type { Permission } from '../../core/permissions'
import { definePermissions } from '../../auth/permissions/registry'

/**
 * "Tell the office" — the office's list (owr- order workflow, the rest: plan.md § 1 group 1, § 3 D11 line 4, the Owner's yes of
 * 2026-11-29; R4 § 4 decision 5 (a)). The floor sends an idea, something wrong or a thanks, with or without the worker's name
 * (POST /floor/suggestions, owb- S5 fl3: floor.work); this is the office's right to read that list and to mark one Seen
 * (owr-s5-5 builds the read, the Seen mark and the page).
 *
 *   production.floorSuggestions.view   read the sites' "Tell the office" list (kind, words, voice note; a suggestion sent without a
 *                                      name shows its day only, never the minute, the device or anything that names the worker)
 *                                      and mark one Seen
 *
 * D11: read by the Owner and the production manager — a worker who says "something is wrong" without a name must feel safe. It
 * writes the Seen mark and touches words workers send (Statuto dei Lavoratori art. 4), so it is `write` and read_only never holds
 * it (the production.bundles.who precedent). Checked with can() against the site's company and site. Office only.
 */
export const PRODUCTION_FLOOR_SUGGESTIONS_DEFINITIONS = definePermissions('production', {
  'floorSuggestions.view': {
    risk: 'write',
    description:
      "Read the floor's “Tell the office” list of the sites (ideas, something wrong, thanks, with their voice notes; one sent without a name shows only its day) and mark one Seen.",
  },
})

export const PRODUCTION_FLOOR_SUGGESTIONS_VIEW = 'production.floorSuggestions.view' satisfies Permission

export const PRODUCTION_FLOOR_SUGGESTIONS_PERMISSIONS: readonly Permission[] = Object.freeze([PRODUCTION_FLOOR_SUGGESTIONS_VIEW])

/** The role templates (roles/templates addedFor; the Owner from every()). D11: the production manager; nobody else. */
export const PRODUCTION_FLOOR_SUGGESTIONS_ADDS: Readonly<Record<string, readonly Permission[]>> = Object.freeze({
  production_manager: [PRODUCTION_FLOOR_SUGGESTIONS_VIEW],
})
