/** The lines of one look in the Control room: the safe order of `_rules/inOrder.ts`, and what a new place means for it. Pure. */
import type { ReviewResult } from '@/design-system/patterns'
import { inOrder, runLines, wordsOf, type OrderLine, type Said, type Way, type WayLine } from '../../_rules/inOrder'
import { scopeOf, type WhereDraft } from '../../_rules/where'

export { inOrder, runLines, wordsOf, type OrderLine as LookLine, type Said, type Way, type WayLine }
export const saveAll = async (lines: readonly OrderLine[], which: 'save' | 'back', tell?: (done: number) => void): Promise<Record<string, ReviewResult>> => (await runLines(lines, which, tell)).results

/** Is the place `a` inside of `b`? "All" holds every one, and a product holds its sizes. */
const inside = (a: WhereDraft, b: WhereDraft): boolean => {
  const x = scopeOf(a), y = scopeOf(b)
  return (['scopeMarketplace', 'scopePortfolioId', 'scopeCampaignId', 'scopeProductId'] as const).every((k) => y[k] === null || y[k] === x[k] || (k === 'scopeProductId' && b.prod === 'line' && a.prod === 'size' && a.line === b.line))
}
/** Another place: smaller, wider, or partly somewhere else. */
export const wayOfPlace = (was: WhereDraft, next: WhereDraft): Way => { const less = inside(next, was), more = inside(was, next); return less && more ? 'same' : less ? 'less' : more ? 'more' : 'both' }
