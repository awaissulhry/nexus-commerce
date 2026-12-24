import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BoardView, type BoardModel } from '../../areas/production/baskets/view/BoardView'
import { CustomerPick } from '../../areas/sales/orders/draft/view/CustomerPick'
import { OurWarehousesView } from '../../areas/warehouse/our-warehouses/view/OurWarehousesView'
import { LOCALES, type Locale } from '../i18n/locales'
import { CATALOGUE, messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { EmptyStart } from './EmptyStart'

const draw = (part: ReactElement, namespaces: string[] = [], locale: Locale = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, namespaces) }, part))

describe('an empty page says what stands there one day, and has the one press that brings it', () => {
  it('a place, an act of the page, or the line alone for who may not press it', () => {
    const page = (press: Parameters<typeof EmptyStart>[0]['press']) => draw(createElement(EmptyStart, { title: 'Nothing yet', line: 'What it is for', press }))
    expect(page({ words: 'Open it', href: '/w/A/x' })).toMatch(/Nothing yet.*What it is for.*href="\/w\/A\/x"[^>]*>Open it/s)
    expect(page({ words: 'Make it', onPress: () => undefined })).toMatch(/<button[^>]*>.*Make it/s)
    expect(page(null)).toContain('What it is for')
    expect(page(null)).not.toMatch(/<button|<a /)
  })

  it('the baskets board without a basket leads to the orders; a filter that keeps none says so itself', () => {
    const column = { key: 'a', department: null, cards: [] } as unknown as BoardModel['columns'][number]
    const board = (model: Partial<BoardModel>) => draw(createElement(BoardView, { model: { state: 'ready', columns: [column], problem: null, f: '', ordersHref: '/w/A/sales/orders', ...model }, actions: { onOpen: () => undefined, onRetry: () => undefined, onFilter: () => undefined } }), ['production-baskets', 'list-filters', 'ds-words'])
    expect(board({})).toMatch(/No basket on the floor.*href="\/w\/A\/sales\/orders"/s)
    expect(board({ ordersHref: null })).not.toContain('Open the orders')
    expect(board({ f: 'state:WAITING' })).not.toContain('No basket on the floor')
  })

  it('a company without a warehouse of its own is told what one is for, and who keeps the company adds it', () => {
    const page = (addHref: string | null) => draw(createElement(OurWarehousesView, { model: { prefix: '/w/A', addHref, sections: { state: 'ready', value: [] }, acts: {}, pictures: null } as never }), ['our-warehouses', 'shipments'])
    expect(page('/w/A/admin/companies?new=site&company=c')).toMatch(/no other warehouse.*Add a warehouse/s)
    expect(page(null)).not.toContain('Add a warehouse')
  })

  it('a new order in a company without a customer: the first one can be made there, with nothing typed', () => {
    const asked: string[] = []
    const picker = CustomerPick
    expect(picker).toBeTypeOf('function')
    draw(createElement(CustomerPick, { rows: [], partyId: null, newWords: (name) => (asked.push(name), `New customer ${name}`), onPick: () => undefined, onNew: () => undefined }), ['ds-words'])
    expect(asked).toEqual([''])
  })

  it('every one of them is said in both languages', () => {
    const KEYS: Record<string, string[]> = {
      products: ['list.first.title', 'list.first.line'],
      'orders-sheet': ['office.first.title', 'office.first.line', 'office.first.press', 'office.pick.noneYet', 'office.pick.newFirst', 'incoming.face.noneLine', 'incoming.face.logins'],
      'production-now': ['empty.title', 'empty.body', 'empty.orders'],
      'production-baskets': ['board.none.title', 'board.none.line', 'board.none.orders'],
      'ready-to-ship': ['ready.empty', 'ready.emptyLine', 'ready.work'],
      'our-warehouses': ['none', 'noneLine', 'add'],
      finance: ['all', 'unpaid', 'paid'].flatMap((tab) => [`list.empty.${tab}`, `list.empty.${tab}Line`]).concat('list.empty.goods'),
      'factory-setup': ['orderNow.title', 'orderNow.line', 'orderNow.press'],
    }
    for (const locale of LOCALES) for (const [space, keys] of Object.entries(KEYS)) for (const key of keys) expect((CATALOGUE[locale] as Record<string, Record<string, unknown> | undefined>)[space]?.[key], `${locale} ${space} ${key}`).toBeTruthy()
  })
})
