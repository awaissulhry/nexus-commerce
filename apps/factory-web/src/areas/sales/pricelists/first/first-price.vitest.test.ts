import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FIRST_PRICE_NO } from '@nexus/factory-domain/sales/pricelists/pricelists'
import { ApiError } from '../../../../lib/api/errors'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { answerOf, designScreen, FREE, modelOf, place } from './fixtures'
import { elsewhereOf, everyoneWords, heldOf, noOf, nothingLeft, placeNow, priceOf, typesPrices, type FirstPriceModel } from './model'
import { FirstPriceView } from './view/FirstPriceView'
import { firstPriceWordsFor } from './words'

vi.mock('react-dom', async (original) => ({ ...(await original<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

const text = (html: string): string => html.replace(/<!-- -->/g, '').replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')
const draw = (model: FirstPriceModel, locale: 'en' | 'it' = 'en'): string => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['ds-words']) }, createElement(FirstPriceView, { model })))
const CUSTOMER = { id: '00000000-0000-4000-8000-000000000005', name: 'Demo Racing' }

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined))

describe('what holds Save', () => {
  it('says the next thing to do, one at a time', () => {
    expect(heldOf(modelOf({ product: null, reading: 'reading' }))).toBe('held.reading')
    expect(heldOf(modelOf({ product: null }))).toBe('held.product')
    expect(heldOf(modelOf())).toBe('held.price')
    expect(heldOf(modelOf({ typed: 'abc' }))).toBe('held.unclear')
    expect(heldOf(modelOf({ typed: '480' }))).toBeNull()
    expect(heldOf(modelOf({ typed: '480', busy: true }))).toBe('held.busy')
    expect(heldOf(modelOf({ typed: '480', whose: 'one' }))).toBe('held.customer')
    // For one customer their name comes first: the products without a price of theirs are asked with it.
    expect(heldOf(modelOf({ product: null, whose: 'one' }))).toBe('held.customer')
    // The customer's own place is read before anything is saved for them.
    expect(heldOf(modelOf({ typed: '480', whose: 'one', customer: CUSTOMER }))).toBe('held.reading')
    expect(heldOf(modelOf({ typed: '480', whose: 'one', customer: CUSTOMER }, { customer: { ...CUSTOMER, ...FREE, may: true } }))).toBeNull()
    expect(heldOf(modelOf({ typed: '480', whose: 'one', customer: CUSTOMER }, { customer: { ...CUSTOMER, ...FREE, may: false } }))).toBe('held.notYours')
    expect(heldOf(modelOf({ typed: '480', reading: 'reading' }))).toBe('held.reading')
    for (const no of ['PRICED', 'AGREED', 'OTHER_LIST', 'WRITTEN', 'CURRENCY'] as const) expect(heldOf(modelOf({ typed: '480' }, { everyone: place(no) }))).toBe('held.list')
  })

  it('a price is a number above 0 that can be read one way', () => {
    expect([priceOf('480'), priceOf('58,50'), priceOf('1.250,50'), priceOf('€ 99')]).toEqual(['480', '58.50', '1250.50', '99'])
    expect([priceOf(''), priceOf('0'), priceOf('0,00'), priceOf('-5'), priceOf('1.500'), priceOf('ten')]).toEqual([null, null, null, null, null, null])
  })

  it('the answer about one customer is never read as another one’s', () => {
    const customer = { ...CUSTOMER, ...place('AGREED'), may: true }
    expect(placeNow({ answer: answerOf({ customer }), whose: 'one', customer: { id: 'another', name: 'Demo Moto' } })).toBeNull()
    expect(placeNow({ answer: answerOf({ customer }), whose: 'one', customer: CUSTOMER })?.no).toBe('AGREED')
    expect(placeNow({ answer: answerOf({ customer }), whose: 'everyone', customer: CUSTOMER })?.no).toBeNull()
  })
})

describe('who types a price', () => {
  it('needs the three rights of today', () => {
    const all = ['pricelists.view', 'pricelists.manage', 'money.price']
    expect(typesPrices(all)).toBe(true)
    for (const gone of all) expect(typesPrices(all.filter((permission) => permission !== gone))).toBe(false)
  })
})

describe('what stands in the way', () => {
  it('has its words in both languages, and a door to the page that does it', () => {
    for (const locale of ['en', 'it'] as const) {
      const p = firstPriceWordsFor(locale)
      for (const no of FIRST_PRICE_NO) expect(p(`no.${no}`, { price: '€ 1', customer: 'Demo Racing' })).not.toMatch(/^no\.|\{/)
    }
    expect(elsewhereOf('PRICED', place('PRICED'), '/w/A').href).toBe(`/w/A/sales/price-lists/${place('PRICED').list!.id}?tab=prices`)
    expect(elsewhereOf('OTHER_LIST', { list: null }, '/w/A').href).toBe('/w/A/sales/price-lists')
    expect(elsewhereOf('AGREED', { list: null }, '/w/A').href).toBe('/w/A/finance/agreed-prices')
    expect(elsewhereOf('CURRENCY', { list: null }, '/w/A').href).toBe('/w/A/sales/price-lists?new=1')
  })

  it('the undo says how many took the price meanwhile', () => {
    expect(firstPriceWordsFor('en')('done.took', { count: 1 })).toContain('1 order or quotation took it meanwhile')
    expect(firstPriceWordsFor('it')('done.took', { count: 3 })).toContain('3 ordini o offerte')
  })

  it('reads the reason from the answer, and nothing else as one', () => {
    const error = (path: string) => new ApiError('conflict', 409, 'conflict', 'no', null, [{ path, message: 'no' }])
    expect(noOf(error('refusal/PRICED'))).toBe('PRICED')
    expect(noOf(error('body/unitPrice'))).toBeNull()
  })
})

describe('the window', () => {
  it('asks one thing in small words, without a word of versions or lists in force', () => {
    const en = text(draw(modelOf({ typed: '480' })))
    for (const words of ['What does Demo jacket cost?', 'Price for one piece, without VAT (EUR)', 'For every customer', 'For one customer', 'It counts from now on.', 'Save', 'Make a whole price list']) expect(en).toContain(words)
    expect(en).not.toMatch(/version|activat|draft|BASE|valid/i)
    const it = text(draw(modelOf({ typed: '480' }), 'it'))
    for (const words of ['Quanto costa Demo jacket?', 'Per ogni cliente', 'Vale da subito.', 'Salva']) expect(it).toContain(words)
    expect(it).not.toMatch(/versione|bozza|attiv/i)
  })

  it('says before the press what the first price of the company closes, and nothing when it closes nothing', () => {
    expect(text(draw(modelOf({ typed: '480' }, { closes: 3 })))).toContain('3 other products that they find today have none yet')
    expect(text(draw(modelOf({ typed: '480' }, { closes: 1 })))).toContain('1 other product that they find today has none yet')
    for (const closes of [0, null]) expect(text(draw(modelOf({ typed: '480' }, { closes })))).not.toContain('first price')
  })

  it('a product of one brand says that only that brand finds it', () => {
    expect(text(draw(modelOf({}, { product: { ...answerOf().product!, oneBrand: true } })))).toContain('only that brand gets this price')
  })

  it('never says that a customer finds a product that none finds yet', () => {
    const of = (found: 'YES' | 'DRAFT' | 'NO_SIZES', oneBrand = false) => everyoneWords(answerOf({ product: { ...answerOf().product!, found, oneBrand } }))
    expect([of('YES'), of('DRAFT'), of('NO_SIZES'), of('DRAFT', true)]).toEqual(['everyone.words', 'everyone.draft', 'everyone.noSizes', 'everyone.brand'])
    expect(everyoneWords(answerOf({ product: null }))).toBe('everyone.any')
    const draft = text(draw(modelOf({ typed: '39,90' }, { product: { ...answerOf().product!, found: 'DRAFT' } })))
    expect(draft).toContain('Every customer gets this price. They find the product when it is put into use.')
    expect(draft).not.toContain('Every customer finds')
  })

  it('a price for one customer is there also when every product has a price for every customer', () => {
    const all = modelOf({ product: null, picks: true, products: [] }, { product: null, everyone: null })
    expect(nothingLeft(all)).toBe(true)
    expect(text(draw(all))).toContain('Every product has a price already.')
    expect(text(draw(all))).toContain('For one customer')
    // For one customer: the customer first, then the products without a price of theirs.
    const asked = modelOf({ ...all, whose: 'one' }, { product: null, everyone: null })
    expect(nothingLeft(asked)).toBe(false)
    expect(text(draw(asked))).not.toMatch(/Every product has a price already|Product Choose/)
    expect(draw(modelOf({ ...asked, customer: CUSTOMER, products: [{ id: 'x', code: 'DEMO-X', name: 'Demo vest' }] }, { product: null, everyone: null }))).toContain('placeholder="Choose a product"')
    expect(text(draw(modelOf({ ...asked, customer: CUSTOMER }, { product: null, everyone: null })))).toContain('Demo Racing has a price of their own for every product.')
  })

  it('never promises every customer a price that some do not get', () => {
    const two = text(draw(modelOf({ typed: '480' }, { notReached: 2 })))
    expect(two).toContain('but not 2: they have price lists of their own')
    expect(two).not.toContain('Every customer finds the product with this price')
    expect(text(draw(modelOf({}, { notReached: 1, product: { ...answerOf().product!, oneBrand: true } })))).toContain('it does not get this price')
  })

  it('who keeps some customers alone cannot choose every customer; who changes no customer sees no second choice', () => {
    expect(draw(modelOf({ whose: 'one' }, { may: { everyone: false, customer: true } }))).toMatch(/disabled=""/)
    expect(text(draw(modelOf({}, { may: { everyone: true, customer: false } })))).not.toContain('For one customer')
  })

  it('every drawing draws in both languages, with no word missing', () => {
    for (const { model } of designScreen.cases) for (const locale of ['en', 'it'] as const) expect(text(draw(model, locale))).not.toMatch(/\{\w+\}|(?:held|no|problem|everyone|one|done)\.\w+/)
  })
})

describe('on the product’s page', () => {
  it('its price for every customer stands beside the agreed ones, and only for who sees prices', async () => {
    const { designScreen: product } = await import('../../../products/styles/record/fixtures')
    const card = (model: (typeof product.cases)[number]['model']) => {
      const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['products', 'products-overview', 'records', 'ds-words', 'shell', 'lists']) }, createElement(product.view, { model })))
      return text(html.match(/<section id="pd-prices"[\s\S]*?<\/section>/)?.[0] ?? '')
    }
    const { model } = product.cases.find((item) => item.id === 'price-everyone')!
    expect(card(model)).toContain('€ 480 for every customer.')
    expect(card({ ...model, everyone: { ...model.everyone!, notAll: true } })).toContain('€ 480 for every customer without a price list of their own.')
    expect(card({ ...model, everyone: { ...model.everyone!, price: null } })).toContain('It has a price in some colours or on some days.')
    expect(card({ ...model, everyone: { ...model.everyone!, others: true } })).toContain('€ 480 for every customer. Some colours or some days have another price.')
    // A price of one customer stands there too, never "No price yet" beside it.
    const own = card({ ...model, agreed: { status: 'ready', value: null }, everyone: { ...model.everyone!, priced: false, price: null, own: [{ id: 'c1', name: 'Demo Racing', price: '24.5' }, { id: 'c2', name: 'Demo Moto', price: null }], ownMore: 2 } })
    for (const words of ['€ 24.50 for Demo Racing.', 'Demo Moto has a price of their own in some colours', '2 more customers have a price of their own.']) expect(own).toContain(words)
    expect(own).not.toMatch(/No (agreed )?price yet/)
    // The first price is the answer, once: nothing stands there twice.
    expect(own.match(/24\.50/g)).toHaveLength(1)
    const none = { ...model, agreed: { status: 'ready' as const, value: null } }
    expect(card({ ...none, everyone: { ...model.everyone!, priced: false, price: null, own: [] } })).toContain('No price yet.')
    // Who does not read the price lists hears of the agreed prices alone: nobody told them that there is no price.
    expect(card({ ...none, everyone: undefined })).toContain('No agreed price yet.')
    const blind = card({ ...model, grains: { ...model.grains, price: false } })
    expect(blind).toContain('Prices are not in your role.')
    expect(blind).not.toMatch(/€|for every customer/)
  })
})
