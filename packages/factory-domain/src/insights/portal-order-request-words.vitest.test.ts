import { describe, expect, it } from 'vitest'
import { EN_TEMPLATES, portalOrderRequestWords } from './words'

/** Glitch hunt V02-P19 (Today, sales): a portal order request says its pieces and its lines each in their own number. */
describe("a portal order request in Today's words", () => {
  const words = (lines: number, pieces: number) => portalOrderRequestWords({ number: 'POR-1', customer: 'Brand Alpha', lines, pieces }).sentence

  it('says "8 pieces on 1 line", never "on 1 lines"', () => {
    expect(words(1, 8)).toMatchObject({ key: 'PORTAL_ORDER_REQUEST.SENT_ONE_LINE', params: { count: 8 }, text: 'Order request POR-1 from Brand Alpha waits for your decision: 8 pieces on 1 line.' })
    expect(words(1, 1).text).toBe('Order request POR-1 from Brand Alpha waits for your decision: 1 piece on 1 line.')
    expect(words(1, 0).text).toBe('Order request POR-1 from Brand Alpha waits for your decision: 0 pieces on 1 line.')
    expect(words(3, 120)).toMatchObject({ key: 'PORTAL_ORDER_REQUEST.SENT', params: { count: 120, lines: 3 }, text: 'Order request POR-1 from Brand Alpha waits for your decision: 120 pieces on 3 lines.' })
    expect(words(2, 1).text).toBe('Order request POR-1 from Brand Alpha waits for your decision: 1 piece on 2 lines.')
  })

  it('keeps no plain key beside its plural forms', () => {
    expect(EN_TEMPLATES['PORTAL_ORDER_REQUEST.SENT']).toBeUndefined()
    expect(EN_TEMPLATES['PORTAL_ORDER_REQUEST.SENT_ONE_LINE']).toBeUndefined()
  })
})
