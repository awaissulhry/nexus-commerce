import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * ISR v2 (P2 §RE "hash rows become real", LEAD 819): the palette's Replenishment rows open the new pages. The old page
 * had no ids for its `#automation` … `#cannibalization` hashes, so those rows opened the top of the page.
 */
const source = readFileSync(join(__dirname, 'CommandPalette.tsx'), 'utf8')

describe('CommandPalette Replenishment rows', () => {
  it('no row points at a hash on the old Replenishment page', () => {
    expect(source).not.toMatch(/\/fulfillment\/replenishment#/)
  })
  it('each row opens its new page', () => {
    for (const href of [
      '/fulfillment/replenishment/rules?tab=automation',
      '/fulfillment/replenishment/plan?tab=what-if',
      '/fulfillment/replenishment/insights',
      '/fulfillment/stock/fba-pan-eu',
      '/fulfillment/replenishment/by-supplier',
      '/fulfillment/replenishment/health',
    ]) expect(source).toContain(`href: '${href}'`)
  })
})
