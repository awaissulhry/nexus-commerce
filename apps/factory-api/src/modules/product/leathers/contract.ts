import { defineContract } from '@nexus/factory-domain/core/contracts'
import { leathersBody, leathersParams, leathersView } from '@nexus/factory-domain/product/leathers/contracts'

/** owr-s4-5a: the route contracts of a product's leathers (factory-domain product/leathers/contracts; names only, no cost). */
export const readLeathersContract = defineContract({ params: leathersParams, response: { 200: leathersView } })
export const setLeathersContract = defineContract({ params: leathersParams, body: leathersBody, response: { 200: leathersView } })
