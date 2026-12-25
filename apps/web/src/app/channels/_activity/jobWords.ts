/** Channels › Activity, the jobs: their names in words, and what a press on "Run now" can do to buyers, money or data. Pure. */
export const jobName = (name: string): string => {
  const w = name.replace(/[-_]+/g, ' ').toLowerCase().replace(/\bebay\b/g, 'eBay').replace(/\bamazon\b/g, 'Amazon').replace(/\bshopify\b/g, 'Shopify').replace(/\betsy\b/g, 'Etsy').replace(/\bfba\b/g, 'FBA').replace(/\bai\b/g, 'AI')
  return w.startsWith('eBay') ? w : w.charAt(0).toUpperCase() + w.slice(1)
}
const PRICES = 'It can change prices that buyers see.', RULES = 'It runs your rules now. They can change prices and stock, and send messages, as each rule says.', ADS = 'It can change bids and budgets of your ads.', KEYS = 'It changes how Nexus signs in at the channels.'
const EFFECT: Record<string, string> = {
  'refund-retry': 'It asks the channels again for refunds that did not go through. Money can go back to buyers.',
  'auto-po': 'It makes purchase orders for goods that are low.',
  'review-request-mailer': 'It sends the review requests that wait to buyers.',
  'tracking-pushback': 'It tells the channels the tracking numbers that wait. Buyers get a message.',
  'pickup-dispatch': 'It can order a pickup from a carrier.',
  'price-sales': PRICES, 'pricing-promotion-scheduler': PRICES, 'scheduled-changes': 'It makes the planned changes that are due.', 'scheduled-bulk-action': 'It makes the planned changes that are due.', 'scheduled-import': 'It reads the planned files that are due and changes products.',
  'automation-rule-evaluator': RULES, 'listing-automation-evaluator': RULES, 'review-rule-evaluator': RULES, 'bulk-automation-tick': RULES,
  'stock-push-heal': 'It sends stock numbers to the channels again.',
  'purge-soft-deleted-products': 'It deletes for good what lies in the bin too long. There is no Undo.', 'observability-retention': 'It deletes old lines of the logs for good. There is no Undo.',
  'ad-dayparting': ADS, 'budget-pool-rebalance': ADS, 'ad-rank-defend': ADS, 'ad-budget-enforce': ADS, 'ads-auto-bid': ADS, 'ads-auto-undo': ADS, 'advertising-rule-evaluator': ADS, 'marketing-rule-evaluator': ADS, 'drain-ads-sync': ADS, 'marketing-sync-drain': ADS, 'top-of-search-defense': ADS, 'ebay-ads-automation-evaluate': ADS,
  'amazon-secret-rotation': KEYS, 'cx-credentials-rotate': KEYS, 'cx1-credentials-backfill': KEYS, 'cx1-credentials-restore': KEYS, 'cx3a-ads-credentials': KEYS, 'cx3b-ads-credentials-archive': KEYS, 'cx3b-ads-credentials-restore': KEYS,
}
/** What a press can do beyond reading; null = the job only reads or counts, and starts at once. */
export const jobEffect = (name: string): string | null => EFFECT[name] ?? null
export const JOBS_WITH_EFFECT = Object.keys(EFFECT)
