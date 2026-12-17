import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { describedLine, kindsRecord, lineOf } from '../../../../portal/customer/neworder/design-data'
import { textOrderOf } from './confirm-model'

/**
 * owr-s1-f4c (F4 row 37; prototype office.js:142-145): an order that came as TEXT with a line still without a product. ONE rule
 * (textOrderOf) for the Draft / Sent page's notice and the Confirm window, which shows the text over its lines.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const TEXT = 'Ten gloves like last year,\nlogo on the back.'
const textRecord = (over: Parameters<typeof kindsRecord>[0] = {}) => {
  const record = kindsRecord({ seesPrices: false, custom: [describedLine({ seq: 2, style: null, description: 'Team gloves as in the mail', colourText: null, quantity: 10, pieces: 10 }, false)], ...over })
  return { ...record, request: { ...record.request, note: TEXT, number: 'SEED-RQ-0042' } }
}

describe('owr-s1-f4c: the ONE text-order rule', () => {
  it('a text order with a line without a product → the customer\'s text; else null', () => {
    const record = textRecord()
    expect(textOrderOf(record.request)).toEqual({ text: TEXT })
    // every line names its product: no text to read
    const picked = { ...record.request, customLines: (record.request.customLines ?? []).map((line) => ({ ...line, style: { id: 's-1', code: 'SEED-GLV-01', name: 'Seed gloves' } })) }
    expect(textOrderOf(picked)).toBeNull()
    // an order typed from the catalogue (no text, no described line): no text to read
    const typed = kindsRecord({ seesPrices: false, custom: [] })
    expect(textOrderOf({ ...typed.request, lines: [lineOf(1, {}, false)], note: null })).toBeNull()
  })
  it('the Draft / Sent page\'s notice reads the same rule (no second copy)', () => {
    expect(read('./view/OfficeDraftView.tsx')).toContain('const textOrder = !!record && textOrderOf(record.request) !== null')
    expect(read('./view/OfficeDraftView.tsx')).not.toContain('textCardOf(record.request) !== null')
  })
})

describe('owr-s1-f4c, changed by Session 2 PR 4 (D3): the Confirm window itself asks the product of a text order', () => {
  it('the customer\'s text stands over the lines; no text to read sends the office to the sheet first', () => {
    const view = read('./view/ConfirmOrderWindowView.tsx')
    expect(view).toContain('{textOrder?.text ? <p className="fw-od-cftext">{textOrder.text}</p> : null}')
    expect(view.indexOf('fw-od-cftext')).toBeLessThan(view.indexOf('<ConfirmLines'))
    expect(view).not.toContain('PickProductFirst')
    expect(read('./use-confirm-order.ts')).not.toContain('router')
  })
})
