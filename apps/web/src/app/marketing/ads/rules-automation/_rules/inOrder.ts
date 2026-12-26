/**
 * Requests that belong together, in the order that is safe. Pure.
 *
 * What makes a helper smaller goes first. What lets it do more waits until all of that is saved, and a step up goes last. "Take back"
 * goes the other way round, with the same care: the step down first, the wider place last. A line that is refused, or whose answer is
 * lost, holds only the lines that wait for it: lines of different helpers never wait for each other.
 */
import type { ReviewChange } from '@/design-system/patterns'
import type { Outcome, ScopeValue } from './ruleApi'
import type { Answers, Stands } from './stands'

/** Null: it worked. Words: it was refused. `lost`: nobody knows if it stands there, so the way back asks for it too. `now`: what stands there all the same, in words. */
export type Said = string | null | { words: string; lost?: true; now?: string }
export const wordsOf = (s: Said): string | null => (s && typeof s === 'object' ? s.words : s)
export const saidOf = (out: Outcome): Said => (out.ok ? null : out.lost || out.now ? { words: out.words, ...(out.lost ? { lost: true as const } : {}), ...(out.now ? { now: out.now } : {}) } : out.words)

export interface OrderLine {
  change: ReviewChange
  save: () => Promise<Said>
  /** Puts back what stood there. */
  back: () => Promise<Said>
  /** What a good answer reads as. */
  good?: { save?: string; back?: string }
  /** The lines that have to go well first; else this one is not sent. */
  after?: { save?: readonly string[]; back?: readonly string[] }
}

/** One after the other. `stands`: what is there after it, or may be there. */
export async function runLines(lines: readonly OrderLine[], which: 'save' | 'back', tell: (done: number) => void = () => {}): Promise<{ results: Answers; stands: string[] }> {
  const results: Answers = {}, stands = new Set<string>(), name = new Map(lines.map((l) => [l.change.id, l.change.what])), back = which === 'back'
  for (const [i, l] of (back ? [...lines].reverse() : lines).entries()) {
    const id = l.change.id, first = l.after?.[which]?.find((x) => results[x] && !results[x]!.ok)
    const said: Said = first ? `${back ? 'Not put back' : 'Not sent'}: “${name.get(first) ?? first}” has to ${back ? 'go back' : 'be saved'} first` : await l[which](), why = wordsOf(said), more = said && typeof said === 'object' ? said : null
    // Refused on the way back: it stands as it stood, and only the save knows how. The host puts the two together (`stands.ts` afterBack).
    const at: Stands | undefined = !why ? (back ? 'old' : 'new') : more?.now ? { now: more.now } : more?.lost ? 'unknown' : back ? undefined : 'old'
    results[id] = { ok: !why, words: why ?? l.good?.[which] ?? (back ? 'Put back' : 'Saved'), ...(back ? { verb: 'put back' } : {}), ...(at ? { stands: at } : {}) }
    if (back ? why : !why || more) stands.add(id)
    tell(i + 1)
  }
  return { results, stands: lines.map((l) => l.change.id).filter((id) => stands.has(id)) }
}

/** What a line does to how much may happen without a person: less, more, both (another place), or neither. */
export type Way = 'less' | 'more' | 'both' | 'same'
export interface WayLine extends OrderLine { way: Way; /** The step: first when it goes down, last when it goes up. */ step?: true }
const RANK: Readonly<Record<Way, number>> = { less: 1, same: 1, both: 2, more: 3 }
const rank = (l: WayLine): number => (l.step ? (l.way === 'more' ? 4 : 0) : RANK[l.way])
/** Brings them in the safe order, and says what each one waits for. `together`: do these two belong to the same helper? */
export function inOrder(lines: readonly WayLine[], together: (a: WayLine, b: WayLine) => boolean = () => true): OrderLine[] {
  const all = [...lines].sort((a, b) => rank(a) - rank(b)), ids = (own: WayLine, of: readonly WayLine[]) => of.filter((x) => together(own, x)).map((x) => x.change.id)
  return all.map((l, i) => {
    const { way, step: _step, ...line } = l
    return { ...line, after: { ...(way === 'more' || way === 'both' ? { save: ids(l, all.slice(0, i)) } : {}), ...(way === 'less' || way === 'both' ? { back: ids(l, all.slice(i + 1)) } : {}) } }
  })
}

const inside = (a: ScopeValue, b: ScopeValue): boolean => (['scopeMarketplace', 'scopePortfolioId', 'scopeCampaignId', 'scopeProductId'] as const).every((k) => b[k] === null || b[k] === a[k])
/** Another place: smaller, wider, or partly somewhere else. "All" holds every one. */
export const wayOfScope = (was: ScopeValue, next: ScopeValue): Way => { const less = inside(next, was), more = inside(was, next); return less && more ? 'same' : less ? 'less' : more ? 'more' : 'both' }
