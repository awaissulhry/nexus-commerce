import { Pill } from '@/design-system/primitives'
import { eur } from './format'
import { normalOf, type BidMemory } from './targetBids'

/** A stored bid in a grid: the normal bid and, while a stop holds it low, the bid Amazon has now beside it. */
export function BidCell({ bidCents, row }: { bidCents: number | null | undefined; row: BidMemory }) {
  const { cents, lowNowCents } = normalOf(bidCents, row)
  if (lowNowCents == null) return <>{eur(cents / 100)}</>
  return <>{eur(cents / 100)} <Pill tone="neutral" title="Held low for now. The bid beside it comes back when the low bids end; a change of it is sent then.">now {eur(lowNowCents / 100)}</Pill></>
}
