import { idempotencyKeyFrom } from '../../core/command'
import { defineRoutes } from '../../core/manifest'
import { requireStepUp } from '../auth/office/account'
import { officeAuthOf } from '../auth/sessions/office-auth'
import { checkIdentityContract, createIdentityContract, listEmailsContract, listIdentitiesContract, sendEmailContract, takeBackEmailContract, updateIdentityContract } from './contract'
import { checkIdentity, createIdentity, listIdentities, updateIdentity } from './identities'
import { manifest } from './manifest'
import { listThreadEmails, sendFromThread, takeBackEmail } from './outbound'
import { processEmail } from './service'
// B-W2a-41: the delivery log and the blocked addresses (delivery/).
import { blockWrongAddress, sendAgain, stopWaiting } from './delivery/again'
import { paperMailContract } from './mailbox/contract'
import { paperMailOf } from './mailbox/paper-mail'
import { listBlockedContract, listDeliveryContract, sendAgainContract, blockWrongAddressContract, stopWaitingContract, unblockContract } from './delivery/contract'
import { listBlocked, listDelivery, unblockAddress } from './delivery/log'
// B-W2b-394 (COL-031, ML1:01): the delivery status of a thread's mail; the FAKE mail account's webhook secret.
import { deliveryStatusContract, webhookSecretContract } from './delivery-status/contract'
import { threadDeliveryStatus } from './delivery-status/status'
import { setWebhookSecret } from './delivery-status/webhook-secret'
import { processSecrets } from '../secrets/service'
// B-W2b-397 (COL-004): the mis-send guard, before a message to a party goes.
import { checkMisSend } from './mis-send/check'
import { misSendContract } from './mis-send/contract'

/**
 * Email out (platform part; plan A1 §3.7; features PLT-139, PLT-230, COL-024): send a mail from a record's thread as
 * the signed-in person, list the thread's mail and where each one is, and keep the companies' sending identities. The
 * worker sends the queued mail (outbound.ts emailSendHandler); SES's notifications arrive through platform/inbound.
 */
export default defineRoutes('email-out', manifest, async (app) => {
  app.post('/threads/:recordType/:recordId/emails', { schema: sendEmailContract }, async (request, reply) => {
    const { recordType, recordId } = request.params
    return reply.code(201).send(await sendFromThread(request, { type: recordType, id: recordId }, request.body, idempotencyKeyFrom(request)))
  })

  app.get('/threads/:recordType/:recordId/emails', { schema: listEmailsContract }, async (request) => {
    const { recordType, recordId } = request.params
    return listThreadEmails(request, { type: recordType, id: recordId }, request.query)
  })

  app.get('/email/identities', { schema: listIdentitiesContract }, async (request) => listIdentities(request, request.query))

  app.post('/email/identities', { schema: createIdentityContract }, async (request, reply) => {
    requireStepUp(officeAuthOf(app), request)
    return reply.code(201).send(await createIdentity(processEmail(), request, request.body, idempotencyKeyFrom(request)))
  })

  app.post('/email/identities/:identityId/check', { schema: checkIdentityContract }, async (request) => {
    requireStepUp(officeAuthOf(app), request)
    return checkIdentity(processEmail(), request, request.params.identityId)
  })

  app.put('/email/identities/:identityId', { schema: updateIdentityContract }, async (request) => {
    requireStepUp(officeAuthOf(app), request)
    return updateIdentity(request, request.params.identityId, request.body, idempotencyKeyFrom(request))
  })

  // B-W2a-41 (PLT-149): the delivery log and the blocked addresses.
  app.get('/email/delivery', { schema: listDeliveryContract }, async (request) => listDelivery(request, request.query))
  app.get('/email/paper-mail/:recordType/:recordId', { schema: paperMailContract }, async (request) => ({ mail: await paperMailOf(request, { type: request.params.recordType, id: request.params.recordId }) }))
  app.post('/email/delivery/:mailId/block', { schema: blockWrongAddressContract }, async (request) => blockWrongAddress(request, request.params.mailId, idempotencyKeyFrom(request)))
  app.post('/email/delivery/:mailId/stop', { schema: stopWaitingContract }, async (request) => stopWaiting(request, request.params.mailId, idempotencyKeyFrom(request)))
  app.post('/email/delivery/:mailId/again', { schema: sendAgainContract }, async (request) => sendAgain(request, request.params.mailId, request.body, idempotencyKeyFrom(request)))
  app.get('/email/blocked', { schema: listBlockedContract }, async (request) => listBlocked(request, request.query))
  app.post('/email/blocked/:suppressionId/unblock', { schema: unblockContract }, async (request) => ({
    address: await unblockAddress(request, request.params.suppressionId, request.body, idempotencyKeyFrom(request)),
  }))

  // B-W2b-394 (COL-031): where each mail of a record's thread is; (ML1:01) a FAKE mail account's webhook secret, with a fresh code.
  app.get('/email/delivery-status', { schema: deliveryStatusContract }, async (request) => threadDeliveryStatus(request, { type: request.query.recordType, id: request.query.recordId }))
  app.put('/email/ses-accounts/:accountId/webhook-secret', { schema: webhookSecretContract }, async (request) => {
    requireStepUp(officeAuthOf(app), request)
    return setWebhookSecret(processSecrets(), request, request.params.accountId, request.body, idempotencyKeyFrom(request))
  })

  // B-W2b-397 (COL-004): what a message to the record's party is about to say and to whom, checked before it is sent.
  app.post('/threads/:recordType/:recordId/emails/check', { schema: misSendContract }, async (request) => checkMisSend(request, { type: request.params.recordType, id: request.params.recordId }, request.body))

  // B-TH-048 (undo send): the sender takes a mail back in the 10 seconds after Send; its text comes back for the composer.
  app.post('/threads/:recordType/:recordId/emails/:emailId/undo', { schema: takeBackEmailContract }, async (request) => {
    const { recordType, recordId, emailId } = request.params
    return takeBackEmail(request, { type: recordType, id: recordId }, emailId, idempotencyKeyFrom(request))
  })
})
