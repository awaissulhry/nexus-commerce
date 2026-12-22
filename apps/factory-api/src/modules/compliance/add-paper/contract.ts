import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { DOCUMENT_KINDS } from '@nexus/factory-domain/product/compliance/rules'

/** The signed papers a product still needs (./read.ts), for the window that adds them where the work stopped. */
export const papersToAddContract = defineContract({
  querystring: input({ styleId: id(), workOrderId: id().optional() }),
  response: {
    200: output({
      style: output({ id: id(), code: z.string(), name: z.string() }),
      /** The revision the papers are for: the work order's own, else the released one. */
      revision: output({ id: id(), revision: z.number().int() }).nullable(),
      papers: z.array(output({ kind: z.enum(DOCUMENT_KINDS), needed: z.array(z.string()), choices: z.array(z.string()) })),
      mayAdd: z.boolean(),
    }),
  },
})
