import type { AdapterAccount } from '@nexus/factory-domain/ports/provider'
import { RETURNED_VISIT_MS, visitMsOf } from '../../adapters/mailbox/mailbox'
import type { CommandCaller } from '../../core/command'
import { gatewayAccount, ProviderError, type Gateway } from '../gateway/gateway'
import type { IdentityState, MailAdapter, MailboxAdapter, MailboxKey, OutgoingMail, ReturnedAsk, ReturnedLetters, SentMail } from './port'

/**
 * The mail store behind the gateway (plan A1 §4; Commerce hard rule 4 for the factory): each operation is ONE gateway
 * call for the identity's SES account — re-read and checked (mode, PAUSED kill switch, circuit, rate limit), recorded
 * as one IntegrationCall row — and inside it the adapter of the account's mode: FAKE → the in-memory mailbox (local and
 * test only), LIVE and SANDBOX → SES. The caller is an office session or a tenant's system context.
 *
 *   mail.send   mail.create_identity   mail.get_identity
 *   mail.test   mail.check   the factory's own mailbox (provider MAILBOX): a test mail, a sign-in without a mail
 *   mail.returned            the same: which of our mails came back (its row in the ledger: how many letters, never which)
 *
 * The ledger keeps the mail's id, template, number of recipients and size, never an address, a subject or a text.
 */

export interface MailAdapters {
  readonly ses: MailAdapter
  /** The fake mailbox (FACTORY_ENV local or test), else null: a FAKE account then has no mailbox. */
  readonly fake: MailAdapter | null
  /** The factory's own mailbox: over SMTP, and its fake (local and test) or null. */
  readonly mailbox: MailboxAdapter
  readonly fakeMailbox: MailboxAdapter | null
}

/** The ledger's name of a look into the mailbox: every one has its row. */
export const RETURNED_OPERATION = 'mail.returned'
/** A mail waits this long for its turn in the mailbox's rate limit (some links sent in one press). */
const MAILBOX_TURN_MS = 15_000
/** The gateway waits a little longer than the visit itself, so that the visit says whether the mail was given. */
const answerMs = (mail: OutgoingMail | null): number => visitMsOf(mail ? Buffer.byteLength(mail.raw, 'utf8') : 0) + 3_000

export interface MailStorage {
  send(caller: CommandCaller, accountId: string, mail: OutgoingMail): Promise<SentMail>
  createIdentity(caller: CommandCaller, accountId: string, domain: string): Promise<IdentityState>
  getIdentity(caller: CommandCaller, accountId: string, domain: string): Promise<IdentityState>
  /** The factory's own mailbox: one test mail; with `key`, tried before it is kept. */
  testMailbox(caller: CommandCaller, accountId: string, mail: OutgoingMail, key: MailboxKey | null): Promise<SentMail>
  /** The factory's own mailbox: does it still let us in? Nothing is sent. */
  checkMailbox(caller: CommandCaller, accountId: string): Promise<void>
  /** The factory's own mailbox: which of our mails came back? */
  lookForReturned(caller: CommandCaller, accountId: string, ask: ReturnedAsk): Promise<ReturnedLetters>
}

export function mailStorage(gateway: Gateway, adapters: MailAdapters): MailStorage {
  function adapterFor(account: AdapterAccount): MailAdapter {
    if (account.provider === 'MAILBOX') throw new ProviderError('A mailbox has no domain of its own to verify.', { retryable: false })
    if (account.provider !== 'SES') throw new ProviderError('This account is not a mail account (provider SES).', { retryable: false })
    if (account.mode !== 'FAKE') return adapters.ses
    if (!adapters.fake) throw new ProviderError('A FAKE mail account needs the fake mailbox, which this environment does not have.', { retryable: false })
    return adapters.fake
  }

  function mailboxFor(account: AdapterAccount): MailboxAdapter {
    if (account.provider !== 'MAILBOX') throw new ProviderError('This account is not a mailbox (provider MAILBOX).', { retryable: false })
    if (account.mode !== 'FAKE') return adapters.mailbox
    if (!adapters.fakeMailbox) throw new ProviderError('A FAKE mailbox needs the fake mailbox, which this environment does not have.', { retryable: false })
    return adapters.fakeMailbox
  }
  const about = (mail: OutgoingMail) => ({ outboundId: mail.outboundId, template: mail.templateKey, recipients: mail.to.length + mail.cc.length + mail.bcc.length, bytes: Buffer.byteLength(mail.raw, 'utf8') })

  return Object.freeze({
    send: (caller, accountId, mail) =>
      gateway.call(
        gatewayAccount(caller, accountId),
        { name: 'mail.send', idempotent: false, request: about(mail), forProvider: { MAILBOX: { timeoutMs: answerMs(mail), maxRateWaitMs: MAILBOX_TURN_MS } } },
        (call) => (call.account.provider === 'MAILBOX' ? mailboxFor(call.account).send(call, mail) : adapterFor(call.account).send(call, mail)),
      ),
    testMailbox: (caller, accountId, mail, key) =>
      gateway.call(
        gatewayAccount(caller, accountId),
        { name: 'mail.test', idempotent: false, timeoutMs: answerMs(mail), request: about(mail), ...(key ? { scrub: [key.password] } : {}) },
        (call) => mailboxFor(call.account).send(call, mail, key),
      ),
    checkMailbox: (caller, accountId) =>
      gateway.call(gatewayAccount(caller, accountId), { name: 'mail.check', idempotent: false, timeoutMs: answerMs(null) }, (call) => mailboxFor(call.account).check(call)),
    lookForReturned: (caller, accountId, ask) =>
      gateway.call(gatewayAccount(caller, accountId), { name: RETURNED_OPERATION, idempotent: false, timeoutMs: RETURNED_VISIT_MS + 3_000, request: { since: ask.since.toISOString().slice(0, 10) } }, (call) => mailboxFor(call.account).returned(call, ask)),
    createIdentity: (caller, accountId, domain) =>
      gateway.call(gatewayAccount(caller, accountId), { name: 'mail.create_identity', idempotent: true, request: { domain } }, (call) => adapterFor(call.account).createIdentity(call, domain)),
    getIdentity: (caller, accountId, domain) =>
      gateway.call(gatewayAccount(caller, accountId), { name: 'mail.get_identity', idempotent: true, request: { domain } }, (call) => adapterFor(call.account).getIdentity(call, domain)),
  } satisfies MailStorage)
}
