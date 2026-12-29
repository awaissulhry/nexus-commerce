'use client'

import { NoPricesStop } from './NoPrices'
import { useNoPrices } from './use-no-prices'

/** Why nobody gets this paper by itself: the customer's people are there, but their logins show no prices. Nothing, when that is not why. */
export function NoPricesWhy({ partyId, companyId }: { readonly partyId: string; readonly companyId: string }) {
  const noPrices = useNoPrices(partyId, companyId)
  const person = noPrices?.people[0]
  return noPrices && person ? <NoPricesStop person={person} noPrices={noPrices} others={[]} /> : null
}
