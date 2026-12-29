import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { materialSolverOf } from '@nexus/factory-domain/production/print-start/material'
import type { Locale } from '../../../../../lib/i18n/locales'
import { leftKeys, render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { missingRowsOf, solverHrefOf } from '../before-print/model'
import { BeforePrintView } from '../before-print/BeforePrintPart'
import { answersAfter, ASK_KEYS, startAsksOf, startBodyOf, startHeldOf } from './asks'
import { designScreen } from './fixtures'
import { PrintStartReady, type PrintStartViewModel } from './view/PrintStartView'

/** What the print window says before the press, as drawn, on made-up orders. */
const modelOf = (id: string): PrintStartViewModel => designScreen.cases.find((item) => item.id === id)!.model
const body = (id: string, locale: Locale = 'en', over: Partial<PrintStartViewModel> = {}): string => {
  const model = { ...modelOf(id), ...over }
  return render(createElement(PrintStartReady, { preview: model.preview!, model }), locale)
}

describe('where a point is solved', () => {
  const product = { id: 'st-1' }
  it('putting a product into use and its label: the first tab of its page, where each is one press', () => {
    for (const code of ['REVISION', 'REVISION_DRAFT', 'PRODUCT_RELEASE', 'NO_LABEL']) expect(solverHrefOf({ code, product }), code).toBe('/products/styles/st-1?tab=overview')
  })
  it('its certificate, a label that is named but not in use, and its list of materials: their own tabs', () => {
    expect(solverHrefOf({ code: 'LABEL_TEMPLATE', product })).toBe('/products/styles/st-1?tab=compliance')
    expect(solverHrefOf({ code: 'CERTIFICATE', product })).toBe('/products/styles/st-1?tab=compliance')
    expect(solverHrefOf({ code: 'BOM', product })).toBe('/products/styles/st-1?tab=bom')
  })
  it('what a new version changes of its certificate: the certificate’s own page, for who may open it; else the papers', () => {
    expect(solverHrefOf({ code: 'CERTIFICATE_CHECK', params: { certificateId: 'c-1' } })).toBe('/compliance/certificates/c-1?tab=renewals')
    expect(solverHrefOf({ code: 'CERTIFICATE_CHECK' })).toBe('/compliance')
  })
})

describe('a label too narrow for the number of the garments', () => {
  it('stops the print in the words of the server, in both languages', () => {
    const said = { en: 'The label LBL-DEMO v1 is too narrow (made up).', it: 'L’etichetta LBL-DEMO v1 è troppo stretta (inventata).' }
    for (const locale of ['en', 'it'] as const) {
      const model = modelOf('not-said')
      const problems = [{ code: 'LABEL_ROOM', class: 'STRUCTURE' as const, workOrderNumber: null, words: said.en, said }]
      expect(textOf(body('not-said', locale, { preview: { ...model.preview!, refused: true, problems } as PrintStartViewModel['preview'] })), locale).toContain(said[locale])
    }
  })
})

describe('a product nobody spoke about yet', () => {
  it('says it in both languages, with the two answers in its line; without them, who answers and where', () => {
    for (const [locale, words] of [['en', 'Nobody said yet if T-shirt Demo protects the rider.'], ['it', 'Nessuno ha ancora detto se T-shirt Demo protegge chi lo indossa.']] as const) expect(textOf(body('not-said', locale))).toContain(words)
    const model = modelOf('not-said')
    const asked = render(createElement(PrintStartReady, { preview: model.preview!, model, actions: { onClose: () => undefined, protectionAct: (styleId: string) => `answers:${styleId}` } }), 'en')
    expect(asked).toContain('answers:st-1')
    expect(solverHrefOf({ code: 'PROTECTION_NOT_SAID', product: { id: 'st-1' } })).toBe('/products/styles/st-1?tab=overview')
  })
})

describe('the print window names what is missing', () => {
  it('the material by name: how much, what lies here, when it comes, for which lines; one tick; nobody counted is not "0 left"', () => {
    const text = textOf(body('warn'))
    expect(text).toContain('Seed cowhide · Black (lines 1, 2): needs 9 m², 5.5 m² is here, 3.5 m² is missing. It comes on')
    expect(text).toContain('Seed zip (line 1): needs 12 pcs. Nobody counted it here yet. Not all of it is ordered.')
    expect(text).toContain('Start anyway')
    expect(body('warn')).not.toContain('<textarea')
    expect(textOf(body('warn', 'it'))).toContain('Inizia lo stesso')
  })
  it('goods that are here and wait for their check: said once, with the way to that lot, and nothing is to order', () => {
    const html = body('waits')
    expect(textOf(html)).toContain('Seed cowhide · Black (lines 1, 2): needs 9 m²: 0 m² is ready, 9 m² is here and waits for Quality’s check. Open the check')
    expect(textOf(html)).not.toMatch(/0 m² is here|is missing\.|It comes on|Not all of it is ordered|Warehouse/)
    expect(html).toContain('/w/DEMO/compliance/tests/lot-1')
    expect(textOf(body('waits', 'it'))).toContain('0 m² pronti, 9 m² già qui, in attesa del controllo della Qualità. Apri il controllo')
    // Who may not open lots reads the same, without a way that would refuse them.
    const none = body('waits', 'en', { doors: undefined })
    expect(textOf(none)).toContain('9 m² is here and waits for Quality’s check.')
    expect(none).not.toMatch(/Open the check|compliance\/tests/)
    // A part of it waits: the rest is missing, and says when it comes.
    const [row] = modelOf('waits').materials!.missing
    const part = textOf(body('waits', 'en', { materials: { ...modelOf('waits').materials!, missing: [{ ...row!, waits: '4.0000', comesOn: '2026-12-28' }] } }))
    expect(part).toContain('4 m² is here and waits for Quality’s check. Open the check 5 m² is missing. It comes on')
  })
  it('the names not read (yet): the material is asked all the same', () => {
    const text = textOf(body('warn', 'en', { materials: null }))
    expect(text).toContain('Material is missing')
    expect(text).toContain('Start anyway')
  })
  it('in red: which pieces do not start, and what stops the print, with the product, who solves it and the very page', () => {
    const html = body('left-out')
    const text = textOf(html)
    expect(text).toContain('These pieces do NOT start now')
    expect(text).toContain('Line 1 · Race suit: 2 pieces have no size yet.')
    expect(text).toContain('DEMO-SUIT-01: No valid certificate covers it.')
    expect(html).toContain('href="/w/DEMO/products/styles/st-1?tab=compliance"')
    // A print that is stopped asks no yes: it would change nothing.
    expect(text).not.toContain('Go on')
  })
  it('a product without steps is a product that is not finished, one tick; "A work place is missing" is asked only when one is', () => {
    const preview = modelOf('ready').preview!
    const place = { code: 'NO_WORK_CENTRE', class: 'WARN' as const, workOrderNumber: null, words: 'Made-up' }
    const steps = { ...place, code: 'NO_STEPS' }
    const asks = (problems: readonly object[], overrideCodes: readonly string[]) => startAsksOf({ ...preview, problems: problems as typeof preview.problems, overrideCodes }).map((ask) => [ask.key, ask.codes])
    expect(asks([steps], ['NO_WORK_CENTRE', 'NO_STEPS'])).toEqual([['PRODUCT', ['NO_WORK_CENTRE', 'NO_STEPS']]])
    expect(asks([{ ...place, params: { noSteps: 1 } }], ['NO_WORK_CENTRE'])).toEqual([['PRODUCT', ['NO_WORK_CENTRE']]])
    expect(asks([place, steps], ['NO_WORK_CENTRE', 'NO_STEPS'])).toEqual([['PRODUCT', ['NO_STEPS']], ['FLOOR', ['NO_WORK_CENTRE']]])
  })
  it('what no order counts is named, so that nobody reads it as "there is enough"', () => {
    const named = { orderId: 'so-1', planned: true, missing: [], notCounted: [{ id: 'a', name: 'Sewing thread' }, { id: 'b', name: 'Reflective tape' }], leathers: [] }
    expect(textOf(body('ready', 'en', { materials: named }))).toContain('Not counted for orders: Sewing thread, Reflective tape.')
    expect(textOf(body('ready', 'en', { materials: { ...named, notCounted: [] } }))).not.toContain('Not counted for orders')
  })
  it('the approved drawing of the whole order prints on no page: said in the window, one press prints it, or a tick starts without; once printed nothing asks', () => {
    const preview = modelOf('ready').preview!
    const problem = { code: 'DRAWING_NOT_PRINTED', class: 'WARN' as const, workOrderNumber: null, words: 'The approved drawing is of the whole order: it does not print by itself.' }
    const drawing = { files: [{ fileId: 'f-1', name: 'seed-drawing-2.pdf', contentType: 'application/pdf' }], printedAt: null }
    const asked = { ...preview, drawing, problems: [...preview.problems, problem], overrideCodes: ['DRAWING_NOT_PRINTED'] }
    const drawn = (over: Partial<PrintStartViewModel>, locale: Locale = 'en') => render(createElement(PrintStartReady, { preview: over.preview!, model: { ...modelOf('ready'), ...over }, actions: { onClose: () => undefined, onDrawing: () => undefined } }), locale)
    expect(startAsksOf(asked).map((ask) => ask.key)).toEqual(['DRAWING'])
    expect(startHeldOf({ may: true, preview: asked, answers: { ticks: {}, words: '' }, busy: false })).toMatchObject({ key: 'held.tick' })
    expect(startHeldOf({ may: true, preview: asked, answers: { ticks: { DRAWING: true }, words: '' }, busy: false })).toBeNull()
    expect(startBodyOf(asked, { ticks: { DRAWING: true }, words: '' }).override).toMatchObject({ codes: ['DRAWING_NOT_PRINTED'], ticked: ['DRAWING_NOT_PRINTED'] })
    const text = textOf(drawn({ preview: asked }))
    for (const words of ['The approved drawing does not print by itself', 'seed-drawing-2.pdf', 'Choose the pages…', 'Print the drawing', 'Start anyway']) expect(text, words).toContain(words)
    expect(textOf(drawn({ preview: asked }, 'it'))).toContain('Stampa il disegno')
    // Who may not open the order's files gets no button that fails; the tick stays.
    const shut = textOf(drawn({ preview: { ...asked, drawing: { ...drawing, files: [{ ...drawing.files[0]!, name: null }] } } }))
    expect(shut).not.toContain('Print the drawing')
    expect(shut).not.toContain('Choose the pages')
    expect(shut).toContain('Start anyway')
    const after = textOf(drawn({ preview: { ...preview, drawing: { ...drawing, printedAt: '2027-03-01T08:00:00.000Z' } } }))
    expect(after).toContain('The approved drawing was printed')
    expect(after).toContain('Print it again')
    expect(after).not.toContain('Start anyway')
  })
  it('a drawing that came with the order and prints on no paper is named, with where to put it', () => {
    const { preview, ...rest } = modelOf('ready')
    const drawn = (files: readonly { name: string; line: number | null }[], more = 0, locale: Locale = 'en') => textOf(render(createElement(PrintStartReady, { preview: { ...preview!, cameWith: { files: [...files], more } }, model: { ...rest, preview } }), locale))
    expect(drawn([{ name: 'seed-logo.png', line: 10 }, { name: 'seed-idea.pdf', line: null }])).toContain('Came with the order and does not print: seed-logo.png for line 10, seed-idea.pdf.')
    expect(drawn([{ name: 'seed-logo.png', line: 10 }], 3, 'it')).toContain('Arrivato con l’ordine, e non si stampa: seed-logo.png per la riga 10, e altri 3.')
    expect(drawn([])).not.toContain('Came with the order')
  })
  it('the page of each product stands open beside its name; an older page or none is asked by name, with the door to choose', () => {
    const drawn = (id: string, locale: Locale = 'en', over: Partial<PrintStartViewModel> = {}, preview = modelOf(id).preview!) => render(createElement(PrintStartReady, { preview, model: { ...modelOf(id), ...over }, actions: { onClose: () => undefined, onPages: () => undefined } }), locale)
    // All chosen: seen once, before anything that is closed, and nothing is asked.
    const seen = drawn('pages')
    expect(startAsksOf(modelOf('pages').preview!)).toEqual([])
    expect(seen.indexOf('fw-print-each')).toBeGreaterThan(-1)
    expect(seen.indexOf('fw-print-each')).toBeLessThan(seen.indexOf('<details'))
    for (const words of ['The page of each product', 'Line 1 · Race suit', 'Line 2 · Gloves', 'From the approved drawing', 'Choose the pages…']) expect(textOf(seen), words).toContain(words)
    expect(textOf(seen)).not.toContain('Start anyway')
    // One question for both, each product by its name, and one door; the tick goes on without.
    const asked = modelOf('pages-asked').preview!
    expect(startAsksOf(asked)).toMatchObject([{ key: 'PAGE', codes: ['PAGE_BEFORE', 'NO_PAGE'] }])
    expect(startHeldOf({ may: true, preview: asked, answers: { ticks: {}, words: '' }, busy: false })).toMatchObject({ key: 'held.tick' })
    expect(startBodyOf(asked, { ticks: { PAGE: true }, words: '' }).override).toMatchObject({ ticked: ['PAGE_BEFORE', 'NO_PAGE'] })
    for (const words of ['A page is missing, or older than the last change', 'line 1 · Race suit', 'line 2 · Gloves', 'From before the last change', 'No page', 'Start anyway']) expect(textOf(drawn('pages-asked')), words).toContain(words)
    expect(textOf(drawn('pages-asked', 'it'))).toContain('Nessuna pagina del disegno approvato si stampa per riga 2 · Gloves.')
    expect([textOf(drawn('pages')), textOf(drawn('pages-asked'))].map((text) => text.match(/Choose the pages…/g)?.length)).toEqual([1, 1])
    // The press says what was read; when other products are named since, the tick from before answers nothing.
    expect(startBodyOf({ ...asked, drawingSeen: 'a' }, { ticks: { PAGE: true }, words: '' })).toMatchObject({ drawingSeen: 'a' })
    const ticked = { ticks: { PAGE: true, MATERIAL: true }, words: 'x' }
    expect(answersAfter(ticked, { drawingSeen: 'a' }, { drawingSeen: 'b' })).toEqual({ ticks: { MATERIAL: true }, words: 'x' })
    expect([answersAfter(ticked, { drawingSeen: 'a' }, { drawingSeen: 'a' }), answersAfter(ticked, null, { drawingSeen: 'a' })]).toEqual([ticked, ticked])
    // "The work gets the new picture" is not said over a product that prints a page from before.
    const before = modelOf('pages-asked').preview!
    const note = (at: 'NOW' | 'BEFORE') => textOf(drawn('pages-asked', 'en', { preview: undefined as never }, { ...before, designBefore: true, pages: before.pages.map((page) => ({ ...page, at })) }))
    expect([note('NOW').includes('The work gets the new picture'), note('BEFORE').includes('The work gets the new picture')]).toEqual([true, false])
    // Who does not place the codes sees the pictures, and no door that answers no.
    expect(textOf(drawn('pages', 'en', { mayPlace: false }))).not.toContain('Choose the pages')
    expect(drawn('ready')).not.toContain('fw-print-each')
  })
  it('ordered in a leather its list does not follow: said before the print, with what is cut and the way to repair it', () => {
    const materials = { orderId: 'so-1', planned: true, missing: [], notCounted: [], leathers: [{ styleId: 'st-1', name: 'Cowhide', nameI18n: { it: 'Pelle bovina' }, cut: ['Kangaroo 1.0 mm'], lines: [1, 3] }] }
    const html = body('ready', 'en', { materials })
    expect(textOf(html)).toContain('Ordered in Cowhide, cut in Kangaroo 1.0 mm')
    expect(textOf(html)).toContain('On lines 1, 3: the product’s list of materials does not follow the choice.')
    expect(html).toContain('href="/w/DEMO/products/styles/st-1?tab=made"')
    expect(textOf(body('ready', 'it', { materials }))).toContain('Ordinato in Pelle bovina, si taglia Kangaroo 1.0 mm')
    expect(textOf(body('ready', 'en', { materials: { ...materials, leathers: [{ ...materials.leathers[0]!, cut: [] }] } }))).toContain('Ordered in Cowhide, and its list of materials does not have it')
  })
  it('the products have no list of materials: said, never "nothing is missing"', () => {
    expect(textOf(body('ready', 'en', { materials: { orderId: 'so-1', planned: false, missing: [], notCounted: [], leathers: [] } }))).toContain('No list of materials')
    expect(textOf(body('ready'))).not.toContain('No list of materials')
  })
  it('the pages and the card wait folded; no key is left as a word, in both languages', () => {
    expect(body('ready')).toMatch(/<details class="fw-pwin-look"><summary>Look at the pages and the card<\/summary>/)
    for (const locale of ['en', 'it'] as const) for (const item of designScreen.cases) if (item.model.preview) expect(leftKeys(body(item.id, locale), ['start', 'held', 'uom', 'bp']), `${locale} ${item.id}`).toEqual([])
  })
})

describe('the card "Before it can print" says the same', () => {
  it('the materials by name, the product of a missing certificate, and its page', () => {
    const { preview, materials } = modelOf('left-out')
    const problems = [...preview!.problems, ...modelOf('warn').preview!.problems]
    const html = render(createElement(BeforePrintView, { rows: missingRowsOf({ state: 'READY', problems }, []), prefix: '/w/DEMO', materials: materials ?? modelOf('warn').materials ?? null }))
    expect(textOf(html)).toContain('Seed cowhide · Black (lines 1, 2)')
    expect(textOf(html)).toContain('DEMO-SUIT-01: No valid certificate covers it.')
    expect(html).toContain('/w/DEMO/products/styles/st-1?tab=compliance')
  })
})

describe('goods that wait for their check, on the order’s own page', () => {
  it('Quality solves it, and the way goes to that lot; several lots: the list of those that wait', () => {
    const materials = modelOf('waits').materials!
    const card = (missing: typeof materials.missing, doors = { lots: true, inspections: true }) =>
      render(createElement(BeforePrintView, { rows: missingRowsOf({ state: 'READY', problems: modelOf('waits').preview!.problems }, [], { short: missing.length, materialSolver: materialSolverOf(missing) }), prefix: '/w/DEMO', materials: { ...materials, missing }, doors }))
    expect(textOf(card(materials.missing))).toContain('Who solves it: Quality')
    expect(card(materials.missing)).toContain('href="/w/DEMO/compliance/tests/lot-1">Quality')
    const [row] = materials.missing
    expect(card([{ ...row!, waitsIn: ['lot-1', 'lot-2'] }])).toContain('/w/DEMO/compliance/tests?view=quarantine')
    expect(card([{ ...row!, waitsIn: [] }])).toContain('/w/DEMO/quality/inspections')
    const shut = card(materials.missing, { lots: false, inspections: false })
    expect(textOf(shut)).toContain('Who solves it: Quality')
    expect(shut).not.toContain('/compliance/tests')
    expect(textOf(card([{ ...row!, waits: '4.0000' }]))).toContain('Who solves it: Warehouse')
  })
})

describe('the customer asked for something else and nobody answered', () => {
  const ask = { code: 'CUSTOMER_ASKS', class: 'WARN' as const, workOrderNumber: null, words: 'x', said: { en: 'The customer asks to change 2 sizes. Answer it first.', it: 'Il cliente chiede di cambiare 2 taglie. Prima rispondi.' }, params: { orderId: 'so-1', requestId: 'r-1' } }
  const ready = modelOf('warn').preview!
  const preview = { ...ready, problems: [...ready.problems, ask], overrideCodes: [...(ready.overrideCodes ?? []), 'CUSTOMER_ASKS'] }

  it('stands first in the window, with a button to the answer; going on all the same needs words, no tick', () => {
    const html = body('warn', 'en', { preview })
    const text = textOf(html)
    expect(text.indexOf('The customer asks to change 2 sizes. Answer it first.')).toBeGreaterThan(0)
    expect(text.indexOf('The customer asks to change 2 sizes.')).toBeLessThan(text.indexOf('Seed cowhide'))
    expect(html).toContain('href="/w/DEMO/sales/orders/so-1?tab=changes&amp;open=r-1"')
    expect(text).toContain('Answer it')
    expect(html).toContain('<textarea')
    expect(textOf(body('warn', 'it', { preview }))).toContain('Il cliente chiede di cambiare 2 taglie. Prima rispondi.')
    expect(startAsksOf(preview)[0]).toMatchObject({ key: 'CUSTOMER', codes: ['CUSTOMER_ASKS'] })
    const ticks = Object.fromEntries(ASK_KEYS.map((key) => [key, true]))
    expect(startHeldOf({ may: true, preview, answers: { ticks, words: '' }, busy: false })).toEqual({ key: 'held.reason', params: { min: 3 } })
    expect(startHeldOf({ may: true, preview, answers: { ticks, words: 'Said on the phone: the sizes stay' }, busy: false })).toBeNull()
    expect(startBodyOf(preview, { ticks, words: 'Said on the phone' }).override).toMatchObject({ reason: 'Said on the phone', codes: expect.arrayContaining(['CUSTOMER_ASKS']) })
    expect(startBodyOf(preview, { ticks, words: 'Said on the phone' }).override!.ticked ?? []).not.toContain('CUSTOMER_ASKS')
  })

  it('the order’s page says it first too: the print waits for it', () => {
    const rows = missingRowsOf({ state: 'READY', problems: [...ready.problems, { ...ask, code: 'CERTIFICATE', class: 'LAW', said: undefined }, ask] }, [])
    expect(rows[0]).toMatchObject({ code: 'CUSTOMER_ASKS', solver: 'OFFICE', stops: true })
    const html = render(createElement(BeforePrintView, { rows, prefix: '/w/DEMO' }))
    expect(textOf(html)).toContain('The customer asks to change 2 sizes. Answer it first.')
    expect(html).toContain('/w/DEMO/sales/orders/so-1?tab=changes&amp;open=r-1')
  })
})
