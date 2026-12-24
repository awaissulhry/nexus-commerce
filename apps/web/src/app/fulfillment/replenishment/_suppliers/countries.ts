/** The countries we buy from most first, then the rest by name; the names come from the browser. */
const FIRST = ['IT', 'CN', 'PK', 'PT', 'TR', 'IN', 'BD', 'VN', 'DE', 'FR', 'ES', 'PL', 'RO']
const REST = ['AE', 'AL', 'AT', 'AU', 'BA', 'BE', 'BG', 'BR', 'CA', 'CH', 'CY', 'CZ', 'DK', 'EE', 'EG', 'FI', 'GB', 'GR', 'HK', 'HR', 'HU', 'ID', 'IE', 'IL', 'JP', 'KH', 'KR', 'LK', 'LT', 'LU', 'LV', 'MA', 'MK', 'MM', 'MT', 'MX', 'MY', 'NL', 'NO', 'NP', 'NZ', 'PH', 'RS', 'SE', 'SG', 'SI', 'SK', 'TH', 'TN', 'TW', 'UA', 'US', 'ZA']
const names = new Intl.DisplayNames(['en'], { type: 'region' })
export const countryName = (code: string): string => { try { return names.of(code) ?? code } catch { return code } }
export const COUNTRIES: readonly string[] = [...FIRST, ...REST.sort((a, b) => countryName(a).localeCompare(countryName(b)))]
export const CURRENCIES = ['EUR', 'USD', 'CNY', 'GBP', 'CHF', 'TRY', 'PLN', 'INR', 'PKR', 'JPY', 'HKD'] as const
