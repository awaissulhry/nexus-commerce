import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../i18n/locales'
import { CATALOGUE } from '../i18n/messages'
import { render, textOf } from '../record-thread/parts/testing'
import { draftRecord, describedLine, kindsRecord } from '../../portal/customer/neworder/design-data'
import { orderLineRowsOf as portalOrderRows } from '../../portal/customer/orders/order-lines'
import { orderRecord } from '../../portal/customer/orders/design-data'
import { orderLineRowsOf as officeOrderRows } from '../../areas/sales/orders/record/lines-one/adapter'
import { order } from '../../areas/sales/orders/_demo/fixtures'
import { designScreen } from './fixtures'
import { lineRowsOfDraft, type LineRow } from './model'
import { OrderLinesTable, type OrderLinesModel } from './view/OrderLinesTable'
import { ORDER_LINES_NS } from './words'

/**
 * owr-b-83 (F16, W1 · W4 · W5; prototype rec.js:372, sheet.js:98, portal.js:82) — the ONE lines table's Material says the LEATHER: a
 * catalogue line's (the request read's `leather`) and a confirmed line's (the order read's `material`), read only, "Not decided yet" while
 * none; a colourway select the line keeps is labelled "Colour" (it changes the colour, never the leather). A line in the customer's own
 * words and a line holding its own Material option keep their cell as before; an older answer (no leather) too. Made-up names only.
 */

const model = (rows: LineRow[], over: Partial<OrderLinesModel> = {}): OrderLinesModel => ({ ...designScreen.cases[0]!.model, rows, prices: null, columns: [], ...over })
const draw = (rows: LineRow[], over: Partial<OrderLinesModel> = {}, locale: 'en' | 'it' = 'en') => render(createElement(OrderLinesTable, { model: model(rows, over), actions: { onMaterial: () => undefined, onAsk: () => undefined } }), locale)

describe('owr-b-83 F16: the Material cell is the leather', () => {
  it('a draft\'s catalogue line takes the server\'s leather (null: not decided yet); an older answer, a custom line and a CHOICE line keep their cell', () => {
    const record = draftRecord()
    const [first, second] = record.request.lines
    const withLeather = { ...record.request, lines: [{ ...first!, leather: { name: 'Kangaroo' } }, { ...second!, leather: null }] }
    const rows = lineRowsOfDraft(withLeather)
    expect(rows.map((row) => [row.material.how, row.material.leather])).toEqual([['COLOURWAY', 'Kangaroo'], ['COLOURWAY', null]])
    expect(lineRowsOfDraft(record.request).every((row) => row.material.leather === undefined)).toBe(true)
    const custom = lineRowsOfDraft(kindsRecord({ custom: [describedLine({ seq: 2 })] }).request).find((row) => row.seq === 2)!
    expect(custom.material.leather).toBeUndefined()
    const chosen = lineRowsOfDraft({ ...record.request, lines: [{ ...first!, colours: [], choices: [{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: 'Cowhide' }], leather: { name: 'Cowhide' } }] })
    expect([chosen[0]!.material.how, chosen[0]!.material.leather]).toEqual(['CHOICE', undefined])
  })

  it('drawn: the leather read only, then the colourway select labelled "Colour" (en + it); none says "Not decided yet"', () => {
    const record = draftRecord()
    const [first, second] = record.request.lines
    const rows = lineRowsOfDraft({ ...record.request, lines: [{ ...first!, leather: { name: 'Kangaroo' } }, { ...second!, leather: null }] })
    const html = draw(rows)
    expect(textOf(html)).toContain('Kangaroo')
    expect(textOf(html)).toContain('Colour')
    expect(html).toContain('aria-label="The colour of line 1"')
    expect(html).not.toContain('aria-label="The material of line 1"')
    expect(textOf(html)).toContain('Not decided yet')
    expect(textOf(draw(rows, {}, 'it'))).toContain('Colore')
    for (const locale of LOCALES) for (const key of ['colour.label', 'colour.aria']) expect(CATALOGUE[locale][ORDER_LINES_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })

  it('a confirmed order: the portal\'s Material is the leather (the colour ask labelled "Colour"); the office\'s read-only table too, never the colourway', () => {
    const record = orderRecord()
    const portal = portalOrderRows(record)
    expect(portal.map((row) => row.material.leather)).toEqual(['Cowhide', null])
    const shown = textOf(draw(portal, { mode: 'shipped' }))
    expect(shown).toContain('Cowhide')
    expect(shown).toContain('Not decided yet')
    const office = officeOrderRows({ ...order('SHIPPED'), lines: order('SHIPPED').lines.map((line, index) => ({ ...line, material: index === 0 ? { valueId: 'v-1', name: 'Kangaroo' } : null })) })
    expect(office.map((row) => [row.material.how, row.material.words, row.material.leather])).toEqual(office.map((_, index) => (index === 0 ? ['NONE', 'Kangaroo', 'Kangaroo'] : ['NONE', null, null])))
  })
})
