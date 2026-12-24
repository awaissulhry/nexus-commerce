/** The numbers on the tabs of Products and Listings. One read for all of them; a number that cannot be read is left out, never 0. */
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { readinessProblems } from '../pim/listing-readiness-problems.service.js'
import { countUnfinished } from './facts-read.js'
import { countMissing } from './missing.js'
import { catalogue } from './texts-read.js'

export interface TabCounts { unfinished?: number; problems?: number; missing?: number }
/** A store page of Listings (`/listings/ebay`, `/listings/amazon/it`): its tabs count that store alone. */
export interface CountScope { channel: string | null; market: string | null; /** This person may see what the channels say (`listings.view`): the Problems view then has more rows, and so has its number. */ live?: boolean }
const keyOf = (s: CountScope) => [s.live ? 'live' : 'saved', s.channel, s.market].filter(Boolean).join(':')
/** The Problems view of Listings reads more than the others: its number may be a minute old. */
const problemsKept = new WorkspaceCache<string, { until: number; n: Promise<number> }>(12)
async function countProblems(scope: CountScope): Promise<number> {
  const key = keyOf(scope), there = problemsKept.get(key), now = Date.now()
  if (there && there.until > now) return there.n
  const n = readinessProblems({ ...(scope.channel ? { channel: scope.channel } : {}), ...(scope.market ? { marketplace: scope.market } : {}) }, null, { live: scope.live }).then((page) => page.total)
  problemsKept.set(key, { until: now + 60_000, n })
  n.catch(() => problemsKept.delete(key))
  return n
}
const kept = new WorkspaceCache<string, { until: number; counts: TabCounts }>(12)

export async function tabCounts(scope: CountScope = { channel: null, market: null }): Promise<TabCounts> {
  const key = keyOf(scope), there = kept.get(key), now = Date.now()
  if (there && there.until > now) return there.counts
  const [unfinished, missing, problems] = await Promise.all([scope.channel ? undefined : catalogue().then(({ units }) => countUnfinished(units)).catch(() => undefined), countMissing(scope).catch(() => undefined), countProblems(scope).catch(() => undefined)])
  const counts: TabCounts = { ...(unfinished === undefined ? {} : { unfinished }), ...(missing === undefined ? {} : { missing }), ...(problems === undefined ? {} : { problems }) }
  kept.set(key, { until: now + 10_000, counts })
  return counts
}
