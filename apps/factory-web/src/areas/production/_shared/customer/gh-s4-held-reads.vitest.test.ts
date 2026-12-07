import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PRODUCTION_BUNDLES_VIEW } from '@nexus/factory-domain/production/bundles/permissions'
import { PRODUCTION_CALLS_VIEW } from '@nexus/factory-domain/production/calls/permissions'
import { PRODUCTION_CUTTING_VIEW } from '@nexus/factory-domain/production/cutting/permissions'
import { PRODUCTION_DISPATCH_VIEW } from '@nexus/factory-domain/production/dispatch/permissions'
import { PRODUCTION_INSTRUCTIONS_VIEW } from '@nexus/factory-domain/production/instructions/permissions'
import { PRODUCTION_REPORTS_VIEW } from '@nexus/factory-domain/production/reports/permissions'
import { PRODUCTION_SCRAP_VIEW } from '@nexus/factory-domain/production/scrap/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { rolePermissions } from '../../../../shell/design-data'
import { CUSTOMER_VIEW_RIGHTS, readsCustomers } from './model'

/**
 * gh-s4 (glitch hunt SW-4, 2026-12-07, BASE's page re-check): /production/instructions (Planner, Sales) and /production/reports (Sales)
 * sent GET /production/customers?view=…, answered 403 (a console error), and the customer filter drew no choices. The handler checks the
 * page's own right (factory-api production/work-orders/customers.ts VIEW_PERMISSIONS): without it the read is not sent and the filter
 * draws the same nothing; a holder reads as before. The roles are the shipped templates.
 */

const source = readFileSync(new URL('./use-customers.ts', import.meta.url), 'utf8')

describe('gh-s4 (glitch hunt SW-4) — the customer filter asks its choices only of a holder of the page\'s own right', () => {
  it('each page\'s right is the API\'s (customers.ts VIEW_PERMISSIONS), by the domain\'s own names', () => {
    expect(CUSTOMER_VIEW_RIGHTS).toEqual({
      floor: WORKORDERS_VIEW,
      'work-orders': WORKORDERS_VIEW,
      cutting: PRODUCTION_CUTTING_VIEW,
      bundles: PRODUCTION_BUNDLES_VIEW,
      scrap: PRODUCTION_SCRAP_VIEW,
      calls: PRODUCTION_CALLS_VIEW,
      instructions: PRODUCTION_INSTRUCTIONS_VIEW,
      reports: PRODUCTION_REPORTS_VIEW,
      dispatch: PRODUCTION_DISPATCH_VIEW,
    })
  })

  it('Work instructions: a planner and Sales ask nothing, a production manager reads; Production reports: Sales nothing, a planner reads', () => {
    expect(readsCustomers(rolePermissions('planner'), 'instructions')).toBe(false)
    expect(readsCustomers(rolePermissions('sales'), 'instructions')).toBe(false)
    expect(readsCustomers(rolePermissions('production_manager'), 'instructions')).toBe(true)
    expect(readsCustomers(rolePermissions('sales'), 'reports')).toBe(false)
    expect(readsCustomers(rolePermissions('planner'), 'reports')).toBe(true)
    expect(readsCustomers([], 'work-orders')).toBe(false)
  })

  it('the hook returns with no choices (the state a 403 left) before GET /production/customers', () => {
    expect(source).toContain('const reads = readsCustomers(session.permissions, view)')
    expect(source).toMatch(/useEffect\(\(\) => \{\s*if \(!reads\) \{\s*setRead\(\{ options: null, everyCustomer: null \}\)\s*return\s*\}\s*const controller = new AbortController\(\)\s*getProductionCustomers\(api, view, controller\.signal\)/)
    expect(source).toContain('}, [api, reads, view])')
  })
})
