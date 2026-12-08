import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { designScreen } from './fixtures'

/**
 * owr-gh-c-visual-p5 (glitch hunt, visual review V13-P27 #1, Italian): My production's Stage cell. #2993 kept the marks on one line, so
 * an English row held its four lines; in Italian the tracker's row form put "In preparazione" and "Passo 1 di 5" on lines of their own
 * and the marks were cut at the row's edge again — and a row with a count and a next step was cut in either language. Now, in the
 * table, the step sits on the dots' line, the stage's name has the next line to itself (one line, whole on hover), and the count and
 * the next step share one line: the cell holds four lines at most whatever the words. A phone's card keeps every line (it grows).
 * Measured on the design case `stage-words` (next dev, 1440 and 390, en and it, light and dark): no Stage cell taller than its row.
 * Source pins (no layout engine in these tests).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const css = read('./production.css')
const view = read('./view/ProductionListView.tsx')

describe('V13-P27 #1 the Stage cell keeps its lines in any language', () => {
  it('in the table: the step on the dots\' line, the name alone on the next one (one line, "…" only past the full width)', () => {
    expect(css).toMatch(/\.fw-list-grid \.fw-pprod-strip > \.fw-prp-strip \.nds-milestones-now \{\s*display: contents;\s*\}/)
    expect(css).toMatch(/\.fw-list-grid \.fw-pprod-strip > \.fw-prp-strip \.nds-milestones-now-of \{\s*order: 1;\s*flex: none;\s*white-space: nowrap;\s*\}/)
    expect(css).toMatch(/\.fw-list-grid \.fw-pprod-strip > \.fw-prp-strip \.nds-milestones-now-label \{\s*order: 2;\s*flex: 1 0 100%;\s*min-width: 0;\s*overflow: hidden;\s*text-overflow: ellipsis;\s*white-space: nowrap;\s*\}/)
    expect(view).toContain('<span className="fw-pprod-strip" title={data.stage?.words[locale]}>')
  })

  it('the count and the next step: one line in the table ("·" between, hidden from a screen reader, the count whole), their own lines on a card', () => {
    expect(css).toMatch(/\.fw-pprod-subs \{\s*display: flex;\s*flex-direction: column;/)
    expect(css).toMatch(/\.fw-list-grid \.fw-pprod-subs \{\s*flex-direction: row;\s*gap: 0;\s*overflow: hidden;\s*\}/)
    expect(css).toMatch(/\.fw-list-grid \.fw-pprod-subs > \.fw-pprod-sub \+ \.fw-pprod-sub::before \{\s*content: '·';\s*content: '·' \/ '';/)
    expect(view).toContain("const subs = [data.count?.words[locale] ?? null, next].filter((part): part is string => part !== null)")
    expect(view).toContain('<span className="fw-pprod-subs" title={subs.join(\' · \')}>')
    // #2993's one-line marks stay as they were
    expect(css).toMatch(/\.fw-pprod-stack > \.fw-pprod-marks \{\s*flex-wrap: nowrap;\s*overflow: hidden;\s*\}/)
  })

  it('the design case holds the fullest cell: a long stage name, its count, the next step and two marks', () => {
    const shown = designScreen.cases.find((entry) => entry.id === 'stage-words')
    expect(shown).toBeDefined()
    const fixtures = read('./fixtures.ts')
    expect(fixtures).toContain("words: [PARTLY, CHANGE]")
    expect(fixtures).toContain("count: { done: 32, of: 40, words: w('32 of 40 inspected', '32 su 40 controllati') }")
    expect(fixtures).toContain("stage: stage('READY', '2026-11-25')")
  })
})
