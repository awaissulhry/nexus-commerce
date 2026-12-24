import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BoardView, type BoardModel } from '../../areas/production/baskets/view/BoardView'
import { designScreen } from '../../areas/products/styles/list/fixtures'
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
    // Still being read, or not read at all: nobody says that there is none.
    draw(createElement(CustomerPick, { rows: [], read: false, partyId: null, newWords: (name) => (asked.push(name), name), onPick: () => undefined, onNew: () => undefined }), ['ds-words'])
    expect(asked).toEqual([''])
  })

  it('a search or a filter without a hit keeps its page: only a list that nobody narrowed says "nothing yet"', () => {
    const products = designScreen.cases.find((each) => each.model.rows.items !== null)!.model
    const list = (filters: Partial<typeof products.filters>, count = 0) => draw(createElement(designScreen.view, { model: { ...products, rows: { items: [], more: false, count: 0, problem: null }, tiles: { open: count, orders: 0, drafts: 0, waiting: 0, active: 0, archived: 0 }, filters: { ...products.filters, view: 'open', q: '', f: '', ...filters } } } as never), ['products', 'list-filters', 'lists', 'ds-words'])
    expect(list({})).toContain('No product yet')
    expect(list({ q: 'zzz' })).not.toContain('No product yet')
    expect(list({ f: 'ppe:NOT_SAID' })).not.toContain('No product yet')
    const sheet = readFileSync(new URL('../../areas/sales/orders/list/office-sheet/OfficeSheetPage.tsx', import.meta.url), 'utf8')
    expect(sheet).toContain("const none = model.q === '' && model.bar === '' &&")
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
      'factory-setup': ['road.title', 'road.press.newOrder', 'road.press.product'],
    }
    for (const locale of LOCALES) for (const [space, keys] of Object.entries(KEYS)) for (const key of keys) expect((CATALOGUE[locale] as Record<string, Record<string, unknown> | undefined>)[space]?.[key], `${locale} ${space} ${key}`).toBeTruthy()
  })
})
