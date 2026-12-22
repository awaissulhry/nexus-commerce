import { defineManifest, SIGNED_IN } from '../../../core/manifest'

/**
 * Partner organisations, their people and roles (B-W2b-162). Office routes: each party is checked with can() in the
 * handler (scope record; a tenant-wide party's changes need a grant over every company); every change but the preview also
 * asks a step-up. Portal routes: the session's party; the admin's changes ask a step-up by e-mail code.
 */
export const manifest = defineManifest({
  'GET /partners': { audiences: ['office'], permission: 'partners.view', scope: 'record' },
  // Who can sign in, for every organisation the reader may see (logins.ts filters each with can()).
  'GET /partners/logins': { audiences: ['office'], permission: 'partners.view', scope: 'record' },
  'GET /partners/:partyId': { audiences: ['office'], permission: 'partners.view', scope: 'record' },
  'POST /partners/:partyId/settings': { audiences: ['office'], permission: 'partners.manage', scope: 'record' },
  // B-PR-14: the customer's production limits (read with partners.view; written with partners.production.manage + step-up).
  'GET /partners/:partyId/production': { audiences: ['office'], permission: 'partners.view', scope: 'record' },
  'PUT /partners/:partyId/production': { audiences: ['office'], permission: 'partners.production.manage', scope: 'record' },
  'POST /partners/:partyId/people': { audiences: ['office'], permission: 'partners.invite', scope: 'record' },
  'POST /partners/:partyId/people/:userId/invitation': { audiences: ['office'], permission: 'partners.invite', scope: 'record' },
  'POST /partners/:partyId/people/:userId/invitation/revoke': { audiences: ['office'], permission: 'partners.invite', scope: 'record' },
  // Glitch hunt C1 (hand-link.ts): a portal sign-in link by hand while no mail can go (a fresh code in the handler).
  'POST /partners/:partyId/people/:userId/sign-in-link': { audiences: ['office'], permission: 'partners.invite', scope: 'record' },
  // A link for a NEW password, by hand while no mail can go: a customer's person who was here before (password-link.ts).
  'POST /partners/:partyId/people/:userId/password-link': { audiences: ['office'], permission: 'partners.invite', scope: 'record' },
  'POST /partners/:partyId/people/:userId/password-link/stop': { audiences: ['office'], permission: 'partners.invite', scope: 'record' },
  'PATCH /partners/:partyId/people/:userId': { audiences: ['office'], permission: 'partners.manage', scope: 'record' },
  'POST /partners/:partyId/people/:userId/suspend': { audiences: ['office'], permission: 'partners.manage', scope: 'record' },
  'POST /partners/:partyId/people/:userId/reactivate': { audiences: ['office'], permission: 'partners.manage', scope: 'record' },
  'POST /partners/:partyId/people/:userId/deactivate': { audiences: ['office'], permission: 'partners.manage', scope: 'record' },
  'POST /partners/:partyId/preview': { audiences: ['office'], permission: 'partners.preview', scope: 'record' },
  // B-CP-078 (customer page plan C7, D12): the factory designer slot — read with partners.view; the pick list and the change with
  // partners.manage over every company of the customer (the handler; no step-up: a name, no money, no access).
  'GET /partners/:partyId/factory-designer': { audiences: ['office'], permission: 'partners.view', scope: 'record' },
  'GET /partners/:partyId/factory-designer/choices': { audiences: ['office'], permission: 'partners.manage', scope: 'record' },
  'PUT /partners/:partyId/factory-designer': { audiences: ['office'], permission: 'partners.manage', scope: 'record' },
  // The one name the customer's people may ask in a thread (its own party; a party whose portal is off: 404).
  'GET /portal/factory-designer': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  'GET /portal/access': { audiences: ['partner'], permission: SIGNED_IN, scope: 'party' },
  'GET /portal/colleagues': { audiences: ['partner'], permission: 'portal.colleagues.view', scope: 'party' },
  'POST /portal/colleagues': { audiences: ['partner'], permission: 'portal.colleagues.manage', scope: 'party' },
  'PATCH /portal/colleagues/:userId': { audiences: ['partner'], permission: 'portal.colleagues.manage', scope: 'party' },
  'POST /portal/colleagues/:userId/deactivate': { audiences: ['partner'], permission: 'portal.colleagues.manage', scope: 'party' },
  // B-CP-073 (customer page plan D13): a customer's admin resends or withdraws an invitation, pauses or gives back access (step-up;
  // the person's version; customers only — a supplier's or workshop's admin is refused in the handler).
  'POST /portal/colleagues/:userId/invitation': { audiences: ['partner'], permission: 'portal.colleagues.manage', scope: 'party' },
  'POST /portal/colleagues/:userId/invitation/revoke': { audiences: ['partner'], permission: 'portal.colleagues.manage', scope: 'party' },
  'POST /portal/colleagues/:userId/suspend': { audiences: ['partner'], permission: 'portal.colleagues.manage', scope: 'party' },
  'POST /portal/colleagues/:userId/reactivate': { audiences: ['partner'], permission: 'portal.colleagues.manage', scope: 'party' },
})
