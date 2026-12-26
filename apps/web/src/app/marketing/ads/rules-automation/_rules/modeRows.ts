/**
 * The rows of one save on the pages of rules: a new mode for one or many rules, and a new place for one of them. The place and the mode of
 * the same rule belong together (`inOrder.ts`): a rule never works alone in more places than a person saw in the look.
 */
import type { ReviewChange, ReviewResult } from '@/design-system/patterns'
import { MODE_WORD, modeRank, type BidMode, type BidRuleRow } from '../bid/rules/bidRulesModel'
import { inOrder, runLines, saidOf, wayOfScope, type OrderLine, type WayLine } from './inOrder'
import type { RulePage } from './page'
import { saveScope, type Outcome, type ScopeValue } from './ruleApi'

/** A new place for one rule, looked at and saved together with its mode. */
export interface WhereChange { id: string; name: string; was: ScopeValue; next: ScopeValue; lines: ReviewChange[] }
export interface ModePick { row: BidRuleRow; next: BidMode; change: ReviewChange }
const PLACE = 'its-place'

/** Does this pick let the rule do less? On Auto it may ask only (a switch inside of it): then "Watch" is less, and "Auto" once more is more. */
export const wayOfPick = (mode: Pick<BidRuleRow['mode'], 'set' | 'acts'>, next: BidMode): 'less' | 'more' => (modeRank(next) < modeRank(mode.set) || (next === mode.set && modeRank(mode.acts) > modeRank(next)) ? 'less' : 'more')

function modeLine(page: Pick<RulePage, 'write'>, { row, next, change }: ModePick): WayLine {
  let back: (() => Promise<Outcome>) | undefined
  return {
    way: wayOfPick(row.mode, next), step: true, change, good: { back: `Back on ${MODE_WORD[row.mode.set]}` },
    save: async () => { const out = await page.write.mode(row, next); back = out.back; return saidOf(out) },
    back: async () => (back ? saidOf(await back()) : 'What it was is not known: pick its mode again'),
  }
}
export interface ModeSave { results: Record<string, ReviewResult>; /** The rules whose mode is saved. */ saved: string[]; /** Null: nothing stands there. Pressed again, it asks only for what did not go back. */ undo: (() => Promise<Record<string, ReviewResult>>) | null }
/** `tell`: how many lines of the look are done. */
export async function saveModes(page: Pick<RulePage, 'write'>, picks: readonly ModePick[], where: WhereChange | null, tell: (done: number) => void = () => {}): Promise<ModeSave> {
  const place: WayLine | null = where && { way: wayOfScope(where.was, where.next), change: { id: PLACE, where: where.name, what: 'Its new place', now: '', next: '' }, good: { back: 'As before' }, save: async () => saidOf(await saveScope(where.id, where.next)), back: async () => saidOf(await saveScope(where.id, where.was)) }
  const all: OrderLine[] = inOrder([...(place ? [place] : []), ...picks.map((p) => modeLine(page, p))], (a, b) => [a, b].every((x) => x.change.id === PLACE || x.change.id === where?.id))
  // One request can be several lines of the look: the market, the campaigns, the products of the new place.
  const size = (l: OrderLine) => (l.change.id === PLACE ? where!.lines.length : 1), shown = (r: Record<string, ReviewResult>) => { const { [PLACE]: at, ...rest } = r; return at ? { ...rest, ...Object.fromEntries(where!.lines.map((l) => [l.id, at])) } : rest }
  const { results, stands } = await runLines(all, 'save', (done) => tell(all.slice(0, done).reduce((n, l) => n + size(l), 0)))
  let left = stands
  return {
    results: shown(results), saved: picks.map((p) => p.row.id).filter((id) => results[id]?.ok),
    undo: stands.length ? async () => { const r = await runLines(all.filter((l) => left.includes(l.change.id)), 'back'); left = r.stands; return shown(Object.fromEntries(Object.entries(r.results).map(([id, x]) => [id, { ...x, verb: 'taken back' }]))) } : null,
  }
}
