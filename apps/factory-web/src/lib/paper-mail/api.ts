import { z } from 'zod'
import { EMAIL_FAILURE_CODES, EMAIL_WAIT_REASONS } from '@nexus/factory-domain/email/mailbox'
import { RETURN_REASONS } from '@nexus/factory-domain/email/returned'
import type { ApiClient } from '../api/client'

/** What became of the mail that carried a record's paper (apps/factory-api platform/email-out/mailbox/paper-mail.ts); null: no mail did. */
export const paperMailSchema = z.object({
  id: z.string(),
  /** CAME_BACK: a wrong address, a full mailbox, or refused. */
  back: z.enum(RETURN_REASONS).nullable(),
  blocked: z.boolean(),
  state: z.enum(['GOES', 'WAITS', 'WENT', 'NOT_GONE', 'NOT_SURE', 'CAME_BACK', 'STOPPED']),
  code: z.enum(EMAIL_FAILURE_CODES).nullable(),
  waitingFor: z.enum(EMAIL_WAIT_REASONS).nullable(),
  at: z.string(),
})
export type PaperMail = z.infer<typeof paperMailSchema>

export const readPaperMail = (api: ApiClient, record: { readonly type: string; readonly id: string }): Promise<PaperMail | null> =>
  api.get(`/email/paper-mail/${encodeURIComponent(record.type)}/${encodeURIComponent(record.id)}`, { schema: z.object({ mail: paperMailSchema.nullable() }) }).then((answer) => answer.mail)
