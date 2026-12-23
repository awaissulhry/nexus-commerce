import { defineManifest } from '../../../core/manifest'

/**
 * The factory's own mailbox: read with integrations.view, kept with integrations.manage over every active company (the handlers
 * check it: the mailbox sends for all of them). Connect, disconnect and "look for mails that came back" ask for a fresh code.
 */
export const manifest = defineManifest({
  'GET /integrations/mailbox': { audiences: ['office'], permission: 'integrations.view', scope: 'tenant' },
  // Each person sees only what they may send (users.invite, partners.invite, orders.manage: the handler).
  'GET /integrations/mailbox/waited': { audiences: ['office'], permission: 'integrations.view', scope: 'record' },
  'POST /integrations/mailbox/connect': { audiences: ['office'], permission: 'integrations.manage', scope: 'record' },
  'POST /integrations/mailbox/test': { audiences: ['office'], permission: 'integrations.manage', scope: 'record' },
  'POST /integrations/mailbox/disconnect': { audiences: ['office'], permission: 'integrations.manage', scope: 'record' },
  'PUT /integrations/mailbox/limit': { audiences: ['office'], permission: 'integrations.manage', scope: 'record' },
  'PUT /integrations/mailbox/returned': { audiences: ['office'], permission: 'integrations.manage', scope: 'record' },
})
