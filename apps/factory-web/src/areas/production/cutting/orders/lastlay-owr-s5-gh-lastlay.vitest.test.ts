import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { RECORD, ordersCanAs } from './demo/fixtures'
import { cancelLayHeld, cancelsCutOrder, ORDERS_NAMESPACE } from './model'
import type { CutOrderRecord } from './api'

/**
 * owr-s5-gh-lastlay (glitch hunt S5-04 rest, P1): a started fabric cut order none of whose lays was cut had no end when its lays left
 * will not be cut. Now "Cancel this lay…" on the last lay still to cut cancels the cut order with it; the dialog says so before the
 * click, and its button says "Cancel the lay and the cut order". Made-up data.
 */

const manager = ordersCanAs('manager')
const [LAY_1, LAY_2] = RECORD.lays as [CutOrderRecord['lays'][number], CutOrderRecord['lays'][number]]

describe('owr-s5-gh-lastlay — the last lay still to cut takes the cut order with it', () => {
  it('the last lay still to cut is not held; it cancels the cut order, another lay does not', () => {
    const lastOne: CutOrderRecord = { ...RECORD, cutOrder: { ...RECORD.cutOrder, status: 'IN_PROGRESS' }, lays: [{ ...LAY_1, status: 'CANCELLED' }, { ...LAY_2, status: 'SPREADING' }] }
    expect(cancelLayHeld(lastOne, lastOne.lays[1]!, manager, false)).toBeNull()
    expect(cancelsCutOrder(lastOne, lastOne.lays[1]!)).toBe(true)
    const two: CutOrderRecord = { ...RECORD, lays: [{ ...LAY_1, status: 'PLANNED' }, { ...LAY_2, status: 'PLANNED' }] }
    expect(cancelsCutOrder(two, two.lays[1]!)).toBe(false)
    const oneCut: CutOrderRecord = { ...RECORD, lays: [{ ...LAY_1, status: 'CUT' }, { ...LAY_2, status: 'PLANNED' }] }
    expect(cancelsCutOrder(oneCut, oneCut.lays[1]!)).toBe(false)
  })

  it('the words are there in Italian and English; the old hold is gone', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = messagesFor(locale, [ORDERS_NAMESPACE])[ORDERS_NAMESPACE]!
      for (const key of ['cancelLay.goLast', 'cancelLay.last', 'notice.layCancelledOrder']) expect(words[key], `${locale} ${key}`).toBeTruthy()
      expect(words['cancelLay.last']).toContain('{number}')
      expect(words['held.lay.last'], `${locale} held.lay.last`).toBeUndefined()
      expect(words['refusal.LAST_LAY'], `${locale} refusal.LAST_LAY`).toBeUndefined()
    }
  })
})
