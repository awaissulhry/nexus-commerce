import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TILES, tilesOnAPhone } from './map'

const text = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** A phone's first screen of the orders: what a person came for stands in its upper half. */
describe('the orders on a phone', () => {
  const page = text('./OfficeSheetPage.tsx')
  const css = text('./office-sheet.css')
  const phone = page.slice(page.indexOf('{phone ? (\n'), page.indexOf('{/* The first click into an order'))

  it('has the search, a new order and what changed meanwhile: the sheet draws no toolbar there', () => {
    expect(phone).toContain("placeholder={t('office.search')}")
    expect(phone).toMatch(/model\.manage \? \(\s*<Button variant="primary" className="fw-osp-pnew" aria-label=\{t\('office\.first\.press'\)\}/)
    expect(phone).toContain('onClick={actions.onShowUpdates}')
  })

  it('search, Filters and a new order stand in one line, then the counters: the Tab key goes as the eye; a PC has the counters first', () => {
    const at = (part: string, from = 0) => phone.indexOf(part, from)
    const wide = at('      ) : (\n')
    const way = [at('className="fw-osp-first"'), at('<Input'), at('{filtersInLine && filterBar}'), at('fw-osp-pnew'), at('{!filtersInLine && filterBar}'), at('fw-osp-counts'), at('fw-osp-pupdates'), at('{counters}'), wide, at('{counters}', wide), at('{filterBar}', wide)]
    expect(way.every((place) => place >= 0)).toBe(true)
    expect([...way].sort((a, b) => a - b)).toEqual(way)
  })

  it('the counters are one row that slides, never cut words; every control is 44 px high', () => {
    expect(css).toMatch(/\.fw-osp-counts \{\s*display: flex;[^}]*overflow-x: auto;/)
    expect(css).toMatch(/\.fw-osp-counts \.fw-oc-tile \{\s*flex: none;[^}]*min-height: 44px;/)
    for (const control of ['\\.fw-osp-first > \\.nds-field', '\\.fw-osp-first > \\.fw-filters \\.nds-btn', '\\.nds-btn\\.fw-osp-pnew', '\\.nds-btn\\.fw-osp-pupdates']) expect(css, control).toMatch(new RegExp(`${control} \\{[^}]*height: 44px;`))
  })

  it('what changed meanwhile comes into the row of the counters: no order moves under the finger, and the press is seen wherever the row was slid to', () => {
    expect(css).toMatch(/\.nds-btn\.fw-osp-pupdates \{\s*position: sticky;[^}]*left: 0;/)
    expect(css.slice(css.indexOf('.fw-osp-counts {'), css.indexOf('.fw-osp-counts > .fw-oc-tiles'))).not.toContain('scroll-snap')
  })

  it('with a mouse the row of the counters breaks: a wheel does not slide it', () => {
    expect(css).toMatch(/@media \(hover: hover\) and \(pointer: fine\) \{[^}]*\.fw-osp-counts \{\s*flex-wrap: wrap;/)
  })

  it('where the filters are a panel (a wider window with little room for the list) they have a line of their own; an iPhone does not make the page bigger', () => {
    expect(page).toContain('const filtersInLine = useListAsCards()')
    expect(css).toMatch(/\.fw-osp-first > \.nds-field > input \{[^}]*font-size: 16px;/)
    expect(css).toMatch(/\.fw-osp-first > \.fw-filters > \.nds-banner \{\s*flex: 1 0 100%;/)
  })

  it('what cannot wait stands first in the row, for the eye and for a reader\'s voice; no counter is lost', () => {
    expect(tilesOnAPhone(TILES).map((tile) => tile.id)).toEqual(['problems', 'late', 'incoming', 'waitingForPrint', 'inProduction', 'readyToShip'])
    expect(tilesOnAPhone(TILES.filter((tile) => tile.id !== 'late')).map((tile) => tile.id)[0]).toBe('problems')
    expect(page).toContain('(phone ? tilesOnAPhone(tiles) : tiles).map(')
    expect(css).not.toMatch(/fw-oc-tile[^{]*\{[^}]*\border:\s*-?\d/) // never moved by css alone: the keyboard and the voice would keep the old order
  })
})
