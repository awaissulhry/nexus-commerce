import { SECURITY_EVENTS_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import { SECURITY_EVENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin'
import { securityEventsDoor } from '../../audit/security-events/read'
import { filterSource, peopleOf, type FilterSource } from '../source'

/** N33 — the choices of the filter bars of the admin pages, each through the list's own door and wall. */
export const ADMIN_FILTERS: readonly FilterSource[] = [
  // The people the events name (a floor worker is never named: their events are the Floor's).
  filterSource(SECURITY_EVENT_FILTERS, securityEventsDoor, SECURITY_EVENTS_VIEW, {
    who: peopleOf(async ({ db }) => (await db.securityEvent.findMany({ where: { surface: { in: ['OFFICE', 'PORTAL', 'API'] } }, distinct: ['actorId'], select: { actorId: true } })).map((row) => row.actorId)),
  }),
]
