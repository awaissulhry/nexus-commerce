/** What the page Keyword harvest brings to the shared list of rules and their windows (`_rules/page.ts`): the words of a harvest, and its routes. */
import { helpedCell, nowWords } from '../../_rules/ruleLines'
import type { RulePage } from '../../_rules/page'
import type { Outcome } from '../../_rules/ruleApi'
import { MODE_WORD, holdsOf, plural, reasonSaid, type BidRuleRow } from '../../bid/rules/bidRulesModel'
import { archiveHarvestRule, unarchiveHarvestRule } from '../_shared/harvestApi'
import { modeBase, pickHarvestMode, shownHarvestMode, type ModeBefore } from './harvestRuleChanges'
import { restoreHarvestMode, saveHarvestMode, type Done } from './harvestRulesApi'
import { BRAIN_HARVEST_LOCK, bulkModeOptions, harvestHeldStep, harvestLast7Text, keywords7d, plainHold, plainRefusal, ruleLine } from './harvestRulesModel'

const out = (d: Done, body: unknown = null): Outcome => (d.ok ? { ok: true, body } : { ok: false, words: plainRefusal(d.words) })
const beforeOf = (body: unknown): ModeBefore | null => ((body as { before?: ModeBefore } | null)?.before) ?? null

export const harvestPage: RulePage = {
  maker: 'keyword-harvesting',
  list: { surface: 'ads-harvest-rules:2', views: 'ads-harvest-rules', file: 'harvest-rules', before: { hidden: ['lastRun', 'nextRun', 'market'], all: ['rule', 'mode', 'portfolios', 'campaigns', 'adGroups', 'last7', 'effect', 'lastRun', 'nextRun', 'market'] }, order: false, last: true },
  brainSays: 'Makes a keyword of what sold, for the products it looks after. No rule needed.',
  says: (r) => ruleLine(r.sentence),
  modes: { OFF: 'Does nothing.', WATCH: 'Notes what it would harvest. Makes nothing.', ASK: 'Shows you each search. You say yes or no.', AUTO: 'Makes keywords by itself, inside its limits of a day.' },
  closed: harvestHeldStep, locked: (r) => (r.kind === 'brain' ? BRAIN_HARVEST_LOCK : r.archived ? 'Archived: bring it back first' : null),
  shown: shownHarvestMode, pick: pickHarvestMode, many: bulkModeOptions,
  note: (r) => {
    const holds = holdsOf(r.mode).map(plainHold), why = holds.map((h) => reasonSaid(h)).join(' ')
    if (r.mode.acts !== r.mode.set) return { text: holds.some((h) => h.label === 'Pick Auto again') ? 'Pick Auto again' : nowWords(r.mode), why: why || 'Something holds it lower now.', less: true }
    return holds[0] ? { text: holds[0].label, why, less: false } : null
  },
  changed: (r) => { const l = r.last7d; return { n: keywords7d(r), under: l.refused ? `${l.refused} refused` : l.asks ? `${l.asks} asked` : null, bad: l.refused > 0, title: harvestLast7Text(r).replace(/ · /g, ', ') } },
  helped: (r) => { const h = helpedCell(r); return h && h.what === 'acos' ? { ...h, unit: '%' } : null },
  helpedWhy: (r) => (r.effect?.tooEarly ? `${plural(r.effect.tooEarly, 'keyword')} it made: too early to say` : 'It made no keyword in 60 days that could be compared'),
  // From "Ask me" on, a yes can make keywords: that needs the tick too.
  review: (draft, rows) => Object.entries(draft).flatMap(([id, next]) => {
    const r = rows.get(id)
    if (!r) return []
    const now = modeBase(r.mode)
    return [{ id, where: r.name, what: 'How it runs', now: MODE_WORD[now], next: MODE_WORD[next], raise: RANK[next] > RANK[now] && RANK[next] > 1, note: next === 'AUTO' ? 'Alone, inside its limits of a day' : next === 'ASK' ? 'You say yes or no to each search' : next === 'WATCH' ? 'It only writes down what it would do' : 'It does nothing' }]
  }),
  sure: (many) => (many ? 'I understand: from their next check these rules can make keywords and block where they were found.' : 'I understand: from its next check this rule can make keywords and block where they were found.'),
  stays: (one) => `Keywords ${one ? 'it' : 'they'} made stay, and so do their blocks`,
  write: {
    mode: async (row, next) => { const d = await saveHarvestMode(row.id, next); return d.ok ? { ok: true, body: null, back: async () => out(await restoreHarvestMode(row.id, d.before)) } : { ok: false, words: plainRefusal(d.words) } },
    archive: async (row) => { const s = await archiveHarvestRule(row.id); return s.ok ? { ok: true, body: s.data } : { ok: false, words: plainRefusal(s.words) } },
    unarchive: async (row) => { const s = await unarchiveHarvestRule(row.id); return s.ok ? { ok: true, body: s.data } : { ok: false, words: plainRefusal(s.words) } },
    restore: async (row, archived) => {
      const s = await unarchiveHarvestRule(row.id)
      if (!s.ok) return { ok: false, words: plainRefusal(s.words) }
      // Out of the archive it is Off. What it was before comes from the answer of the archive, never from a guess.
      const before = archived.ok ? beforeOf(archived.body) : null
      if (row.mode.set === 'OFF' && !before) return { ok: true, body: null }
      const m = await restoreHarvestMode(row.id, before)
      return m.ok ? { ok: true, body: null } : { ok: false, words: `It is back, but Off: ${plainRefusal(m.words)}` }
    },
  },
}
const RANK = { OFF: 0, WATCH: 1, ASK: 2, AUTO: 3 } as const
export const isRule = (r: BidRuleRow): boolean => r.kind !== 'brain' && !r.archived
