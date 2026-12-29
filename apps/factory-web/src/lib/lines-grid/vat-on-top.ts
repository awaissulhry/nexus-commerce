import { listPriceOnBasis } from '@nexus/factory-domain/sales/pricelists/pricelists'
import type { Locale } from '../i18n/locales'
import { formatMoney } from '../i18n/format'

/** What a private customer pays for a price that is written without VAT (`vatOnTop`: their percent), as money; null: a business, or no price. */
export function paidWithVat(price: string | null | undefined, vatOnTop: string | null | undefined, currency: string, locale: Locale): string | null {
  if (!price || !vatOnTop || Number.isNaN(Number(price))) return null
  return formatMoney(Number(listPriceOnBasis(price, 'GROSS', vatOnTop)), currency, locale)
}
