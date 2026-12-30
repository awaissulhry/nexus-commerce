import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import type { LineHold } from '../../../../lib/order-draft/model'
import type { MissingProduct } from '../../../../lib/order-draft/schema'
import { missingDoorOf, saidMissing } from './missing'
import { MissingProducts } from './view/MissingProducts'

const HOOD = { id: 's1', code: 'TEAM-HOOD', name: 'Team hoodie' }
const VEST = { id: 's2', code: 'DEMO-VEST', name: 'Demo vest' }
const one = (what: MissingProduct['what'], over: Partial<MissingProduct> = {}): MissingProduct => ({ style: HOOD, lineIds: ['l1'], what, may: true, who: null, ...over })
const draw = (missing: MissingProduct[], locale: 'en' | 'it' = 'en', onPrice?: (id: string) => void): string =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['order-record-flow', 'ds-words']) }, createElement(MissingProducts, { missing, customer: 'Demo Racing', prefix: '/w/DEMO', onPrice })))
const text = (html: string): string => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('a product on a draft that its customer does not find yet', () => {
  it('says what is missing, a line each, with the press that puts it right', () => {
    const html = draw([one('NOT_IN_USE'), one('NO_PRICE'), one('NO_SIZES', { style: VEST, lineIds: ['l2'] })], 'en', () => undefined)
    for (const words of ['2 products of this order are not ready for Demo Racing yet.', 'Team hoodie is not in use yet. Put it in use…', 'Team hoodie has no price for Demo Racing. Type the price…', 'No colour of Demo vest has a size in use. Add the sizes…']) expect(text(html)).toContain(words)
    expect(html).toContain('href="/w/DEMO/products/styles/s1"')
    expect(html).toContain('href="/w/DEMO/products/styles/s2?tab=sizes"')
    expect(text(draw([one('NO_PRICE')], 'it', () => undefined))).toContain('Team hoodie non ha un prezzo per Demo Racing. Scrivi il prezzo…')
  })

  it('who may not reads who can, and sees no button; nothing missing, nothing said', () => {
    const html = draw([one('NO_PRICE', { may: false, who: 'Alex Demo' }), one('NOT_IN_USE', { may: false })])
    expect(text(html)).toContain('Team hoodie has no price for Demo Racing. Alex Demo types the price.')
    expect(text(html)).toContain('Nobody has the right for it')
    expect(html).not.toMatch(/<button|<a /)
    expect(draw([])).toBe('')
  })

  it('the red cell says the same, and that the order goes on; a line the server says nothing of keeps its words', () => {
    const holds: LineHold[] = [{ lineId: 'l1', field: 'model', words: 'old words' }, { lineId: 'l9', field: 'model', words: 'old words' }]
    const said = saidMissing(holds, [one('NOT_IN_USE'), one('NO_PRICE')], (entry) => entry.what, 'You can go on.')
    expect(said.map((hold) => hold.words)).toEqual(['NOT_IN_USE NO_PRICE You can go on.', 'old words'])
  })

  it('the price is typed over the page, the rest on the page of the product', () => {
    expect(missingDoorOf(one('NO_PRICE'), '/w/DEMO')).toBeNull()
    expect(missingDoorOf(one('NOT_IN_USE'), '/w/DEMO')).toBe('/w/DEMO/products/styles/s1')
  })

  it('has the same words in both languages', () => {
    const keys = (locale: 'en' | 'it') => Object.keys(CATALOGUE[locale]['order-record-flow'] ?? {}).filter((key) => key.startsWith('missing.')).sort()
    expect(keys('it')).toEqual(keys('en'))
    expect(keys('en')).toHaveLength(13)
  })
})
