import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s2-26 (look round 3, Batch A — the ONE orders sheet, both doors; LF2/look/S2.md "Real-side round 3 › Batch A" + "-r3b") — the
 * fixes that make the real shots agree with the prototype's (design/order-workflow-2026-11-25/prototype). Pins of the part's own CSS
 * and source; the plans' counts are pinned in areas/sales/orders/list/office-sheet (designer.vitest, look-round2.vitest).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const rule = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('}', at))
}

describe('owr-s2-26 C-O6 — a held bulk act is greyed as the design (prototype v2.css:842 `.bulkbar .btn:disabled{opacity:.45}`)', () => {
  it('the band greys the DS held button at .45 (not the DS .62 that left a held Confirm a filled blue button), and the band loads its CSS', () => {
    expect(rule(read('./orders-sheet.css'), ".fw-osh-bulk .nds-btn[aria-disabled='true']")).toMatch(/opacity:\s*0\.45/)
    expect(read('./view/BulkBand.tsx')).toContain("import '../orders-sheet.css'")
    // still the DS held button: focusable, a press says why (never a plain disabled one)
    expect(read('./view/BulkBand.tsx')).toMatch(/heldReason=\{count === 0 \? t\('part\.bulkNone'\) : null\}/)
  })
})

describe('owr-s2-26 grid lines / C-P2 — the rows\' tick boxes square (prototype v2.css:443 `.sheet .ck`, the native square box)', () => {
  it('the Sheet and both Lists name the DS\'s smallest radius for the engine\'s box (the DS default radius-sm read as a circle)', () => {
    const css = read('./orders-sheet.css')
    const at = css.indexOf('.fw-osh,\n.fw-osl,\n.fw-pol {')
    expect(at).toBeGreaterThanOrEqual(0)
    expect(css.slice(at, css.indexOf('}', at))).toMatch(/--nds-grid-checkbox-radius:\s*var\(--nds-radius-xs\)/)
    // both Lists load the sheet's CSS (through its parts), so the rule reaches them
    for (const list of ['../../areas/sales/orders/list/office-sheet/OfficeListView.tsx', '../../portal/customer/orders/view/PortalListView.tsx']) {
      expect(read(list)).toContain("/lib/orders-sheet/view/DeptDots'")
    }
    expect(read('./view/DeptDots.tsx')).toContain("import '../orders-sheet.css'")
    // the roots the rule names are the views' own
    expect(read('../../areas/sales/orders/list/office-sheet/OfficeListView.tsx')).toContain('className="fw-osl"')
    expect(read('../../portal/customer/orders/view/PortalListView.tsx')).toContain('className="fw-pol"')
  })
})
