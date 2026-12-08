import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { draftAsksCountOf, draftAsksYoursOf, requestWaitsOf, type RequestWaitFacts, type RequestWaitMay } from '../record/overview/request-waits'

/**
 * owr-s1-r5-3 (no-stops row 5; plan-S1 § "Row 5" r5-3; P rec.js:505-510, office.js:62) — the office doors of a Draft / Sent order's design:
 * the Asks rows (help · a change asked → Send the design for approval; waits for the customer → Decide for <customer>…), the designer's main
 * act on the band, and the page's wiring (the confirmed order's ONE parts: CustomerOverride, the "Do it anyway…" window). Pure rows, then
 * the files that pin the wiring.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const FACTS: RequestWaitFacts = { status: 'SENT', confirm: true, customerOnHold: false, textOrder: false, priceToSet: false, waitingLines: 0 }
const MAY: RequestWaitMay = { write: true, doors: { hold: true, sheet: true, files: true } }
const design = (state: 'HELP' | 'CHANGE' | 'WAITS' | 'APPROVED' | null, reads = true, waitingId: string | null = null) => ({ ...FACTS, design: { state, reads, waitingId } })

describe('owr-s1-r5-3: the design rows of a Draft / Sent order (request-waits)', () => {
  it('help and a change asked: on us, "Send the design for approval" for who may send it (P rec.js:505-506)', () => {
    const help = requestWaitsOf(design('HELP'), { ...MAY, sendDesign: true })
    expect(help.map((row) => [row.kind, row.on, row.door, row.mine])).toEqual([
      ['CONFIRM', 'US', 'confirm', true],
      ['DESIGN_HELP', 'US', 'sendDesign', true],
    ])
    expect(help[1]!.words).toEqual({ ns: 'orders', key: 'waits.row.designHelp' })
    const change = requestWaitsOf(design('CHANGE'), { ...MAY, sendDesign: true })
    expect(change.find((row) => row.kind === 'DESIGN_CHANGE')).toMatchObject({ door: 'sendDesign', mine: true, words: { ns: 'orders', key: 'waits.row.designChange' } })
    // Who may not send reads the row, with no door and not as its turn.
    expect(requestWaitsOf(design('HELP'), MAY).find((row) => row.kind === 'DESIGN_HELP')).toMatchObject({ door: null, mine: false })
  })

  it('the design waits for the customer: theirs, with "Decide for <customer>…" only for who may record their yes (P rec.js:510)', () => {
    const waits = requestWaitsOf(design('WAITS', true, 'ap-1'), { ...MAY, decide: true })
    expect(waits.find((row) => row.kind === 'DESIGN_WAITS')).toEqual({ p: 8, kind: 'DESIGN_WAITS', on: 'BRAND', words: { ns: 'orders', key: 'waits.row.designWaits' }, door: 'decide', mine: false })
    expect(requestWaitsOf(design('WAITS', true, 'ap-1'), MAY).find((row) => row.kind === 'DESIGN_WAITS')!.door).toBeNull()
    expect(requestWaitsOf(design('WAITS', true, null), { ...MAY, decide: true }).find((row) => row.kind === 'DESIGN_WAITS')!.door).toBeNull()
  })

  it('no row without a read (or approved); the card counts them as one number; P’s order (no price after the design)', () => {
    expect(requestWaitsOf(design('HELP', false), { ...MAY, sendDesign: true }).map((row) => row.kind)).toEqual(['CONFIRM'])
    expect(requestWaitsOf(design('APPROVED'), { ...MAY, sendDesign: true }).map((row) => row.kind)).toEqual(['CONFIRM'])
    expect(requestWaitsOf(design(null), { ...MAY, sendDesign: true }).map((row) => row.kind)).toEqual(['CONFIRM'])
    const rows = requestWaitsOf({ ...design('CHANGE'), priceToSet: true, waitingLines: 2 }, { ...MAY, sendDesign: true })
    expect(rows.map((row) => row.kind)).toEqual(['CONFIRM', 'DESIGN_CHANGE', 'NO_PRICE', 'LINES_WAIT'])
    expect(draftAsksCountOf(rows, 0)).toBe(4)
    expect(draftAsksYoursOf(rows)).toBe(3)
  })

  it('the page wires the confirmed order’s ONE parts: the send body on the request, Decide for <customer>…, the window, the designer’s act', () => {
    const hook = read('./use-request-design.ts')
    expect(hook).toContain("designAskBodyOf({ orderId: requestId, recordType: 'PortalOrderRequest'")
    expect(hook).toContain("readRecordRequests(api, { type: 'PortalOrderRequest', id: requestId })")
    const page = read('./OfficeDraftPage.tsx')
    expect(page).toContain('<CustomerOverrideProvider')
    expect(page).toContain('<DoItAnywayWindow open={design.override.warnings !== null}')
    const view = read('./view/OfficeDraftView.tsx')
    expect(view).toContain('primary: designerSends && model.design?.send ? (')
    const overview = read('./view/DraftOverview.tsx')
    expect(overview).toContain('<CustomerOverrideSlot source={{ requestId: decide }} customer={customer} layout="row" />')
  })
})
