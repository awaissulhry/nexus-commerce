import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'

/** GET /parties/:partyId/contacts/no-prices: the people a paper with prices does not go to (platform/portal/tasks/price-sight.ts). */
export const noPricesContract = defineContract({
  params: input({ partyId: id() }),
  querystring: input({ companyId: id() }),
  response: { 200: output({ people: z.array(output({ contactId: id(), name: z.string(), email: z.string() })), mayChange: z.boolean() }) },
})
