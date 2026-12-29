import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import {
  DISPLAY_NAME_POLICIES,
  IDENTITY_KINDS,
  IDENTITY_STATUSES,
  LOCALES,
  MAX_ADDRESS_LENGTH,
  MAX_RECIPIENTS,
  MAX_SUBJECT_LENGTH,
  OUTBOUND_STATUSES,
  VERIFICATION_STATUSES,
} from '@nexus/factory-domain/email/rules'
import { MAX_ATTACHMENTS, MAX_BODY_LENGTH, RECORD_TYPE } from '@nexus/factory-domain/threads/rules'
import { threadView } from '../threads/contract'
import { aboutInput } from '../threads/contract' // B-SA-061

/**
 * Email out's contracts (plan A1 §3.7; features PLT-139, PLT-230, COL-024). A record mail is sent from the record's
 * thread (`/threads/<recordType>/<recordId>/emails`); its text is the thread's OUTBOUND message. No answer ever holds
 * the thread's reply address, SES's message id or a sign-in link.
 */

const recordParams = input({ recordType: z.string().regex(RECORD_TYPE), recordId: id() })
const address = z.string().max(MAX_ADDRESS_LENGTH)
const addresses = z.array(address).max(MAX_RECIPIENTS)

export const emailView = output({
  id: id(),
  companyId: id(),
  identityId: id(),
  threadId: id().nullable(),
  /** The thread message that holds its text. */
  messageId: id().nullable(),
  templateKey: z.string(),
  locale: z.string(),
  from: output({ name: z.string(), address: z.string() }),
  to: z.array(z.string()),
  cc: z.array(z.string()),
  bcc: z.array(z.string()),
  subject: z.string(),
  status: z.enum(OUTBOUND_STATUSES),
  attempts: z.number().int(),
  /** The last failure, or what a bounce or complaint said. */
  lastError: z.string().nullable(),
  queuedAt: instant(),
  sentAt: instant().nullable(),
  deliveredAt: instant().nullable(),
  bouncedAt: instant().nullable(),
  complainedAt: instant().nullable(),
  failedAt: instant().nullable(),
  // ---- B-TH-048 (undo send): a mail from the thread's composer waits 10 s (sendAfter); until undoUntil its sender may take it
  // back ("Sending… · Undo"); null when it can no longer be (it left, failed, or had no window). A mail taken back is
  // WITHDRAWN, with when and by whom.
  sendAfter: instant().nullable(),
  undoUntil: instant().nullable(),
  /** The person who sent it (the Undo is theirs); null for a mail of the system. */
  sentById: id().nullable(),
  withdrawnAt: instant().nullable(),
  withdrawnById: id().nullable(),
  // ---- end B-TH-048
})
export type EmailView = z.infer<typeof emailView>

export const sendEmailContract = defineContract({
  params: recordParams,
  body: input({
    to: addresses.min(1),
    cc: addresses.optional(),
    bcc: addresses.optional(),
    /** Left out: "Re: " and the subject of the thread's latest mail. */
    subject: z.string().max(MAX_SUBJECT_LENGTH).optional(),
    body: z.string().max(MAX_BODY_LENGTH),
    /** Files of this record (its party's, or the office's own that the writer may show it), together at most 10 MB; the mail carries their bytes. */
    attachments: z.array(id()).max(MAX_ATTACHMENTS).optional(),
    /** A sending identity of the record's company; default its CONVERSATION default. */
    identityId: id().optional(),
    /** The language of the mail's fixed text; default the company's. */
    locale: z.enum(LOCALES).optional(),
    /** B-TH-004: "Send outside this customer" ticked: To and Cc may hold another party's address (recorded). */
    sendOutside: z.boolean().optional(),
    // ---- B-TH-050 (thread-G20): "Reply" on a shared message names the message it answers; "Correct" on a mail we sent sends the
    // correction by mail, linked to it (one of the two at most; a message of this conversation shared with the party).
    replyToMessageId: id().optional(),
    correctsMessageId: id().optional(),
    // ---- end B-TH-050
    /** B-SA-061: the part of its order the mail is about (a sales order's mail only; never a work order: office only). */
    about: aboutInput.optional(),
    /** "It is right for this customer": a file the factory has already, said once before the press. */
    sameFileOk: z.boolean().optional(),
  }),
  response: { 201: output({ thread: threadView, messageId: id(), email: emailView }) },
})

// ---- B-TH-048: take a mail back in its 10 seconds (its sender); the answer gives its text back to the composer.
export const takeBackEmailContract = defineContract({
  params: input({ recordType: z.string().regex(RECORD_TYPE), recordId: id(), emailId: id() }),
  response: {
    200: output({
      email: emailView,
      text: output({
        to: z.array(z.string()),
        cc: z.array(z.string()),
        bcc: z.array(z.string()),
        subject: z.string(),
        body: z.string(),
        attachments: z.array(id()),
        // th3-web-c follow-up (B-TH-236): what it answered or corrected (B-TH-050), so the composer reopens with its "Replying to …".
        replyToMessageId: id().nullable(),
        correctsMessageId: id().nullable(),
      }),
    }),
  },
})
// ---- end B-TH-048

export const listEmailsContract = defineContract({
  params: recordParams,
  querystring: input({ cursor: z.string().max(80).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }),
  response: {
    200: output({
      emails: z.array(emailView),
      nextCursor: z.string().nullable(),
      /** What a first mail is about, as the customer calls the record; '': it has no words for it yet; null: the page's own title may stand (about.ts). */
      about: z.string().nullable(),
      /** A customer that all companies share (else empty; in-whose-name.ts): in whose name an answer to each message goes on… */
      goesOn: z.array(output({ messageId: id(), companyId: id() })),
      /** …and the companies a mail can go from, this page's first; may the reader write for it, and if not, up to three people who may. */
      companies: z.array(output({ id: id(), name: z.string(), from: z.string().nullable(), mayWrite: z.boolean(), who: z.array(z.string()) })),
    }),
  },
})

export const identityView = output({
  id: id(),
  companyId: id(),
  kind: z.enum(IDENTITY_KINDS),
  domain: z.string(),
  fromAddress: z.string(),
  displayName: z.string(),
  displayNamePolicy: z.enum(DISPLAY_NAME_POLICIES),
  replyDomain: z.string(),
  accountId: id(),
  sesIdentityArn: z.string().nullable(),
  verificationStatus: z.enum(VERIFICATION_STATUSES),
  dkimStatus: z.enum(VERIFICATION_STATUSES),
  /** The DNS records Easy DKIM needs (PLT-230). */
  dkimRecords: z.array(output({ type: z.literal('CNAME'), name: z.string(), value: z.string() })),
  /** Ready to send: active, domain and DKIM verified. */
  ready: z.boolean(),
  /** The factory's own mailbox (Connections): no domain, no records; its answers come to the mailbox itself. */
  ownMailbox: z.boolean(),
  lastCheckedAt: instant().nullable(),
  isDefault: z.boolean(),
  status: z.enum(IDENTITY_STATUSES),
  version: z.number().int(),
  createdAt: instant(),
})
export type IdentityView = z.infer<typeof identityView>

export const listIdentitiesContract = defineContract({
  querystring: input({ companyId: id().optional() }),
  response: { 200: output({ identities: z.array(identityView) }) },
})

export const createIdentityContract = defineContract({
  body: input({
    companyId: id(),
    kind: z.enum(IDENTITY_KINDS),
    /** The sending domain (`acme.example.com`, `mail.acme.example.com`). */
    domain: z.string().min(3).max(253),
    /** The From address's local part; default `noreply`. */
    localPart: z.string().min(1).max(64).optional(),
    /** The company's name as mail shows it; default its trade name, else its legal name. */
    displayName: z.string().trim().min(1).max(120).optional(),
    displayNamePolicy: z.enum(DISPLAY_NAME_POLICIES).optional(),
    /** Where the records' reply addresses live; default `reply.<domain>`. */
    replyDomain: z.string().min(3).max(253).optional(),
    /** The SES account (IntegrationAccount, provider SES) that sends. */
    accountId: id(),
    /** Make it the company's default of its kind (the first one is anyway). */
    isDefault: z.boolean().optional(),
  }),
  response: { 201: output({ identity: identityView, sesChecked: z.boolean() }) },
})

export const identityParams = input({ identityId: id() })

export const checkIdentityContract = defineContract({
  params: identityParams,
  response: { 200: output({ identity: identityView }) },
})

export const updateIdentityContract = defineContract({
  params: identityParams,
  body: input({
    /** The identity's version as read (edit-conflict guard). */
    version: z.number().int().min(1),
    displayName: z.string().trim().min(1).max(120).optional(),
    displayNamePolicy: z.enum(DISPLAY_NAME_POLICIES).optional(),
    isDefault: z.boolean().optional(),
    status: z.enum(IDENTITY_STATUSES).optional(),
  }),
  response: { 200: output({ identity: identityView }) },
})
