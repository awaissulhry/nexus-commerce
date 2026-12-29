import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { LEFT_OUT } from '@nexus/factory-domain/inventory/stock-now/for-work'
import type { GaveAll } from './api'
import type { GiveAllModel } from './use-give-all'
import { GiveAllAnswer, GiveAllButton } from './view/GiveAll'

/** "Give all to this work" on the work's page: the press, what left the stock, and what a person gives by hand. Made-up data. */

const model = (over: Partial<GiveAllModel> = {}): GiveAllModel => ({ can: true, busy: null, answer: null, undone: false, problem: null, ...over })
const LEATHER = { itemId: 'i-1', itemColourId: 'c-1', name: 'Cowhide 1.2 mm', colour: 'Black', uom: 'FT2' }
const GAVE: GaveAll = {
  actId: 'act-1',
  nothing: false,
  given: [{ ...LEATHER, quantity: '63.5000', hides: 2, hideCodes: ['HIDE-0001', 'HIDE-0002'], lots: ['LOT-1'], places: ['STORE'] }, { itemId: 'i-2', itemColourId: null, name: 'Mesh lining', colour: null, uom: 'M', quantity: '5.0000', hides: 0, hideCodes: [], lots: [], places: [] }],
  leftOut: [],
}
const html = (locale: 'en' | 'it', element: ReactElement) => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['stock-now']) } as never, element)).replace(/<!-- -->/g, '')
const words = (text: string) => text.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')
const answer = (locale: 'en' | 'it', over: Partial<GiveAllModel>) => html(locale, createElement(GiveAllAnswer, { model: model(over), siteId: 's-1', prefix: '/w/A' }))

describe('give all to this work', () => {
  it('the press stands there while the work needs something and the person may give', () => {
    const press = (over: Partial<GiveAllModel>, needs: boolean) => html('it', createElement(GiveAllButton, { model: model(over), needs }))
    expect(words(press({}, true))).toContain('Dai tutto a questo lavoro')
    expect(press({}, false)).toBe('')
    expect(press({ can: false }, true)).toBe('')
  })
  it('says what left the stock, in hides and in the unit, with one Undo', () => {
    const said = words(answer('it', { answer: GAVE }))
    expect(said).toContain('Uscito dal magazzino per questo lavoro')
    expect(said).toMatch(/Cowhide 1\.2 mm, Black: 2 pelli, 63,5\sft²/)
    expect(said).toMatch(/Mesh lining: 5\sm/)
    expect(said).toContain('Annulla')
    expect(answer('it', {})).toBe('')
  })
  it('names each material that is given by hand, says why, and opens it in the stock', () => {
    for (const why of [...LEFT_OUT, 'BY_HAND'] as const)
      for (const locale of ['it', 'en'] as const) {
        const text = answer(locale, { answer: { ...GAVE, actId: null, given: [], leftOut: [{ ...LEATHER, why, needs: '60.2779', here: '8.0000' }] } })
        expect(words(text)).toContain('Cowhide 1.2 mm, Black:')
        expect(words(text), `${locale} ${why}`).not.toContain('giveAll.')
        expect(text).toContain('/w/A/warehouse/stock?item=i-1&amp;colour=c-1&amp;at=s-1')
        expect(words(text)).not.toContain('Annulla')
      }
  })
  it('after the Undo, and when the work has all it needs, one line says it', () => {
    expect(words(answer('it', { undone: true }))).toContain('Annullato')
    expect(words(answer('it', { answer: { actId: null, given: [], leftOut: [], nothing: true } }))).toContain('ha già tutto')
  })
})
