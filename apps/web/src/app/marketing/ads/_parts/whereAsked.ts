/**
 * What a page asks its lists for. With the list of channels and markets: the chosen places that have ads. When that list
 * could not be read, what the person picked: else a page waits for ever for a place that nobody tells it.
 */
import type { WhereChoice } from '../_where/whereModel'

/** The markets chosen for one shop, null for all: "Amazon Italy and eBay Germany" is Italy here and Germany there. */
export function marketsOf(shop: string, all: boolean, places: ReadonlyArray<{ channel: string; market: string | null }>): string[] | null {
  return all ? null : [...new Set(places.filter((p) => p.channel.toLowerCase() === shop).flatMap((p) => p.market ?? []))]
}

export interface AskedWhere {
  choice: Pick<WhereChoice, 'channels' | 'markets' | 'places'>
  places: ReadonlyArray<{ channel: string; market: string | null }>
  has: (channel: string) => boolean
  list: { state: 'reading' | 'read' | 'failed' }
}
/** `on`: this channel is asked for. `markets`: only these; null = all of them. */
export function whereAsked(channel: string, w: AskedWhere): { on: boolean; markets: string[] | null } {
  const { channels, markets, places } = w.choice
  if (w.list.state === 'failed') {
    if (places) { const own = places.filter((p) => p.startsWith(`${channel}-`)); return { on: own.length > 0, markets: own.map((p) => p.slice(channel.length + 1)) } }
    return { on: !channels || channels.includes(channel), markets: markets ? [...markets] : null }
  }
  return { on: w.has(channel), markets: marketsOf(channel, markets === null && places === null, w.places) }
}
