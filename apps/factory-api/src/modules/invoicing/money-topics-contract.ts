import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { money } from '@nexus/factory-domain/money/marked'

/** What is set once about a company's money, one short fact for each topic (./money-topics.ts); null: not the reader's to see. */
export const moneyTopicsContract = defineContract({
  querystring: input({ companyId: id() }),
  response: {
    200: output({
      companyId: id(),
      currency: z.string(),
      inItaly: z.boolean(),
      topics: output({
        bank: output({ set: z.boolean(), bankName: z.string().nullable() }).nullable(),
        terms: output({ active: z.number().int() }).nullable(),
        reminders: output({ on: z.boolean(), steps: z.number().int(), ready: z.boolean(), maySwitch: z.boolean(), mayManage: z.boolean() }).nullable(),
        /** The share a new quote asks before the work when neither the customer nor its terms say one; null: none is asked. */
        deposits: output({ defaultPct: z.string().nullable() }).nullable(),
        differences: output({ amount: money.price(z.number().int().nullable()) }).nullable(),
        tax: output({ codes: z.number().int(), reasons: z.number().int(), toConfirm: z.number().int() }),
        /** Null for a company outside Italy: no e-invoice file is made for it. `practice`: linked, but nothing leaves. */
        taxOffice: output({ linked: z.boolean(), practice: z.boolean(), /** The company's accountant gives the invoices in. */ accountant: z.boolean(), /** A link that is there and does not work now. */ stopped: z.enum(['paused', 'several']).nullable() }).nullable(),
        currencies: output({ base: z.string(), others: z.array(z.string()) }).nullable(),
        suppliers: output({ twoPeopleAbove: money.cost(z.number().int()), currency: z.string() }).nullable(),
      }),
    }),
  },
})
