/**
 * The words and the counts of "Send again" in the listing window. Pure: the window draws what these say.
 *
 * Two halves per listing, stock and price. The server says which half goes (`planSendAgain`) and, after the press, which
 * half was queued (`sendListingsAgain`); both answers have the same shape.
 */

export interface SendAgainPart {
  sends: boolean
  value: number | null
  currency: string | null
  reason: string | null
}
export interface SendAgainLine {
  channelListingId: string
  sku: string
  name: string | null
  channel: string
  marketplace: string
  stock: SendAgainPart
  price: SendAgainPart
}
export interface SendAgainAnswer {
  lines: SendAgainLine[]
  totals: { listings: number; stock: number; prices: number; nothing: number }
}

/** The number a cell may show at once, and at most (GET /sync-logs/failing-listings, the retry's own limit). */
export const FIRST_PAGE = 50
export const LAST_PAGE = 200

const CHANNEL: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }
export const channelWord = (channel: string): string => CHANNEL[channel.toUpperCase()] ?? channel
/** "eBay IT"; a channel with one shop has no market in its name. */
export const placeWord = (channel: string, marketplace: string): string =>
  marketplace && marketplace !== 'GLOBAL' && marketplace !== 'DEFAULT' ? `${channelWord(channel)} ${marketplace}` : channelWord(channel)

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/** The listings the button sends: the ticked ones that are still on the screen; none ticked = everything on the screen. */
export function chosenIds(shown: readonly string[], ticked: ReadonlySet<string>): string[] {
  const picked = shown.filter((id) => ticked.has(id))
  return picked.length > 0 ? picked : [...shown]
}

/** "Send 12 again" — the number is the number of listings the press asks about. */
export const sendButton = (n: number): string => `Send ${n} again`

/** The head line of the list: how many are on the screen, and how many there are. */
export function shownWords(shown: number, count: number | null): string {
  if (count !== null && count > shown) return `The newest ${shown} of ${count} listings`
  return plural(shown, 'listing')
}

export function moneyWords(value: number, currency: string | null): string {
  if (!currency) return value.toFixed(2)
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(value) } catch { return `${currency} ${value.toFixed(2)}` }
}

/** What one half sends: "Stock 4", "Price €10.00". */
export const partValue = (kind: 'stock' | 'price', part: SendAgainPart): string =>
  kind === 'stock' ? `Stock ${part.value}` : `Price ${moneyWords(part.value ?? 0, part.currency)}`

/** The question, before anything goes. */
export function askTitle(plan: SendAgainAnswer): string {
  return plan.totals.listings === 0 ? 'Nothing can be sent again' : `Send ${plan.totals.listings === 1 ? 'this listing' : `${plan.totals.listings} listings`} again?`
}

/** The lines that send nothing at all, grouped by their reason, the largest group first. */
export function leftOut(plan: SendAgainAnswer): Array<{ reason: string; skus: string[] }> {
  const groups = new Map<string, string[]>()
  for (const line of plan.lines) {
    if (line.stock.sends || line.price.sends) continue
    const reason = [...new Set([line.stock.reason, line.price.reason].filter((r): r is string => !!r))].join(' ')
    groups.set(reason, [...(groups.get(reason) ?? []), line.sku])
  }
  return [...groups].map(([reason, skus]) => ({ reason, skus })).sort((a, b) => b.skus.length - a.skus.length)
}

/** What happened to one listing: what waits to go, and why the rest does not. */
export function resultWords(line: SendAgainLine): { tone: 'success' | 'warning'; tag: string; text: string } {
  const halves = [['stock', line.stock], ['price', line.price]] as const
  const going = halves.filter(([, part]) => part.sends).map(([kind, part]) => partValue(kind, part))
  const reasons = [...new Set(halves.filter(([, part]) => !part.sends && part.reason).map(([kind, part]) =>
    going.length > 0 ? `${kind === 'stock' ? 'Stock' : 'Price'} not sent: ${part.reason}` : part.reason!))]
  return going.length > 0
    ? { tone: 'success', tag: 'On its way', text: [`${going.join(' · ')}.`, ...reasons].join(' ') }
    : { tone: 'warning', tag: 'Not sent', text: reasons.join(' ') || 'Nothing to send.' }
}

/** The head of the result. "On its way", never "sent": the queue sends it, and the channel may still refuse it. */
export function resultTitle(answer: SendAgainAnswer): string {
  const { listings, nothing } = answer.totals
  if (listings === 0) return 'Nothing was sent'
  return `${plural(listings, 'listing')} on ${listings === 1 ? 'its' : 'their'} way${nothing > 0 ? `, ${nothing} not sent` : ''}`
}
