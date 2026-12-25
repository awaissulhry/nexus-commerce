import { FIRST_PRICE_NO, type FirstPriceNo } from '@nexus/factory-domain/sales/pricelists/pricelists'
import { issuePath, type ApiError } from '../../../../lib/api/errors'
import { parsePrice } from '../../../../lib/typed-price'
import type { FirstPrice, PricedProduct, PricePlace } from './api'

/** "What does it cost?", pure: what is typed, what holds the press, and what stands in the way. */

export type Whose = 'everyone' | 'one'
export type Reading = 'reading' | 'ready' | 'failed'

export interface FirstPriceModel {
  readonly prefix: string
  readonly reading: Reading
  readonly answer: FirstPrice | null
  /** The product the window was opened for, or the one picked; null: none yet. */
  readonly product: PricedProduct | null
  /** Picked in the window, among `products`; false: the page it was opened from says which, or it is the only one without a price. */
  readonly picks: boolean
  readonly products: readonly PricedProduct[]
  readonly typed: string
  readonly whose: Whose
  readonly customers: readonly { readonly id: string; readonly name: string }[]
  readonly customer: { readonly id: string; readonly name: string } | null
  readonly busy: boolean
  readonly problem: string | null
}

/** Who may open the window at all: who writes prices and sees them. */
export const typesPrices = (permissions: readonly string[]): boolean => permissions.includes('pricelists.manage') && permissions.includes('pricelists.view') && permissions.includes('money.price')

/** The price as the API takes it; null: empty, not a number, not above 0, or a number that can be read two ways. */
export function priceOf(typed: string): string | null {
  const price = parsePrice(typed)
  return price !== null && Number(price) > 0 ? price : null
}

/** No product is left without a price, for whom it is asked: every customer, or the customer picked. */
export const nothingLeft = (model: Pick<FirstPriceModel, 'reading' | 'product' | 'products' | 'whose' | 'customer'>): boolean => model.reading === 'ready' && model.product === null && model.products.length === 0 && (model.whose === 'everyone' || model.customer !== null)

/** What the window says of a price for every customer, as a key of the words: never that a customer finds what none finds yet. */
export function everyoneWords(answer: Pick<FirstPrice, 'product' | 'notReached'>): string {
  if (answer.notReached > 0) return answer.product?.oneBrand ? 'everyone.brandOwn' : 'everyone.but'
  if (answer.product === null) return 'everyone.any'
  if (answer.product.oneBrand) return 'everyone.brand'
  return { YES: 'everyone.words', DRAFT: 'everyone.draft', NO_SIZES: 'everyone.noSizes' }[answer.product.found]
}

/** What the chosen price would meet: for every customer, or for the customer picked. */
export const placeNow = (model: Pick<FirstPriceModel, 'answer' | 'whose' | 'customer'>): PricePlace | null =>
  model.whose === 'everyone' ? (model.answer?.everyone ?? null) : model.answer?.customer && model.answer.customer.id === model.customer?.id ? model.answer.customer : null

/** Why Save waits, as a key of the words; null: it saves. */
export function heldOf(model: FirstPriceModel): string | null {
  if (model.busy) return 'held.busy'
  if (model.whose === 'one' && model.customer === null) return 'held.customer'
  if (model.product === null) return model.reading === 'reading' ? 'held.reading' : 'held.product'
  if (model.typed.trim() === '') return 'held.price'
  if (priceOf(model.typed) === null) return 'held.unclear'
  const place = placeNow(model)
  if (place === null || model.reading !== 'ready') return 'held.reading'
  if (place.no !== null) return 'held.list'
  if (model.whose === 'one' && model.answer?.customer?.may === false) return 'held.notYours'
  return null
}

/** The page that holds this price instead, by why it is not written here; null: no page does, tomorrow this window does. */
export function elsewhereOf(no: FirstPriceNo, place: Pick<PricePlace, 'list'>, prefix: string): { readonly words: string; readonly href: string } | null {
  if (no === 'TOMORROW') return null
  if (no === 'AGREED') return { words: 'openAgreed', href: `${prefix}/finance/agreed-prices` }
  if (no === 'CURRENCY') return { words: 'whole', href: `${prefix}/sales/price-lists?new=1` }
  return place.list ? { words: 'openList', href: `${prefix}/sales/price-lists/${encodeURIComponent(place.list.id)}?tab=prices` } : { words: 'openList', href: `${prefix}/sales/price-lists` }
}

/** Why the API said no, by its code; null: not one of ours. */
export function noOf(error: Pick<ApiError, 'issues'>): FirstPriceNo | null {
  const paths = error.issues.map((issue) => issuePath(issue))
  return FIRST_PRICE_NO.find((code) => paths.includes(`refusal/${code}`)) ?? null
}
