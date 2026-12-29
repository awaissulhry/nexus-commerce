/** What works, the part that counts and no more (`pure.vitest.test.ts`). */
import type { AdsWorkCount, AdsWorkLesson, AdsWorkLever, AdsWorkVerdict } from '@nexus/shared/ads-works'
import { ADS_WORK_ENOUGH } from '@nexus/shared/ads-works'
import type { AdsTodayHelp } from '@nexus/shared/ads-today'

export interface Case { lever: AdsWorkLever; up: boolean; market: string | null; maker: AdsWorkLesson['maker']; help: AdsTodayHelp }
export const leverOf = (lever: string): AdsWorkLever | null => (lever === 'bid' ? 'bid' : lever === 'dailyBudget' ? 'budget' : lever.startsWith('placement:') ? 'place' : null)
export const none = (): AdsWorkCount => ({ better: 0, same: 0, worse: 0, few: 0 })
/** What the cases say together. A kind that does harm more often than it helps is "worse", whatever else it does. */
export function verdictOf(c: AdsWorkCount): AdsWorkVerdict { const n = c.better + c.same + c.worse; return c.worse > c.better ? 'worse' : c.better > n / 2 ? 'helps' : c.same >= n / 2 ? 'little' : 'mixed' }
/** One lesson for each kind of change and its maker: the ones with enough cases, and the ones where it is too early to say. */
export function lessonsOf(cases: readonly Case[]): { counts: AdsWorkCount; lessons: AdsWorkLesson[]; early: AdsWorkLesson[] } {
  const counts = none(), by = new Map<string, AdsWorkLesson>()
  for (const c of cases) {
    counts[c.help]++
    const id = `${c.lever}|${c.up ? 'up' : 'down'}|${c.maker.kind}|${c.maker.id ?? c.maker.name}`, at = by.get(id) ?? { id, lever: c.lever, up: c.up, maker: c.maker, ...none(), n: 0, verdict: 'mixed' as const, markets: [] }
    at[c.help]++; if (c.help !== 'few') at.n++; if (c.market && !at.markets.includes(c.market)) at.markets.push(c.market); by.set(id, at)
  }
  const all = [...by.values()].map((l) => ({ ...l, verdict: verdictOf(l), markets: l.markets.sort() })).sort((a, b) => b.n - a.n || a.maker.name.localeCompare(b.maker.name))
  return { counts, lessons: all.filter((l) => l.n >= ADS_WORK_ENOUGH), early: all.filter((l) => l.n < ADS_WORK_ENOUGH && l.n + l.few > 0) }
}
