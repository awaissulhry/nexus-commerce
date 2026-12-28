/** The kinds of change with the rules of the chosen shops alone: "363 done alone" by rules of Amazon says nothing on a page of eBay. Pure (`shopKinds.vitest.test.ts`). */
import type { AdsTodayKindLine, AdsTodayStep } from '@nexus/shared/ads-today'

const RANK: readonly AdsTodayStep[] = ['OFF', 'WATCH', 'ASK', 'AUTO']
export function kindsFor(kinds: readonly AdsTodayKindLine[] | null, shops: { amazon: boolean; ebay: boolean }): AdsTodayKindLine[] | null {
  if (!kinds) return null
  if (shops.amazon === shops.ebay) return [...kinds]
  return kinds.map((k) => {
    const mine = k.rules.filter((r) => (r.channel === 'ebay') === shops.ebay), ebay = k.rules.reduce((n, r) => n + (r.channel === 'ebay' ? r.alone7d ?? 0 : 0), 0), steps: Record<AdsTodayStep, number> = { OFF: 0, WATCH: 0, ASK: 0, AUTO: 0 }
    for (const r of mine) steps[r.step]++
    // What the engines of Nexus did alone, without a rule, is of Amazon.
    return { ...k, rules: mine, steps, step: [...RANK].reverse().find((s) => steps[s] > 0) ?? 'OFF', alone7d: shops.ebay ? ebay : k.alone7d - ebay }
  })
}
