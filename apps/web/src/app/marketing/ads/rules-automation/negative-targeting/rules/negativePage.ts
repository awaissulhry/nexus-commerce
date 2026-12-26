/** What the page Negative targeting brings to the shared list of rules and their windows (`_rules/page.ts`): the words of a block, and its routes. */
import type { RulePage } from '../../_rules/page'
import { decideAsks, type Outcome } from '../../_rules/ruleApi'
import { bulkModeOptions, canChangeBids, pickMode, shownMode } from '../../_rules/ruleChanges'
import { serverWords } from '../../../_shared/serverWords'
import type { Sent } from '../../_searches/requests'
import { cash } from '../../_searches/words'
import { heldStep, MODE_WORD, plural, type BidMode, type BidRuleRow } from '../../bid/rules/bidRulesModel'
import { said } from '../waste/history'
import { readRows } from '../waste/wasteApi'
import { archiveNegRule, saveNegMode, unarchiveNegRule } from './rulesApi'
import { HARVEST_ID, isNeg, lineSaid, noteSaid, stopped7, stopped7Said } from './rules'

const out = (s: Sent<unknown>): Outcome => (s.ok ? { ok: true, body: s.data } : { ok: false, words: serverWords(s.words) })
const NEXT: Readonly<Record<BidMode, string>> = { OFF: 'It does nothing', WATCH: 'It only writes down what it would do', ASK: 'You say yes or no to each one', AUTO: 'Alone, inside its limits of a day' }
/** Its own switch says "ask": this list sets the level only, so on Watch or Auto it would go on asking. Only its maker sets the switch. */
const ASKS_ITSELF = 'This rule is set to ask first. Open the rule to change that'
/** Why a step is closed, in plain words. */
const closed = (r: BidRuleRow, step: string): string | null => { if (r.mode.asks && (step === 'AUTO' || step === 'WATCH')) return ASKS_ITSELF; const h = heldStep(r, step); return h ? said(h) : null }

/** The questions of a rule that wait now, by number. None when they cannot be read: then only the rule comes back. */
const asksOf = async (rule: string): Promise<string[]> => { try { const a = await readRows({ market: 'all', show: 'waiting' }); return [...new Set(a.rows.flatMap((w) => (w.waiting?.by.id === rule && w.waiting.approvalId.startsWith('suggestion:') ? [w.waiting.approvalId.slice(11)] : [])))] } catch { return [] } }

export const negativePage: RulePage = {
  maker: 'negative-targeting',
  list: { surface: 'ads-neg-rules:2', views: 'ads-neg-rules', file: 'negative-rules', before: { hidden: ['lastRun', 'nextRun', 'market'], all: ['rule', 'mode', 'scope', 'last7', 'waiting', 'lastRun', 'nextRun', 'market'] }, order: false, last: true, helped: 'Waste, before → now', widths: { effect: 198 } },
  brainSays: (r) => (r.id === HARVEST_ID ? 'Blocks a search where it was found' : 'Blocks searches of its own products'),
  says: (r) => (isNeg(r) ? lineSaid(r.neg) : r.sentence),
  modes: { OFF: 'Does nothing.', WATCH: 'Notes what it would stop. Changes nothing.', ASK: 'Shows you each one. You say yes or no.', AUTO: 'Blocks and pauses by itself, inside its limits of a day.' },
  closed, locked: (r) => (r.id === HARVEST_ID ? 'Harvest is set on the page Keyword harvest' : r.kind === 'brain' ? 'Set per product: the Brain’s product settings' : r.archived ? 'Archived: bring it back first' : null),
  shown: shownMode, pick: (d, r, next) => pickMode(d, r, next, closed), many: (rows) => bulkModeOptions(rows, closed).map((o) => ({ ...o, ...(o.note ? { note: said(o.note) } : {}), ...(o.heldReason ? { heldReason: said(o.heldReason) } : {}) })),
  note: noteSaid,
  changed: (r) => { const l = r.last7d, w = isNeg(r) ? r.neg : null; return { n: w ? stopped7(w) : 0, under: l.refused ? `${l.refused} refused` : l.asks ? `${l.asks} asked` : null, bad: l.refused > 0, title: [w ? stopped7Said(w) || 'Nothing stopped' : '', l.asks ? `${l.asks} asked` : '', l.applied ? `${l.applied} with your yes` : '', w?.last7d.askedByCaps ? `${w.last7d.askedByCaps} over its limit of a day, so it asked` : '', l.refused ? `${l.refused} refused` : '', l.runs ? plural(l.runs, 'check') : 'no check'].filter(Boolean).join(', ') } },
  helped: (r) => { const s = isNeg(r) ? r.saved : null; return s && s.from > 0 ? { from: s.from, to: s.to, by: Math.round(((s.to - s.from) / s.from) * 100), good: s.to === s.from ? null : s.to < s.from, unit: '%', say: (v) => cash(s, v, true) } : null },
  helpedWhy: (r) => (isNeg(r) && r.neg.source === 'rule' ? 'Nexus can say it 14 days after its first stop' : 'Look in the list “Stopped”'),
  // From "Ask me" on, a yes can block searches and pause keywords: that needs the tick too.
  review: (draft, rows) => Object.entries(draft).flatMap(([id, next]) => { const r = rows.get(id); if (!r) return []; const less = r.mode.acts !== r.mode.set ? noteSaid(r) : null; return [{ id, where: r.name, what: 'How it runs', now: MODE_WORD[r.mode.set], next: MODE_WORD[next], raise: canChangeBids(r.mode.set, next), note: less?.text ?? NEXT[next] }] }),
  sure: (many) => (many ? 'I understand: from their next check these rules can block searches or pause keywords.' : 'I understand: from its next check this rule can block searches or pause keywords.'),
  stays: (one) => `What ${one ? 'it' : 'they'} blocked or paused stays stopped`,
  write: {
    mode: async (row, next) => { const was = row.mode.set, o = out(await saveNegMode(row.id, next)); return o.ok ? { ...o, back: async () => out(await saveNegMode(row.id, was)) } : o },
    archive: async (row) => {
      // Its questions end with it. "Take back" asks them again, so they are remembered here first.
      const asks = row.waiting ? await asksOf(row.id) : [], s = await archiveNegRule(row.id)
      return s.ok ? { ok: true, body: { ...s.data, asks } } : out(s)
    },
    unarchive: async (row) => out(await unarchiveNegRule(row.id)),
    restore: async (row, archived) => {
      const back = out(await unarchiveNegRule(row.id)), asks = archived.ok ? (archived.body as { asks?: string[] } | null)?.asks ?? [] : []
      if (!back.ok) return back
      if (asks.length) await decideAsks(asks.map((id) => ({ id, kind: 'restore' as const })))
      if (row.mode.set === 'OFF') return back
      const m = out(await saveNegMode(row.id, row.mode.set)); return m.ok ? m : { ok: false, words: `It is back, but Off: ${m.words}` }
    },
  },
}
