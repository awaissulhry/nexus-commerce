import { defineContract } from '@nexus/factory-domain/core/contracts'
import { priceAsksQuery, priceAsksView } from '@nexus/factory-domain/pricing/contracts'

/** owr-s4-1 step 1.4: GET /pricing/agreed/asks (factory-domain pricing/contracts: the shape the web reads too). */
export const priceAsksContract = defineContract({
  querystring: priceAsksQuery,
  response: { 200: priceAsksView },
})
