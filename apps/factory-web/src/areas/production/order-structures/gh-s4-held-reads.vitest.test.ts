import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { rolePermissions } from '../../../shell/design-data'
import { designScreen } from './fixtures'
import { ORDER_STRUCTURES_NS, structuresHeld } from './model'
import { OrderStructuresView } from './view/OrderStructuresView'

/**
 * gh-s4 (glitch hunt SW-4, 2026-12-07, BASE's page re-check): as a planner, /production/order-structures showed "could not be read" but
 * first sent GET /production/order-structures, …/changes, …/customer-routes and GET /production/structure-rules, each answered 403 (4
 * console errors). They are for holders of production.structures.manage OR .rules (factory-api production/structures/manifest.ts
 * `either`): anyone else sees the page's "forbidden" words at once and the page asks nothing — not the customers, not the departments —
 * and no "Try again" that could only fail again. Sales (.rules) and a production manager (.manage) read as before. Shipped role templates.
 */

const page = readFileSync(new URL('./OrderStructuresPage.tsx', import.meta.url), 'utf8')
const failed = designScreen.cases.find((entry) => entry.id === 'failed')!.model

describe('gh-s4 (glitch hunt SW-4) — Order structures asks nothing of a person who holds neither structures right', () => {
  it('a planner: "forbidden" at once; Sales (rules) and a production manager (manage): read', () => {
    expect(structuresHeld(rolePermissions('planner'))).toBe('error.forbidden')
    expect(structuresHeld(rolePermissions('sales'))).toBeNull()
    expect(structuresHeld(rolePermissions('production_manager'))).toBeNull()
    expect(structuresHeld([])).toBe('error.forbidden')
  })

  it('the page sets the held words on the 3 reads and returns before GET /production/order-structures', () => {
    expect(page).toContain('const held = structuresHeld(session.permissions)')
    expect(page).toMatch(
      /const id = \+\+readId\.current\s*if \(held\) \{\s*setStructures\(\{ value: null, problem: held \}\)\s*setRules\(\{ value: null, problem: held \}\)\s*setChanges\(\{ value: null, problem: held \}\)\s*setCustomerRoutes\(null\)\s*return\s*\}\s*getStructures\(api\)/,
    )
    expect(page).toContain('}, [api, held])\n  useEffect(() => load(), [load])')
  })

  it('the customers are asked only on a page that reads, by a reader of work orders; the departments only on a page that reads', () => {
    expect(page).toContain("const readsChoices = !held && readsCustomers(session.permissions, 'work-orders')")
    expect(page).toMatch(/if \(!readsChoices\) \{\s*setCustomers\(\[\]\)\s*return\s*\}\s*getProductionCustomers\(api, 'work-orders'\)/)
    expect(page).toMatch(/useEffect\(\(\) => \{\s*if \(held\) return\s*let live = true\s*wantDepartments\(api\)/)
  })

  // gh-b-34 (glitch hunt V11-P17#1; pin moved): "forbidden" is the page's ONE refusal naming who keeps the structures — no red
  // "could not be read · You may not do this." any more.
  it('"forbidden" draws the page\'s refusal with no "Try again"; any other failed read keeps it', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale][ORDER_STRUCTURES_NS]!
      const held = textOf(render(createElement(OrderStructuresView, { model: { ...failed, problem: structuresHeld(rolePermissions('planner')) } }), locale))
      expect(held).toContain(CATALOGUE[locale]['lists']!['refused.pageTitle'])
      expect(held).toContain(words['refusedBody'])
      expect(held).not.toContain(words['failed'])
      expect(held).not.toContain(words['common.retry'])
      expect(textOf(render(createElement(OrderStructuresView, { model: failed }), locale))).toContain(words['common.retry'])
    }
  })
})
