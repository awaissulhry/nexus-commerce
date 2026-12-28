/**
 * Buying — where an order goes, how it is paid and which tax stands on it: one rule for the PDF, the mail, the public page
 * and the order window. Pure.
 */
export interface OrderPlace { name: string | null; city: string | null; country: string | null; lines: string[] }
interface WarehouseAddress { name: string | null; addressLine1: string | null; addressLine2: string | null; postalCode: string | null; city: string | null; country: string | null }

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null)
export const countryWords = (code: string | null, language = 'en'): string | null => {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return code
  try { return new Intl.DisplayNames([language], { type: 'region' }).of(code.toUpperCase()) ?? code } catch { return code }
}

/** The other address when the order has one, else the warehouse. */
export function placeOf(shipTo: unknown, warehouse: WarehouseAddress | null): OrderPlace | null {
  const s = shipTo && typeof shipTo === 'object' && !Array.isArray(shipTo) ? (shipTo as Record<string, unknown>) : null
  if (s) {
    const street = Array.isArray(s.addressLines) ? s.addressLines.map(text).filter((l): l is string => !!l) : []
    const [name, person, city, country] = [text(s.company), text(s.contactName), text(s.city), text(s.country)]
    const lines = [name, person, ...street, [text(s.postalCode), city].filter(Boolean).join(' ') || null, countryWords(country), text(s.phone), text(s.instructions)].filter((l): l is string => !!l)
    if (lines.length) return { name: name ?? person, city, country, lines }
  }
  if (!warehouse) return null
  const lines = [warehouse.name, warehouse.addressLine1, warehouse.addressLine2, [warehouse.postalCode, warehouse.city].filter(Boolean).join(' ') || null, countryWords(warehouse.country)].map(text).filter((l): l is string => !!l)
  return { name: text(warehouse.name), city: text(warehouse.city), country: text(warehouse.country), lines }
}

const EU_NOT_ITALY = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE'])
export type TaxRule = 'VAT' | 'REVERSE_CHARGE' | 'IMPORT'
/**
 * The tax on an order of an Italian business: a supplier in Italy adds VAT, one in the EU does not (reverse charge), one
 * outside the EU does not either: the VAT of an import is paid at customs. (Until 2026-12-24 an order to a supplier outside
 * the EU showed 22 % VAT on top, a total nobody owes them.)
 */
export function taxOf(netCents: number, supplierCountry: string | null | undefined, rateBp = Math.max(0, Number(process.env.NEXUS_DEFAULT_IVA_RATE_BP) || 2200)) {
  const country = supplierCountry?.trim().toUpperCase() || null
  const rule: TaxRule = !country || country === 'IT' ? 'VAT' : EU_NOT_ITALY.has(country) ? 'REVERSE_CHARGE' : 'IMPORT'
  const ivaCents = rule === 'VAT' ? Math.round((netCents * rateBp) / 10_000) : 0
  return { rule, ivaRateBp: rateBp, reverseCharge: rule === 'REVERSE_CHARGE', totalNetCents: netCents, ivaCents, totalGrossCents: netCents + ivaCents }
}
