import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const text = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** A phone's first screen of a long list: what is listed begins in its upper half. */
describe('a long list on a phone', () => {
  const frame = text('./ListFrame.tsx')
  const css = text('./list-frame.css')

  it('the search, Filters and the page\'s own presses share the first line, in the order they are read; the cards draw no second search', () => {
    expect(frame).toMatch(/const first = phone && \(\(asCards && search && bar\) \|\| firstActs\) \? \(\s*<div className="fw-list-first">\s*\{asCards \? search : null\}\s*\{bar\}\s*\{firstActs\}\s*<\/div>/)
    // The plain list, the grouped one, and the board and the calendar, where the page's presses must not be lost.
    expect(frame.match(/\{first \?\? bar\}/g)).toHaveLength(3)
    // One number: the page and its style call the same width a phone.
    expect(css).not.toContain('671px')
    expect(frame.match(/search=\{first \? undefined : search\}/g)).toHaveLength(2)
  })

  it('what sorts, groups, shows and exports is one row that slides; while rows are ticked the bar stays as it is', () => {
    const phone = css.slice(css.indexOf('.fw-list-first {'))
    expect(phone).toMatch(/\.nds-cardlist-bar:not\(\.is-selecting, \.nds-cardlist-bulk, :has\(> \.nds-cardlist-search\)\) \{\s*flex-wrap: nowrap;\s*overflow-x: auto;/)
    expect(phone).toMatch(/:has\(> \.nds-cardlist-search\)\) \.nds-seg \{\s*flex-wrap: nowrap;/)
    // The search takes the room, whatever a list puts into it (a search and a choice beside it); the presses never shrink.
    expect(phone).toMatch(/\.fw-list-first > \* \{\s*flex: none;\s*\}\s*\.fw-list-first > :first-child \{\s*flex: 1 1 0;\s*min-width: 0;/)
    // 8 px to the row under it, whoever draws it: the frame right above its cards, or a page whose parts stand further apart.
    expect(phone).toMatch(/\.fw-list > \.fw-list-first \{\s*margin-block-end: var\(--nds-space-8\);/)
    expect(phone).toMatch(/\.fw-list-first \.nds-btn \{\s*height: 44px;\s*min-width: 44px;/)
  })

  it('work orders and shipments hand their presses over on a phone, and nothing is lost on the way', () => {
    const orders = text('../areas/production/work-orders/view/WorkOrdersListView.tsx')
    expect(orders).toMatch(/\{phone \? null : \(\s*<span className="fw-pr-actions">\s*\{release\}\s*\{fresh\}\s*\{more\}/)
    expect(orders).toMatch(/firstActs=\{\s*<>\s*\{fresh\}\s*\{more\}\s*<\/>/)
    expect(orders).toContain('{phone ? release : null}')
    const shipments = text('../areas/warehouse/shipments/list/view/ShipmentsListView.tsx')
    expect(shipments).toMatch(/\{phone \? null : \(\s*<span className="fw-sh-inline">\s*\{dispatch\}\s*\{fresh\}/)
    expect(shipments).toMatch(/<div className=\{phone \? 'fw-list-first' : undefined\}>\s*\{phone \? searchField : null\}\s*<ListFilterBar filter=\{bar\} \/>\s*\{phone \? fresh : null\}/)
    expect(shipments.match(/search=\{phone \? undefined : searchField\}/g)).toHaveLength(2)
    // The end of the day is pressed every evening: it stands whole, first in its row. Open problems stand first among the numbers. A line that says
    // nothing is due gives its room to the list, which says it too.
    expect(shipments).toMatch(/\{phone \? dispatch : null\}\s*\{rowsSelect\}/)
    expect(shipments).toContain('phone && problems > 0 ? [...metrics.slice(-1), ...metrics.slice(0, -1)] : metrics')
    expect(text('../areas/warehouse/shipments/shipments.css')).toMatch(/\.fw-sh:has\(\.fw-list\) \.fw-sh-cutoff-none \{\s*display: none;/)
    // The page draws the filter bar itself, on a phone too: a pick changes the grid under it, and must not close it.
    expect(shipments).toContain('drawn: true,')
  })
})
