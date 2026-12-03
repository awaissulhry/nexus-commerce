import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { DesignScreen } from '../../../../lib/design/design-screen'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { messagesFor } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { canOf, order } from '../_demo/fixtures'
import type { Order } from '../api'
import { designScreen } from './fixtures'
import { columnsOf, linesReaderOf } from './lines-table'
import { orderLineRowsOf } from './lines-one/adapter'
import type { OrderRecordModel } from './record-model'
import { ownColumnsWritable } from './use-own-columns'
import { LinesTab } from './view/LinesTab'
import { LinesAnswer } from './view/lines/LinesLook'

// The DS Modal draws into a portal once hydrated, never on the server: here it draws in place.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, children, footer }: { open: boolean; title?: unknown; children?: unknown; footer?: unknown }) => (open ? createElement('section', { role: 'dialog', 'data-modal': '' }, title as never, children as never, footer as never) : null)
  return { ...actual, Modal }
})

/**
 * owr-s2-f2a (finish audit OFFICE-ORDERS row 5, HIGH; prototype rec.js:372 + :385, oplus.js:24 — order 0104: Sizing · Remake ·
 * Comment): a confirmed order's Lines show the customer's own columns as table columns, after Material and before Unit price; who may
 * change the order (orders.manage) changes a value at once and opens "Add a column…" / "Columns · n…" (the Sent page's ONE window);
 * anyone else reads the values as words. Every name is made up.
 */

const COLUMN = { id: '0190f0e2-7a00-7000-8000-00000000c001', name: 'Rider', kind: 'TEXT' as const, choices: [], closed: false, version: 1 }
const withOwn = (value: Order): Order => {
  const line = value.lines[0]!
  return { ...value, ownColumns: { used: [COLUMN], values: { [line.id]: { [COLUMN.id]: { columnId: COLUMN.id, value: 'Rider 19 (made up)', version: 3 } } } } }
}
const caseOf = (id: string) => {
  const item = (designScreen as DesignScreen<unknown>).cases.find((entry) => entry.id === id)
  expect(item, id).toBeDefined()
  return (item!.model as { record: OrderRecordModel }).record
}
const drawWithOwn = (id: string) => {
  const record = caseOf(id)
  return render(createElement(LinesTab, { order: withOwn((record.order as { value: Order }).value), model: record }), 'en')
}

describe('owr-s2-f2a: the order read\'s own columns reach the Lines rows', () => {
  it('each line\'s values and versions, as a draft\'s rows carry them; an order with none: empty', () => {
    const value = withOwn(order('CONFIRMED'))
    const rows = orderLineRowsOf(value)
    const first = rows.find((row) => row.id === value.lines[0]!.id)!
    expect(first.own).toEqual({ [COLUMN.id]: 'Rider 19 (made up)' })
    expect(first.ownVersions).toEqual({ [COLUMN.id]: 3 })
    expect(orderLineRowsOf(order('CONFIRMED')).every((row) => Object.keys(row.own).length === 0)).toBe(true)
  })

  it('the editor\'s columns: the own column after Material and before the prices (P rec.js:372); without one, as before', () => {
    const reader = linesReaderOf(canOf('owner'))
    expect(columnsOf(reader, [], false, true, true, true, [COLUMN]).map((column) => column.key)).toEqual(['colour', 'sizes', 'pieces', 'material', 'own', 'unitPrice', 'lineTotal', 'notes', 'more'])
    expect(columnsOf(reader, [], false, true, true, true, [COLUMN]).find((column) => column.key === 'own')?.own?.name).toBe('Rider')
    expect(columnsOf(reader, [], false, true, true, true).map((column) => column.key)).not.toContain('own')
  })
})

describe('owr-s2-f2a: who changes them, and until when (P rec.js:326 + oplus.js:40 lcMay)', () => {
  it('orders.manage while the order has not left the factory — the first print does not end it; the designer and readers read', () => {
    expect(ownColumnsWritable(order('CONFIRMED'), canOf('owner'))).toBe(true)
    expect(ownColumnsWritable(order('IN_PRODUCTION'), canOf('sales'))).toBe(true)
    expect(ownColumnsWritable(order('PARTLY_SHIPPED'), canOf('sales'))).toBe(true)
    for (const status of ['SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED'] as const) expect(ownColumnsWritable(order(status), canOf('owner')), status).toBe(false)
    expect(ownColumnsWritable(order('CONFIRMED'), canOf('manager'))).toBe(false) // the production manager reads the order
  })
})

describe('owr-s2-f2a: the Lines tab draws them', () => {
  it('the writer\'s cards: the column by its name and the line\'s value', () => {
    const text = textOf(drawWithOwn('lines-sales'))
    expect(text).toContain('Rider')
    expect(text).toContain('Rider 19 (made up)')
  })

  it('a reader (the ONE table\'s read face): the column and the value as words, never an input for it', () => {
    const html = drawWithOwn('lines-read-only')
    expect(textOf(html)).toContain('Rider')
    expect(textOf(html)).toContain('Rider 19 (made up)')
    expect(html).not.toMatch(/aria-label="Rider of line \d+"/)
  })

  it('the answer line\'s door: "Add a column…" with none on, "Columns · n…" with some; none without the right', () => {
    const html = (columns: { count: number; onOpen: () => void } | null) =>
      renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders']) }, createElement(LinesAnswer, { order: order('CONFIRMED'), head: { pieces: 12, piecesWas: null, lines: 2, charges: 0 } as never, writes: true, held: null, busy: null, columns })))
    expect(html({ count: 0, onOpen: () => undefined })).toContain('Add a column…')
    expect(html({ count: 2, onOpen: () => undefined })).toContain('Columns · 2…')
    expect(html(null)).not.toMatch(/Add a column…|Columns · /)
  })

  it('the page wires the ONE window and port on the ORDER (the office door), a value saved at once', () => {
    const hook = readFileSync(new URL('./use-own-columns.tsx', import.meta.url), 'utf8')
    expect(hook).toContain("ownColumnsPort(api, 'office', partyId)")
    expect(hook).toContain("port.useOnOrder(order.id, { columnIds: ids")
    expect(hook).toContain(".putValue({ line: { kind: 'ORDER_LINE', id: lineId }")
    expect(hook).toContain('<OwnColumnsWindow')
    const page = readFileSync(new URL('./OrderRecord.tsx', import.meta.url), 'utf8')
    expect(page).toContain('ownColumns: ownColumns.actions, // owr-s2-f2a (finish row 5)')
    expect(page).toContain('{ownColumns.window}')
    // The editor reuses S1's ONE cell (no second copy).
    expect(readFileSync(new URL('./view/lines/StyleTable.tsx', import.meta.url), 'utf8')).toContain('<OwnCell column={own}')
  })
})
