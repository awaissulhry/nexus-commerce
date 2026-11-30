import { defineContract } from '@nexus/factory-domain/core/contracts'
import { incomingList, incomingListQuery } from '@nexus/factory-domain/sales/incoming/contracts'

/** Sales › Incoming's contracts (B-TH-039): factory-domain's sales/incoming/contracts. */
export const listIncomingContract = defineContract({ querystring: incomingListQuery, response: { 200: incomingList } })

// owr-s2-9b: the B-SA-010 waiting-count contract went with its route (BASE 04:13); the shell's nav-counts answers the count.
