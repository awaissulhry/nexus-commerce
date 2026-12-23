import { z } from 'zod'
import { isPassingProblem, MAILBOX_PORTS, MAILBOX_SERVICES, mailboxProblemOf, type MailboxProblem } from '@nexus/factory-domain/email/mailbox'
import type { FakeSes } from '../ses/fake'
import { ProviderError, type GatewayCall } from '../../platform/gateway/gateway'
import { SecretError } from '../../platform/secrets/envelope'
import { RETURN_SERVICES } from '@nexus/factory-domain/email/returned'
import type { MailboxAdapter, MailboxKey, OutgoingMail, ReturnedAsk, ReturnedLetters, SentMail } from '../../platform/email-out/port'
import { ImapError, lookForReturned, READING_SERVERS } from './imap'
import { internetRoad, SmtpError, visitMailServer, type SmtpRoad } from './smtp'

/**
 * The factory's own mailbox (account provider MAILBOX), LIVE or SANDBOX: a mail address and an app password, over SMTP. The other
 * way to the same mailbox (signing in with the mail service and its own API) is a second adapter behind the same port: an account
 * says its way in `settings.way`, and only SMTP is here.
 *
 *   settings      { way: "SMTP", service, address, host, port, … } (platform/email-out/mailbox/account.ts writes them)
 *   credentials   { password }, sealed; the user's name is the address
 *   send          one connection for one mail. SANDBOX (a test server): only to the mailbox's own address, so nothing ever reaches
 *                 a customer from there
 *   check         signs in and leaves: nothing is sent
 *   returned      looks for letters that say "this mail did not arrive", and for nothing else (imap.ts)
 *
 * What the mail service says becomes one of the codes of factory-domain email/mailbox (ProviderError.problem), so a page says it in
 * plain words. An answer, even a refusal, means that the service is up: the gateway's circuit does not count it.
 */

const settingsSchema = z.object({ way: z.literal('SMTP').default('SMTP'), address: z.string().min(3), host: z.string().min(3), port: z.union(MAILBOX_PORTS.map((port) => z.literal(port))) })
const keySchema = z.object({ password: z.string().min(1) })

/** Codes of Node and OpenSSL for "this is not the server it says it is", or no good encryption. */
const NOT_SAFE = /CERT|SSL|TLS|EPROTO|SELF_SIGNED|UNABLE_TO|ALTNAME/i

export function problemOf(error: SmtpError): MailboxProblem {
  if (error.answer) return error.step === 'secure' ? 'NOT_SAFE' : mailboxProblemOf({ ...error.answer, phase: error.step === 'connect' || error.step === 'given' ? 'mail' : error.step })
  if (error.step === 'given') return 'NOT_SURE'
  if (error.step === 'secure' || NOT_SAFE.test(error.network ?? '')) return 'NOT_SAFE'
  // It had let us in and the road broke in the middle of this mail, before it was given: nothing is wrong with the mailbox.
  if (error.step === 'address' || error.step === 'mail') return 'NOT_NOW'
  return error.network === 'ENOTFOUND' ? 'NO_SUCH_SERVER' : 'NOT_REACHED'
}

const refusal = (code: MailboxProblem, message: string, answered: boolean, response?: unknown): ProviderError =>
  new ProviderError(`Mail service: ${message}`, { problem: code, retryable: isPassingProblem(code), answered, response })

const returnedSchema = z.object({ service: z.enum(MAILBOX_SERVICES), address: z.string().min(3) })
/** One look: a sign-in, a question, and a few letters. */
export const RETURNED_VISIT_MS = 40_000
const countsOf = ({ letters, reports, strangers, others, skipped }: ReturnedLetters) => ({ letters, ours: reports.length, strangers, others, skipped })

export interface MailboxAdapterOptions {
  /** Default: the internet (smtp.ts internetRoad). Tests give a made-up server on this machine. */
  readonly road?: SmtpRoad
  /** The longest visit. Default: visitMsOf. */
  readonly visitMs?: number
}

/** The kept key can never be opened again (another master key, a changed value); a key service that is only away for a moment is not this. */
const LOST_KEY = /no key provider holds|does not open|malformed|does not exist|did not unwrap.*(disabled|notfound|invalidstate|accessdenied)/i

async function keptPassword(call: GatewayCall): Promise<string | undefined> {
  try {
    return keySchema.safeParse(await call.credentials()).data?.password
  } catch (error) {
    if (error instanceof SecretError && LOST_KEY.test(error.message)) throw refusal('KEY_LOST', 'the kept key cannot be opened any more', true)
    throw error
  }
}

/**
 * How long one visit may take: 22 s (a person waits for it in a page, whose request ends after 30 s), and for a mail with files the
 * time to carry them at 100 KB a second, at most 100 s (a mail's claim holds two minutes: email/rules SEND_CLAIM_MS).
 */
export const visitMsOf = (bytes: number): number => Math.min(100_000, 22_000 + Math.floor(bytes / 100))

export function mailboxAdapter(options: MailboxAdapterOptions = {}): MailboxAdapter {
  const road = options.road ?? internetRoad()

  async function visit(call: GatewayCall, mail: OutgoingMail | null, key: MailboxKey | null): Promise<SentMail | null> {
    if (call.account.mode === 'FAKE') throw refusal('OTHER', 'a FAKE account uses the fake mailbox', true)
    const settings = settingsSchema.safeParse(key ? { ...key, way: 'SMTP' } : call.account.settings)
    if (!settings.success) throw refusal('OTHER', 'the settings of this mailbox are not complete', true)
    const { address, host, port } = settings.data
    const password = key?.password ?? (await keptPassword(call))
    if (!password) throw refusal('WRONG_PASSWORD', 'no key is kept for this mailbox', true)
    const recipients = mail ? [...mail.to, ...mail.cc, ...mail.bcc] : []
    if (call.account.mode === 'SANDBOX' && recipients.some((recipient) => recipient !== address)) throw refusal('MAIL_REFUSED', 'this is a test server: it writes only to its own mailbox', true)
    try {
      const taken = await visitMailServer({
        server: { host, port },
        login: { user: address, password },
        mail: mail ? { from: mail.from, recipients, raw: mail.raw } : null,
        signal: AbortSignal.any([call.signal, AbortSignal.timeout(options.visitMs ?? visitMsOf(mail ? Buffer.byteLength(mail.raw) : 0))]),
        road,
      })
      call.answer({ response: { smtp: taken?.code ?? 235, said: taken?.text ?? 'signed in' } })
      return mail ? { sesMessageId: `smtp-${mail.outboundId}` } : null
    } catch (error) {
      if (!(error instanceof SmtpError)) throw error
      // A mailbox that is only tried says nothing about the one that is connected: its account's circuit does not count it.
      throw refusal(problemOf(error), error.message, key !== null || error.answer !== null, { smtp: error.answer?.code ?? null, enhanced: error.answer?.enhanced ?? null, step: error.step, network: error.network })
    }
  }

  async function returned(call: GatewayCall, ask: ReturnedAsk): Promise<ReturnedLetters> {
    if (call.account.mode === 'FAKE') throw refusal('OTHER', 'a FAKE account uses the fake mailbox', true)
    const settings = returnedSchema.safeParse(call.account.settings)
    const server = settings.success ? READING_SERVERS[settings.data.service] : undefined
    const own = settings.success ? RETURN_SERVICES[settings.data.service] : undefined
    if (!settings.success || !server || !own) throw refusal('OTHER', 'this mailbox cannot be asked what came back', true)
    const password = await keptPassword(call)
    if (!password) throw refusal('WRONG_PASSWORD', 'no key is kept for this mailbox', true)
    try {
      const letters = await lookForReturned({
        host: server.host,
        port: server.port,
        own,
        login: { user: settings.data.address, password },
        ask,
        signal: AbortSignal.any([call.signal, AbortSignal.timeout(options.visitMs ?? RETURNED_VISIT_MS)]),
        open: (signal) => road.open(server, true, signal),
      })
      // The ledger keeps how many, never which.
      call.answer({ response: countsOf(letters) })
      return letters
    } catch (error) {
      if (!(error instanceof ImapError)) throw error
      const code: MailboxProblem = error.network === null ? (error.wrongKey ? 'WRONG_PASSWORD' : 'NOT_NOW') : NOT_SAFE.test(error.network) ? 'NOT_SAFE' : 'NOT_REACHED'
      // Reading is another door than sending: when it does not open, mails still go, so the account's circuit does not count it.
      throw refusal(code, error.message, true, { step: error.step, network: error.network })
    }
  }

  return Object.freeze({
    send: async (call: GatewayCall, mail: OutgoingMail, key: MailboxKey | null = null) => (await visit(call, mail, key))!,
    check: async (call: GatewayCall, key: MailboxKey | null = null) => void (await visit(call, null, key)),
    returned,
  })
}

/**
 * The mailbox of a FAKE account (local and test: the practice factory): nothing leaves the process, a mail is kept where the fake
 * SES keeps its own (so the practice factory's test mailbox shows it). It lets in every key that looks like an app password, and
 * says "wrong password" to any other, so both answers can be seen there. A mail to an address that begins with `wrong` or `full` comes
 * back, so this can be seen too.
 */
export function fakeMailbox(ses: FakeSes): MailboxAdapter {
  const signIn = async (call: GatewayCall, key: MailboxKey | null) => {
    const password = key?.password ?? (await keptPassword(call))
    if (!password || !/^[a-z]{16}$/i.test(password)) throw refusal('WRONG_PASSWORD', '535 5.7.8 made up: this is not an app password', true, { smtp: 535, enhanced: '5.7.8' })
  }
  return Object.freeze({
    async send(call: GatewayCall, mail: OutgoingMail, key: MailboxKey | null = null) {
      await signIn(call, key)
      return ses.send(call, mail)
    },
    async check(call: GatewayCall, key: MailboxKey | null = null) {
      await signIn(call, key)
      call.answer({ httpStatus: 200 })
    },
    async returned(call: GatewayCall, ask: ReturnedAsk) {
      await signIn(call, null)
      const reports = (await ask.sentLately()).flatMap(({ mailId, addresses }) => {
        const failed = addresses.flatMap((address) => (address.startsWith('wrong') ? [{ address, code: '5.1.1' }] : address.startsWith('full') ? [{ address, code: '5.2.2' }] : []))
        return failed.length > 0 ? [{ mailId, own: true, report: { failed, later: 0 } }] : []
      })
      const letters: ReturnedLetters = { reports, letters: reports.length, strangers: 0, others: 0, skipped: 0, stuck: null, mailboxRefuses: false, at: { validity: 1, uid: 0 } }
      call.answer({ response: countsOf(letters) })
      return letters
    },
  })
}
