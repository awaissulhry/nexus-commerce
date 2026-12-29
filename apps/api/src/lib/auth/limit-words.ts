/**
 * What a sale leaves for ads is a margin (`financials.margins.view`). Where it has a key of its own, the filter of the answers
 * (field-filter.ts) takes it out. Here it goes out of the sentences that name it ("rate 30% exceeds break-even 15.5%"), and out of
 * the condition of a rule that was measured against it. The sentence stays: why something was refused is for all, the number is not.
 */
import { FIELDS } from '@nexus/shared/permissions'
import type { ResolvedPermissions } from './rbac.js'

const NAMED = /(\bbreak-?even(?: with(?:out)? the tax(?: in it)?)?) \d[\d.]*%(?: × \d[\d.]*)?/gi

/** Null or left out: nobody is known, so nothing is shown. */
export const seesLimit = (who: ResolvedPermissions | null | undefined): boolean => !!who && (who.isOwner || who.permissions.has(FIELDS.financialsView) || who.permissions.has(FIELDS.financialsMarginsView))
/** One sentence without the number. Pure. */
export const withoutLimit = (text: string): string => text.replace(NAMED, '$1')
/** The same for a whole answer. Pure. */
export function answerWithoutLimit<T>(answer: T): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return withoutLimit(v)
    if (Array.isArray(v)) return v.map(walk)
    if (v === null || typeof v !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(v) as null)) return v
    const out = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
    // What was compared, beside what it was compared with (ebay-ads-automation.service.ts).
    if ('cmp' in out && out.benchmark === 'break_even') out.cmp = null
    if ('cmp' in out && out.metric === 'rate_minus_breakeven') out.value = null
    return out
  }
  return walk(answer) as T
}
