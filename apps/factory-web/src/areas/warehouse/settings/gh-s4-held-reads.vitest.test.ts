import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { rolePermissions } from '../../../shell/design-data'
import { designScreen } from './fixtures'
import { failed, settingsReadsOf } from './model'
import type { WarehouseSettingsModel } from './view-model'

/**
 * gh-s4 (glitch hunt SW-4, 2026-12-07, BASE's page re-check): as Sales, /warehouse/settings showed "Warehouse rules are not in your role"
 * but first sent GET /inventory/rules and GET /inventory/rules/separation-of-duties, each answered 403 (console errors). Both ask
 * inventory.stock.view (factory-api inventory/posting and inventory/counts-depth manifests). Now a page held from the person (No access)
 * reads nothing and follows no live change; a page open through inventory.rules.manage alone says "forbidden" on those two cards at once.
 * The warehouse role reads as before. Shipped role templates; `view` is the page's own rule (WarehouseSettingsPage `can.view`).
 */

const page = readFileSync(new URL('./WarehouseSettingsPage.tsx', import.meta.url), 'utf8')
const viewOf = (permissions: readonly string[]) => ({ view: permissions.includes('inventory.stock.view') || permissions.includes('inventory.rules.manage') })
const draw = (model: WarehouseSettingsModel, locale: 'en' | 'it'): string => textOf(render(createElement(designScreen.view as ComponentType<{ model: WarehouseSettingsModel }>, { model }), locale))
const caseOf = (id: string): WarehouseSettingsModel => (designScreen as DesignScreen<WarehouseSettingsModel>).cases.find((entry) => entry.id === id)!.model

describe('gh-s4 (glitch hunt SW-4) — Warehouse rules ask nothing a person may not read', () => {
  it('Sales: no page, no read; the warehouse role: reads; inventory.rules.manage alone: the page, the two cards "forbidden"', () => {
    const sales = rolePermissions('sales')
    expect(settingsReadsOf(sales, viewOf(sales))).toEqual({ page: false, rulesHeld: 'problem.read.forbidden' })
    const warehouse = rolePermissions('warehouse')
    expect(settingsReadsOf(warehouse, viewOf(warehouse))).toEqual({ page: true, rulesHeld: null })
    expect(settingsReadsOf(['inventory.rules.manage'], viewOf(['inventory.rules.manage']))).toEqual({ page: true, rulesHeld: 'problem.read.forbidden' })
  })

  it('the page\'s own rule is unchanged; a held page loads nothing and follows no live change; the two cards return before their reads', () => {
    expect(page).toContain("view: held.has('inventory.stock.view') || held.has('inventory.rules.manage'),")
    expect(page).toContain('const reads = useMemo(() => settingsReadsOf(session.permissions, can), [session.permissions, can])')
    expect(page).toMatch(/const loadAll = useCallback\(async \(\) => \{\s*if \(!reads\.page\) return\s*setChangedElsewhere\(false\)/)
    expect(page).toMatch(/const loadAudit = useCallback\(async \(\) => \{\s*if \(!reads\.page \|\| !can\.audit\) return/)
    expect(page).toMatch(/if \(reads\.rulesHeld\) return setRules\(failed\(reads\.rulesHeld\)\)\s*try \{\s*const \[view, tenant\] = await Promise\.all\(\[readRules\(api, scopeCompany\)/)
    expect(page).toMatch(/if \(reads\.rulesHeld\) return setSeparation\(failed\(reads\.rulesHeld\)\)\s*try \{\s*const \[view, tenant\] = await Promise\.all\(\[readSeparation\(api, scopeCompany\)/)
    expect(page).toMatch(/void loadCrVi\(\)\s*\}\s*\},\s*reads\.page,\s*\)/)
  })

  it('what each shows: the page\'s No access words, and the cards\' "forbidden" words — in English and Italian', () => {
    const cards = { ...caseOf('error'), rules: failed('problem.read.forbidden'), separation: failed('problem.read.forbidden') } as WarehouseSettingsModel
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['warehouse-settings']!
      const none = draw(caseOf('no-permission'), locale)
      expect(none).toContain(words['noAccess.title'])
      expect(none).toContain(words['noAccess.body'])
      expect(draw(cards, locale)).toContain(words['problem.read.forbidden'])
    }
  })
})
