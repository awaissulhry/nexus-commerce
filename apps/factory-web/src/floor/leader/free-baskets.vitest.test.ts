import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FLOOR_LOCALES } from '../../lib/i18n/locales'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { BASKET_NS } from '../basket/parts'
import { FreeBasketsLines } from './view/FreeBasketsLines'

/** The leader's phone names whoever left with baskets on their name; it says nothing when there are none. */
const draw = (people: Parameters<typeof FreeBasketsLines>[0]['people'], locale: (typeof FLOOR_LOCALES)[number] = 'en') =>
  renderToString(createElement(I18nProvider, { locale: locale as never, messages: messagesFor(locale as never, [BASKET_NS]) }, createElement(FreeBasketsLines, { people })))

describe('baskets of people who left', () => {
  it('one line a person, with how many', () => {
    const html = draw([{ workerId: 'a', name: 'Omar Operator', baskets: 3 }, { workerId: 'b', name: 'Wes Worker', baskets: 1 }])
    expect(html).toContain('3 baskets of Omar Operator are free now')
    expect(html).toContain('1 basket of Wes Worker is free now')
    expect(html.match(/<li/g)).toHaveLength(2)
  })
  it('nothing where nobody left with a basket', () => {
    expect(draw([])).toBe('')
  })
  it('in every language of the floor, never a bare key', () => {
    for (const locale of FLOOR_LOCALES) expect(draw([{ workerId: 'a', name: 'Omar', baskets: 2 }], locale)).not.toContain('leader.free')
  })
})
