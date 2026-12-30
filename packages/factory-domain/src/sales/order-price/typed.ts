import { priceText, samePrice } from '../../pricing/agreed'
import { netOfBasis } from '../configurator/rules'
import { listPriceOnBasis } from '../pricelists/pricelists'
import { Dec } from '../../tax/decimal'

/** The prices of an order as the office reads and types them. A private customer's stand on it with their VAT; here they are without it, as every price that is typed. */
export interface TypedPrices {
  /** What a private customer pays on top of each price (percent); null: a business, or nobody knows the rate. */
  readonly vatOnTop: string | null
  /** A price of the order, as the office reads it. */
  readonly shown: (price: string) => string
  /** A typed price, as the order writes it. `now`: the line's own; typed as it is shown it stays to the last digit. */
  readonly onOrder: (typed: string, now?: string | null) => string
}

export function typedPrices(order: { readonly withVat: boolean; readonly rate: string | null }): TypedPrices {
  if (!order.withVat || order.rate === null) return { vatOnTop: null, shown: (price) => price, onOrder: (typed) => typed }
  const { rate } = order
  // A price that was once typed with the VAT in it, in cents, has no end without it (799.99 is 655.729508…): it reads in cents.
  const shown = (price: string): string => {
    const net = netOfBasis(price, 'GROSS', rate)
    const cents = new Dec(net).toDecimalPlaces(2, Dec.ROUND_HALF_UP)
    const typedWithVat = new Dec(price).decimalPlaces() <= 2 && new Dec(listPriceOnBasis(cents.toFixed(2), 'GROSS', rate)).toDecimalPlaces(2, Dec.ROUND_HALF_UP).equals(price)
    return priceText(typedWithVat ? cents : net)
  }
  return { vatOnTop: rate, shown, onOrder: (typed, now) => (now && samePrice(shown(now), typed) ? now : listPriceOnBasis(typed, 'GROSS', rate)) }
}
