/**
 * What a price for many listings does, said while the person types it (the Set price window). Pure: the facts are the
 * answer of `POST /api/pricing/prices/check`, the same check the prices go through when they are sent. Nothing is saved by it.
 */
import type { PriceCheck } from '@/app/pricing/_lib/answers'
import { moneyWords } from './listingDialogModel'
import { plural } from './marketChips'

export interface PriceReview {
  /** Listings that get the price. */
  go: number
  /** Listings that keep their price because a wall says no: how many, the first with its reason, how many more. */
  stays: { count: number; words: string; more: number } | null
  /** What the person should look at twice. The press on the button is the yes. */
  warning: string | null
  lines: string[]
  /** The words of the button. */
  action: string
  /** Why the button does nothing. */
  held: string | null
}

const UNDO_LINE = 'The channels get it after 30 seconds. Undo brings every old price back, also later in Settings › Change history.'
const ownLine = (n: number, price: string) => `${n === 1 ? 'It keeps' : 'Each keeps'} ${price} as its own price, whatever the master price does.`
const actionOf = (n: number, price: string) => `Set ${price} on ${plural(n, 'listing')}`

export function priceReview(checks: readonly PriceCheck[], priceCents: number, currency: string | null): PriceReview {
  const money = (cents: number) => moneyWords(cents / 100, currency)
  const price = money(priceCents)
  const go = checks.filter((c) => c.ok && !c.same), same = checks.filter((c) => c.same).length, no = checks.filter((c) => !c.ok)
  const now = go.map((c) => c.nowCents).filter((c): c is number => c !== null)
  const [low, high] = [Math.min(...now), Math.max(...now)]
  const one = go.length === 1
  return {
    go: go.length,
    stays: no.length ? { count: no.length, words: `${no[0].sku ? `${no[0].sku} on ${no[0].where}: ` : ''}${no[0].words ?? 'It keeps its price.'}`, more: no.length - 1 } : null,
    warning: warningOf(go, money),
    lines: go.length === 0 ? [] : [
      ...(now.length ? [low === high ? `Today ${one ? 'it costs' : 'they cost'} ${money(low)}.` : `Today they cost ${money(low)} to ${money(high)}.`] : []),
      ownLine(go.length, price),
      ...(same ? [`${plural(same, 'listing')} ${same === 1 ? 'has' : 'have'} this price already.`] : []),
      UNDO_LINE,
    ],
    action: actionOf(go.length, price),
    held: go.length ? null : no.length ? 'No price can change.' : 'They have this price already.',
  }
}

function warningOf(go: readonly PriceCheck[], money: (cents: number) => string): string | null {
  // 4990 for 49.90: three times as high, or a third.
  const odd = go.find((c) => c.nowCents && c.nextCents && (c.nextCents >= c.nowCents * 3 || c.nextCents * 3 <= c.nowCents))
  if (odd) return `${money(odd.nowCents!)} → ${money(odd.nextCents!)} for ${odd.sku}. Is the comma in the right place?`
  const one = go.length === 1
  // A floor or a ceiling typed in other money asks: one price says its own question, many are counted.
  const limits = go.filter((c) => c.limitsAsk)
  if (limits.length) return one ? (limits[0].ask ?? '').replace(' Write it all the same?', '') : `${limits.length} of them ${limits.length === 1 ? 'is' : 'are'} under your floor or over your ceiling, worked out with the rate of today.`
  const small = go.filter((c) => c.ask)
  if (small.length === 0) return null
  const all = small.length === go.length
  const least = small.reduce((a, b) => ((b.marginNext ?? Infinity) < (a.marginNext ?? Infinity) ? b : a))
  // Without the right to see money nobody reads what a price leaves, only that it is too little.
  if (least.marginNext === null || least.keepNext === null) return all ? `${one ? 'It does' : 'They do'} not cover all costs and 15 %.` : `${small.length} of them ${small.length === 1 ? 'does' : 'do'} not cover all costs and 15 %.`
  if (least.keepNext < 0) return `You lose money on ${one ? 'it' : `${small.filter((c) => (c.keepNext ?? 0) < 0).length} of them`}: ${one ? '' : 'up to '}${money(-Math.min(...small.map((c) => c.keepNext ?? 0)))} for each piece.`
  return one ? `It leaves ${least.marginNext} %: less than 15 %.` : `${small.length} of them ${small.length === 1 ? 'leaves' : 'leave'} less than 15 %. The lowest leaves ${least.marginNext} %.`
}

/** The check gave no answer (no right to it, or no connection): the job still looks at each price. */
export function uncheckedReview(count: number, priceCents: number, currency: string | null): PriceReview {
  const price = moneyWords(priceCents / 100, currency)
  return { go: count, stays: null, lines: [ownLine(count, price), UNDO_LINE], action: actionOf(count, price), held: null, warning: 'Nexus could not look at these prices first. A price under a floor or over a ceiling still stays as it is.' }
}
