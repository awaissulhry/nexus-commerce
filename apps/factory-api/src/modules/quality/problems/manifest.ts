import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * The problems in one list and one answer (office). Read with quality.ncr.view; the handlers ask the rights of every step a press takes over
 * the problem's company and site (`record`), and the closing signature asks a fresh code.
 */
export const manifest = defineManifest({
  'GET /quality/problems': { audiences: ['office'], permission: 'quality.ncr.view', scope: 'record' },
  // What stands still: quality holds (quality.holds.view) and the plain holds of work orders (workorders.view); the handler asks which.
  'GET /quality/problems/stopped': { audiences: ['office'], permission: SIGNED_IN, scope: 'record' },
  // What the floor tells the office: read and put away as the calls for help of the site are.
  'GET /quality/problems/told': { audiences: ['office'], permission: 'production.calls.view', scope: 'record' },
  'POST /quality/problems/told/:toldId/put-away': { audiences: ['office'], permission: 'production.calls.answer', scope: 'record' },
  'POST /quality/problems/told/:toldId/bring-back': { audiences: ['office'], permission: 'production.calls.answer', scope: 'record' },
  'POST /quality/problems': { audiences: ['office'], permission: 'quality.ncr.raise', scope: 'record' },
  'POST /quality/problems/:problemId/mistake': { audiences: ['office'], permission: 'quality.ncr.manage', scope: 'record' },
  'POST /quality/problems/:problemId/again': { audiences: ['office'], permission: 'quality.ncr.raise', scope: 'record' },
  'GET /quality/problems/:problemId': { audiences: ['office'], permission: 'quality.ncr.view', scope: 'record' },
  'POST /quality/problems/:problemId/answer': { audiences: ['office'], permission: 'quality.ncr.manage', scope: 'record' },
  'POST /quality/problems/:problemId/yes': { audiences: ['office'], permission: 'quality.ncr.approve', scope: 'record' },
  'POST /quality/problems/:problemId/carry': { audiences: ['office'], permission: 'quality.ncr.manage', scope: 'record' },
  'POST /quality/problems/:problemId/take-back': { audiences: ['office'], permission: 'quality.ncr.manage', scope: 'record' },
  'POST /quality/problems/:problemId/close': { audiences: ['office'], permission: 'quality.ncr.close', scope: 'record' },
})
