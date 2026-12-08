import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * gh-c visual review 12-07 (lead 43): two portal tables cut what they say. V13-P29 Returns & claims (measured at 1440 on the look
 * copy): the case column had ~60 px it never used while Type ("Compl…"), Status ("Approved — send it b…") and Next step were cut.
 * V13-P27 My production: two marks in the Stage cell wrapped to a fifth line the stacked row cannot hold. Source pins: the widths,
 * the two-line next step, the wrapping heads, the one-line marks.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('V13-P29: the returns table keeps its words', () => {
  const view = read('./view/ReturnsListView.tsx')
  it('gives the type, the status and the next step the room the case did not use', () => {
    expect(view).toContain("column('case', t('col.case'), CaseCell, { flex: 1, minWidth: 212 })")
    expect(view).toContain("column('type', t('col.type'), TypeCell, { flex: 0.5, minWidth: 104 })")
    expect(view).toContain("column('status', t('col.status'), StatusCell, { flex: 0.9, minWidth: 184 })")
    expect(view).toMatch(/'fw-pret-next is-yours fw-pret-lines2' : 'fw-pret-next fw-pret-lines2'/)
    expect(view.match(/wrapHeaderText: true, autoHeaderHeight: true/g)).toHaveLength(2)
    expect(read('./returns.css')).toMatch(/\.fw-pret-lines2 \{[^}]*-webkit-line-clamp: 2;[^}]*white-space: normal;/)
  })
})

describe('V13-P27: the production Stage cell keeps four lines', () => {
  it('its marks stay on one line, each shortening with its full words on hover', () => {
    expect(read('../production/production.css')).toMatch(/\.fw-pprod-stack > \.fw-pprod-marks \{\s*flex-wrap: nowrap;\s*overflow: hidden;\s*\}/)
    expect(read('../production/view/ProductionListView.tsx')).toContain("truncate title={mark[locale]}>")
  })
})
