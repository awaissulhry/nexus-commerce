/** What the pages Budgets and Placements bring to the shared list of rules and their windows (`_rules/page.ts`): the words of a budget or a place, and their routes. */
import { headRoom } from '../../_parts/money/room'
import { isLost } from '../../_shared/lostWords'
import { call } from '../dayparting/_data/api'
import { heldStep, LEVEL_OF_MODE, type BidMode, type BidRuleRow } from '../bid/rules/bidRulesModel'
import type { RulePage } from '../_rules/page'
import { restoreMode, saveMode, type Outcome } from '../_rules/ruleApi'
import { bulkModeOptions, modeReviewChanges, pickMode, shownMode } from '../_rules/ruleChanges'
import { helpedCell, modeNote } from '../_rules/ruleLines'
import { changesCell, lineFacts, moneyOf, nextCheck, notHelpedYet, type MoneyKind } from './rules'

const n = (v: number, one: string) => `${v} ${v === 1 ? one : `${one}s`}`
/** What stands beside the new mode in the look before it is saved. */
export function modeWill(r: BidRuleRow, next: BidMode): string {
  return next === 'AUTO' ? `Alone, inside its limits. Next check: ${nextCheck(moneyOf(r).money)}` : next === 'ASK' ? 'You say yes or no to each change' : next === 'WATCH' ? 'It only writes down what it would do'
    : r.waiting ? `It does nothing. ${n(r.waiting, 'question')} can get no yes any more` : 'It does nothing'
}

function pageOf(kind: MoneyKind): RulePage {
  const budget = kind === 'budget', things = budget ? 'budgets' : 'places', facts = (id: string, name: string, width: number, says: (typeof lineFacts)[keyof typeof lineFacts]) => ({ id, name, width: headRoom({ headerName: name, width }).width, says: (r: BidRuleRow) => says(moneyOf(r)) })
  const move = async (id: string, into: 'archive' | 'unarchive'): Promise<Outcome> => { const r = await call('POST', `money-pages/rules/${kind}/${encodeURIComponent(id)}/${into}`, {}); return r.ok ? { ok: true, body: r.body } : { ok: false, words: r.error, ...(isLost(r) ? { lost: true as const } : {}) } }
  return {
    maker: kind,
    list: {
      surface: `ads-${kind}-rules:1`, views: `ads-${kind}-rules`, file: `${kind}-rules`, before: { hidden: [], all: [] }, order: false, last: false, widths: { last7: 152, effect: 192 }, without: ['portfolios', 'adGroups'],
      more: [facts('looks', 'Looks at', 196, lineFacts.looks), facts('checks', 'Checks', 170, lineFacts.checks), facts('usedmin', 'Budget used', 140, lineFacts.used), facts('acosmax', 'ACoS asked', 140, lineFacts.acos), facts('cap', 'Most campaigns a day', 170, lineFacts.cap), facts('limits', 'Lowest and highest', 160, lineFacts.limits)],
    },
    copies: true, looks: true,
    brainSays: '', says: (r) => r.words?.line ?? r.sentence,
    modes: { OFF: 'Does nothing.', WATCH: 'Notes what it would do. Changes nothing.', ASK: 'Shows you each change. You say yes or no.', AUTO: `Changes ${things} by itself, inside your limits.` },
    closed: heldStep, locked: (r) => (r.archived ? 'Archived: bring it back first' : null), shown: shownMode, pick: pickMode, many: bulkModeOptions, note: modeNote,
    changed: (r) => { const c = changesCell(moneyOf(r).money), l = r.last7d; return { n: c.n, under: c.under, bad: l.refused > 0, title: l.runs ? `${n(l.runs, 'check')} in 7 days: ${c.n} changed${l.asks ? `, ${l.asks} asked` : ''}${l.refused ? `, ${l.refused} refused` : ''}` : 'No check in 7 days' } },
    helped: (r) => { const h = helpedCell(r); return h && { ...h, unit: h.what === 'acos' ? '%' : ' orders' } },
    helpedWhy: (r) => notHelpedYet(moneyOf(r).money),
    // From "Ask me" on, a yes changes money: that needs the tick too.
    review: (draft, rows) => modeReviewChanges(draft, rows).map((c) => ({ ...c, what: 'How it runs', note: modeWill(rows.get(c.id)!, draft[c.id]!) })),
    sure: (many) => (many ? `I understand: from their next check these rules change ${things}, alone or with my yes.` : `I understand: from its next check this rule changes ${things}, alone or with my yes.`),
    stays: (one) => `${budget ? 'Budgets' : 'Places'} ${one ? 'it' : 'they'} changed stay as they are now`,
    write: {
      mode: async (row, next) => { const out = await saveMode(row.id, next), { before } = out; return (out.ok || out.lost) && before ? { ...out, back: () => restoreMode(row.id, before) } : out },
      archive: (row) => move(row.id, 'archive'), unarchive: (row) => move(row.id, 'unarchive'),
      // Out of the archive it is Off: then it gets the level of before. Its own switch stayed in there.
      restore: async (row) => { const out = await move(row.id, 'unarchive'); if (!out.ok || row.mode.set === 'OFF') return out; const m = await restoreMode(row.id, { level: LEVEL_OF_MODE[row.mode.stored ?? row.mode.set] }); return m.ok ? m : { ok: false, words: `It is back, but not as before: ${m.words}` } },
    },
  }
}
export const moneyPage: Readonly<Record<MoneyKind, RulePage>> = { budget: pageOf('budget'), placement: pageOf('placement') }
