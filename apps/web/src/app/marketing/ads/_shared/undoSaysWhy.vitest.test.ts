/** Editing correctness (group 3 review): an Undo that could not take back everything says so, with the server's reason. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { notBack, overWords } from '../_today/back'

describe('an Undo or a rollback some rows of which changed since says so (the answer\'s reason)', () => {
  const ads = join(__dirname, '..')
  const src = (file: string) => readFileSync(join(ads, file), 'utf8')
  it('the keyword tracker\'s Undo, the Suggestions Undo, the bulk-sheet rollback, the rule run rollback', () => {
    expect(src('rules-automation/keyword-tracker/rankApi.ts')).toContain("${b.changedSince && b.reason ? ` ${b.reason}` : ''}")
    // A file of Excel: only a whole way back is "Done"; the reason of the server stands beside what went back.
    expect(src('create/excel/useFile.ts')).toContain('(b.reversed ?? 0) > 0 && !b.failed && !b.changedSince')
    expect(src('create/excel/useFile.ts')).toContain("[b.summary, b.reason].filter(Boolean).join('. ')")
    expect(src('_today/back.ts')).toContain('return { why: notBack(status, got, shop), body: got }')
    expect(src('rules-automation/tabs/RuleListTab.tsx')).toContain("{done.changedSince && done.reason ? ` · ${done.reason}` : ''}")
    expect(src('rules-automation/_rules/ruleApi.ts')).toContain("${b.changedSince && b.reason ? ` · ${b.reason}` : ''}")
  })
  it('Suggestions, Alerts and the Change log: a set that went back in part is not "it went back", and says how many and why', () => {
    const part = notBack(200, { ok: false, reversed: 2, changedSince: 1, reason: 'Changed since: now 0.40' }, 'Amazon')
    expect(part).toContain('2 changes went back, the others not.')
    expect(notBack(200, { ok: true, reversed: 1, changedSince: 1, reason: 'Changed since: now 0.40' }, 'Amazon')).toContain('1 change went back, the others not.')
    expect(part).toContain('0.40')
    expect(notBack(409, { ok: false, reversed: 0, reason: 'Changed since: now 0.40' }, 'Amazon')).not.toContain('went back, the others')
    expect(notBack(200, { ok: true, reversed: 3 }, 'Amazon')).toBeNull()
  })
  it('🔴 an eBay rate that goes back over what a sale leaves: said before, with both numbers', () => {
    const tax = { withTax: 45, withoutTax: 27, held: null }, one = { over: 1, of: 1, ratePct: 40, breakEvenAdRatePct: 27, breakEvenTax: tax }
    expect(overWords(one)).toBe('40% is over the limit. A sale leaves 27% for ads, without the tax. With the tax: 45%. It goes back because you ask for it. A rule that works by this limit can lower it again.')
    expect(overWords({ ...one, over: 2, of: 5 })).toContain('2 of 5 rates go back over the limit. The one most over: 40%.'); expect(overWords(null)).toBeNull(); expect(overWords({ over: 1, of: 1, ratePct: 40 })).toBeNull()
    for (const f of ['suggestions/DoneOne.tsx', '_today/ChangeWindow.tsx']) { expect(src(f)).toContain("=== 'ebay' ? lookEbay : lookBefore)"); expect(src(f)).toContain('over={before.over}') }
    // The history of one campaign has no window: the first press says it, the second one does it.
    expect(src('campaigns/_one/History.tsx')).toContain("if (c.back.can === 'rule' && !asks[c.id]) {"); expect(src('campaigns/_one/History.tsx')).toContain("asks[c.id] ? 'Yes, take it back' : 'Take back'")
  })
  it('the windows of a yes and of a change stay open with those words: only a null closes them', () => {
    expect(src('suggestions/DoneOne.tsx')).toContain('if (why) setBad(why); else onBack(left)')
    expect(src('_today/ChangeWindow.tsx')).toContain('if (why) setBad(why); else good()')
  })
})
