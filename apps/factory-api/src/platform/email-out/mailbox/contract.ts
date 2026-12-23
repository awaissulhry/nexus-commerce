import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { EMAIL_FAILURE_CODES, EMAIL_WAIT_REASONS, MAILBOX_PROBLEMS, MAILBOX_SERVICES, MAX_DAILY_LIMIT, MAX_MAILBOX_PASSWORD, MIN_DAILY_LIMIT } from '@nexus/factory-domain/email/mailbox'
import { RETURN_REASONS } from '@nexus/factory-domain/email/returned'
import { MAX_ADDRESS_LENGTH } from '@nexus/factory-domain/email/rules'
import { INTEGRATION_MODES } from '@nexus/factory-domain/ports/provider'

/**
 * The factory's own mailbox on the page Connections. No answer ever holds the key: whether one is kept is all that is said (a
 * connected mailbox has one).
 */

export const MAILBOX_STATUSES = ['NOT_CONNECTED', 'WORKS', 'RESTS', 'PAUSED', 'STOPPED', 'NO_ANSWER'] as const

export const mailboxView = output({
  status: z.enum(MAILBOX_STATUSES),
  /** May this person connect, pause, test and disconnect it (integrations.manage over every company)? */
  canManage: z.boolean(),
  /** What a mailbox does on this server: LIVE mails leave; SANDBOX (a test server) only to the mailbox itself; FAKE (the practice factory) none. */
  mode: z.enum(['FAKE', 'SANDBOX', 'LIVE']),
  /** Mail of some company goes another way (a verified domain): "no mailbox" does not mean "no mail" then. */
  otherSender: z.boolean(),
  mailbox: output({
    accountId: id(),
    version: z.number().int(),
    service: z.enum(MAILBOX_SERVICES),
    address: z.string(),
    host: z.string(),
    port: z.number().int(),
    mode: z.enum(INTEGRATION_MODES),
    connectedAt: instant(),
    testedAt: instant().nullable(),
    lastSentAt: instant().nullable(),
    /** STOPPED: what the mail service said, and since when. NO_ANSWER: what stands between us and it. */
    problem: output({ code: z.enum(MAILBOX_PROBLEMS), since: instant() }).nullable(),
    /** Mails that came back: can this mailbox be looked into for them, does somebody want it, when was the last look, how many in 30 days. */
    returned: output({ possible: z.boolean(), on: z.boolean(), problem: z.enum(MAILBOX_PROBLEMS).nullable(), lookedAt: instant().nullable(), found: z.number().int() }),
  }).nullable(),
  queue: output({
    /** The people mails went to in the last 24 hours, and the most in 24 hours. */
    used: z.number().int(),
    /** Of these all but the codes people without a login asked for (they have a number of their own): what stands against `keptFrom`. */
    papers: z.number().int(),
    dailyLimit: z.number().int(),
    /** The most a person may set: what the mail service itself lets go. */
    dailyMost: z.number().int(),
    /** From here on normal mails wait: the rest is for invitations and sign-in links. */
    keptFrom: z.number().int(),
    waiting: output({ count: z.number().int(), for: z.enum(EMAIL_WAIT_REASONS), oldestAt: instant(), nextAt: instant().nullable() }).nullable(),
  }).nullable(),
})
export type MailboxView = z.infer<typeof mailboxView>

export const readMailboxContract = defineContract({ response: { 200: mailboxView } })

const tried = output({
  /** The test mail went: to whom and when. */
  test: output({ to: z.string(), at: instant() }).nullable(),
  /** It did not go, and nothing was kept: what the mail service said. */
  problem: z.enum(MAILBOX_PROBLEMS).nullable(),
  /** Mails that waited for the mailbox and go now. */
  gone: z.number().int(),
  state: mailboxView,
})

export const connectMailboxContract = defineContract({
  body: input({
    service: z.enum(MAILBOX_SERVICES),
    address: z.string().min(3).max(MAX_ADDRESS_LENGTH + 2),
    /** The app password. Kept sealed once the test mail went; never read back. */
    password: z.string().min(1).max(MAX_MAILBOX_PASSWORD + 8),
    /** OTHER only: the mail server's public name, and 465 (default) or 587. */
    host: z.string().max(253).optional(),
    port: z.number().int().optional(),
    /** The address of the mailbox the window was opened for (null: none). Another one is connected meanwhile: refused as changed. */
    was: z.string().max(MAX_ADDRESS_LENGTH + 2).nullable().optional(),
    /** "Look for mails that came back": the person's word. Absent: the same mailbox keeps what was chosen before, another one is not looked into. */
    returned: z.boolean().optional(),
  }),
  response: { 200: tried },
})

export const testMailboxContract = defineContract({ response: { 200: tried } })

export const disconnectMailboxContract = defineContract({
  body: input({ version: z.number().int().min(1) }),
  /** `notSent`: mails that still waited for the mailbox; they stand under the mails that did not go. */
  response: { 200: output({ notSent: z.number().int(), state: mailboxView }) },
})

export const mailboxLimitContract = defineContract({
  body: input({ version: z.number().int().min(1), dailyLimit: z.number().int().min(MIN_DAILY_LIMIT).max(MAX_DAILY_LIMIT) }),
  response: { 200: output({ state: mailboxView }) },
})

/** "Look for mails that came back": on asks for a fresh code. */
export const mailboxReturnedContract = defineContract({
  body: input({ version: z.number().int().min(1), on: z.boolean() }),
  response: { 200: output({ state: mailboxView }) },
})

/** INVOICE has its place on the page; it is listed as soon as a source of it stands in waited.ts PAPER_SOURCES. */
export const WAITED_PAPERS = ['CONFIRMATION', 'QUOTE', 'PURCHASE_ORDER', 'INVOICE'] as const

export const waitedView = output({
  /** Open invitations nobody got by mail. Sending one makes a new link: one given by hand stops. */
  people: z.array(
    output({
      invitationId: id(),
      userId: id(),
      kind: z.enum(['OFFICE', 'PORTAL']),
      name: z.string(),
      email: z.string(),
      /** PORTAL: the customer, supplier or workshop the person belongs to. */
      party: output({ id: id(), name: z.string() }).nullable(),
      since: instant(),
      until: instant(),
      /** No mail goes to this address (under Blocked addresses): it is not sent from here. */
      blocked: z.boolean(),
    }),
  ),
  /** Invitations never mailed whose link ended meanwhile: not sent from here. */
  ended: z.number().int(),
  /**
   * Papers made and never mailed: confirmations of open orders, quotes and purchase orders marked sent while the other side has got no
   * mail (they may have been given by hand). `to`: whom it goes to; null: nobody with an address. `newLink`: sending makes a new link, one
   * given by hand stops. `version`: the record's, for its own send command.
   */
  papers: z.array(output({ kind: z.enum(WAITED_PAPERS), id: id(), version: z.number().int(), number: z.string(), party: z.string(), to: z.string().nullable(), since: instant(), newLink: z.boolean(), blocked: z.boolean() })),
})
export type WaitedView = z.infer<typeof waitedView>
export const waitedContract = defineContract({ response: { 200: waitedView } })

/** What became of the mail that carried a record's paper; null: no mail carried it. */
export const paperMailView = output({
  id: id(),
  /** CAME_BACK: why, and whether no mail goes to that address any more. */
  back: z.enum(RETURN_REASONS).nullable(),
  blocked: z.boolean(),
  state: z.enum(['GOES', 'WAITS', 'WENT', 'NOT_GONE', 'NOT_SURE', 'CAME_BACK', 'STOPPED']),
  code: z.enum(EMAIL_FAILURE_CODES).nullable(),
  waitingFor: z.enum(EMAIL_WAIT_REASONS).nullable(),
  /** When it came to this state. */
  at: instant(),
})
export type PaperMail = z.infer<typeof paperMailView>
export const paperMailContract = defineContract({ params: input({ recordType: z.string().regex(/^[A-Z][A-Za-z]{1,63}$/), recordId: id() }), response: { 200: output({ mail: paperMailView.nullable() }) } })
