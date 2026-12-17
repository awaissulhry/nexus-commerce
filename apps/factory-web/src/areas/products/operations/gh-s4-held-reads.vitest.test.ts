import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { rolePermissions } from '../../../shell/design-data'
import { libraryCan } from '../library/model'
import { designScreen } from './fixtures'
import { operationsHeld } from './model'
import { OperationsListView } from './view/OperationsListView'

/**
 * gh-s4 (glitch hunt SW-4, 2026-12-07, BASE's page re-check): as Sales, /products/operations showed "who has it" but first sent GET
 * /product/operations (the list and the 2 tile counts), answered 403 (console errors). The read asks product.routing.view (factory-api
 * product/operations/manifest.ts): without it the list says the same at once and neither it nor the tiles are asked; a planner reads as
 * before. Shipped role templates.
 */

const page = readFileSync(new URL('./OperationsPage.tsx', import.meta.url), 'utf8')
const held = designScreen.cases.find((entry) => entry.id === 'no-permission')!.model

describe('gh-s4 (glitch hunt SW-4) — the operation library asks nothing of a person without product.routing.view', () => {
  it('Sales: "forbidden" at once; a planner: read', () => {
    expect(operationsHeld(libraryCan(rolePermissions('sales')))).toBe('problem.read.forbidden')
    expect(operationsHeld(libraryCan(rolePermissions('planner')))).toBeNull()
  })

  it('the list sets the held words and returns before GET /product/operations; the tiles return before their counts', () => {
    expect(page).toContain('const listHeld = operationsHeld(can)')
    expect(page).toMatch(/const mine = \+\+readSeq\.current\s*if \(listHeld\) \{\s*setRows\(\{ items: null, more: false, count: null, problem: listHeld \}\)\s*return\s*\}\s*setRows\(\(current\)[^\n]*\s*try \{\s*const page = await listOperations\(api, listQuery\(filters, null\)\)/)
    expect(page).toMatch(/const loadTiles = useCallback\(\(\) => \{\s*if \(listHeld\) return\s[\s\S]{0,320}?for \(const tile of OPERATION_TILES\) \{\s*countOperations\(api, tileQuery\(filters, tile\)\)/)
    expect(page).toContain('}, [api, filters, listHeld])')
    expect(page).toContain('}, [api, listHeld, filters])')
  })

  it('the state it sets is the design\'s "No access (sales)" case: its words, in English and Italian', () => {
    expect(held.rows).toEqual({ items: null, more: false, count: null, problem: operationsHeld(libraryCan(rolePermissions('sales'))) })
    expect(held.tiles).toEqual({})
    for (const locale of ['en', 'it'] as const) {
      const drawn = textOf(render(createElement(OperationsListView, { model: held }), locale))
      expect(drawn).toContain(CATALOGUE[locale]['library']!['operations.forbidden.title'])
      expect(drawn).toContain(CATALOGUE[locale]['library']!['operations.forbidden.body'])
    }
  })
})
