/**
 * Outbound v2 — the words for an order's channel, market and fulfilment (P1-wave1 §1b, OrderTags). Pure: Node tests
 * import it. `channelWords` / `CHANNEL_LABEL` moved here from `_queue/queueModel.ts` (which re-exports them).
 *
 *   channelWords(channel, market?)   "Amazon IT", "Shopify", "eBay" (eBay never shows a market: see marketWord)
 *   marketWord(channel, market)      the market as a person reads it, or null
 *   fulfilmentWord(channel, f)       FBM · FBA · MCF · Own warehouse (FBM is Amazon's word only; any other channel's order
 *                                    we ship is "Own warehouse": lead F4 + ui-kit review 2026-12-10)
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

/**
 * The fulfilment Tag's words. FBM is Amazon's own word: an Amazon order we ship is "FBM"; an order of any other channel
 * that we ship (FBM / OWN / Shopify) is "Own warehouse" (ui-kit review 2026-12-10). FBA and MCF keep their words.
 * Unknown or missing → null (no tag).
 */
export function fulfilmentWord(channel: string, f: FulfilmentInput | string | null | undefined): FulfilmentLabel | null {
  if (!f) return null
  const key = f.trim().toUpperCase()
  if (key === 'FBA' || key === 'MCF') return key
  if (key === 'FBM' || key === 'OWN' || key === 'SHOPIFY' || key === 'OWN WAREHOUSE') return channel === 'AMAZON' ? 'FBM' : 'Own warehouse'
  return null
}

/** What each fulfilment means, for the Tag's title. */
export function fulfilmentTitle(label: FulfilmentLabel): string {
  if (label === 'FBA') return 'Fulfilled by Amazon: Amazon ships it from its own stock'
  if (label === 'MCF') return 'Multi-Channel Fulfilment: Amazon ships this order from FBA stock'
  if (label === 'FBM') return 'Fulfilled by the merchant: we ship it'
  return 'We ship it from our own warehouse'
}

/**
 * THE names of shared states (lead ruling R-V3, fix batch V): one word per state on every page, tab, chip, pill and card.
 * Never "Held" (→ On hold), "Pending" for tracking uploads (→ Waiting), "No scan" (→ No carrier scan), "buyer" in a search
 * placeholder (→ Customer), "Binned" (→ Moved to trash).
 */
export const STATE_NAMES = {
  onHold: 'On hold',
  waiting: 'Waiting',
  noCarrierScan: 'No carrier scan',
  customer: 'Customer',
  movedToTrash: 'Moved to trash',
  /** A sort chip's default label where the default is the newest first. */
  sortNewest: 'Newest ↓',
} as const
