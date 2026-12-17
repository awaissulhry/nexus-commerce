import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { canOf, order } from '../_demo/fixtures'
import { ownColumnsWritable } from './use-own-columns'

/**
 * owr-s2-f2a (finish audit OFFICE-ORDERS row 5, HIGH; prototype rec.js:372 + :385, oplus.js:24 — order 0104: Sizing · Remake ·
 * Comment): a confirmed order's Lines show the customer's own columns as table columns, after Material and before Unit price; who may
 * change the order (orders.manage) changes a value at once and opens "Add a column…" / "Columns · n…" (the Sent page's ONE window);
 * anyone else reads the values as words. Every name is made up.
 */

describe('owr-s2-f2a: who changes them, and until when (P rec.js:326 + oplus.js:40 lcMay)', () => {
  it('orders.manage while the order has not left the factory — the first print does not end it; the designer and readers read', () => {
    expect(ownColumnsWritable(order('CONFIRMED'), canOf('owner'))).toBe(true)
    expect(ownColumnsWritable(order('IN_PRODUCTION'), canOf('sales'))).toBe(true)
    expect(ownColumnsWritable(order('PARTLY_SHIPPED'), canOf('sales'))).toBe(true)
    for (const status of ['SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED'] as const) expect(ownColumnsWritable(order(status), canOf('owner')), status).toBe(false)
    expect(ownColumnsWritable(order('CONFIRMED'), canOf('manager'))).toBe(false) // the production manager reads the order
  })
})

describe('owr-s2-f2a: the Lines tab has them', () => {
  it('the page wires the ONE window and port on the ORDER (the office door), a value saved at once', () => {
    const hook = readFileSync(new URL('./use-own-columns.tsx', import.meta.url), 'utf8')
    expect(hook).toContain("ownColumnsPort(api, 'office', partyId)")
    expect(hook).toContain("port.useOnOrder(order.id, { columnIds: ids")
    expect(hook).toContain('<OwnColumnsWindow')
    const page = readFileSync(new URL('./OrderRecord.tsx', import.meta.url), 'utf8')
    expect(page).toContain('ownColumns: ownColumns.actions, // owr-s2-f2a (finish row 5)')
    expect(page).toContain('{ownColumns.window}')
    expect(readFileSync(new URL('./lines/use-lines-reads.ts', import.meta.url), 'utf8')).toContain("kind: 'ORDER_LINE'")
    // The grid's cells are typed in (a value saved at once), and its ONE door to the window stands with the columns.
    const tab = readFileSync(new URL('./view/LinesTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain("now.current.acts?.onOwnValue?.(row.lineId, cell.slice('own:'.length), value.value)")
    expect(tab).toContain('onAddColumn: actions.ownColumns.onColumns')
  })
})
