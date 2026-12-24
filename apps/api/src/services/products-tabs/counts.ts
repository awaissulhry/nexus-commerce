/** The numbers on the tabs of Products and Listings. One read for all of them; a number that cannot be read is left out, never 0. */
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { readinessProblems } from '../pim/listing-readiness-problems.service.js'
import { countUnfinished } from './facts-read.js'
import { countMissing } from './missing.js'
import { catalogue } from './texts-read.js'

export interface TabCounts { unfinished?: number; problems?: number; missing?: number }
/** The Problems view of Listings reads more than the others: its number may be a minute old. */
const problemsKept = new WorkspaceCache<string, { until: number; n: Promise<number> }>(2)
async function countProblems(): Promise<number> {
  const there = problemsKept.get('n'), now = Date.now()
  if (there && there.until > now) return there.n
  const n = readinessProblems({}, null).then((page) => page.total)
  problemsKept.set('n', { until: now + 60_000, n })
  n.catch(() => problemsKept.delete('n'))
  return n
}
const kept = new WorkspaceCache<string, { until: number; counts: TabCounts }>(2)

export async function tabCounts(): Promise<TabCounts> {
  const there = kept.get('counts'), now = Date.now()
  if (there && there.until > now) return there.counts
  const [unfinished, missing, problems] = await Promise.all([catalogue().then(({ units }) => countUnfinished(units)).catch(() => undefined), countMissing().catch(() => undefined), countProblems().catch(() => undefined)])
  const counts: TabCounts = { ...(unfinished === undefined ? {} : { unfinished }), ...(missing === undefined ? {} : { missing }), ...(problems === undefined ? {} : { problems }) }
  kept.set('counts', { until: now + 10_000, counts })
  return counts
}
