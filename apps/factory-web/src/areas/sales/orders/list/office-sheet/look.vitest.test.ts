import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TILE_LOOK } from './tile-look'
import { FILTER_TONE, TILES, filtersOf } from './map'
import { COUNTS } from './fixtures'

/**
 * owb-of-lm1 (LOOK MATCH, prototype office.js officeOrders + sheet.js) — Sales › Orders as the prototype draws it: the six counter
 * tiles first (icon tiles in their tones; a press filters), then ONE card: the filters as tabs with the view switch at their right, the
 * toolbar (count · search · Autosave · New row · Export), the grid. No page title above the tiles (the shell's head names the page).
 */
const page = readFileSync(new URL('./OfficeSheetPage.tsx', import.meta.url), 'utf8')
const part = readFileSync(new URL('../../../../../lib/orders-sheet/view/OrdersSheet.tsx', import.meta.url), 'utf8')

describe('owb-of-lm1 — the Orders sheet is the prototype’s', () => {
  it('tiles first, in the prototype’s icons and tones', () => {
    expect(TILES.map((tile) => TILE_LOOK[tile.id].tone)).toEqual(['blue', 'violet', 'orange', 'red', 'red', 'emerald'])
    expect(page.indexOf('<OfficeTiles')).toBeGreaterThan(-1)
    expect(page.indexOf('<OfficeTiles')).toBeLessThan(page.indexOf('<OrdersSheet'))
    expect(page).not.toContain('fw-osp-title')
  })
  // owb-of-wf2 (W2): every tab has its count now, each chip in the prototype's tone (O_FILTERS); All's chip has none.
  it('each tab’s count chip carries the prototype’s tone (Drafts slate · Incoming blue · Confirmed emerald · In production orange · Ready emerald · Shipped slate · Delivered emerald)', () => {
    const tabs = filtersOf(COUNTS, (key) => key)
    expect(tabs.map((tab) => [tab.id, tab.tone ?? null])).toEqual([['all', null], ['drafts', 'slate'], ['incoming', 'blue'], ['confirmed', 'emerald'], ['production', 'orange'], ['ready', 'emerald'], ['shipped', 'slate'], ['delivered', 'emerald']])
    expect(tabs.every((tab) => typeof tab.count === 'number')).toBe(true)
    expect(FILTER_TONE.all).toBeUndefined()
  })
  it('the view switch at the tabs’ right; search after the count; New row and Export after the autosave', () => {
    expect(page).toContain('filtersEnd={viewSwitch}')
    expect(page).toContain('toolbar={')
    expect(page).toContain('toolbarEnd={')
    expect(page).toContain("t('office.newRow')")
    expect(page).toContain("t('office.bulk.export')")
    // owr-s2-7 (prototype sheet.js:165 sheetbar): "Prices ›" then the Withdrawn chip before the autosave words (toolbarAside); after them
    // New row · Customise · Export, Export last.
    const aside = page.slice(page.indexOf('toolbarAside={'), page.indexOf('toolbar={'))
    expect(aside.indexOf("t('office.prices')")).toBeGreaterThan(0)
    expect(aside.indexOf("t('office.prices')")).toBeLessThan(aside.indexOf("t('office.withdrawn')"))
    const end = page.slice(page.indexOf('toolbarEnd={'))
    expect(end.indexOf("t('office.newRow')")).toBeGreaterThan(0)
    expect(end.indexOf("t('office.newRow')")).toBeLessThan(end.indexOf("t('office.customise.open')"))
    expect(end.indexOf("t('office.customise.open')")).toBeLessThan(end.indexOf("t('office.bulk.export')"))
    expect(part).toContain('<Tabs')
    expect(part).not.toContain('FilterChip')
    // owr-s2-3 (walk 33, pin moved; prototype sheet.js sheetBulk): the selection's acts are their own band under the toolbar (both doors),
    // the toolbar keeps its controls
    expect(part).toContain('{props.toolbar}')
    expect(part).toContain('{bulkBar}')
    expect(part).not.toContain('{bulkBar ?? props.toolbar}')
    expect(part).toContain('props.filtersEnd')
    expect(part).toContain('props.extraColumns')
    const front = readFileSync(new URL('../../../../../lib/orders-sheet/index.ts', import.meta.url), 'utf8')
    expect(front).toContain("export { OrdersSheet, SheetFilterTabs } from './view/OrdersSheet'") // owb-of-wf2: + the tab row, for the List
    expect(front).toContain('SheetExtraColumn')
  })
})
