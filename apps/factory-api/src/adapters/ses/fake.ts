import { createHash, randomUUID } from 'node:crypto'
import { ourSeriesIn } from '@nexus/factory-domain/shipping/delivery-name'
import { ProviderError, type GatewayCall } from '../../platform/gateway/gateway'
import type { IdentityState, MailAdapter, OutgoingMail, SentMail } from '../../platform/email-out/port'

/**
 * The FAKE mail provider (plan A1 §4 "MailPort … Fake behaviour"; §5.1: local mail is fake): the mailbox of SES accounts
 * in FAKE mode, local and test only (platform/email-out/service.ts makes none in staging or production, where the
 * gateway refuses FAKE accounts anyway). Nothing leaves the process: a sent mail is kept IN MEMORY (the newest
 * MAX_KEPT), never in a table, so a sign-in link it carries is stored nowhere. An identity verifies at once.
 * Tests read the mails (`mails`, `last`, `textOf`) and script a failure (`failNext`).
 * B-W2b-F58: on FACTORY_ENV=local ONLY (the Owner's local test server), the email runtime gives it the local mailbox
 * (platform/local/mailbox.ts, `mailbox`): each mail is also kept as a file every process sees, so the office's Local mailbox
 * page opens an invitation, a password reset, a portal code or a quote link. Test, staging and production have none.
 */

/** B-W2b-F58: where a FAKE mail is kept besides memory (the local mailbox; local only). Its failure never fails the send. */
export interface FakeMailSink {
  keep(mail: FakeMail, sentAt: Date): Promise<void>
}

export interface FakeMail {
  readonly sesMessageId: string
  readonly accountId: string
  readonly tenantId: string
  readonly outboundId: string
  readonly templateKey: string
  readonly from: string
  readonly to: readonly string[]
  readonly cc: readonly string[]
  readonly bcc: readonly string[]
  readonly raw: string
}

const MAX_KEPT = 500

/** The decoded text/plain part of a mail built by factory-domain email/mime.ts. */
export function textOf(raw: string): string {
  const part = /Content-Type: text\/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/.exec(raw)?.[1] ?? ''
  return Buffer.from(part.replace(/\r\n/g, ''), 'base64').toString('utf8')
}

/** What a person reads of a mail: its subject and every text part, decoded; never an attachment. */
export function readableOf(raw: string): string {
  // A long subject goes on in the next line, in one packed word after the other.
  const head = (raw.split('\r\n\r\n', 1)[0] ?? '').replace(/\r\n[ \t]+/g, ' ')
  const subject = (headerOf(head, 'Subject') ?? '').replace(/\?= +=\?/g, '?==?').replace(/=\?utf-8\?b\?([^?]*)\?=/gi, (_, packed: string) => Buffer.from(packed, 'base64').toString('utf8'))
  const parts = [...raw.matchAll(/Content-Type: text\/(?:plain|html); charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/g)]
  return [subject, ...parts.map((part) => Buffer.from(part[1]!.replace(/\r\n/g, ''), 'base64').toString('utf8'))].join('\n')
}

/**
 * Mails that no customer reads: our own people's, a supplier's (our orders to them have our number), the customs broker's; and the words that a
 * person typed. Every other kind, a new one too, is a customer's.
 */
const NOT_A_CUSTOMERS = /^(?:auth|notifications|insights|production|people|purchasing|exports|mailbox|alarm)\.|^(?:approvals\.office|shipping\.broker_pack_link|thread\.message)$/

/** The value of one header of a raw mail (its first line). */
export function headerOf(raw: string, name: string): string | null {
  const head = raw.split('\r\n\r\n', 1)[0] ?? ''
  const line = head.split('\r\n').find((entry) => entry.toLowerCase().startsWith(`${name.toLowerCase()}:`))
  return line ? line.slice(name.length + 1).trim() : null
}

export class FakeSes implements MailAdapter {
  readonly mails: FakeMail[] = []
  /** The next send fails with this answer (a provider failure). */
  failNext: { readonly httpStatus: number; readonly message: string } | null = null
  /** B-W2b-F58: the local mailbox (local only), else null. */
  readonly mailbox: FakeMailSink | null

  constructor(options: { readonly mailbox?: FakeMailSink | null } = {}) {
    this.mailbox = options.mailbox ?? null
  }

  async send(call: GatewayCall, mail: OutgoingMail): Promise<SentMail> {
    if (call.account.mode !== 'FAKE') throw new ProviderError('Only a FAKE account uses the fake mailbox.', { retryable: false })
    const failure = this.failNext
    this.failNext = null
    if (failure) {
      call.answer({ httpStatus: failure.httpStatus })
      throw new ProviderError(`SES SendEmail: ${failure.message}`, { httpStatus: failure.httpStatus })
    }
    // In a test: a customer never reads a number of our own series, whatever mail it is.
    const ours = this.mailbox || NOT_A_CUSTOMERS.test(mail.templateKey) ? null : ourSeriesIn(readableOf(mail.raw))
    if (ours) throw new ProviderError(`The mail ${mail.templateKey} tells a customer our own number ${ours}: name it as they count it (factory-domain sales/customer-numbers, shipping/delivery-name).`, { retryable: false })
    const sesMessageId = `fake-${randomUUID()}`
    const kept: FakeMail = Object.freeze({
      sesMessageId,
      accountId: call.account.id,
      tenantId: call.account.tenantId,
      outboundId: mail.outboundId,
      templateKey: mail.templateKey,
      from: mail.from,
      to: [...mail.to],
      cc: [...mail.cc],
      bcc: [...mail.bcc],
      raw: mail.raw,
    })
    this.mails.push(kept)
    if (this.mails.length > MAX_KEPT) this.mails.splice(0, this.mails.length - MAX_KEPT)
    // B-W2b-F58: the local mailbox (local only); a full disk or a wrong folder never fails the send.
    await this.mailbox?.keep(kept, new Date()).catch(() => undefined)
    call.answer({ httpStatus: 200, response: { messageId: sesMessageId } })
    return { sesMessageId }
  }

  /**
   * The words of a mail that the program writes on a conversation with a customer (platform/email-out/outbound.ts sendEmail), before they are queued.
   * `bankReference`: the one text in them that may hold our number; the same number beside it is still found. Not a refusal that a module may pass over:
   * the test fails.
   */
  ownWords(recordType: string, text: string, bankReference: string | null): void {
    const ours = this.mailbox ? null : ourSeriesIn(bankReference ? text.replaceAll(bankReference, '') : text)
    if (ours) throw new Error(`The mail on a ${recordType} tells a customer our own number ${ours}: name it as they count it (factory-domain sales/customer-numbers, shipping/delivery-name)`)
  }

  async createIdentity(call: GatewayCall, domain: string): Promise<IdentityState> {
    return this.getIdentity(call, domain)
  }

  async getIdentity(call: GatewayCall, domain: string): Promise<IdentityState> {
    if (call.account.mode !== 'FAKE') throw new ProviderError('Only a FAKE account uses the fake mailbox.', { retryable: false })
    const hash = createHash('sha256').update(`fake dkim ${domain}`).digest('hex')
    call.answer({ httpStatus: 200, response: { verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS' } })
    return {
      arn: `arn:aws:ses:eu-south-1:000000000000:identity/${domain}`,
      verificationStatus: 'SUCCESS',
      dkimStatus: 'SUCCESS',
      dkimTokens: [hash.slice(0, 32), hash.slice(32, 64), createHash('sha256').update(hash).digest('hex').slice(0, 32)],
    }
  }

  /** The newest mail with this address among its recipients (to, cc or bcc). */
  last(address: string): FakeMail | undefined {
    return this.mails.filter((mail) => [...mail.to, ...mail.cc, ...mail.bcc].includes(address)).at(-1)
  }
}
