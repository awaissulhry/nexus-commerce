/**
 * HARVEST ENGINE — a press sends what stood on the page: the start bid of each search, the ad group where its keyword goes, and the ad
 * groups that it blocks. The sales of a search move while a page stands open, and its start bid with them: then the press would send a
 * number that nobody saw. So the plan of now is compared with it before anything is asked; when it is another one nothing goes, and the
 * answer brings the rows as they are now. The same promise as a yes to a rule's question (yes-shown.ts). A request that names nothing
 * (an older page, Claude) is as before.
 */
import { z } from 'zod'
import { harvestCandidates, type HarvestCandidateRow } from './candidates.js'
import { parseCandidateId } from './ids.js'
import type { PreviewItem } from './preview.js'

/** What the page showed of one search. What is absent was not shown (money that is hidden): it is not compared. */
export const SHOWN_INPUT = z.object({
  /** Null: no bid stood there. */
  bidCents: z.number().int().min(0).max(100_000).nullable().optional(),
  /** Where its keyword goes; null: a new campaign, or no place yet. */
  adGroupId: z.string().trim().min(1).max(64).nullable().optional(),
  /** The ad groups that it blocks. */
  blocks: z.array(z.string().trim().min(1).max(64)).max(500).optional(),
})
export type ShownHarvest = z.infer<typeof SHOWN_INPUT>
export interface ShownItem { candidateId: string; shown?: ShownHarvest }

export const CHANGED_SAID = 'Changed since you looked. Nothing was sent. Look again.'

type Planned = Pick<PreviewItem, 'candidateId' | 'ok' | 'bidCents'> & {
  destination: null | { kind: 'existing'; adGroup: { id: string }; status: string } | { kind: 'new' }
  sources: ReadonlyArray<{ adGroup: { id: string }; action: string }>
  funnel: ReadonlyArray<{ adGroup: { id: string }; action: string }>
}

/**
 * The searches whose plan of now is not what the page showed. A bid counts only when a keyword is written (one that stands already keeps
 * its own); a block less is right, it is there already; one more is not. An item that cannot go is refused with its reason, not here. Pure.
 */
export function movedItems(asked: readonly ShownItem[], plan: readonly Planned[]): string[] {
  const now = new Map(plan.map((i) => [i.candidateId, i]))
  return asked.filter(({ candidateId, shown }) => {
    const i = now.get(candidateId), to = i?.destination
    if (!shown || !i?.ok || !to) return false
    const writes = to.kind === 'new' || to.status !== 'already-there', known = shown.blocks && new Set(shown.blocks)
    return (shown.bidCents !== undefined && writes && i.bidCents !== shown.bidCents)
      || (shown.adGroupId !== undefined && (to.kind === 'existing' ? to.adGroup.id : null) !== shown.adGroupId)
      || (!!known && [...i.sources, ...i.funnel].some((b) => b.action === 'negate' && !known.has(b.adGroup.id)))
  }).map((x) => x.candidateId)
}

/** The rows of these searches as the list would draw them now. Writes nothing. */
export async function rowsNow(ids: readonly string[]): Promise<HarvestCandidateRow[]> {
  const known = ids.map(parseCandidateId).filter((x): x is NonNullable<typeof x> => !!x)
  if (!known.length) return []
  const got = await harvestCandidates({ market: [...new Set(known.map((x) => x.market))].join(','), productIds: [...new Set(known.map((x) => x.productId))], state: ['all'] }, { all: true })
  return 'error' in got ? [] : got.data.rows.filter((r) => ids.includes(r.id))
}
