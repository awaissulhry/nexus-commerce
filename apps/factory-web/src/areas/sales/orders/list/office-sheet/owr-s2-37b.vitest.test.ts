import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createTranslator, catalogueFor, messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider, ReaderProvider } from '../../../../../lib/i18n/provider'
import { SheetCards } from '../../../../../lib/orders-sheet/view/SheetCards'
import { ValueCell, type SheetContext } from '../../../../../lib/orders-sheet/view/SheetCells'
import { sheetAnswerSchema } from './api'
import { CONFIRMED_ROW, SENT_ROW, readRow } from './fixtures'
import { customerNameOf, orderKeyOf, sheetOrderOf } from './map'
import { CustomerCell, type ListContext, type ListRow } from './OfficeListView'

/**
 * owr-s2-37b step 2 (look round 6, C-name; prototype sheet.js:79 `custOf(o).name` + its code, office.js officeOrders' List row and phone
 * card, sheet.js:277 the W-14a order block): the orders sheet names the customer by its SHORT name — the trade name (the read's additive
 * `party.tradeName`), else the legal name — in the Customer column, the phone cards, the List's Customer cell and the customer-asks
 * window. ONE rule (`customerNameOf`), the one owr-s2-30 set for the order band (B-4).
 */

const t = createTranslator('en', catalogueFor('en', 'orders-sheet', 'office'))
const PREFIX = '/w/demo'
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const noop = () => undefined

const NAMED = readRow({ party: { id: 'party-1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.', tradeName: 'Alpha Racing' } })
const PLAIN = readRow({ party: { id: 'party-1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.', tradeName: null } })
const OLDER = readRow({ party: { id: 'party-1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.' } })

describe('the ONE rule', () => {
  it('the trade name, else the legal name (null, or an older answer without the field)', () => {
    expect(customerNameOf(NAMED.party)).toBe('Alpha Racing')
    expect(customerNameOf(PLAIN.party)).toBe('Alpha Racing S.r.l.')
    expect(customerNameOf(OLDER.party)).toBe('Alpha Racing S.r.l.')
  })

  it('the read keeps the additive field; an answer without it still parses (no trade name)', () => {
    const answer = (party: Record<string, unknown>) => ({ rows: [{ ...CONFIRMED_ROW, party }], tiles: { incoming: 0, waitingForPrint: 0, inProduction: 0, problems: 0, late: 0, readyToShip: 0 }, counts: null, nextCursor: null })
    expect(sheetAnswerSchema.parse(answer({ id: 'party-1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.', tradeName: 'Alpha Racing' })).rows[0]!.party.tradeName).toBe('Alpha Racing')
    expect(sheetAnswerSchema.parse(answer({ id: 'party-1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.' })).rows[0]!.party.tradeName).toBeUndefined()
  })
})

describe('the Sheet: the Customer column and the phone cards', () => {
  it('sheetOrderOf hands the part the short name, the code and the id as they are', () => {
    expect(sheetOrderOf(NAMED, PREFIX, t).customer).toEqual({ id: 'party-1', code: 'C-ALPHA', name: 'Alpha Racing' })
    expect(sheetOrderOf(PLAIN, PREFIX, t).customer).toEqual({ id: 'party-1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.' })
  })

  it('the Customer cell writes the short name, then the code (sheet.js:79); never the legal name beside a trade name', () => {
    const order = sheetOrderOf(NAMED, PREFIX, t)
    const ctx: SheetContext = { kind: 'office', withNew: false, shut: new Set(), totals: { orders: 1, lines: 1, pieces: 5, selected: false }, t, locale: 'en', department: () => null, onToggle: noop, onOpen: noop, onNewOrder: noop }
    const html = renderToStaticMarkup(
      createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'department', 'record-picture', 'order-life']) }, createElement(ReaderProvider, { reader: 'office' }, createElement(ValueCell, { data: { key: order.key, kind: 'P', order, line: null, index: -1 }, context: ctx, sheetColumn: 'customer' } as never))),
    )
    // gh-s1-visual (V03-P22, pin moved): the name carries itself as a title, read whole on hover when the column cuts it.
    expect(html).toContain('<span class="fw-osh-ell" title="Alpha Racing">Alpha Racing</span><span class="fw-osh-code fw-osh-ell" title="C-ALPHA">C-ALPHA</span>')
    expect(html).not.toContain('S.r.l.')
  })

  it('a phone card says "<short name> · n pieces" (office.js officeOrders card)', () => {
    const orders = [NAMED, readRow({ ...SENT_ROW, party: { id: 'party-2', code: 'C-BETA', name: 'Beta Riders S.p.A.', tradeName: null } })].map((row) => sheetOrderOf(row, PREFIX, t))
    const html = renderToStaticMarkup(
      createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'order-life', 'record-picture']) }, createElement(SheetCards, { orders, kind: 'office', t, locale: 'en', onOpen: noop })),
    )
    expect(html).toContain('Alpha Racing · 5 pieces')
    expect(html).not.toContain('Alpha Racing S.r.l.')
    expect(html).toContain('Beta Riders S.p.A. · 5 pieces')
  })
})

describe('the List: the Customer cell', () => {
  it('the short name over the code', () => {
    const context: ListContext = { t, locale: 'en', department: () => null, onOpen: noop }
    const item = (row: ReturnType<typeof readRow>): ListRow => ({ key: orderKeyOf(row), order: sheetOrderOf(row, PREFIX, t), row })
    const draw = (data: ListRow) =>
      renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'order-life', 'department', 'record-picture']) }, createElement(ReaderProvider, { reader: 'office' }, createElement(CustomerCell as never, { data, context } as never))))
    const named = draw(item(NAMED))
    expect(named).toContain('Alpha Racing</span>')
    expect(named).not.toContain('S.r.l.')
    expect(named.indexOf('Alpha Racing')).toBeLessThan(named.indexOf('C-ALPHA'))
    expect(draw(item(PLAIN))).toContain('Alpha Racing S.r.l.</span>')
  })
})

describe('W-14a The customer asks for a change: the order block', () => {
  it('"<short name> · <life>. Nothing changes before your answer." and the asker\'s fallback, through the ONE rule', () => {
    const text = read('./windows/AsksWindow.tsx')
    expect(text).toContain("import { customerNameOf, NS } from '../map'")
    expect(text).toContain('const customer = customerNameOf(row.party)')
    expect(text).toContain("t('office.asks.orderLine', { customer, life: cells.life(`life.${row.life}`) })")
    expect(text).toContain('who: entry.request.askedBy ?? customer,')
    expect(text).not.toContain('row.party.name')
  })

  it('no other place of the sheet writes the read\'s legal name where the design writes the customer', () => {
    expect(read('./map.ts')).toContain('customer: { id: row.party.id, code: row.party.code, name: customerNameOf(row.party) }')
    expect(read('./OfficeListView.tsx')).toContain('{customerNameOf(item.row.party) /* owr-s2-37b: the short name (C-name) */}')
    expect(read('./OfficeListView.tsx')).not.toContain('{item.row.party.name}')
  })
})

describe('step 3 — the List on a phone: "Sheet · List" at the right of the tabs row (S2-23a; prototype office.js:32 tabrow + viewSwitch)', () => {
  it('the phone card opens with the ONE tab row that holds the switch (the row\'s CSS keeps it in one line: lib/orders-sheet); the Sheet\'s phone form keeps the tabs alone (v2.css:1355)', () => {
    const list = read('./OfficeListView.tsx')
    expect(list).toContain('const tabs = <SheetFilterTabs filters={props.filters} filtersEnd={props.filtersEnd} />')
    const phone = list.slice(list.indexOf('<div className="fw-osh-phonecard">'), list.indexOf('<SheetCards'))
    expect(phone).toContain('{tabs}')
    expect(read('./OfficeSheetPage.tsx')).toContain('filtersEnd={viewSwitch}')
    const sheet = read('../../../../../lib/orders-sheet/view/OrdersSheet.tsx')
    const sheetPhone = sheet.slice(sheet.indexOf('<div className="fw-osh-phonecard">'), sheet.indexOf('<SheetCards'))
    expect(sheetPhone).toContain('<SheetFilterTabs filters={props.filters} />')
  })
})
