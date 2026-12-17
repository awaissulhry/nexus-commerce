import { z } from 'zod'

/**
 * N32 (owner round 2026-12-17, Session 3 PR 2; contract pr2-page-contract.md § 9.1) — the order as a message, as both doors' reads carry
 * it: who, when, the subject, the whole text, the lines in the customer's own words and its files; and who chose the order's picture (N9).
 * Every field has a safe default: an answer without them (or one this page cannot read) says less, never something false.
 */

const sideSchema = z.enum(['CUSTOMER', 'FACTORY'])
/** Who did it. The portal reads the factory as "The factory", never an office name (the server's rule). */
export const bySchema = z.object({ side: sideSchema, name: z.string() })
export type By = z.infer<typeof bySchema>

/** One file of the message (the request's own file, the draft read's shape). */
export const messageFileSchema = z.object({
  id: z.string(),
  lineId: z.string().nullable().default(null),
  /** null while the reader may not read it (a measurement sheet's name is personal data): never drawn here. */
  originalName: z.string().nullable(),
  kind: z.string().default('REFERENCE'),
  contentType: z.string(),
  sizeBytes: z.number(),
  version: z.number().default(1),
  createdAt: z.string(),
})
export type MessageFile = z.infer<typeof messageFileSchema>

export const orderMessageSchema = z.object({
  subject: z.string().nullable(),
  text: z.string().nullable(),
  /** The lines in the customer's own words ("As in the message"): their number and words. */
  lines: z.array(z.object({ seq: z.number(), words: z.string() })).default([]),
  /** null on a draft never sent. */
  sentAt: z.string().nullable().default(null),
  sentBy: bySchema.nullable().default(null),
  files: z.array(messageFileSchema).default([]),
})
export type OrderMessage = z.infer<typeof orderMessageSchema>

/** Spread into a read's schema: the message (null: no card) and who chose the order's picture, when. */
export const messageFields = {
  message: orderMessageSchema.nullable().optional().catch(undefined),
  pictureSetBy: bySchema.nullable().optional().catch(undefined),
  pictureSetAt: z.string().nullable().optional().catch(undefined),
}
