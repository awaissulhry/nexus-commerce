import type { VerificationStatus } from '@nexus/factory-domain/email/rules'
import type { ReturnReport } from '@nexus/factory-domain/email/returned'
import type { GatewayCall } from '../gateway/gateway'

/**
 * The mail port (plan A1 §4 "MailPort"): what a mail provider does for email out. Two adapters implement it for SES, chosen by
 * the SES account's mode: `adapters/ses/ses.ts` (LIVE, SANDBOX: Amazon SES v2 in eu-south-1, by API only) and
 * `adapters/ses/fake.ts` (FAKE: an in-memory mailbox, local and test only, nothing leaves the process). Each operation
 * runs inside ONE gateway call (store.ts): the account is re-read, the call is rate limited and recorded as one
 * IntegrationCall row, and the adapter gets the account's settings and credentials from `call`.
 */

/** One mail as the provider sends it. */
export interface OutgoingMail {
  /** The mail's id (EmailOutbound.id): tagged on the SES mail, so its notifications name it too. */
  readonly outboundId: string
  readonly templateKey: string
  /** The envelope sender (the From address). */
  readonly from: string
  readonly to: readonly string[]
  readonly cc: readonly string[]
  /** Never in the MIME headers: the provider gets them as destinations only. */
  readonly bcc: readonly string[]
  /** The whole MIME message (headers and body), CRLF lines. */
  readonly raw: string
}

/** The provider accepted the mail (its own id for it; a mailbox gives none we can use, so it is made from ours). */
export interface SentMail {
  readonly sesMessageId: string
}

/** A mailbox's key before it is kept: "Connect and test" tries it first. Never stored, logged or answered. */
export interface MailboxKey {
  readonly address: string
  readonly host: string
  readonly port: number
  readonly password: string
}

/** One look for letters that say "this mail did not arrive". */
export interface ReturnedAsk {
  /** No letter older than this is asked for. */
  readonly since: Date
  /** The last letter that was looked at; null: none yet. */
  readonly after: { readonly validity: number; readonly uid: number } | null
  /** The letter the mail service refused at the last look, and how often one after the other. */
  readonly stuck: { readonly uid: number; readonly times: number } | null
  /** Is this the Message-ID of a mail that WE sent from this mailbox? Nothing of a letter's report is read before this says yes. */
  ours(mailId: string): Promise<boolean>
  /** Only the practice mailbox asks it: what was sent lately, so that a made-up letter can come back. */
  sentLately(): Promise<readonly { readonly mailId: string; readonly addresses: readonly string[] }[]>
}

/** A letter about one of our mails. */
export interface ReturnedLetter {
  /** The one mail it is about. */
  readonly mailId: string
  /** The mail service itself wrote it (its own check says so); false: another server, or somebody who calls himself one. */
  readonly own: boolean
  readonly report: ReturnReport
}

/** What came back: the reports about our mails, and how many letters there were (counts only). */
export interface ReturnedLetters {
  readonly reports: readonly ReturnedLetter[]
  readonly letters: number
  /** Letters of a mail server about a mail that is not ours: left as they are. */
  readonly strangers: number
  /** Letters of a mail server that are no report. */
  readonly others: number
  /** Letters the mail service refused three times, while it gave one after them: stepped over. */
  readonly skipped: number
  /** The letter it refused now: the next look begins with it. One alone keeps its place quietly. */
  readonly stuck: { readonly uid: number; readonly times: number } | null
  /** Two letters were refused in this look: it is the mailbox, a no like one at the sign-in. */
  readonly mailboxRefuses: boolean
  readonly at: { readonly validity: number; readonly uid: number }
}

/**
 * The factory's own mailbox (accounts of provider MAILBOX): `adapters/mailbox/mailbox.ts`. `key`: tried instead of the one kept.
 * Another way to the same mailbox (the mail service's own API) is another adapter of this port.
 */
export interface MailboxAdapter {
  send(call: GatewayCall, mail: OutgoingMail, key?: MailboxKey | null): Promise<SentMail>
  /** Signs in and leaves; nothing is sent. */
  check(call: GatewayCall, key?: MailboxKey | null): Promise<void>
  /** Which of our mails came back? The only thing the app ever reads in a mailbox (adapters/mailbox/imap.ts holds the wall). */
  returned(call: GatewayCall, ask: ReturnedAsk): Promise<ReturnedLetters>
}

/** A sending identity (a domain) as SES knows it. */
export interface IdentityState {
  readonly arn: string | null
  readonly verificationStatus: VerificationStatus
  readonly dkimStatus: VerificationStatus
  /** The DKIM CNAME tokens to publish under `<token>._domainkey.<domain>`. */
  readonly dkimTokens: readonly string[]
}

export interface MailAdapter {
  /** SendEmail with raw content. Not idempotent: the gateway tries it once; the job retries a failure. */
  send(call: GatewayCall, mail: OutgoingMail): Promise<SentMail>
  /** CreateEmailIdentity for a domain (Easy DKIM); an identity SES already has is read instead. */
  createIdentity(call: GatewayCall, domain: string): Promise<IdentityState>
  /** GetEmailIdentity: its verification and DKIM state now. */
  getIdentity(call: GatewayCall, domain: string): Promise<IdentityState>
}
