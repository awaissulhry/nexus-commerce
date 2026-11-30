import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * Chains (owb- order workflow, S5 fl4 step 3; design § 0 "chains", P/lines.js chainHead, chainMatrix, chainSteps): a line with
 * its work orders, WIP per size × step and the slowest step. The read serves the office (workorders.view, the base's page row)
 * and the floor (production.scan at its site): one route, both rights, so the handler asks them (`SIGNED_IN`, as the
 * departments' read). "+12" is a scan: production.scan on the floor, through today's REPORT command.
 * owb-fl-lm16 (S5; LF look/S5.md row 30; P/lines.js chainSelBar): the office counts at a cell on someone's behalf — the floor's own
 * right for an entry on behalf, production.scan.behalf, checked again at the chain's site by the handler (and the work order's
 * customer by the report).
 */
export const manifest = defineManifest({
  'GET /production/chains': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  'GET /production/chains/:lineId': { audiences: ['office', 'floor'], permission: SIGNED_IN, scope: 'record' },
  'POST /production/chains/report': { audiences: ['floor'], permission: 'production.scan', scope: 'site' },
  'GET /production/chains/:lineId/on-behalf': { audiences: ['office'], permission: 'production.scan.behalf', scope: 'record' },
  'POST /production/chains/report-on-behalf': { audiences: ['office'], permission: 'production.scan.behalf', scope: 'record' },
  // owr-s5-2 step 4 (R6 D1; P/lines.js chainSelBar "−12"): the office takes back its OWN count, right after it (./take-back.ts).
  'POST /production/chains/take-back-on-behalf': { audiences: ['office'], permission: 'production.scan.behalf', scope: 'record' },
})
