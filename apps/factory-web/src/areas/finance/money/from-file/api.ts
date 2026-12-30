import { z } from 'zod'
import { OURS_BY } from '@nexus/factory-domain/payables/from-file/ours'
import { FILE_STATES } from '@nexus/factory-domain/payables/from-file/rules'
import type { ApiClient } from '../../../../lib/api/client'

/** Suppliers' e-invoices from their files (`/payables/invoice-files`): looked at, taken with one press, brought back with one. */

/** A supplier of ours without a tax number who may be the sender, and why we think so: the page asks. */
export const maybeSchema = z.object({ id: z.string(), code: z.string(), name: z.string(), by: z.enum(OURS_BY), order: z.string().nullable(), sure: z.boolean().default(false), may: z.boolean() }).nullable().optional()

const givenSchema = z.object({ partyId: z.string(), taxIdentityId: z.string(), version: z.number().int() })
export type Given = z.infer<typeof givenSchema>

const rowSchema = z.object({
  key: z.string(),
  name: z.string(),
  zip: z.string().nullable(),
  state: z.enum(FILE_STATES),
  why: z.string().nullable(),
  who: z.string().nullable(),
  sender: z.object({ name: z.string().nullable(), taxNumber: z.string().nullable() }).nullable(),
  known: z.object({ id: z.string(), name: z.string() }).nullable(),
  maybe: maybeSchema,
  /** What a yes wrote on the supplier of ours: sent back to undo it. */
  given: givenSchema.nullable().optional(),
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
  /** "Is it ours?", by the file it was asked on: who it is, or null: somebody else. */
  readonly ours: readonly { readonly key: string; readonly partyId: string | null }[]
}
export const takeFiles = (api: ApiClient, companyId: string, files: readonly FileSent[], ask: TakeAsk, key: string): Promise<FilesAnswer> =>
  api.post('/payables/invoice-files', {
    body: { companyId, files, receivedOn: ask.receivedOn, ...(ask.without.length > 0 ? { without: ask.without } : {}), ...(ask.ours.length > 0 ? { ours: ask.ours } : {}), ...(ask.lockReason ? { periodLockOverride: { reason: ask.lockReason } } : {}) },
    schema: answerSchema,
    idempotencyKey: key,
  })

/** `stay`: the numbers of those somebody went on with meanwhile; `numbersStay`: who keeps the tax number that came with them. */
export const takeBackFiles = (api: ApiClient, companyId: string, invoiceIds: readonly string[], given: readonly Given[], reason: string, key: string): Promise<{ back: number; stay: string[]; numbersStay: string[] }> =>
  api.post('/payables/invoice-files/back', { body: { companyId, invoiceIds, reason, ...(given.length > 0 ? { given } : {}) }, schema: z.object({ back: z.number().int(), stay: z.array(z.string()), numbersStay: z.array(z.string()).default([]) }), idempotencyKey: key })
