import { defineManifest } from '../../core/manifest'

/**
 * Email out's routes (plan A1 §3.2 step 2, §3.7). A record mail belongs to its record's company, site and party, so the
 * handlers check each one with can() (`record`); an identity belongs to its company (can() on it). Office only: a party
 * reads the mail it got as its thread's shared messages (platform/threads). email.manage is a step-up permission: its
 * routes ask for a fresh code (requireStepUp).
 */
export const manifest = defineManifest({
  'POST /threads/:recordType/:recordId/emails': { audiences: ['office'], permission: 'email.send', scope: 'record' },
  'GET /threads/:recordType/:recordId/emails': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'GET /email/identities': { audiences: ['office'], permission: 'email.send', scope: 'record' },
  'POST /email/identities': { audiences: ['office'], permission: 'email.manage', scope: 'record' },
  'POST /email/identities/:identityId/check': { audiences: ['office'], permission: 'email.manage', scope: 'record' },
  'PUT /email/identities/:identityId': { audiences: ['office'], permission: 'email.manage', scope: 'record' },
  // B-W2a-41 (PLT-149): the delivery log (scopeWhere over the mail's company) and the tenant-wide blocked list.
  'GET /email/delivery': { audiences: ['office'], permission: 'email.delivery.view', scope: 'record' },
  // A mail that did not go, sent again: the log's reader who may send mail for its company (email.send, can() in the handler).
  'POST /email/delivery/:mailId/block': { audiences: ['office'], permission: 'email.delivery.view', scope: 'record' },
  'POST /email/delivery/:mailId/stop': { audiences: ['office'], permission: 'email.delivery.view', scope: 'record' },
  'POST /email/delivery/:mailId/again': { audiences: ['office'], permission: 'email.delivery.view', scope: 'record' },
  'GET /email/blocked': { audiences: ['office'], permission: 'email.delivery.view', scope: 'tenant' },
  'POST /email/blocked/:suppressionId/unblock': { audiences: ['office'], permission: 'email.delivery.unblock', scope: 'tenant' },
  // B-W2b-394 (COL-031): a record thread's mail and where each is (threads.read over the record); (ML1:01) a FAKE mail
  // account's webhook secret (email.manage over its company, step-up).
  // What became of the mail that carried a record's paper (threads.read over the record).
  'GET /email/paper-mail/:recordType/:recordId': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'GET /email/delivery-status': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'PUT /email/ses-accounts/:accountId/webhook-secret': { audiences: ['office'], permission: 'email.manage', scope: 'record' },
  // B-W2b-397 (COL-004): the mis-send guard: email.send over the record (can() in the handler), read only.
  'POST /threads/:recordType/:recordId/emails/check': { audiences: ['office'], permission: 'email.send', scope: 'record' },
  // B-TH-048 (undo send): the sender takes a mail back in its 10 seconds (email.send over the record; can() in the handler).
  'POST /threads/:recordType/:recordId/emails/:emailId/undo': { audiences: ['office'], permission: 'email.send', scope: 'record' },
})
