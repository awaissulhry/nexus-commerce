import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s2-44 — look round 9's last S2 rows (LF2/look/S2.md "## Real-side round 9", "Next — S2's" 1–4). Each item's pins move to the
 * design's truth (the prototype, read only), never loosened; every word in en AND it.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

// ---- item 1: r10 (prototype rec.js:81 the office band's chips, :88-89 the office's notices, :510 the Asks & changes row) -----------------
describe('owr-s2-44 item 1 — r10: the office never draws the reapproval banner on the flow face, Overview included', () => {
  const view = read('./record/view/OrderRecordView.tsx')

  it('the banner "Waiting for the customer to accept the change" stands only on the older face (no flow), on every tab there', () => {
    expect(view).toContain('{order.reapprovalNeededAt && !isFinal(order) && !model.flow && (')
    // ONE reapproval banner on the page, never a second copy, and no new band tag for it (the design's office band has none, rec.js:81).
    expect(view.match(/order\.reapprovalNeededAt/g)?.length).toBe(1)
    expect(read('./record/band/model.ts')).toContain("export const BAND_TAGS = ['CUSTOMER_ON_HOLD', 'DESIGN', 'RESTRICTED', 'PROBLEMS', 'REMAKE'] as const")
  })

  it('the wait is still said where the design says it: Changes › Agreement reads the order\'s reapprovalNeededAt', () => {
    expect(read('./record/changes/agreement.ts')).toContain('if (!changes?.reapprovalNeededAt) return null')
  })
})
