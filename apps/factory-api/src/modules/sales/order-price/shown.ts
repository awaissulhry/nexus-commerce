import { minorPlaces, type CurrencyCode } from '@nexus/factory-domain/core/money'
import type { ApprovalLocale } from '@nexus/factory-domain/approvals-out/kinds'
import { formatMoney } from '@nexus/factory-domain/documents/format'
import type { SizePrice } from '@nexus/factory-domain/sales/order-price/rules'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/** The prices of a question as the customer reads them, the same on the question of a price (./ask.ts) and of a changed order (../orders/reacceptance.ts). */
export function pricesIn(currency: string, locale: ApprovalLocale) {
  const language = locale === 'it' ? 'it' : 'en'
  const money = (value: InstanceType<typeof Dec>): string => formatMoney(value.times(new Dec(10).pow(minorPlaces(currency as CurrencyCode))).toDecimalPlaces(0).toNumber(), currency as CurrencyCode, language)
  return {
    money,
    /** "2 × 100 + 1 × 120 (XL)": a size with a price of its own is said, for the invoice counts it so. */
    line: (pieces: number, price: string, bySize: readonly SizePrice[] | null): string =>
      bySize ? bySize.map((size) => `${size.pieces} × ${money(new Dec(size.price))} (${sizeShown(size.size)})`).join(' + ') : `${pieces} × ${money(new Dec(price))}`,
  }
}
