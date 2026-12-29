import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { leftKeys, render, textOf } from '../../../../../../lib/record-thread/parts/testing'
import type { DrawingPages } from '../api'
import { designScreen, PAGE, pagesModel } from './fixtures'
import { hintsOf, openingOf, pagesFor, savesHeldOf, toSaveOf, withoutPage, openForNone } from './model'
import { BeforeSave, DrawingPagesInside, pagesHeldOf, WithoutPage, type DrawingPagesViewModel } from './view/DrawingPagesView'

const modelOf = (id: string) => designScreen.cases.find((item) => item.id === id)!.model
const line = (id: string, extra: Partial<DrawingPages['lines'][number]> = {}): DrawingPages['lines'][number] => ({ salesOrderLineId: id, seq: 10, label: id, name: id, who: null, code: id, own: false, which: false, none: null, page: null, has: null, ...extra })
const drawnBy = (model: DrawingPagesViewModel, locale: 'en' | 'it' = 'en') => render(createElement(DrawingPagesInside, { model }), locale)

describe('which page is which product', () => {
  it('an order of one product and a drawing of one page: filled in, a person looks and saves with one press', () => {
    const model = modelOf('filled')
    expect(model.filled).toBe(true)
    expect(pagesHeldOf(model)).toBeNull()
    expect(toSaveOf(model.read!, model.choice)).toEqual({ pages: [{ salesOrderLineId: 'line-10', ...PAGE(1) }], keep: [], none: [], older: [] })
    expect(textOf(drawnBy(model))).toContain('Filled in where there is only one page.')
  })
  it('two products or more: nothing is chosen, also with as many pages as products, and "Save" counts', () => {
    const model = modelOf('pick')
    expect([model.filled, model.choice]).toEqual([false, {}])
    expect(pagesHeldOf(model)).toEqual({ key: 'pages.chosen', params: { chosen: 0, of: 3 } })
    expect(drawnBy(model)).not.toContain('checked=""')
    expect(pagesHeldOf(modelOf('partly'))).toEqual({ key: 'pages.chosen', params: { chosen: 2, of: 3 } })
    expect(textOf(render(createElement(BeforeSave, { model: modelOf('partly'), read: modelOf('partly').read! }), 'en'))).toContain('2 of 3 chosen')
    expect(pagesHeldOf(modelOf('all'))).toBeNull()
    // "No page here" is a press like the others, and is read once more above "Save".
    expect(withoutPage(modelOf('all').read!, modelOf('all').choice).map((one) => one.name)).toEqual(['Gloves'])
    expect(textOf(render(createElement(WithoutPage, { read: modelOf('all').read!, choice: modelOf('all').choice }), 'en'))).toContain('Line 30 · Gloves has no page: it starts without one on paper.')
  })
  it('what a page says itself stands under its picture and chooses nothing; a page of two products says the other one', () => {
    expect(textOf(drawnBy(modelOf('pick')))).toContain('Page 3 The page says “Jacket”')
    const text = textOf(drawnBy(modelOf('partly')))
    for (const words of ['Page 1 Also for: Line 20 · Jacket', 'Page 1 Also for: Line 10 · Race suit']) expect(text, words).toContain(words)
    const read = { ...modelOf('pick').read! }
    expect([...hintsOf(read, [{ ...PAGE(1), text: 'Gloves, front' }, { ...PAGE(2), text: 'logo positions' }, { ...PAGE(3), text: 'DEMO-JKT-01 back' }])]).toEqual([
      ['line-30', { page: PAGE(1), name: 'Gloves' }],
      ['line-20', { page: PAGE(3), name: 'DEMO-JKT-01' }],
    ])
  })
  it('a page of a drawing before stays until a person says another: "Keep this page" is sent as that', () => {
    const model = modelOf('before')
    expect(textOf(drawnBy(model)).match(/Keep this page/g)).toHaveLength(2)
    expect(pagesHeldOf(model)).toEqual({ key: 'pages.chosen', params: { chosen: 2, of: 3 } })
    expect(toSaveOf(model.read!, { ...model.choice, 'line-20': 'KEEP' })).toEqual({ pages: [], keep: ['line-10', 'line-20'], none: [], older: [] })
    // Or it goes away, because a person said so.
    expect(toSaveOf(model.read!, { ...model.choice, 'line-20': 'NONE' })).toEqual({ pages: [], keep: ['line-10'], none: ['line-20'], older: [] })
  })
  it('what was said before is not sent again, only what changed; a design put on by hand is named and never asked', () => {
    const model = modelOf('said')
    expect(model.filled).toBe(false)
    expect([pagesHeldOf(model), toSaveOf(model.read!, model.choice)]).toEqual([null, { pages: [], keep: [], none: [], older: [] }])
    expect(toSaveOf(model.read!, { ...model.choice, 'line-10': PAGE(2) }).pages).toEqual([{ salesOrderLineId: 'line-10', ...PAGE(2) }])
    const html = drawnBy(model)
    expect(textOf(html)).toContain('Line 20 · Jacket: it has a design of its own.')
    expect(html.match(/type="radio"/g)).toHaveLength(3)
  })
  it('two lines of one product are told apart by the number, and by whose they are, for who may read it', () => {
    const text = textOf(drawnBy(modelOf('riders')))
    for (const words of ['Line 10 · Race suit Rider One · DEMO-SUIT-01 RED', 'Line 20 · Race suit Rider Two · DEMO-SUIT-01 RED', 'Page 1 Also for: Line 10 · Race suit']) expect(text, words).toContain(words)
    expect(textOf(drawnBy(modelOf('riders'), 'it'))).toContain('Riga 20 · Race suit')
  })
  it('a design of its own from before the last change: it is said too; it stays, or a page is put over it, and it is never taken off here', () => {
    const model = modelOf('by-hand')
    expect(pagesHeldOf(model)).toEqual({ key: 'pages.chosen', params: { chosen: 0, of: 2 } })
    expect(textOf(drawnBy(model))).toContain('It has it now: its own file, from before the last change.')
    expect(textOf(drawnBy(model))).toContain('Keep this design')
    expect(drawnBy(model).match(/type="radio"/g)).toHaveLength(3 + 3)
    expect(toSaveOf(model.read!, { 'line-10': PAGE(2) })).toEqual({ pages: [{ salesOrderLineId: 'line-10', ...PAGE(2) }], keep: [], none: [], older: [] })
    expect(toSaveOf(model.read!, { 'line-10': 'KEEP', 'line-20': 'NONE' })).toEqual({ pages: [], keep: ['line-10'], none: ['line-20'], older: [] })
  })
  it('a new drawing: the page of it that was said stands, the rest is open', () => {
    const read = { seen: 'seen-1', files: [{ fileId: 'new', name: 'n.pdf', contentType: 'application/pdf', locked: false, yesAt: '2026-05-03T14:05:00.000Z', for: ['a', 'b', 'c', 'd', 'e'], olderFor: [], fillFor: [] }], lines: [line('a', { has: { fileId: 'x', contentType: 'application/pdf', before: true } }), line('b', { page: { fileId: 'new', page: 2 } })] }
    expect(openingOf(read, [{ fileId: 'new', pages: 3 }])).toEqual({ choice: { b: { fileId: 'new', page: 2 } }, filled: false })
  })
  it('a locked PDF is said when the window opens, in both languages; no page of it is offered', () => {
    expect(textOf(drawnBy(modelOf('locked')))).toContain('No page can be taken out of demo-suit-and-jacket-2.pdf')
    expect(textOf(drawnBy(modelOf('locked'), 'it'))).toContain('Chiedetene uno senza protezione.')
    expect(textOf(drawnBy(modelOf('locked')))).not.toContain('Page 1')
  })
  it('a PDF that asks for a password does not print from here either: nobody is sent there', () => {
    expect(textOf(drawnBy(modelOf('locked')))).toContain('Or print the whole drawing in the window before.')
    expect(textOf(drawnBy(modelOf('shut')))).toContain('It does not print from here either')
    expect(textOf(drawnBy(modelOf('shut')))).not.toContain('in the window before')
  })
  it('opened again: what a person kept is still kept, and "Save" does not ask for it once more', () => {
    const model = modelOf('kept')
    expect(model.choice).toEqual({ 'line-10': 'KEEP', 'line-30': PAGE(1) })
    expect([pagesHeldOf(model), toSaveOf(model.read!, model.choice)]).toEqual([null, { pages: [], keep: [], none: [], older: [] }])
    expect(textOf(drawnBy(model))).toContain('Keep this page')
    // One product and one page would be filled in: what a person kept wins.
    const alone = { ...model.read!, lines: model.read!.lines.slice(0, 1) }
    expect(openingOf(alone, [{ fileId: alone.files[0]!.fileId, pages: 1 }])).toEqual({ choice: { 'line-10': 'KEEP' }, filled: false })
    // It can still get the page of the new drawing.
    expect(toSaveOf(model.read!, { ...model.choice, 'line-10': PAGE(1) }).pages).toEqual([{ salesOrderLineId: 'line-10', ...PAGE(1) }])
  })
  it('a design of its own with several pages asks which one prints; each product shows only its own pages, and the one page that came for it is filled in', () => {
    const model = modelOf('which')
    const { read, pages, choice } = model
    expect(pagesFor(pages, 'line-10').map(({ number }) => number)).toEqual([1, 2])
    expect(pagesFor(pages, 'line-20').map(({ number }) => number)).toEqual([1])
    const [suit, jacket] = read!.files
    expect(choice).toEqual({ 'line-20': { fileId: jacket!.fileId, page: 1 } })
    expect(savesHeldOf(read!, choice)).toEqual({ key: 'pages.chosen', params: { chosen: 1, of: 2 } })
    // Also where the customer's one page may be filled in for it: the office put this design over it, so a person says it.
    const approved = { ...jacket!, fileId: 'approved', for: ['line-10'], fillFor: ['line-10'] }
    expect(openingOf({ ...read!, files: [suit!, approved], lines: read!.lines.slice(0, 1) }, [{ fileId: suit!.fileId, pages: 2 }, { fileId: 'approved', pages: 1 }])).toEqual({ choice: {}, filled: false })
    const second = { fileId: suit!.fileId, page: 2 }
    expect(toSaveOf(read!, { ...choice, 'line-10': second })).toEqual({ pages: [{ salesOrderLineId: 'line-10', ...second }, { salesOrderLineId: 'line-20', fileId: jacket!.fileId, page: 1 }], keep: [], none: [], older: [] })
    for (const [locale, words, none] of [['en', 'It has a design of its own. Press the page of it that prints.', 'No page here'], ['it', 'Ha un disegno suo. Premete la pagina che si stampa.', 'Nessuna pagina']] as const) {
      const html = textOf(drawnBy(model, locale))
      expect(html).toContain(words)
      // Never without one: only the jacket can be said to have none. The words above "Save" are not in the window's inside.
      expect(html.split(none).length - 1, locale).toBe(1)
    }
  })
  it('its own design of several pages is locked: said, and the other products can still be saved', () => {
    const model = modelOf('which')
    const read = { ...model.read!, files: model.read!.files.map((file, index) => ({ ...file, locked: index === 0 })) }
    expect(savesHeldOf(read, model.choice)).toBeNull()
    const locked = { ...model, read, pages: model.pages.filter((page) => page.fileId !== read.files[0]!.fileId) }
    expect(textOf(drawnBy(locked))).toContain('Line 10 · Race suit: nobody said which page of its own design prints, and none can be chosen here now.')
    expect(textOf(drawnBy(locked, 'it'))).toContain('Riga 10 · Race suit: nessuno ha detto quale pagina del suo disegno si stampa, e adesso qui non se ne può scegliere nessuna.')
  })
  it('something newer was approved: nothing older is filled in, each picture says its file and its yes, and "no page" stays said', () => {
    const model = modelOf('newer')
    expect([model.choice, model.filled]).toEqual([{ 'line-30': 'NONE' }, false])
    expect(savesHeldOf(model.read!, model.choice)).toEqual({ key: 'pages.chosen', params: { chosen: 1, of: 3 } })
    expect(pagesFor(model.pages, 'line-10').map(({ file, number }) => [file.name, number])).toEqual([['demo-new.pdf', 1], ['demo-suit.pdf', 2]])
    expect(textOf(drawnBy(model))).toMatch(/demo-new\.pdf Their yes: [^ ]+.* demo-suit\.pdf Older: their yes of /)
    expect(textOf(drawnBy(model, 'it'))).toMatch(/demo-new\.pdf Il loro sì: .* demo-suit\.pdf Più vecchio: il loro sì è del /)
    // "No page here" is a word: it is kept once, also where the product had none.
    expect(toSaveOf(model.read!, { ...model.choice, 'line-10': 'NONE', 'line-20': 'NONE' })).toEqual({ pages: [], keep: [], none: ['line-10', 'line-20'], older: [] })
  })
  it('several products nobody spoke for: one press says "No page here" for all of them, never over a choice, and the names stand above "Save"', () => {
    const model = modelOf('newer')
    expect(openForNone(model.read!, model.choice).map((line) => line.salesOrderLineId)).toEqual(['line-10', 'line-20'])
    expect(textOf(render(createElement(BeforeSave, { model, read: model.read! })))).toContain('No page here for the 2 products still open')
    // One product alone has its own press beside its pictures; one with a design of its own is never without a page.
    expect(openForNone(model.read!, { ...model.choice, 'line-10': PAGE(1) })).toEqual([])
    expect(openForNone(modelOf('which').read!, {})).toEqual([])
    const said = { ...model.choice, 'line-10': 'NONE' as const, 'line-20': 'NONE' as const }
    expect(textOf(render(createElement(BeforeSave, { model: { ...model, choice: said }, read: model.read! })))).toMatch(/3 products have no page: .*They start without one on paper/)
  })
  it('the page of an older drawing: "Save" waits for the tick that names the product, and the save says it', () => {
    const model = modelOf('older')
    expect(pagesHeldOf(model)).toEqual({ key: 'pages.olderHeld' })
    expect(pagesHeldOf({ ...model, olderSaid: true })).toBeNull()
    expect(toSaveOf(model.read!, model.choice)).toMatchObject({ pages: [{ salesOrderLineId: 'line-10', ...PAGE(1) }], older: ['line-10'] })
    for (const [locale, words] of [['en', 'A newer drawing has the customer’s yes. For Line 10 · Race suit the older page is right.'], ['it', 'Un disegno più nuovo ha il sì del cliente. Per Riga 10 · Race suit va bene la pagina più vecchia.']] as const) {
      const html = render(createElement(BeforeSave, { model, read: model.read! }), locale)
      expect(textOf(html)).toContain(words)
      expect(html).toContain('type="checkbox"')
    }
    // The newer one, or the older page that it has already: nothing to tick.
    const newer = { fileId: model.read!.files[0]!.fileId, page: 1 }
    expect(pagesHeldOf({ ...model, choice: { ...model.choice, 'line-10': newer } })).toBeNull()
    const has = { ...model.read!, lines: model.read!.lines.map((one) => (one.salesOrderLineId === 'line-10' ? { ...one, page: PAGE(1) } : one)) }
    expect(pagesHeldOf({ ...model, read: has })).toBeNull()
  })
  it('a product that no drawing here is for has nothing to press, and holds nobody up', () => {
    const { read, choice } = modelOf('which')
    const jacketOnly = { ...read!, files: read!.files.slice(1), lines: [line('line-10'), read!.lines[1]!] }
    expect(savesHeldOf(jacketOnly, choice)).toBeNull()
    expect(textOf(drawnBy({ ...modelOf('which'), read: jacketOnly }))).toContain('there is no page to choose for it here.')
  })
  it('no drawing, or not for this person: said in words; no key is left as a word, in both languages', () => {
    expect(textOf(drawnBy(modelOf('none')))).toContain('There is no page to choose in this order.')
    expect(textOf(drawnBy(modelOf('failed'), 'it'))).toContain('Lo può dire solo chi stampa questo ordine')
    for (const item of designScreen.cases) for (const locale of ['en', 'it'] as const) expect(leftKeys(drawnBy(item.model, locale), ['pages', 'print-start', 'problem']), `${item.id} ${locale}`).toEqual([])
    expect(pagesModel([], 1).read!.lines).toEqual([])
  })
})
