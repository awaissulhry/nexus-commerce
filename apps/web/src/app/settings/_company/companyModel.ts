/** Settings › Company: the shapes of `GET/PATCH /api/settings/company`, and what the approval rule would do. Pure. */
import { BUSINESS_COUNTRIES } from '@nexus/shared/business-profile'

export interface CompanyValues {
  name: string; street: string; street2: string; postcode: string; city: string; province: string; country: string
  email: string; phone: string; website: string
  vat: string; taxCode: string; sdi: string; pec: string; vatScheme: string; oldTaxNumber: string
  signature: string; orderText: string; sender: string
  approval: 'never' | 'over' | 'always'; approvalCents: number | null; approver: string
  market: string
}
export type CompanyField = keyof CompanyValues
export interface CompanyView {
  values: CompanyValues; version: string; logoUrl: string | null; documentAddress: string[] | null; documentName: string | null
  unused: { timezone: string; currency: string }; people: Array<{ name: string; email: string }>; lastOrders: Array<number | null> | null
}
const NAMES = new Intl.DisplayNames(['en'], { type: 'region' })
export const countryLabel = (code: string): string => { try { return NAMES.of(code) ?? code } catch { return code } }
export const COUNTRIES: readonly string[] = [...BUSINESS_COUNTRIES].sort((a, b) => countryLabel(a).localeCompare(countryLabel(b)))
export const MARKETS: readonly string[] = ['IT', 'DE', 'FR', 'ES', 'GB', 'NL', 'BE', 'PL', 'SE', 'IE', 'US']

/** "With this rule 3 of your last 5 orders ask first." An order in a currency without a rate asks: nobody can say that it is below the amount. */
export function asksWords(orders: ReadonlyArray<number | null> | null, approval: CompanyValues['approval'], cents: number | null): string {
  if (approval === 'never') return 'No order asks.'
  if (approval === 'always') return 'Every order asks first.'
  if (cents === null || cents <= 0) return 'Type an amount.'
  if (orders === null || orders.length === 0) return 'Orders over this amount ask first.'
  const asks = orders.filter((o) => o === null || o > cents).length
  return orders.length === 1 ? `With this rule your last order ${asks ? 'asks' : 'does not ask'} first.` : `With this rule ${asks} of your last ${orders.length} orders ${asks === 1 ? 'asks' : 'ask'} first.`
}
