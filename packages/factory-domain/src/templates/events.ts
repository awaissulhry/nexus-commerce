import { z } from 'zod'
import { defineEvent } from '../events/define'
import { MAIL_EVENTS } from './mail'

/**
 * Templates' events (B-W2b-422; PLT-231, PLT-232, COL-016). apps/factory-api's platform/templates emits them in the command
 * that changes a template; none carries a template's words:
 *   document_look.changed       how a company's papers look: a version was written, changed, put into use, stopped, taken back or
 *                               thrown away: Documents & numbering › How papers look and an open designer read again.
 *   email_template.changed      a version of an e-mail template was written, changed, published, retired or a draft deleted (a company's own or every company's: companyId null).
 *   saved_reply.changed         a saved reply was written, changed or deleted (shared: the office's; else a person's own).
 */

export const TEMPLATE_CHANGES = ['CREATED', 'EDITED', 'PUBLISHED', 'RETIRED', 'DELETED'] as const
export type TemplateChange = (typeof TEMPLATE_CHANGES)[number]

export const LOOK_CHANGES = ['CREATED', 'EDITED', 'USED', 'STOPPED', 'RESUMED', 'TAKEN_BACK', 'DELETED'] as const
export type LookChange = (typeof LOOK_CHANGES)[number]

export const REPLY_CHANGES = ['CREATED', 'EDITED', 'DELETED'] as const
export type ReplyChange = (typeof REPLY_CHANGES)[number]

export const events = [
  defineEvent({
    type: 'document_look.changed',
    context: 'templates',
    description: "How a company's papers look: a version was written, changed, put into use, stopped, taken back or thrown away.",
    payload: z.strictObject({
      lookId: z.uuid(),
      companyId: z.uuid(),
      /** The customer it is for (only people who reach that customer get the message); absent: everybody. */
      partyId: z.uuid().optional(),
      revision: z.number().int().min(1),
      change: z.enum(LOOK_CHANGES),
    }),
    live: { permission: 'documents.view', fields: ['lookId', 'companyId', 'revision', 'change'] },
  }),
  defineEvent({
    type: 'email_template.changed',
    context: 'templates',
    description: 'A version of an e-mail template (a company’s own or every company’s) was written, changed, published or retired, or a draft deleted.',
    payload: z.strictObject({
      templateId: z.uuid(),
      companyId: z.uuid().nullable(),
      event: z.enum(MAIL_EVENTS),
      language: z.string().length(2),
      revision: z.number().int().min(1),
      change: z.enum(TEMPLATE_CHANGES),
    }),
    live: { permission: 'documents.view', fields: ['templateId', 'companyId', 'event', 'language', 'revision', 'change'] },
  }),
  defineEvent({
    type: 'saved_reply.changed',
    context: 'templates',
    description: 'A saved reply was written, changed or deleted.',
    payload: z.strictObject({ replyId: z.uuid(), shared: z.boolean(), change: z.enum(REPLY_CHANGES) }),
    live: { permission: 'email.send', fields: ['replyId', 'shared', 'change'] },
  }),
  defineEvent({
    type: 'document_look.account_named',
    context: 'templates',
    description: "A look that names a bank account which is none of the company's own dresses its papers from now on. Every Owner is told at once (platform/notifications/rules/bank-account).",
    // The last four of each account; who did it. For the Owners' notice only.
    payload: z.strictObject({ lookId: z.uuid(), companyId: z.uuid(), revision: z.number().int().min(1), ends: z.array(z.string().max(4)).min(1), byId: z.uuid().nullable() }),
  }),
] as const
