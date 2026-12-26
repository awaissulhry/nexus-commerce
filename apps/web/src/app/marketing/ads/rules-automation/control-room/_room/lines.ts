/**
 * The lines of one look, in the order that is safe. Pure.
 *
 * Many helpers: each line stands alone, and one that is refused never holds the next one back.
 * One helper: what it may do is made smaller first and wider last. A line that lets it do more waits for the others of that helper: it is
 * sent only when all before it are saved. "Put back" goes the other way round, with the same care: the step down first, its limits last.
 */
import type { ReviewChange, ReviewResult } from '@/design-system/patterns'
import { scopeOf, type WhereDraft } from '../../_rules/where'

/** Null: it worked. Words: it was refused. `lost`: nobody knows if it stands there, so "Put back" asks for it too. */
export type Said = string | null | { words: string; lost: true }
export const wordsOf = (s: Said): string | null => (s && typeof s === 'object' ? s.words : s)

export interface LookLine {
  change: ReviewChange
  save: () => Promise<Said>
  /** Puts back what stood there. */
  back: () => Promise<Said>
  /** The lines that have to go well first; else this one is not sent. */
  after?: { save?: readonly string[]; back?: readonly string[] }
}

/** One after the other. `stands`: what is there after it, or may be there. */
export async function runLines(lines: readonly LookLine[], which: 'save' | 'back', tell: (done: number) => void = () => {}): Promise<{ results: Record<string, ReviewResult>; stands: string[] }> {
  const results: Record<string, ReviewResult> = {}, stands = new Set<string>(), name = new Map(lines.map((l) => [l.change.id, l.change.what])), back = which === 'back'
  for (const [i, l] of (back ? [...lines].reverse() : lines).entries()) {
    const id = l.change.id, first = l.after?.[which]?.find((x) => results[x] && !results[x]!.ok)
    const said: Said = first ? `${back ? 'Not put back' : 'Not sent'}: “${name.get(first) ?? first}” has to ${back ? 'go back' : 'be saved'} first` : await l[which](), why = wordsOf(said)
    results[id] = { ok: !why, words: why ?? (back ? 'Put back' : 'Saved'), ...(back ? { verb: 'put back' } : {}) }
    if (back ? why : !why || typeof said === 'object') stands.add(id)
    tell(i + 1)
  }
  return { results, stands: lines.map((l) => l.change.id).filter((id) => stands.has(id)) }
}
export const saveAll = async (lines: readonly LookLine[], which: 'save' | 'back', tell?: (done: number) => void): Promise<Record<string, ReviewResult>> => (await runLines(lines, which, tell)).results

/** What a line does to how much may happen without a person: less, more, both (another place), or neither. */
export type Way = 'less' | 'more' | 'both' | 'same'
export interface WayLine extends LookLine { way: Way; /** The step: first when it goes down, last when it goes up. */ step?: true }
const RANK: Readonly<Record<Way, number>> = { less: 1, same: 1, both: 2, more: 3 }
const rank = (l: WayLine): number => (l.step ? (l.way === 'more' ? 4 : 0) : RANK[l.way])
/** Brings them in the safe order, and says what each one waits for. `together`: do these two belong to the same helper? */
export function inOrder(lines: readonly WayLine[], together: (a: WayLine, b: WayLine) => boolean = () => true): LookLine[] {
  const all = [...lines].sort((a, b) => rank(a) - rank(b)), ids = (own: WayLine, of: readonly WayLine[]) => of.filter((x) => together(own, x)).map((x) => x.change.id)
  return all.map((l, i) => {
    const { way, step: _step, ...line } = l
    return { ...line, after: { ...(way === 'more' || way === 'both' ? { save: ids(l, all.slice(0, i)) } : {}), ...(way === 'less' || way === 'both' ? { back: ids(l, all.slice(i + 1)) } : {}) } }
  })
}

/** Is the place `a` inside of `b`? "All" holds every one, and a product holds its sizes. */
const inside = (a: WhereDraft, b: WhereDraft): boolean => {
  const x = scopeOf(a), y = scopeOf(b)
  return (['scopeMarketplace', 'scopePortfolioId', 'scopeCampaignId', 'scopeProductId'] as const).every((k) => y[k] === null || y[k] === x[k] || (k === 'scopeProductId' && b.prod === 'line' && a.prod === 'size' && a.line === b.line))
}
/** Another place: smaller, wider, or partly somewhere else. */
export const wayOfPlace = (was: WhereDraft, next: WhereDraft): Way => { const less = inside(next, was), more = inside(was, next); return less && more ? 'same' : less ? 'less' : more ? 'more' : 'both' }
