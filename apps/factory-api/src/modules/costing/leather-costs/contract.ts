import { defineContract, id, input } from '@nexus/factory-domain/core/contracts'
import { leatherCostsQuery, leatherCostsView } from '@nexus/factory-domain/product/leathers/contracts'

/** owr-s4-5a: GET /costing/styles/:styleId/leather-costs?revisionId= — the costs are money.cost (dropped without the grain; the handler refuses first). */
export const leatherCostsContract = defineContract({ params: input({ styleId: id() }), querystring: leatherCostsQuery, response: { 200: leatherCostsView } })
