import type { PartnerPerson, ProductionLimits } from '../../../admin/users/partners/api'
import { peopleRows } from '../../../admin/users/partners/model'

/**
 * owr-s2-10b step 2 (O9; prototype rec.js:246-252) — the customer's Portal settings as the design, pure: who the Portal card lists and the
 * level What they see says. owr-s2-19: the asks that wait for the customer come from owr-s2-9c's per-order read (./waits.ts), no longer
 * from our portal asks grouped by record. The view draws them (view/PortalDesignCards).
 */

/** The page draws the design's face (`design`: the customer's Portal settings) or today's (a supplier's Portal access, unchanged). */
export type PortalFace = 'design' | 'classic'

/** The Portal card's people: everyone of the portal but who left, Active first (then Invited, Suspended), by name (the People card's order). */
export function portalPeopleOf(people: readonly PartnerPerson[]): PartnerPerson[] {
  return peopleRows(people, false)
}

/** The share level the customer sees now (the saved one; null while the limits read). */
export function seeLevelOf(read: Pick<ProductionLimits, 'production'> | null): ProductionLimits['production']['level'] | null {
  return read ? read.production.level : null
}
