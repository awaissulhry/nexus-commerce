import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { I18nProvider, useT } from '../../../lib/i18n/provider'
import { readTwoWays } from '../../../lib/typed-quantity'
import { withStock } from '../claims/model'
import { cellChange } from '../suppliers/sources/model'
import { confirmationBodyOf, confirmationHeld } from '../orders/model'
import { splitEvenly, scheduleHeld, scheduleTotal } from '../orders/depth/model'
import { plainPrice, typedPrice, typedQuantity as signedQuantity } from '../subcontracting/depth/model'
import { quantityOf } from '../sourcing/model'
import { asTyped, typedQuantity } from './model'

/** A number that could be two is asked for at every door of buying; a field that nobody touched is read back as it was. */
const DOUBT = { key: 'shell:typed.twoWays', params: { small: '1,2500', large: '1250' } }

describe('a typed number of buying', () => {
  it('is never guessed, in words of the person’s language', () => {
    expect([typedQuantity('1,250'), quantityOf('1.250'), signedQuantity('-1,250', true), typedPrice('1,250')]).toEqual([null, null, null, null])
    expect([typedQuantity('1.250,5'), quantityOf('1250'), signedQuantity('-1,5', true), typedPrice('0,123456')]).toEqual(['1250.5', '1250', '-1.5', '0.123456'])
    // The sentence stands once, in the list every office page has: each window reads it through its own words.
    const Says = ({ list }: { list: string }) => createElement('p', null, useT(list)(DOUBT.key, DOUBT.params))
    const shown = (locale: (typeof LOCALES)[number], list: string) => renderToString(createElement(I18nProvider, { locale, messages: { shell: CATALOGUE[locale].shell!, [list]: CATALOGUE[locale][list]! }, children: createElement(Says, { list }) }))
    for (const list of ['buying', 'buying-now', 'purchasing-sources']) expect([shown('en', list), shown('it', list)]).toEqual(['<p>This could be two numbers. Write 1,2500 or 1250.</p>', '<p>Potrebbero essere due numeri. Scrivi 1,2500 oppure 1250.</p>'])
  })

  it('what the supplier wrote: the line as asked stays as asked, a doubt waits', () => {
    const order = { version: 3, lines: [{ id: 'l1', quantity: '12.1250', needDate: '2027-01-10', ended: false, item: { name: 'Lining' } }] } as never
    const said = (quantity: string) => ({ byName: '', supplierRef: '', note: '', lines: { l1: { quantity, date: '2027-01-10' } } })
    const untouched = said(asTyped('12.1250', true))
    expect([confirmationHeld(order, untouched), confirmationBodyOf(order, untouched).mode]).toEqual([null, 'ALL_AS_ASKED'])
    expect(confirmationHeld(order, said('1,250'))).toEqual(DOUBT)
    expect(confirmationBodyOf(order, said('1.250,5'))).toMatchObject({ mode: 'BY_LINE', lines: [{ quantity: '1250.5' }] })
  })

  it('deliveries that the page shared out are read as it wrote them', () => {
    const rows = splitEvenly('36.375', 3, '2027-02-01', 7)
    expect([Number(scheduleTotal(rows)), scheduleHeld({ quantity: '36.3750' }, rows, '2027-01-01')]).toEqual([36.375, null])
    expect(scheduleHeld({ quantity: '1250' }, [{ ...rows[0]!, quantity: '1,250' }, rows[1]!], '2027-01-01')).toEqual(DOUBT)
  })

  it('a supplier’s price and the smallest order', () => {
    const row = { unitPrice: '1.125000', minOrderQty: '10.0000' } as never
    expect([cellChange(row, 'unitPrice', '1.125000'), cellChange(row, 'unitPrice', '1,250'), cellChange(row, 'minOrderQty', '1.250')]).toEqual([{ nothing: true }, { problem: DOUBT }, { problem: { key: DOUBT.key, params: { small: '1.2500', large: '1250' } } }])
    expect([plainPrice('7.000000'), plainPrice('7.125000'), typedPrice(plainPrice('7.125000'))]).toEqual(['7.00', '7.1250', '7.1250'])
  })

  it('goods that go back: what lies there stands in the field, and the window does not ask about its own number', () => {
    const stock = { value: [{ location: { id: 'a' }, onHand: '12.3450' }, { location: { id: 'b' }, onHand: '1250.0000' }], problem: null }
    const { quantities } = withStock({ quantities: {} } as never, stock as never)
    expect(Object.values(quantities).map((text) => Number(typedQuantity(text)))).toEqual([12.345, 1250])
    expect(readTwoWays('-1,250')).toEqual({ small: '-1,2500', large: '-1250' })
  })
})
