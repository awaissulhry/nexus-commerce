/** What the page Bids brings to the shared list of rules and their windows (`_rules/page.ts`): the words of a bid, and its routes. */
import { helpedCell, helpedWhy, changesCell, modeNote } from '../../_rules/ruleLines'
import { isEbay } from '../../_rules/ebayRules'
import type { RulePage } from '../../_rules/page'
import { archiveRule, restoreMode, restoreRule, saveEbayMode, saveMode, unarchiveRule } from '../../_rules/ruleApi'
import { bulkModeOptions, modeReviewChanges, pickMode, shownMode } from '../../_rules/ruleChanges'
import { MODE_WORD, heldStep, modeLock } from './bidRulesModel'

export const bidPage: RulePage = {
  maker: 'bid',
  list: { surface: 'ads-bid-rules:2', views: 'ads-bid-rules', file: 'bid-rules', before: { hidden: ['nextRun'], all: ['rule', 'mode', 'portfolios', 'campaigns', 'adGroups', 'last7', 'effect', 'lastRun', 'nextRun', 'market'] }, order: true, last: false },
  brainSays: 'Sets the bid that fits your goal',
  says: (r) => r.words?.line ?? r.sentence,
  modes: { OFF: 'Does nothing.', WATCH: 'Notes what it would do. Changes nothing.', ASK: 'Shows you each change. You say yes or no.', AUTO: 'Changes bids by itself, inside your limits.' },
  closed: heldStep, locked: modeLock, shown: shownMode, pick: pickMode, many: bulkModeOptions, note: modeNote,
  changed: changesCell, helpedWhy,
  helped: (r) => { const h = helpedCell(r); return h && { ...h, unit: h.what === 'acos' ? '%' : ' orders' } },
  // Only a rule that will change bids by itself needs the tick; what "Ask me" finds waits for its own yes.
  review: (draft, rows) => modeReviewChanges(draft, rows).map((c) => ({ ...c, raise: c.next === MODE_WORD.AUTO, note: c.note === 'Can change bids' ? undefined : c.note })),
  sure: (many) => (many ? 'I understand: they change bids by themselves from their next check.' : 'I understand: it changes bids by itself from its next check.'),
  stays: (one) => `Bids ${one ? 'it' : 'they'} changed before stay as they are`,
  write: {
    mode: async (row, next) => {
      if (isEbay(row)) { const out = await saveEbayMode(row.id, next); return out.ok || out.lost ? { ...out, back: () => saveEbayMode(row.id, row.mode.set) } : out }
      // What stood there before comes from the rule itself: its level and its own switch, never from the word on the page.
      const out = await saveMode(row.id, next), { before } = out
      // Its answer can be lost and the mode stand there all the same: the way back is there too.
      return (out.ok || out.lost) && before ? { ...out, back: () => restoreMode(row.id, before) } : out
    },
    archive: (row) => archiveRule(row.id), unarchive: (row) => unarchiveRule(row.id), restore: (row) => restoreRule(row.id, row.mode.stored ?? row.mode.set),
  },
}
