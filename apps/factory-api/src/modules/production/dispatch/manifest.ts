import { defineManifest } from '../../../core/manifest'

/**
 * The dispatch list per line or station (B-W2a-34; MES-021): read from the site's current published version of the plan.
 * The office reads a line's, work centre's or station's list with workorders.view, checked on the lane's site with can()
 * (`record`); a floor device reads its own station's with floor.work, at its own site (`site`; row-level security shows
 * the floor only PUBLISHED plans, Owner answer P3).
 *
 * B-W2b-49 (dispatch every shift; MES-022, -023, -025 … -028, -031 … -033): the board (office, production.dispatch.view), who
 * can take the work and assigning (dispatch.manage, office and the team leader's tablet), moving work (office only: the
 * floor role deletes no row), My work (floor.work, their own), the line view, handover notes, the printed list. Handlers
 * check each site, line and station with can() (`record`).
 */
export const manifest = defineManifest({
  'GET /production/dispatch': { audiences: ['office'], permission: 'workorders.view', scope: 'record' },
  'GET /production/dispatch/station': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'GET /production/dispatch/board': { audiences: ['office'], permission: 'production.dispatch.view', scope: 'record' },
  'GET /production/dispatch/operators': { audiences: ['office', 'floor'], permission: 'production.dispatch.manage', scope: 'record' },
  'POST /production/dispatch/assignments': { audiences: ['office', 'floor'], permission: 'production.dispatch.manage', scope: 'record' },
  'POST /production/dispatch/assignments/:assignmentId/reassign': { audiences: ['office', 'floor'], permission: 'production.dispatch.manage', scope: 'record' },
  'POST /production/dispatch/assignments/:assignmentId/remove': { audiences: ['office'], permission: 'production.dispatch.manage', scope: 'record' },
  // owr-s5-2 step 2 (D11 line 3): the floor device takes back the give it just made (a basket given to a person who held none).
  'POST /production/dispatch/assignments/:assignmentId/take-back': { audiences: ['floor'], permission: 'production.baskets.takeBackOwn', scope: 'record' },
  // S5 N25 (owner round 2026-12-17): the team leader and the office take back any time, give or take back a whole order, undo it.
  'POST /production/dispatch/assignments/:assignmentId/withdraw': { audiences: ['office', 'floor'], permission: 'production.dispatch.manage', scope: 'record' },
  // The baskets named to one person, whatever their steps and work orders (the office's Production page; the team leader's phone may use it).
  'POST /production/dispatch/give': { audiences: ['office', 'floor'], permission: 'production.dispatch.manage', scope: 'record' },
  'POST /production/dispatch/orders/:salesOrderId/give': { audiences: ['office', 'floor'], permission: 'production.dispatch.manage', scope: 'record' },
  'POST /production/dispatch/orders/:salesOrderId/withdraw': { audiences: ['office', 'floor'], permission: 'production.dispatch.manage', scope: 'record' },
  'POST /production/dispatch/give-groups/:groupId/undo': { audiences: ['office', 'floor'], permission: 'production.dispatch.manage', scope: 'record' },
  'POST /production/dispatch/moves': { audiences: ['office'], permission: 'production.dispatch.manage', scope: 'record' },
  'GET /production/dispatch/mine': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  // B-W2b-71 (COL-036): the open messages on the tablet's work orders; read in the system view after the floor's checks.
  'GET /production/dispatch/mine/messages': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  // owr-a-gh-mywork-poll: the tablet's My work poll in one read (the three above, from one dispatch world).
  'GET /production/dispatch/mywork': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'GET /production/dispatch/floor/line': { audiences: ['floor'], permission: 'production.dispatch.view', scope: 'record' },
  'GET /production/dispatch/handover': { audiences: ['office', 'floor'], permission: 'production.dispatch.view', scope: 'record' },
  'POST /production/dispatch/handover': { audiences: ['office', 'floor'], permission: 'production.dispatch.handover', scope: 'record' },
  'GET /production/dispatch/handover/new': { audiences: ['floor'], permission: 'floor.work', scope: 'site' },
  'GET /production/dispatch/print': { audiences: ['office', 'floor'], permission: 'production.dispatch.view', scope: 'record' },
  'GET /production/dispatch/print/paper': { audiences: ['office', 'floor'], permission: 'production.dispatch.view', scope: 'record' },
})
