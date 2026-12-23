import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { requireStepUp } from '../../auth/office/account'
import { officeAuthOf } from '../../auth/sessions/office-auth'
import { processSecrets } from '../../secrets/service'
import { processEmail } from '../../email-out/service'
import { connectMailbox, disconnectMailbox, readMailbox, setDailyLimit, setReturned, testMailboxAgain } from '../../email-out/mailbox/connect'
import { connectMailboxContract, disconnectMailboxContract, mailboxLimitContract, mailboxReturnedContract, readMailboxContract, testMailboxContract, waitedContract } from '../../email-out/mailbox/contract'
import { manifest } from './manifest'
import { whatWaited } from '../../email-out/mailbox/waited'

/**
 * The factory's own mailbox (Settings › Connections):
 *   GET  /integrations/mailbox              does mail go, from which address, how full is the day, what waits
 *   GET  /integrations/mailbox/waited       what was made while no mail could go; each is sent by its own command
 *   POST /integrations/mailbox/connect      "Connect and test": one test mail to the person; the key is kept only when it went
 *   POST /integrations/mailbox/test         the test mail again
 *   POST /integrations/mailbox/disconnect   the key is deleted
 *   PUT  /integrations/mailbox/limit        the most mails in 24 hours
 *   PUT  /integrations/mailbox/returned     look for mails that came back, or not
 * The work is platform/email-out/mailbox. Pause and go on are the account's: POST /integrations/accounts/:accountId/{pause,resume}.
 */

/** A key is tried a few times by hand, never guessed by a machine from here. */
const tries = { rateLimit: { max: 20, timeWindow: 10 * 60_000 } }

export default defineRoutes('admin-mailbox', manifest, async (app) => {
  app.get('/integrations/mailbox', { schema: readMailboxContract }, async (request) => readMailbox(processEmail(), request))

  app.get('/integrations/mailbox/waited', { schema: waitedContract }, async (request) => whatWaited(request, officeAuthOf(app).clock.now())) // the clock that dates an invitation

  app.post('/integrations/mailbox/connect', { schema: connectMailboxContract, config: tries }, async (request) => {
    requireStepUp(officeAuthOf(app), request)
    return connectMailbox(processEmail(), processSecrets(), request, request.body, idempotencyKeyFrom(request))
  })

  app.post('/integrations/mailbox/test', { schema: testMailboxContract, config: tries }, async (request) => testMailboxAgain(processEmail(), request))

  app.post('/integrations/mailbox/disconnect', { schema: disconnectMailboxContract }, async (request) => {
    requireStepUp(officeAuthOf(app), request)
    return disconnectMailbox(processEmail(), request, request.body, idempotencyKeyFrom(request))
  })

  app.put('/integrations/mailbox/limit', { schema: mailboxLimitContract }, async (request) => setDailyLimit(processEmail(), request, request.body, idempotencyKeyFrom(request)))

  app.put('/integrations/mailbox/returned', { schema: mailboxReturnedContract }, async (request) => {
    // On: the app reads something from then on. Off is one press.
    if (request.body.on) requireStepUp(officeAuthOf(app), request)
    return setReturned(processEmail(), request, request.body, idempotencyKeyFrom(request))
  })
})
