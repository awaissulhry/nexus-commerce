/** Settings › Company: the shapes of `GET/PATCH /api/settings/company`, and what the approval rule would do. Pure. */
import { BUSINESS_COUNTRIES, businessClock, type BusinessClock } from '@nexus/shared/business-profile'
import { momentWords } from '../../channels/_lib/words'

export interface CompanyValues {
  name: string; street: string; street2: string; postcode: string; city: string; province: string; country: string
  email: string; phone: string; website: string
  vat: string; taxCode: string; sdi: string; pec: string; vatScheme: string; oldTaxNumber: string
  signature: string; orderText: string; sender: string
  approval: 'never' | 'over' | 'always'; approvalCents: number | null; approver: string
  market: string; /** How the shop calls "pay on delivery", with commas. */ payOnDelivery: string; /** The time zone that a person chose; '' = the time of the country. */ timeZone: string
}
export type CompanyField = keyof CompanyValues
export interface CompanyView {
  values: CompanyValues; version: string; logoUrl: string | null; documentAddress: string[] | null; documentName: string | null
  clock: Pick<BusinessClock, 'timeZone' | 'how'> & { since: string | null }
  unused: { currency: string }; people: Array<{ name: string; email: string }>; lastOrders: Array<number | null> | null
}
const NAMES = new Intl.DisplayNames(['en'], { type: 'region' })
export const countryLabel = (code: string): string => { try { return NAMES.of(code) ?? code } catch { return code } }
export const COUNTRIES: readonly string[] = [...BUSINESS_COUNTRIES].sort((a, b) => countryLabel(a).localeCompare(countryLabel(b)))
export const MARKETS: readonly string[] = ['IT', 'DE', 'FR', 'ES', 'GB', 'NL', 'BE', 'PL', 'SE', 'IE', 'US']

/** "Europe/Rome" is "Rome". */
export const zoneName = (zone: string): string => zone.replace(/^.*\//, '').replace(/_/g, ' ')
const timeOf = (country: string) => businessClock({ timezone: '', country }).timeZone
/** The first choice is the time of the country: it goes with the country. */
export const zoneChoices = (country: string): Array<{ value: string; label: string }> => [
  { value: '', label: `The time of ${countryLabel(country)} (${zoneName(timeOf(country))})` },
  ...(Intl as unknown as { supportedValuesOf(key: 'timeZone'): string[] }).supportedValuesOf('timeZone').filter((zone) => zone !== timeOf(country)).map((zone) => ({ value: zone, label: zone.replace(/_/g, ' ').replace('/', ' / ') })),
]
/** What stands under the box: which clock counts, and since when. */
export function clockWords(clock: CompanyView['clock'], now = new Date()): string {
  const use = 'Days, takings and reports go by it.'
  return clock.how === 'CHOSEN' && clock.since ? `The time of ${zoneName(clock.timeZone)} counts since ${momentWords(new Date(clock.since), now)}. ${use}` : `The time of ${zoneName(clock.timeZone)} counts. Nobody chose another one. ${use}`
}
/** What a save would move; null when the clock stays. Said before the save. */
export function clockMoves(view: Pick<CompanyView, 'clock' | 'values'>, draft: Pick<CompanyValues, 'country' | 'timeZone'>): { title: string; text: string } | null {
  if (draft.country === view.values.country && draft.timeZone === view.values.timeZone) return null
  const from = zoneName(view.clock.timeZone), to = zoneName(draft.timeZone || timeOf(draft.country))
  if (from === to) return null
  return { title: `Your days move to the time of ${to}`, text: `A day then begins at midnight in ${to}, not in ${from}. Today, orders, takings and reports are counted again that way, for old days too: a number you gave to your accountant can read differently. The ship-by times of parcels stay on Italian time.` }
}

/** "With this rule 3 of your last 5 orders ask first." An order in a currency without a rate asks: nobody can say that it is below the amount. */
export function asksWords(orders: ReadonlyArray<number | null> | null, approval: CompanyValues['approval'], cents: number | null): string {
  if (approval === 'never') return 'No order asks.'
  if (approval === 'always') return 'Every order asks first.'
  if (cents === null || cents <= 0) return 'Type an amount.'
  if (orders === null || orders.length === 0) return 'Orders over this amount ask first.'
  const asks = orders.filter((o) => o === null || o > cents).length
  return orders.length === 1 ? `With this rule your last order ${asks ? 'asks' : 'does not ask'} first.` : `With this rule ${asks} of your last ${orders.length} orders ${asks === 1 ? 'asks' : 'ask'} first.`
}
