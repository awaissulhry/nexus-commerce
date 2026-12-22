import { defineManifest } from '../../../core/manifest'

/**
 * Production › Now (./now.ts) and the office's acts on it that no other route has (./acts.ts). Office only: the floor has its own screens, a
 * customer and a link never reach it. Each site, basket, call and order is checked with can() (`record`), its customer too.
 */
export const manifest = defineManifest({
  'GET /production/now': { audiences: ['office'], permission: 'workorders.view', scope: 'record' },
  // Who has what, of every team at once, and what nobody has.
  'GET /production/now/teams': { audiences: ['office'], permission: 'production.dispatch.view', scope: 'record' },
  // "Do this first" from the office: who gives the work out says what goes first.
  'POST /production/now/first': { audiences: ['office'], permission: 'production.dispatch.manage', scope: 'record' },
  'POST /production/now/calls/:callId/reopen': { audiences: ['office'], permission: 'production.calls.answer', scope: 'record', urgent: true },
  // A card for who may make a team: the asker keeps tasks (platform/tasks asks it).
  'POST /production/now/ask-team': { audiences: ['office'], permission: 'tasks.manage', scope: 'record' },
  // A card for Sales: whoever may make tasks on the order (platform/tasks asks it over the order).
  'POST /production/now/orders/:orderId/ask-sales': { audiences: ['office'], permission: 'tasks.manage', scope: 'record' },
})
