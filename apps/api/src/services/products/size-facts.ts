/**
 * Three filters of the product list that a FAMILY answers with its sizes: Market, Bar code and "Differs from the channel".
 * What each word means is written in the contract (`ProductGridContextFilters` in `packages/shared/products-grid.ts`).
 *
 * Every condition names what IS there: a NOT over a column that may be empty loses the empty ones in SQL.
 * A word a filter does not know finds nothing: a filter that widens is a lie (see `variationMapping`).
 */
import { BAR_CODE_VALUES, CHANNEL_DIFFERS_VALUES } from '@nexus/shared/products-grid'

import { productIdsComparedClean, productIdsWithChannelDrift } from '../channel-drift.service.js'

type Where = Record<string, unknown>

const NOTHING: Where = { id: { in: [] } }
const words = (list: string | undefined): string[] => (list ?? '').split(',').map((word) => word.trim()).filter(Boolean)
/** One of the words, each by its own condition; null when the filter is not on. */
function anyOf(list: string | undefined, conditionOf: (word: string) => Where | null): Where | null {
  const asked = words(list)
  if (asked.length === 0) return null
  const conditions = asked.map(conditionOf).filter((one): one is Where => one !== null)
  return conditions.length > 0 ? { OR: conditions } : NOTHING
}

const LIVE_SIZE = { deletedAt: null }
const CODE_FIELDS = ['gtin', 'ean', 'upc'] as const
const HAS_CODE: Where = { OR: CODE_FIELDS.map((field) => ({ [field]: { gt: '' } })) }
const NO_CODE: Where = { AND: CODE_FIELDS.map((field) => ({ OR: [{ [field]: null }, { [field]: '' }] })) }
const some = (size: Where): Where => ({ children: { some: { ...LIVE_SIZE, AND: [size] } } })
const none = (size: Where): Where => ({ children: { none: { ...LIVE_SIZE, AND: [size] } } })

const BAR_CODE: Record<(typeof BAR_CODE_VALUES)[number], Where> = {
  has: { OR: [{ AND: [none({}), HAS_CODE] }, { AND: [some({}), none(NO_CODE)] }] },
  part: { OR: [{ AND: [some(HAS_CODE), some(NO_CODE)] }, { AND: [some({}), none(HAS_CODE), HAS_CODE] }] },
  none: { AND: [NO_CODE, none(HAS_CODE)] },
}
export const barCodeCondition = (list: string | undefined): Where | null => anyOf(list, (word) => BAR_CODE[word as keyof typeof BAR_CODE] ?? null)

/** "AMAZON:IT". */
export const marketCondition = (list: string | undefined): Where | null => anyOf(list, (word) => {
  const [channel, marketplace, more] = word.split(':')
  if (!channel || !marketplace || more !== undefined) return null
  const there = { channelListings: { some: { channel: channel.toUpperCase(), marketplace } } }
  return { OR: [there, some(there)] }
})

export async function channelDiffersCondition(list: string | undefined): Promise<Where | null> {
  const asked = new Set(words(list).filter((word) => (CHANNEL_DIFFERS_VALUES as readonly string[]).includes(word)))
  if (words(list).length === 0) return null
  if (asked.size === 0) return NOTHING
  if (asked.size === CHANNEL_DIFFERS_VALUES.length) return {}
  const differs = await productIdsWithChannelDrift()
  if (asked.size === 1 && asked.has('yes')) return { id: { in: differs } }
  const compared = new Set([...differs, ...await productIdsComparedClean()])
  const same = () => { const other = new Set(differs); return [...compared].filter((id) => !other.has(id)) }
  // "Never compared" is what the two others leave, so the shorter list is asked for.
  if (asked.has('unknown')) return { id: { notIn: asked.has('yes') ? same() : asked.has('no') ? differs : [...compared] } }
  return { id: { in: asked.has('yes') ? [...compared] : same() } }
}
