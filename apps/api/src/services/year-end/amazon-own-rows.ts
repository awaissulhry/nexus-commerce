/** Amazon's own numbers of our goods as they are kept with a year (amazon-own.ts asks for them). Pure. */

export interface AmazonOwnRow {
  sku: string
  asin: string | null
  fnsku: string | null
  canSell: number
  keptBack: number
  notSellable: number
  /** In a shipment Amazon has not seen leave yet; travelling; arrived and being counted. */
  planned: number
  travelling: number
  arriving: number
  /** Amazon's own sum, as it says it. */
  total: number
}
export interface AmazonOwnMarket { market: string; marketplaceId: string; readAt: string; rows: AmazonOwnRow[] }
/** `home`: the marketplace whose number Nexus shows as FBA stock. */
export interface AmazonOwn { home: string; markets: AmazonOwnMarket[]; notRead: Array<{ market: string; why: string }> }

/** The numbers of the home country that are not "can be sold", in the words of the page; null = Amazon did not say them. */
export function homeRow(own: AmazonOwn | null): Array<{ condition: string; units: number }> | null {
  const rows = own?.markets.find((m) => m.marketplaceId === own.home)?.rows
  if (!rows) return null
  const sum = (of: (r: AmazonOwnRow) => number) => rows.reduce((all, r) => all + of(r), 0)
  return [
    { condition: 'RESERVED', units: sum((r) => r.keptBack) },
    { condition: 'UNFULFILLABLE', units: sum((r) => r.notSellable) },
    { condition: 'INBOUND', units: sum((r) => r.planned + r.travelling + r.arriving) },
  ].filter((o) => o.units > 0)
}
