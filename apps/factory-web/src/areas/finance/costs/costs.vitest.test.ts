import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { readTerm } from '@nexus/factory-domain/views/filters/spec'
import { ORDER_MARGIN_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import { ApiError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { DETAIL_1043, ROWS, TODAY } from '../margins/demo/fixtures'
import { designScreen, EXTRA, UNKNOWN, WITH_EXTRA } from './by-order/demo/fixtures'
import { costHeld, costUnknown, goalOf, isShown, mayAdd, mayGoal, minorOf, newLineOf, refusedKey, toggled, viewOf, withoutCost, withView } from './by-order/model'

/** Finance › Costs & margins: what we earn on an order, a cost added by hand and taken off, the goal. Everything is made up. */
const drawn = (id: string, locale: (typeof LOCALES)[number] = 'en'): string => {
  const item = designScreen.cases.find((entry) => entry.id === id)!
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(designScreen.view as unknown as ComponentType<{ model: unknown }>, { model: item.model })))
}
const params = (query: string) => new URLSearchParams(query)

describe('"Show" and the address', () => {
  it('each button is a field of the filter bar: on, off, the others stay', () => {
    const year = toggled('', 'year', TODAY)
    expect(year).toBe('ordered>=2026-01-01')
    const both = toggled(year, 'goal', TODAY)
    expect([isShown(both, 'year', TODAY), isShown(both, 'goal', TODAY), isShown(both, 'work', TODAY)]).toEqual([true, true, false])
    expect(toggled(both, 'year', TODAY)).toBe(toggled('', 'goal', TODAY))
    // Another year typed in the bar is not "This year"; a press makes it so.
    expect(isShown('ordered>=2025-01-01', 'year', TODAY)).toBe(false)
    expect(isShown(toggled('ordered>=2025-01-01', 'year', TODAY), 'year', TODAY)).toBe(true)
    expect(readTerm(ORDER_MARGIN_FILTERS, toggled(both, 'work', TODAY), () => true).problems).toEqual([])
  })
  it('the old address is the short list; the big table and the groups have their own', () => {
    expect([viewOf(params('')), viewOf(params('open=x&f=y')), viewOf(params('view=table')), viewOf(params('by=group'))]).toEqual(['order', 'order', 'table', 'group'])
    expect(withView('/m', 'table')).toBe('/m?view=table')
    expect(withView('/m?f=a', 'group')).toBe('/m?f=a&by=group')
    expect(withView('/m?f=a', 'order')).toBe('/m?f=a')
  })
})

describe('a cost and the goal', () => {
  it('an amount in the small unit, never a guess', () => {
    expect([minorOf('200'), minorOf('1.234,50'), minorOf('0'), minorOf('-3'), minorOf('abc'), minorOf('')]).toEqual([20000, 123450, null, null, null, null])
    expect(costHeld({ name: ' a ', amount: '5' })).toBe('add.need.name')
    expect(costHeld({ name: 'Pattern', amount: '' })).toBe('add.need.amount')
    expect(costHeld({ name: 'Pattern', amount: '200' })).toBeNull()
    expect([goalOf('38,5 %'), goalOf(''), goalOf('0'), goalOf('100'), goalOf('x')]).toEqual(['38.5', null, undefined, undefined, undefined])
  })
  it('the line just made is the one that was not there: the way back takes that one', () => {
    expect(newLineOf([], [EXTRA])).toBe(EXTRA)
    expect(newLineOf([EXTRA], [EXTRA])).toBeNull()
    expect(newLineOf(undefined, undefined)).toBeNull()
  })
  it('no right is new; the server’s no in words', () => {
    expect(mayAdd(['costing.view', 'money.cost'])).toBe(false)
    expect(mayAdd(['costing.ledger.manage', 'money.cost'])).toBe(true)
    expect(mayGoal(['costing.ledger.manage', 'money.cost'])).toBe(false)
    expect(refusedKey(new ApiError('conflict', 409, 'conflict', '', null, [{ path: 'handMargin/CLOSED', message: '' }]))).toBe('no.CLOSED')
    expect(refusedKey(new Error('x'))).toBe('no.other')
  })
})

describe('the page', () => {
  it('one order from its price to what we earn, with who added a cost', () => {
    const page = drawn('open')
    for (const words of ['Extra: New pattern', 'added by Otto Verdi', 'Take it off', 'We earn', 'Our goal on this order: 40.0 %']) expect(page).toContain(words)
    expect(drawn('closed')).not.toContain('Take it off')
    expect(drawn('closed')).not.toContain('Add a cost…')
  })
  it('a cost that is not known is said, and there is no number for what we earn', () => {
    expect(ROWS.filter(costUnknown).map((row) => row.order.number)).toEqual(['SO-2026-1050'])
    expect(drawn('list')).toContain('not all known')
    expect(withoutCost(UNKNOWN)).toEqual(['Pantalone pelle demo'])
    expect(withoutCost(DETAIL_1043)).toEqual([])
    expect(drawn('unknown')).toContain('No cost is known yet for: Pantalone pelle demo')
  })
  it('sales read price and percent, never a cost amount; a buyer no price and no margin', () => {
    const sales = drawn('sales')
    for (const hidden of ['7,180.00', '7,470.00', '4,530.00', 'New pattern', 'Add a cost…']) expect(sales).not.toContain(hidden)
    expect(sales).toContain('37.8 %')
    const buyer = drawn('buyer')
    expect(buyer).not.toContain('12,000.00')
    expect(buyer).not.toContain('Below our goal')
    expect(WITH_EXTRA.estimateMargin).toBe(1200000 - 747000)
  })
  it('every case has its words in both languages', () => {
    for (const locale of LOCALES) for (const item of designScreen.cases) expect(drawn(item.id, locale), `${item.id} ${locale}`).not.toMatch(/>(finance-[a-z]+:)?(show|col|row|pane|add|goal|group|no|empty|more|tab|export|part|status)\.[a-zA-Z.]+</)
  })
})
