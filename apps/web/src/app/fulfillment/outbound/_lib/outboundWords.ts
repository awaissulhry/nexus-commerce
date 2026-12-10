/**
 * Outbound v2 — the words for an order's channel, market and fulfilment (P1-wave1 §1b, OrderTags). Pure: Node tests
 * import it. `channelWords` / `CHANNEL_LABEL` moved here from `_queue/queueModel.ts` (which re-exports them).
 *
 *   channelWords(channel, market?)   "Amazon IT", "Shopify", "eBay" (eBay never shows a market: see marketWord)
 *   marketWord(channel, market)      the market as a person reads it, or null
 *   fulfilmentWord(f)                FBM · FBA · MCF · Own warehouse (lead F4: a Shopify order we ship is "Own warehouse")
 */

export const CHANNEL_LABEL: Record<string, string> = {
  AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', WOOCOMMERCE: 'WooCommerce', ETSY: 'Etsy', MANUAL: 'Manual',
}

/**
 * The market shown after the channel, or null. eBay: always null — every stored eBay order carries `EBAY-GLOBAL` and no
 * stored field holds the site (LEDGER 2026-12-10, lead ruling on B Q2), so the screen says "eBay" and invents nothing.
 * A blank market, or one that names no country (`…-GLOBAL`), is null too.
 */
export function marketWord(channel: string, market: string | null | undefined): string | null {
  if (channel === 'EBAY') return null
  const m = market?.trim()
  if (!m || /GLOBAL/i.test(m)) return null
  return m
}

/** "Amazon IT", "Shopify", "eBay". */
export function channelWords(channel: string, market?: string | null): string {
  const name = CHANNEL_LABEL[channel] ?? channel
  const m = marketWord(channel, market)
  return m ? `${name} ${m}` : name
}

/** The fulfilment codes the boards draw. The API also answers 'Shopify' (fulfilmentTag) and 'Own warehouse'. */
export type Fulfilment = 'FBM' | 'FBA' | 'MCF' | 'OWN'
export type FulfilmentInput = Fulfilment | 'Shopify' | 'Own warehouse'
export type FulfilmentLabel = 'FBM' | 'FBA' | 'MCF' | 'Own warehouse'

/** The fulfilment Tag's words. Shopify / own fulfilment → "Own warehouse" (lead F4); unknown or missing → null. */
export function fulfilmentWord(f: FulfilmentInput | string | null | undefined): FulfilmentLabel | null {
  if (!f) return null
  const key = f.trim().toUpperCase()
  if (key === 'FBM' || key === 'FBA' || key === 'MCF') return key
  if (key === 'OWN' || key === 'SHOPIFY' || key === 'OWN WAREHOUSE') return 'Own warehouse'
  return null
}

/** What each fulfilment means, for the Tag's title. */
export function fulfilmentTitle(label: FulfilmentLabel): string {
  if (label === 'FBA') return 'Fulfilled by Amazon: Amazon ships it from its own stock'
  if (label === 'MCF') return 'Multi-Channel Fulfilment: Amazon ships this order from FBA stock'
  if (label === 'FBM') return 'Fulfilled by the merchant: we ship it'
  return 'We ship it from our own warehouse'
}
