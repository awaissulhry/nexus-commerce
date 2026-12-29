import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CARD_LIST_LABELS, GridCardList } from '@nexus/ui/grid/card-list/index'
import { Input } from '@nexus/ui/primitives'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { LAB_ROWS } from './fixtures'
import { ListFrame } from './ListFrame'

/**
 * gh-b-22 (glitch hunt 2026-12-07, S2 visual review VS6) — the list's search box: on a phone half the row ("Search a customer by",
 * "Search or scan a mate"), at 1440 shorter than the bar had room for, and a long hint cut mid-word with no "…". Every list frame: the
 * hint ends in "…"; on a phone the search takes its own row (the tools and Select wrap under it), the field filling it; on a wider
 * screen it takes the DS's 340 px whenever the bar has room.
 */

const css = readFileSync(new URL('./list-frame.css', import.meta.url), 'utf8')
const block = css.slice(css.indexOf('/* gh-b-22'))
const search = (placeholder: string) => createElement(Input, { size: 'sm', type: 'search', 'aria-label': placeholder, placeholder })

describe('gh-b-22 VS6: the list search fits its row and ends a long hint in "…"', () => {
  it('the hint (and a typed search not shown whole) ends in "…", in both search slots', () => {
    expect(block).toMatch(/\.fw-list :is\(\.nds-grid-search, \.nds-cardlist-search\) \.nds-field > input \{\s*text-overflow: ellipsis;\s*\}/)
  })

  it('a wider screen: both slots ask the DS’s 340 px (no more grow-share with the bar’s spacer), the card list’s field fills its slot', () => {
    expect(block).toMatch(/\.fw-list \.nds-grid-search,\s*\.fw-list \.nds-cardlist-search,\s*\.fw-list \.nds-cardlist-bar > \.nds-cardlist-search:first-child \{\s*flex: 0 1 340px;\s*\}/)
    expect(block).toMatch(/\.fw-list \.nds-cardlist-search > \.nds-field \{\s*width: 100%;\s*\}/)
    // 340 is the DS's own maximum (and 220 its floor): the grid slot keeps both; its field already fills the slot
    const grid = readFileSync(new URL('../../../../packages/ui/src/grid/theme/grid.css', import.meta.url), 'utf8')
    expect(grid).toContain('.nds-grid-search { flex: 1; min-width: 220px; max-width: 340px; }')
    expect(grid).toContain('.nds-grid-search .nds-field { width: 100%;')
    // The cards' bar with two controls beside its search has a rule of the DS (0,3,0) that gives the box a whole line: ours names it as strongly.
    // The table's slot, two classes only: the DS's narrow-card rule (three classes, under 400 px of card: the search's whole line) still wins
    expect(grid).toMatch(/@container \(max-width: 400px\) \{\s*\.nds-grid-card > \.nds-toolbar > \.nds-grid-search \{ flex: 1 0 100%; max-width: none; \}/)
  })

  it('a phone (the card list, under 720 px): the search takes its whole row, after the wider rule', () => {
    const phone = block.slice(block.indexOf('@media (max-width: 719px)'))
    expect(phone).toMatch(/@media \(max-width: 719px\) \{\s*\.fw-list \.nds-cardlist-search,\s*\.fw-list \.nds-cardlist-bar > \.nds-cardlist-search:first-child \{\s*flex: 1 0 100%;\s*\}\s*\}/)
    expect(block.indexOf('@media (max-width: 719px)')).toBeGreaterThan(block.indexOf('flex: 0 1 340px;'))
    // the DS draws the card list under 720 px
    const model = readFileSync(new URL('../../../../packages/ui/src/grid/card-list/cardListModel.ts', import.meta.url), 'utf8')
    expect(model).toContain('export const CARD_LIST_BELOW = 720')
  })

  it('tokens only, light and dark alike: the rules set no colour', () => {
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|color:/i)
  })

  it('the markup the rules read: the frame puts the page’s field in the grid’s search slot; the card list holds it as its slot’s child', () => {
    const table = renderToString(
      createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(ListFrame as unknown as ComponentType<Record<string, unknown>>, {
        label: 'Made-up rows',
        rows: LAB_ROWS.slice(0, 3),
        rowId: (row: { id: string }) => row.id,
        columns: [{ colId: 'name', field: 'name', headerName: 'Name' }],
        count: '3 rows',
        search: search('Search a customer by code or name'),
        listKey: null,
        keys: [],
      })),
    )
    expect(table).toMatch(/^<div class="fw-list"/)
    expect(table).toMatch(/<span class="nds-grid-search"><span class="nds-field sm"><input type="search"[^>]*placeholder="Search a customer by code or name"/)
    const cards = renderToString(
      createElement(GridCardList as unknown as ComponentType<Record<string, unknown>>, {
        label: 'Customers',
        rows: [],
        rowId: (row: { id: string }) => row.id,
        columns: [{ field: 'name', headerName: 'Customer' }],
        count: '2 customers',
        search: search('Search or scan a material, lot, hide or place'),
        labels: CARD_LIST_LABELS,
      }),
    )
    expect(cards).toMatch(/<div class="nds-cardlist-search"><span class="nds-field sm"><input type="search"/)
  })
})
