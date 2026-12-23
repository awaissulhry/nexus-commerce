import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { DELIVERY_STATES, UNBLOCK_REASON_MAX, UNBLOCK_REASON_MIN } from '@nexus/factory-domain/email-delivery/rules'
import { filterTerm } from '@nexus/factory-domain/views/filters/term' // N33
import { EMAIL_FAILURE_CODES, EMAIL_WAIT_REASONS } from '@nexus/factory-domain/email/mailbox'
import { RETURN_REASONS } from '@nexus/factory-domain/email/returned'
import { OUTBOUND_STATUSES, SUPPRESSION_REASONS } from '@nexus/factory-domain/email/rules'

/**
 * The mail delivery log and the blocked addresses (B-W2a-41; PLT-149; design admin.connections "Delivery log and
 * blocked addresses"). Office only. Never a body, a subject, SES's message id, a reply address or a link: what a mail
 * is about is its record (a link to it), what it carried is said in words ("a document link"). Addresses are masked
 * (`a•••@cliente.example`) unless the reader holds email.manage over the mail's company (`fullAddresses`).
 */

const recordRef = output({
  type: z.string(),
  id: id(),
  /** The record's number or code as a chip shows it; null when the reader may not see it (or it is a person). */
  label: z.string().nullable(),
})

export const deliveryView = output({
  id: id(),
  companyId: id(),
  /** RECORD: mail on a record's thread; SIGN_IN: an invitation or a password reset; DIGEST: the notification digest. */
  kind: z.enum(['RECORD', 'SIGN_IN', 'DIGEST']),
  templateKey: z.string(),
  record: recordRef.nullable(),
  /** The recipients (to, cc; never bcc), masked unless `fullAddresses`. */
  to: z.array(z.string()),
  recipients: z.number().int(),
  fullAddresses: z.boolean(),
  state: z.enum(DELIVERY_STATES),
  status: z.enum(OUTBOUND_STATUSES),
  /** When it reached its state. */
  at: instant(),
  queuedAt: instant(),
  attempts: z.number().int(),
  /** The last failure, or what the bounce or complaint said (never an address). */
  problem: z.string().nullable(),
  /** Why it did not go, as a code a page has words for (null: it went, or only `problem` says it). */
  code: z.enum(EMAIL_FAILURE_CODES).nullable(),
  /** It came back: a wrong address, a full mailbox, or their mail server refused it; null: it did not come back. */
  back: z.enum(RETURN_REASONS).nullable(),
  /** No mail goes to one of its addresses now. */
  blocked: z.boolean(),
  /** In the queue, and why it must wait there (the factory's own mailbox); null: it does not wait. */
  waitingFor: z.enum(EMAIL_WAIT_REASONS).nullable(),
  /** What a person can do about a mail that did not go: SEND it again as it was (this reader may), a NEW_LINK for the person, or first UNBLOCK an address; BLOCK: another mail server called its address wrong, and this reader may block it. */
  again: z.enum(['SEND', 'NEW_LINK', 'UNBLOCK', 'BLOCK']).nullable(),
  /** It waits for the mailbox and this reader may say "Do not send". */
  mayStop: z.boolean(),
  /** Only of a mail this reader can stop or send again, and whose conversation they read: two mails to one person are told apart. Else null. */
  subject: z.string().nullable(),
  /** The same was sent anew by somebody (the same paper, or the same words): nothing to send again. */
  anew: z.boolean(),
  /** Of a mail this reader can send again: whose address is another one now. "Send again" asks for the new one, and never uses the old one. */
  moved: z.array(output({ from: z.string(), to: z.string() })),
  /** The mail carried a one-off link (a document link, the deposit page, a quote to accept): its purpose. */
  link: z.string().nullable(),
  /** Notifications the digest carried (DIGEST only). */
  notifications: z.number().int().nullable(),
})
export type DeliveryView = z.infer<typeof deliveryView>

const stateCounts = output(Object.fromEntries(DELIVERY_STATES.map((state) => [state, z.number().int()])) as Record<(typeof DELIVERY_STATES)[number], z.ZodNumber>)

export const listDeliveryContract = defineContract({
  querystring: input({
    /** N33: the filter bar's term; the tiles count under it (but their own state). */
    f: filterTerm(),
    state: z.enum(DELIVERY_STATES).optional(),
    /** Mail about one record. */
    recordType: z.string().regex(/^[A-Z][A-Za-z]{1,63}$/).optional(),
    recordId: id().optional(),
    /** Only mail of invoices (the record type Invoice) or mail that carried a one-off link. */
    about: z.enum(['INVOICES', 'LINKS']).optional(),
    /** Only what did not reach anybody: failed, came back, or waits for the mailbox. */
    notGone: z.enum(['true']).optional(),
    companyId: id().optional(),
    /** Reached its state on or after / before (ISO instants). */
    from: instant().optional(),
    to: instant().optional(),
    /** Older than this mail (paging, newest first). */
    before: id().optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  }),
  response: {
    200: output({
      mails: z.array(deliveryView),
      nextBefore: id().nullable(),
      /** Per state, the last 30 days, in the reader's companies. */
      counts: stateCounts,
      /** Of the last 30 days: mails that did not reach anybody (failed, came back, or wait for the mailbox). */
      notGone: z.number().int(),
      /** Addresses blocked now (tenant-wide). */
      blocked: z.number().int(),
    }),
  },
})

export const blockedView = output({
  id: id(),
  /** Masked unless `fullAddress`. */
  address: z.string(),
  fullAddress: z.boolean(),
  reason: z.enum(SUPPRESSION_REASONS),
  /** What the provider said (`Permanent/General`, `abuse`) or why a person stopped it. */
  detail: z.string().nullable(),
  /** When it was blocked. */
  at: instant(),
  /** The mail whose bounce or complaint blocked it, when the reader may see that mail. */
  mail: output({ id: id(), companyId: id(), record: recordRef.nullable() }).nullable(),
  /** Unblocked: when, by whom (a user id) and why; null while blocked. */
  unblocked: output({ at: instant(), byId: id().nullable(), reason: z.string().nullable() }).nullable(),
  version: z.number().int(),
})
export type BlockedView = z.infer<typeof blockedView>

export const listBlockedContract = defineContract({
  querystring: input({
    /** BLOCKED (default): mail is refused to these now; UNBLOCKED: lifted by a person, kept as a record. */
    state: z.enum(['BLOCKED', 'UNBLOCKED']).optional(),
    reason: z.enum(SUPPRESSION_REASONS).optional(),
    f: filterTerm(), // N33
    before: id().optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  }),
  response: { 200: output({ addresses: z.array(blockedView), nextBefore: id().nullable(), canUnblock: z.boolean() }) },
})

export const unblockContract = defineContract({
  params: input({ suppressionId: id() }),
  body: input({ version: z.number().int().min(1), reason: z.string().trim().min(UNBLOCK_REASON_MIN).max(UNBLOCK_REASON_MAX) }),
  response: { 200: output({ address: blockedView }) },
})

export const sendAgainContract = defineContract({
  params: input({ mailId: id() }),
  /** `twice`: the person read that this mail may have arrived already (its failure code NOT_SURE). */
  /** `newAddresses`: the person saw that somebody has another address now (`moved`), and sends it there: exactly to these. */
  body: input({ twice: z.boolean().optional(), newAddresses: z.array(z.string().max(320)).min(1).max(50).optional() }),
  response: { 200: output({ id: id(), from: z.string() }) },
})

/** "Block this address": how many were blocked now. */
export const blockWrongAddressContract = defineContract({ params: input({ mailId: id() }), response: { 200: output({ id: id(), blocked: z.number().int() }) } })
export const stopWaitingContract = defineContract({ params: input({ mailId: id() }), response: { 200: output({ id: id() }) } })
