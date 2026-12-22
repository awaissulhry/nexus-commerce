import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { draftLineWaitsOf, draftPriceToSetOf } from '../../../../lib/order-draft/waits'
import { describedLine, kindsRecord } from '../../../../portal/customer/neworder/design-data'

/** What still waits on a request's lines (a mockup, the sizes, a price): ONE rule for the office's page and the customer's (lib/order-draft/waits). */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s1-f4d: the request\'s waits, ONE rule for both doors (lib/order-draft/waits)', () => {
  it('a line with no LOGO of its own and no picture waits for its mockup; an open SIZING waits for its sizes', () => {
    const line = describedLine({ seq: 2, description: 'Made-up gloves', colourText: null, quantity: 10, pieces: 10 }, false)
    const record = kindsRecord({ seesPrices: false, custom: [line] })
    const waits = draftLineWaitsOf(record.request)
    expect(waits.get(line.id)).toEqual({ noMockup: true, sizesLater: false })
    const sized = draftLineWaitsOf({ ...record.request, stillOpen: { items: [{ id: 'i-1', kind: 'SIZING', lineId: line.id, confirmNeeds: false, what: null }] } as never })
    expect(sized.get(line.id)).toEqual({ noMockup: true, sizesLater: true })
  })
  it('the price to set: a line that names a product with no price (a price reader); a described line never', () => {
    const record = kindsRecord({ seesPrices: true })
    expect(draftPriceToSetOf({ ...record.request, lines: record.request.lines.map((line) => ({ ...line, priceNow: null })) })).toBe(true)
    expect(draftPriceToSetOf({ ...record.request, lines: record.request.lines.map((line) => ({ ...line, priceNow: '410.00' })), customLines: (record.request.customLines ?? []).map((line) => ({ ...line, priceNow: line.kind === 'DESCRIBED' ? null : '90.00' })) })).toBe(false)
    // no price grain: the price is not read (absent), so nothing is said
    expect(draftPriceToSetOf({ ...record.request, lines: record.request.lines.map(({ priceNow: _p, ...line }) => line as never), customLines: [] })).toBe(false)
  })
  it('the customer\'s request page reads the same rules (no second copy)', () => {
    const portal = read('../../../../portal/customer/orders/request-look.ts')
    expect(portal).toContain('const waits = draftLineWaitsOf(record.request)')
    expect(portal).toContain('export const requestPriceToSet = (record: DraftRecord): boolean => draftPriceToSetOf(record.request)')
  })
})
