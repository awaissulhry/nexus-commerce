import { z } from 'zod'
import { FILE_STATES } from '@nexus/factory-domain/payables/from-file/rules'
import type { ApiClient } from '../../../../lib/api/client'

/** Suppliers' e-invoices from their files (`/payables/invoice-files`): looked at, taken with one press, brought back with one. */

const rowSchema = z.object({
  key: z.string(),
  name: z.string(),
  zip: z.string().nullable(),
  state: z.enum(FILE_STATES),
  why: z.string().nullable(),
  who: z.string().nullable(),
  sender: z.object({ name: z.string().nullable(), taxNumber: z.string().nullable() }).nullable(),
  known: z.object({ id: z.string(), name: z.string() }).nullable(),
  invoices: z.array(
    z.object({
      id: z.string().nullable(),
      number: z.string(),
      day: z.string(),
      kind: z.enum(['INVOICE', 'CREDIT_NOTE']),
      /** Absent for who does not see what things cost. */
      amount: z.number().int().nullable().optional(),
      currency: z.string(),
      dueDate: z.string().nullable(),
    }),
  ),
})
export type FileRow = z.infer<typeof rowSchema>
const answerSchema = z.object({ rows: z.array(rowSchema), addsSuppliers: z.boolean(), who: z.array(z.string()) })
export type FilesAnswer = z.infer<typeof answerSchema>

/** A file as it is sent: its name and its bytes in Base64. */
export interface FileSent {
  readonly name: string
  readonly content: string
}

export const lookAtFiles = (api: ApiClient, companyId: string, files: readonly FileSent[]): Promise<FilesAnswer> => api.post('/payables/invoice-files/look', { body: { companyId, files }, schema: answerSchema })

export interface TakeAsk {
  readonly receivedOn: string
  readonly without: readonly string[]
  readonly lockReason: string
}
export const takeFiles = (api: ApiClient, companyId: string, files: readonly FileSent[], ask: TakeAsk, key: string): Promise<FilesAnswer> =>
  api.post('/payables/invoice-files', {
    body: { companyId, files, receivedOn: ask.receivedOn, ...(ask.without.length > 0 ? { without: ask.without } : {}), ...(ask.lockReason ? { periodLockOverride: { reason: ask.lockReason } } : {}) },
    schema: answerSchema,
    idempotencyKey: key,
  })

/** `stay`: the numbers of those somebody went on with meanwhile. */
export const takeBackFiles = (api: ApiClient, invoiceIds: readonly string[], reason: string, key: string): Promise<{ back: number; stay: string[] }> =>
  api.post('/payables/invoice-files/back', { body: { invoiceIds, reason }, schema: z.object({ back: z.number().int(), stay: z.array(z.string()) }), idempotencyKey: key })
