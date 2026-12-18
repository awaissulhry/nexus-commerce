import { BRAND_HEALTHS } from '../../../production-brand/health'
import { BRAND_STAGES } from '../../../production-brand/stages'
import { BRAND_SIDES } from '../../../production-brand/waiting'
import { CASE_TYPES, COMPLAINT_CASE_STATES, RETURN_CASE_STATES, ROW_WISHES } from '../../../sales/portal-returns/rules'
import { DEADLINE, listFilters, PAST } from '../spec'

/**
 * N33 — the filter bars of the customer's portal. Every field is one the customer reads on the row already: never an office person,
 * an office number, a site or a department, and never a count over another customer. The choices are this party's own rows (the
 * session's party, never a parameter: factory-api platform/list-filters/portal).
 */

/**
 * Returns & claims, one sheet of the customer's returns and its complaints. `status` says the customer's own words of a case (a
 * return's and a complaint's are apart); a field a complaint does not have (a wish, a reason, an order) gives no complaint.
 */
export const PORTAL_RETURNS_FILTERS = listFilters({
  list: 'portal.returns',
  fields: [
    { key: 'status', kind: 'choice', values: [...RETURN_CASE_STATES, ...COMPLAINT_CASE_STATES] },
    { key: 'kind', kind: 'choice', values: CASE_TYPES },
    // NONE: "Let us decide" (no wish of the row).
    { key: 'wish', kind: 'choice', values: [...ROW_WISHES, 'NONE'] },
    { key: 'reason', kind: 'choice', codes: true },
    { key: 'order', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'opened', kind: 'day', words: PAST },
  ],
})

/**
 * My production, its List and its Board: ONE term for both (the chips stay beside it). `problem`: a problem the customer reported,
 * still waiting on us or answered; NONE: no problem.
 */
export const PORTAL_PRODUCTION_FILTERS = listFilters({
  list: 'portal.production',
  fields: [
    { key: 'stage', kind: 'choice', values: BRAND_STAGES },
    { key: 'health', kind: 'choice', values: BRAND_HEALTHS },
    { key: 'waitingOn', kind: 'choice', values: BRAND_SIDES },
    { key: 'problem', kind: 'choice', values: ['WAITING_ON_US', 'ANSWERED', 'NONE'] },
    { key: 'product', kind: 'choice' },
    { key: 'promised', kind: 'day', words: DEADLINE },
    { key: 'ordered', kind: 'day', words: PAST },
  ],
})
