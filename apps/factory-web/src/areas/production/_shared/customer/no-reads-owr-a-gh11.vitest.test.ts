import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { designScreen } from '../../wip/display/fixtures'
import { noBoardAccess } from '../../wip/display/model'
import { CUSTOMER_VIEW_PERMISSIONS, readsCustomers, type CustomerView } from './model'

/**
 * owr-a-gh11 (glitch hunt 2026-12-07, BASE's page sweep, wave 3 P3 — "a page sends reads the role may not make"): Sales on Bundles and
 * Calls and a Planner on Calls asked GET /production/customers (403) behind the page's own "no permission"; Sales on the line TV's
 * preview asked GET /production/boards/tv (403) at once and every 10 seconds behind the design's "No permission" board. Without the
 * right, neither is asked now; the screens are the same. Made-up rights.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-a-gh11 — the customer filter asks only with the page\'s own permission', () => {
  it('maps every page to the permission the API checks (factory-api customers.ts VIEW_PERMISSIONS)', () => {
    const api = read('../../../../../../factory-api/src/modules/production/work-orders/customers.ts')
    const block = /export const VIEW_PERMISSIONS[^{]*\{([^}]*)\}/.exec(api)![1]!
    const constants: Record<string, string> = {
      WORKORDERS_VIEW: 'workorders.view',
      PRODUCTION_CUTTING_VIEW: 'production.cutting.view',
      PRODUCTION_BUNDLES_VIEW: 'production.bundles.view',
      PRODUCTION_SCRAP_VIEW: 'production.scrap.view',
      PRODUCTION_CALLS_VIEW: 'production.calls.view',
      PRODUCTION_INSTRUCTIONS_VIEW: 'production.instructions.view',
      PRODUCTION_REPORTS_VIEW: 'production.reports.view',
      PRODUCTION_DISPATCH_VIEW: 'production.dispatch.view',
    }
    const pairs = [...block.matchAll(/'?([\w-]+)'?:\s*(\w+)/g)].map(([, view, constant]) => [view, constants[constant!]] as const)
    expect(pairs).toHaveLength(9)
    expect(Object.fromEntries(pairs)).toEqual(CUSTOMER_VIEW_PERMISSIONS)
  })

  it('Sales on Bundles and Calls, a Planner on Calls: no read; with the right: the read', () => {
    const sales = ['sales.returns.view', 'quality.ncr.view', 'workorders.view']
    const planner = ['production.bundles.view', 'production.boards.view', 'workorders.view']
    expect(readsCustomers(sales, 'bundles')).toBe(false)
    expect(readsCustomers(sales, 'calls')).toBe(false)
    expect(readsCustomers(planner, 'calls')).toBe(false)
    expect(readsCustomers(planner, 'bundles')).toBe(true)
    expect(readsCustomers(sales, 'floor')).toBe(true)
    for (const view of Object.keys(CUSTOMER_VIEW_PERMISSIONS) as CustomerView[]) expect(readsCustomers([], view)).toBe(false)
  })

  it('the hook returns before its read without the right, and reads again when the right comes', () => {
    const hook = read('./use-customers.ts')
    expect(hook).toMatch(/const reads = readsCustomers\(session\.permissions, view\)\s*\n\s*useEffect\(\(\) => \{\s*if \(!reads\) return\s*const controller/)
    expect(hook).toMatch(/\}, \[api, view, reads\]\)/)
  })
})

describe('owr-a-gh11 — the line TV preview reads the board only with production.boards.view', () => {
  it('without it: the design\'s "No permission" board, the lines kept', () => {
    const design = designScreen.cases.find((entry) => entry.id === 'no-permission')!.model
    const model = noBoardAccess(design.lines, design.lineId)
    // the design case's clock stands still (clockAt); the page's runs
    expect({ ...model, board: { ...model.board, clockAt: design.board.clockAt } }).toEqual(design)
    expect(model.board).toEqual({ board: null, problem: 'noAccess', view: 0, staleSince: null, preview: true })
  })

  it('the page draws it before any board read (useLineBoard lives in Preview only)', () => {
    const page = read('../../wip/display/DisplayPreviewPage.tsx')
    expect(page).toMatch(/const boards = floorBoardsCan\(useOfficeSession\(\)\.permissions\)\.boards/)
    expect(page).toMatch(/if \(!boards\) return <DisplayPreviewView model=\{noBoardAccess\(lines, lineId\)\} actions=\{\{ onLine \}\} \/>\s*return <Preview /)
    expect(page.indexOf('useLineBoard(read)')).toBeGreaterThan(page.indexOf('function Preview('))
  })
})
