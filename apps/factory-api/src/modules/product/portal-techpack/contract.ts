import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'

/**
 * owr-s4-7s step 5: the customer's tech packs of its own design. No person, no factory code, no other reader's PDF, never a price
 * (a tech pack has none).
 */
export const catalogueTechPacksContract = defineContract({
  params: input({ styleId: id() }),
  response: {
    200: output({
      packs: z.array(
        output({
          id: id(),
          /** The design's version label "N.x". */
          label: z.string(),
          language: z.string(),
          /** How many parts it has; null: not known. */
          parts: z.number().int().nullable(),
          createdAt: instant(),
          /** A newer Customer PDF in the same language exists: work from the newest one. */
          superseded: z.boolean(),
        }),
      ),
    }),
  },
})

/** The download of one of them (today's brand-copy open, logged, a 60 s address); no factory code in the answer. */
export const catalogueTechPackDownloadContract = defineContract({
  params: input({ styleId: id(), documentId: id() }),
  body: input({ mode: z.enum(['download', 'preview']).default('preview') }),
  response: {
    200: output({
      techPack: output({ id: id(), revision: z.number().int(), version: z.number().int(), language: z.string(), printed: z.string() }),
      download: output({ mode: z.enum(['inline', 'download']), method: z.literal('GET'), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: instant() }),
    }),
  },
})
