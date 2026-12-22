import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** The design of a Draft / Sent order on its office page: the confirmed order's own parts, on the request ("Before the work starts" holds its line). */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the design of a Draft / Sent order', () => {
  it('the page wires the confirmed order’s ONE parts: the send body on the request, Decide for <customer>…, the window, the designer’s act', () => {
    const hook = read('./use-request-design.ts')
    expect(hook).toContain("designAskBodyOf({ orderId: requestId, recordType: 'PortalOrderRequest'")
    expect(hook).toContain("readRecordRequests(api, { type: 'PortalOrderRequest', id: requestId })")
    const page = read('./OfficeDraftPage.tsx')
    expect(page).toContain('<CustomerOverrideProvider')
    expect(page).toContain('<DoItAnywayWindow open={design.override.warnings !== null}')
    const view = read('./view/OfficeDraftView.tsx')
    expect(view).toContain('primary: designerSends && model.design?.send && !confirmable ? (')
    expect(read('../before-work/BeforeWorkCard.tsx')).toContain('<CustomerOverrideSlot source={{ requestId: line.decide }} customer={customer} layout="row" />')
  })
})
