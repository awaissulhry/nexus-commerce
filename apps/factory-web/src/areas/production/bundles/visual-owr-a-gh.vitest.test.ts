import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-a-gh-prod-board-bundles (glitch hunt, S2's visual review V11-P02 and V11-P03): the bundles list's "Place now" holds two lines
 * (the place, then the stuck wait — else Next), never three; the work order, customer and part columns are wide enough for their
 * words; a site code never breaks at its hyphen; the baskets board keeps room for its columns' shadow.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-a-gh-prod-board-bundles', () => {
  it('Place now: the stuck wait takes line 2 in place of Next; not stuck, Next is line 2', () => {
    const source = read('./view/parts.tsx')
    expect(source).toMatch(/\{stuck \? \(\s*<span className="fw-pr-inline">\s*<Tag tone="danger">/)
    expect(source).toMatch(/\) : \(\s*next && <span className="fw-pr-cell-sub">/)
  })

  it('the columns fit their words; the code keeps one line; the board has room for the shadow', () => {
    const view = read('./view/BundlesView.tsx')
    expect(view).toContain("colId: 'workOrder', headerName: t('col.workOrder'), minWidth: 168,")
    expect(view).toContain("colId: 'customer', headerName: words.t('customer.column'), minWidth: 120,")
    expect(view).toContain("colId: 'part', headerName: t('col.part'), minWidth: 130,")
    expect(read('./view/ScanPatterns.tsx')).toContain('<b>{entry.site.code}</b> <span>{t(entry.words.key, entry.words.params)}</span>')
    expect(read('./bundles.css')).toMatch(/\.fw-bd-off > b \{\s*flex: none;\s*white-space: nowrap;/)
    expect(read('../baskets/baskets.css')).toMatch(/\.fw-bb-board \{\s*padding: var\(--nds-space-8\) var\(--nds-space-8\) var\(--nds-space-32\);/)
  })
})
