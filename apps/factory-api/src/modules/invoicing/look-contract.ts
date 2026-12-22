import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { paperBasics } from '@nexus/factory-domain/documents/look/contracts'
import { paperDesign, READY_LOOKS } from '@nexus/factory-domain/documents/look/design'
import { DOCUMENT_LANGUAGES } from '@nexus/factory-domain/documents/model'
import { money } from '@nexus/factory-domain/money/marked'

/**
 * The contracts of an invoice's paper and its look (look.ts). What the paper says holds the invoice's amounts: the whole of it is
 * the price grain, so a person without it gets the rest and no paper (the designer then draws a made-up one).
 */

const params = input({ invoiceId: id() })
const version = z.number().int().min(1).optional()
const paper = z.enum(['INVOICE', 'CREDIT_NOTE'])
const party = output({ id: id(), name: z.string() })
const language = z.enum(DOCUMENT_LANGUAGES)
const words = z.record(z.string().max(20), z.record(z.string().max(320), z.string().max(400)))

export const papersContract = defineContract({
  querystring: input({ companyId: id(), paper, partyId: id().optional(), q: z.string().max(100).optional() }),
  response: { 200: output({ papers: z.array(output({ id: id(), number: z.string().nullable(), draft: z.boolean(), party })) }) },
})

export const invoicePaperContract = defineContract({
  params,
  querystring: input({ language: language.optional() }),
  response: {
    200: output({
      invoiceId: id(),
      version: z.number().int(),
      number: z.string().nullable(),
      draft: z.boolean(),
      party,
      paper,
      language,
      /** The look it has of its own (a draft) or was issued with; null: none. */
      lookId: id().nullable(),
      /** The look its paper has, or for a draft would have now (its own, its customer's, everybody's); null: as before. */
      look: output({ id: id(), revision: z.number().int(), ready: z.enum(READY_LOOKS).nullable(), own: z.boolean() }).nullable(),
      /** The columns of that look a person fills in, and each line by its name, to fill them in. */
      ownColumns: z.array(output({ key: z.string(), label: output({ it: z.string(), en: z.string() }) })),
      lineNames: z.array(z.string()),
      /** How each line is known to the words written on it, in the lines' order. */
      lineKeys: z.array(z.string()),
      paperWords: words,
      /** What its paper says (factory-domain documents/model.ts DocumentInput without the company); null: it names no buyer yet. */
      document: money.price(z.record(z.string(), z.unknown()).nullable()),
      mayChange: z.boolean(),
    }),
  },
})

export const invoicePaperPdfContract = defineContract({ params, querystring: input({ lookId: id(), language: language.optional() }), response: {} })
export const putPaperWordsContract = defineContract({ params, body: input({ version, words }), response: { 200: output({ version: z.number().int() }) } })
export const draftInvoiceLookContract = defineContract({ params, response: { 201: output({ lookId: id() }) } })
export const useInvoiceLookContract = defineContract({ params, body: input({ version, lookId: id() }), response: { 200: output({ version: z.number().int(), lookId: id() }) } })
export const dropInvoiceLookContract = defineContract({
  params,
  querystring: input({ version: z.coerce.number().int().min(1).optional(), back: id().optional() }),
  response: { 200: output({ version: z.number().int(), lookId: id().nullable() }) },
})
export const paperFrameContract = defineContract({ querystring: input({ companyId: id(), lookId: id().optional() }), response: { 200: output({ basics: paperBasics, design: paperDesign.nullable() }) } })
