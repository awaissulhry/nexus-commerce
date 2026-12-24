import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { leftKeys, render, textOf } from '../../../../../../lib/record-thread/parts/testing'
import { designScreen, PAGE, pagesModel } from './fixtures'
import { openingOf, toSaveOf, withoutPage } from './model'
import { DrawingPagesInside, pagesHeldOf, WithoutPage } from './view/DrawingPagesView'

const modelOf = (id: string) => designScreen.cases.find((item) => item.id === id)!.model
const line = (id: string, extra = {}) => ({ salesOrderLineId: id, seq: 10, label: id, name: id, own: false, page: null, ...extra })

describe('which page is which product', () => {
  it('as many pages as products: filled in, a person looks and saves both with one press', () => {
    const model = modelOf('filled')
    expect(model.filled).toBe(true)
    expect(pagesHeldOf(model)).toBeNull()
    expect(toSaveOf(model.read!, model.choice)).toEqual([{ salesOrderLineId: 'line-10', ...PAGE(1) }, { salesOrderLineId: 'line-20', ...PAGE(2) }])
    const text = textOf(render(createElement(DrawingPagesInside, { model }), 'en'))
    for (const words of ['Filled in:', 'Race suit', 'Jacket', 'Page 1', 'Page 2']) expect(text, words).toContain(words)
    expect(withoutPage(model.read!, model.choice)).toEqual([])
  })
  it('other numbers: nothing is guessed, and "Save" says why it waits', () => {
    const model = modelOf('pick')
    expect(model.choice).toEqual({})
    expect(pagesHeldOf(model)).toEqual({ key: 'pages.nothing' })
    expect(withoutPage(model.read!, model.choice).map((one) => one.name)).toEqual(['Race suit', 'Jacket'])
    expect(textOf(render(createElement(WithoutPage, { read: model.read!, choice: model.choice }), 'en'))).toContain('2 products have no page: Race suit, Jacket.')
    expect(textOf(render(createElement(WithoutPage, { read: modelOf('partly').read!, choice: modelOf('partly').choice }), 'en'))).toContain('Gloves has no page: it starts without one on paper.')
  })
  it('one sheet for two products is chosen by nobody but a person: it can be the new drawing of one of them alone', () => {
    const model = modelOf('one-sheet')
    expect([model.filled, model.choice, pagesHeldOf(model)]).toEqual([false, {}, { key: 'pages.nothing' }])
    // Both, when a person says both.
    expect(toSaveOf(model.read!, { 'line-10': PAGE(1), 'line-20': PAGE(1) })).toHaveLength(2)
    expect(textOf(render(createElement(DrawingPagesInside, { model }), 'en'))).not.toContain('Filled in')
  })
  it('what was said before is not sent again, only what changed; a design put on by hand is named and never asked', () => {
    const model = modelOf('said')
    expect(model.filled).toBe(false)
    expect(toSaveOf(model.read!, model.choice)).toEqual([])
    expect(toSaveOf(model.read!, { ...model.choice, 'line-10': PAGE(2) })).toEqual([{ salesOrderLineId: 'line-10', ...PAGE(2) }])
    const html = render(createElement(DrawingPagesInside, { model }), 'en')
    expect(textOf(html)).toContain('Jacket: it has a design of its own.')
    // A product that has a page keeps one: it is changed for another, never for none.
    expect(textOf(html)).not.toContain('No page here')
    expect(html.match(/type="radio"/g)).toHaveLength(2)
  })
  it('a page that went away with a new drawing is open again', () => {
    const read = { files: [{ fileId: 'new', name: 'n.pdf', contentType: 'application/pdf' }], lines: [line('a', { page: null }), line('b', { page: { fileId: 'new', page: 2 } })] }
    expect(openingOf(read, [{ fileId: 'new', pages: 3 }])).toEqual({ choice: { b: { fileId: 'new', page: 2 } }, filled: false })
  })
  it('no drawing, or not for this person: said in words; no key is left as a word, in both languages', () => {
    expect(textOf(render(createElement(DrawingPagesInside, { model: modelOf('none') }), 'en'))).toContain('This order has no approved drawing.')
    expect(textOf(render(createElement(DrawingPagesInside, { model: modelOf('failed') }), 'it'))).toContain('Lo può dire solo chi stampa questo ordine')
    for (const item of designScreen.cases) for (const locale of ['en', 'it'] as const) expect(leftKeys(render(createElement(DrawingPagesInside, { model: item.model }), locale), ['pages', 'print-start', 'problem']), `${item.id} ${locale}`).toEqual([])
    expect(pagesModel([], 1).read!.lines).toEqual([])
  })
})
