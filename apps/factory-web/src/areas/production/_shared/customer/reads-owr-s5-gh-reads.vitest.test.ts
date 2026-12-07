import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CUSTOMER_VIEW_RIGHTS } from './model'

/**
 * owr-s5-gh-reads (glitch hunt, BASE page sweep P3; BUILD-A owr-a-gh10's shape): a page never asks a read its person may not make.
 * Production pages' customer filter (GET /production/customers?view=) reads only with the view's right; the supplier list's documents
 * summary and the supplier record's profile and documents only with parties.view (a planner opens both). Made-up data.
 */

const api = readFileSync(new URL('../../../../../../factory-api/src/modules/production/work-orders/customers.ts', import.meta.url), 'utf8')
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s5-gh-reads — no read the person may not make', () => {
  it('the customer filter asks the list only with the API’s own right of the view', () => {
    const block = api.slice(api.indexOf('export const VIEW_PERMISSIONS'), api.indexOf('}', api.indexOf('export const VIEW_PERMISSIONS')))
    const constants: Record<string, string> = { WORKORDERS_VIEW: 'workorders.view', PRODUCTION_CUTTING_VIEW: 'production.cutting.view', PRODUCTION_BUNDLES_VIEW: 'production.bundles.view', PRODUCTION_SCRAP_VIEW: 'production.scrap.view', PRODUCTION_CALLS_VIEW: 'production.calls.view', PRODUCTION_INSTRUCTIONS_VIEW: 'production.instructions.view', PRODUCTION_REPORTS_VIEW: 'production.reports.view', PRODUCTION_DISPATCH_VIEW: 'production.dispatch.view' }
    for (const [view, right] of Object.entries(CUSTOMER_VIEW_RIGHTS)) {
      const line = block.split('\n').find((entry) => entry.trim().startsWith(view.includes('-') ? `'${view}':` : `${view}:`))
      expect(line, view).toBeTruthy()
      expect(constants[line!.split(':')[1]!.trim().replace(',', '')], view).toBe(right)
    }
    const hook = read('./use-customers.ts')
    expect(hook).toContain('const mayRead = session.permissions.includes(CUSTOMER_VIEW_RIGHTS[view])')
    expect(hook).toContain('if (!mayRead) return')
  })

  it('the supplier pages read the documents summary, the profile and the documents only with parties.view', () => {
    const list = read('../../../purchasing/suppliers/list/use-documents.ts')
    expect(list).toContain("if (!mayViewParties) return setSummary(failedRead('problem.forbidden'))")
    const record = read('../../../purchasing/suppliers/depth/use-depth.ts')
    expect(record).toMatch(/loadProfile = useCallback\(\(\) => \(mayViewParties \? readOne/)
    expect(record).toMatch(/loadVault = useCallback\(\(\) => \(mayViewParties \? readOne/)
  })
})
