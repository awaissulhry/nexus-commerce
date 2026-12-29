/**
 * The history of a rule, check by check: a block for each time it looked, with what it changed then, and a block for each
 * time you said yes. Pure, over the changes (GET /advertising/bid-rules/:id/history) and the runs (its executions).
 *
 * The evaluator looks every 15 minutes and writes one line for each keyword it matched, so lines of the same quarter of an
 * hour are one check. A change you said yes to carries you as its author and stands apart from what the rule did alone.
 */
import { undoView, type UndoView } from '../bid/_shared/delivery'
import type { RuleChange } from '../bid/rules/bidRulesModel'
import type { RunRow } from './ruleSettings'

const TICK = 15 * 60_000
const tickOf = (iso: string) => Math.floor(Date.parse(iso) / TICK)

export interface Check {
  id: string
  at: string
  by: 'rule' | 'you'
  changes: RuleChange[]
  /** New questions it left for you, and what stopped it, when it was stopped. */
  asked: number
  trouble: string | null
}

export function checksOf(changes: readonly RuleChange[], runs: readonly RunRow[], since: number): Check[] {
  const out = new Map<string, Check>()
  const at = (key: string, iso: string, by: Check['by']): Check => {
    const c = out.get(key) ?? { id: key, at: iso, by, changes: [], asked: 0, trouble: null }
    out.set(key, c)
    return c
  }
  for (const c of changes) at(`${c.who.kind === 'person' ? 'you' : 'rule'}:${tickOf(c.at)}`, c.at, c.who.kind === 'person' ? 'you' : 'rule').changes.push(c)
  for (const r of runs) {
    if (Date.parse(r.startedAt) < since) continue
    const c = at(`rule:${tickOf(r.startedAt)}`, r.startedAt, 'rule')
    if (r.status === 'FAILED' || r.status === 'CAP_EXCEEDED') c.trouble = r.errorMessage ?? (r.status === 'FAILED' ? 'The check failed' : 'It reached its limit of the day')
    else if (r.dryRun && r.status !== 'NO_MATCH') c.asked += Math.max(1, (r.actionResults ?? []).filter((a) => a.ok).length)
  }
  return [...out.values()].map((c) => ({ ...c, changes: [...c.changes].sort((a, b) => b.at.localeCompare(a.at)) })).sort((a, b) => b.at.localeCompare(a.at))
}

/** The way back of one change: its handle, or why there is none. */
export const wayBack = (c: RuleChange, now = Date.now()): UndoView => undoView({ changeId: c.changeId, undoBlocked: c.undoBlocked, at: c.at }, now)
export const backOf = (c: Check, now = Date.now()): RuleChange[] => c.changes.filter((x) => wayBack(x, now).kind === 'undo')
export const refusedOf = (c: Check): number => c.changes.filter((x) => /^(FAILED|REFUSED)$/i.test(x.delivery ?? '')).length

/** "Changed 5 bids", "You said yes to 3 bids", "Looked, nothing to change". */
export function checkSaid(c: Check): string {
  const n = c.changes.length - refusedOf(c), bids = c.changes.every((x) => /bid/i.test(x.field)), word = bids ? (n === 1 ? 'bid' : 'bids') : n === 1 ? 'thing' : 'things'
  const did = c.changes.length ? `${c.by === 'you' ? 'You said yes to' : 'Changed'} ${n} ${word}` : c.asked || c.trouble ? '' : 'Looked, nothing to change'
  return [did, c.asked ? `${c.asked} new ${c.asked === 1 ? 'question waits' : 'questions wait'}` : '', c.trouble ?? ''].filter(Boolean).join(', ')
}
