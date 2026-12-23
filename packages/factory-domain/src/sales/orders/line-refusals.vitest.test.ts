import { describe, expect, it } from 'vitest'
import { databaseLineRefusal } from './line-refusals'

describe('an order line the database keeps as it is', () => {
  it('says why in both languages; another message is not its own', () => {
    const shipped = databaseLineRefusal('sales: sales order 0f is PARTLY_SHIPPED; its lines change only while it is CONFIRMED, IN_PRODUCTION or READY, or waits for a yes')
    expect(shipped).toMatchObject({ path: 'refusal/ORDER_LINES_FIXED', words: { en: expect.stringContaining('left already') } })
    expect(databaseLineRefusal('sales: sales order 0f is CLOSED; its lines change only while it is CONFIRMED')?.words.en).toContain('finished')
    expect(databaseLineRefusal("sales: the route of an order line is fixed once the order's work papers are printed (Print and start the work)")?.path).toBe('refusal/ROUTE_FIXED')
    expect(databaseLineRefusal('sales: a new route of an order line is at version 1')).toBeNull()
    expect(databaseLineRefusal('product: revision 0f is RELEASED')).toBeNull()
  })
})
