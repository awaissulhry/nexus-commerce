import { z } from 'zod'
import { EMAIL_FAILURE_CODES, EMAIL_WAIT_REASONS, MAILBOX_PROBLEMS, MAILBOX_SERVICES, type MailboxService } from '@nexus/factory-domain/email/mailbox'
import { RETURN_REASONS } from '@nexus/factory-domain/email/returned'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { deliveryMailSchema } from '../delivery/api'

/**
 * The calls of the page Connections: the factory's own mailbox (apps/factory-api platform/email-out/mailbox/contract.ts), what waited
 * for it, the mails that did not go. The app password goes out in one body and comes back in no answer.
 */

export const MAILBOX_STATUSES = ['NOT_CONNECTED', 'WORKS', 'RESTS', 'PAUSED', 'STOPPED', 'NO_ANSWER'] as const
export type MailboxStatus = (typeof MAILBOX_STATUSES)[number]

export const mailboxSchema = z.object({
  status: z.enum(MAILBOX_STATUSES),
  canManage: z.boolean(),
  mode: z.enum(['FAKE', 'SANDBOX', 'LIVE']),
  otherSender: z.boolean(),
  mailbox: z
    .object({
      accountId: z.string(),
      version: z.number(),
      service: z.enum(MAILBOX_SERVICES),
      address: z.string(),
      host: z.string(),
      port: z.number(),
      mode: z.enum(['LIVE', 'SANDBOX', 'FAKE']),
      connectedAt: z.string(),
      testedAt: z.string().nullable(),
      lastSentAt: z.string().nullable(),
      problem: z.object({ code: z.enum(MAILBOX_PROBLEMS), since: z.string() }).nullable(),
      /** Mails that came back: can the app look for them here, does it, when was the last look, how many in 30 days. */
      returned: z.object({ possible: z.boolean(), on: z.boolean(), problem: z.enum(MAILBOX_PROBLEMS).nullable(), lookedAt: z.string().nullable(), found: z.number() }),
    })
    .nullable(),
  queue: z
    .object({
      used: z.number(),
      dailyLimit: z.number(), dailyMost: z.number(),
      papers: z.number(),
      keptFrom: z.number(),
      waiting: z.object({ count: z.number(), for: z.enum(EMAIL_WAIT_REASONS), oldestAt: z.string(), nextAt: z.string().nullable() }).nullable(),
    })
    .nullable(),
})
export type MailboxState = z.infer<typeof mailboxSchema>

const triedSchema = z.object({ test: z.object({ to: z.string(), at: z.string() }).nullable(), problem: z.enum(MAILBOX_PROBLEMS).nullable(), gone: z.number(), state: mailboxSchema })
export type Tried = z.infer<typeof triedSchema>

export interface MailboxInput {
  readonly service: MailboxService
  readonly address: string
  readonly password: string
  readonly host?: string
  readonly port?: number
  /** The mailbox the window was opened for (null: none). */
  readonly was?: string | null
  /** "Look for mails that came back". */
  readonly returned?: boolean
}

export const readMailbox = (api: ApiClient): Promise<MailboxState> => api.get('/integrations/mailbox', { schema: mailboxSchema })
export const connectMailbox = (api: ApiClient, body: MailboxInput): Promise<Tried> => api.post('/integrations/mailbox/connect', { body, schema: triedSchema, idempotencyKey: newIdempotencyKey() })
export const testMailbox = (api: ApiClient): Promise<Tried> => api.post('/integrations/mailbox/test', { body: {}, schema: triedSchema })
export const disconnectMailbox = (api: ApiClient, version: number) => api.post('/integrations/mailbox/disconnect', { body: { version }, schema: z.object({ notSent: z.number(), state: mailboxSchema }), idempotencyKey: newIdempotencyKey() })
export const setDailyLimit = (api: ApiClient, body: { readonly version: number; readonly dailyLimit: number }): Promise<MailboxState> =>
  api.request('PUT', '/integrations/mailbox/limit', { body, schema: z.object({ state: mailboxSchema }), idempotencyKey: newIdempotencyKey() }).then((answer) => answer.state)

/** "Look for mails that came back": on asks for a fresh code, off is one press. */
export const setReturned = (api: ApiClient, body: { readonly version: number; readonly on: boolean }): Promise<MailboxState> =>
  api.request('PUT', '/integrations/mailbox/returned', { body, schema: z.object({ state: mailboxSchema }), idempotencyKey: newIdempotencyKey() }).then((answer) => answer.state)

// ---- what was made while no mail could go -----------------------------------------------------------------------------------------

const waitedSchema = z.object({
  people: z.array(z.object({ invitationId: z.string(), userId: z.string(), kind: z.enum(['OFFICE', 'PORTAL']), name: z.string(), email: z.string(), party: z.object({ id: z.string(), name: z.string() }).nullable(), since: z.string(), until: z.string(), blocked: z.boolean() })),
  ended: z.number(),
  papers: z.array(z.object({ kind: z.enum(['CONFIRMATION', 'QUOTE', 'PURCHASE_ORDER', 'INVOICE']), id: z.string(), version: z.number(), number: z.string(), party: z.string(), to: z.string().nullable(), since: z.string(), newLink: z.boolean(), blocked: z.boolean() })),
})
export type Waited = z.infer<typeof waitedSchema>
export type WaitedPerson = Waited['people'][number]
export type WaitedPaper = Waited['papers'][number]

export const readWaited = (api: ApiClient): Promise<Waited> => api.get('/integrations/mailbox/waited', { schema: waitedSchema })

const delivered = z.object({ delivery: z.string(), code: z.string().optional() })
/** Each waited thing is sent by its own command: a new link by mail, or the order's paper. True: the mail service took it. `onCode`: an office person's link asks a code too, said once, to be told by voice. */
export const sendPerson = (api: ApiClient, person: WaitedPerson, onCode: (code: string) => void = () => undefined): Promise<boolean> =>
  api
    .post(person.kind === 'OFFICE' ? `/auth/invitations/${encodeURIComponent(person.invitationId)}/again` : `/partners/${encodeURIComponent(person.party!.id)}/people/${encodeURIComponent(person.userId)}/invitation`, { body: {}, schema: delivered })
    .then((answer) => {
      if (answer.code) onCode(answer.code)
      return answer.delivery === 'sent'
    })
interface PaperDoor {
  readonly path: (id: string) => string
  readonly body: (paper: WaitedPaper) => Readonly<Record<string, unknown>>
  /** Did the mail go (or stand in the queue)? */
  readonly went: (answer: unknown) => boolean
}
const queued = () => true
const linkWent = (answer: unknown): boolean => z.object({ delivery: z.string().nullable() }).parse(answer).delivery === 'sent'
/** Each paper's own command: a confirmation and an invoice as they are, a quote and a purchase order with a new link. */
export const PAPER_DOORS: Readonly<Record<WaitedPaper['kind'], PaperDoor>> = {
  CONFIRMATION: { path: (id) => `/sales/orders/${id}/confirmation/send`, body: () => ({}), went: queued },
  QUOTE: { path: (id) => `/sales/quotes/${id}/send-link`, body: (paper) => ({ version: paper.version }), went: linkWent },
  PURCHASE_ORDER: { path: (id) => `/purchasing/orders/${id}/send-link`, body: (paper) => ({ version: paper.version }), went: linkWent },
  INVOICE: { path: (id) => `/invoicing/invoices/${id}/mail`, body: () => ({}), went: queued },
}
export const sendPaper = (api: ApiClient, paper: WaitedPaper): Promise<boolean> => {
  const door = PAPER_DOORS[paper.kind]
  return api.post(door.path(encodeURIComponent(paper.id)), { body: door.body(paper), schema: z.unknown(), idempotencyKey: newIdempotencyKey() }).then(door.went)
}

// ---- the mails that did not go ------------------------------------------------------------------------------------------------------

const notGoneMail = deliveryMailSchema.extend({ back: z.enum(RETURN_REASONS).nullable(), blocked: z.boolean(), code: z.enum(EMAIL_FAILURE_CODES).nullable(), waitingFor: z.enum(EMAIL_WAIT_REASONS).nullable(), again: z.enum(['SEND', 'NEW_LINK', 'UNBLOCK', 'BLOCK']).nullable(), mayStop: z.boolean(), subject: z.string().nullable(), moved: z.array(z.object({ from: z.string(), to: z.string() })), anew: z.boolean() })
export type NotGoneMail = z.infer<typeof notGoneMail>
const notGonePage = z.object({ mails: z.array(notGoneMail), nextBefore: z.string().nullable(), notGone: z.number(), blocked: z.number() })
export type NotGonePage = z.infer<typeof notGonePage>

export const readNotGone = (api: ApiClient, before: string | null = null): Promise<NotGonePage> => api.get('/email/delivery', { query: { notGone: 'true', before: before ?? undefined, limit: 30 }, schema: notGonePage })
export const sendAgain = (api: ApiClient, mailId: string, said: { readonly twice?: boolean; readonly newAddresses?: readonly string[] } = {}) => api.post(`/email/delivery/${encodeURIComponent(mailId)}/again`, { body: said, schema: z.object({ id: z.string(), from: z.string() }), idempotencyKey: newIdempotencyKey() })
/** "Do not send": a mail that waits never leaves. */
/** "Block this address" of a mail that came back: no mail goes there any more. */
export const blockAddress = (api: ApiClient, mailId: string) => api.post(`/email/delivery/${encodeURIComponent(mailId)}/block`, { body: {}, schema: z.object({ id: z.string(), blocked: z.number() }), idempotencyKey: newIdempotencyKey() })
export const stopMail = (api: ApiClient, mailId: string) => api.post(`/email/delivery/${encodeURIComponent(mailId)}/stop`, { body: {}, schema: z.object({ id: z.string() }), idempotencyKey: newIdempotencyKey() })

/** One harmless look at a connection: it answers or it does not (POST …/test; nothing is sent). */
export const checkAccount = (api: ApiClient, accountId: string): Promise<boolean> => api.post(`/integrations/accounts/${encodeURIComponent(accountId)}/test`, { body: {}, schema: z.object({ test: z.object({ outcome: z.string() }) }) }).then((answer) => answer.test.outcome === 'OK')
