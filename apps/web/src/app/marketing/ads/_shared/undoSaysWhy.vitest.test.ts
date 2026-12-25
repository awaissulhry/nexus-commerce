/** Editing correctness (group 3 review): an Undo that could not take back everything says so, with the server's reason. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('an Undo or a rollback some rows of which changed since says so (the answer\'s reason)', () => {
  const ads = join(__dirname, '..')
  const src = (file: string) => readFileSync(join(ads, file), 'utf8')
  it('the keyword tracker\'s Undo, the Suggestions Undo, the bulk-sheet rollback, the rule run rollback', () => {
    expect(src('rules-automation/keyword-tracker/rankApi.ts')).toContain("${b.changedSince && b.reason ? ` ${b.reason}` : ''}")
    const suggestions = src('suggestions/SuggestionsClient.tsx')
    expect(suggestions).toContain('} else if (r.ok && (j?.reversed ?? 0) > 0 && j?.changedSince) {')
    // A file of Excel: only a whole way back is "Done"; the reason of the server stands beside what went back.
    expect(src('create/excel/useFile.ts')).toContain('(b.reversed ?? 0) > 0 && !b.failed && !b.changedSince')
    expect(src('create/excel/useFile.ts')).toContain("[b.summary, b.reason].filter(Boolean).join('. ')")
    expect(src('rules-automation/tabs/RuleListTab.tsx')).toContain("{done.changedSince && done.reason ? ` · ${done.reason}` : ''}")
    expect(src('rules-automation/_rules/ruleApi.ts')).toContain("${b.changedSince && b.reason ? ` · ${b.reason}` : ''}")
  })
  it('a Suggestions Undo that left part of its set is not marked undone (its Undo stays)', () => {
    const suggestions = src('suggestions/SuggestionsClient.tsx')
    const partial = suggestions.slice(suggestions.indexOf('j?.changedSince) {'), suggestions.indexOf('} else if (r.ok && j?.ok !== false'))
    expect(partial).not.toContain('rolledBack: true')
  })
  it('re-review (c) — the A.I. Bids queue Undo too: a partial set is not "Change undone" and not marked undone', () => {
    const suggestions = src('suggestions/SuggestionsClient.tsx')
    const ai = suggestions.slice(suggestions.indexOf('const aiDoUndo'), suggestions.indexOf('const applyAiStaged'))
    const partial = ai.slice(ai.indexOf('j?.changedSince) {'), ai.indexOf('} else if (r.ok && j?.ok !== false'))
    expect(partial).toContain("toast(`${j.reversed} change${j.reversed === 1 ? '' : 's'} undone. ${j.reason ?? ''}`.trim(), 'warning')")
    expect(partial).not.toContain('rolledBack: true')
  })
})
