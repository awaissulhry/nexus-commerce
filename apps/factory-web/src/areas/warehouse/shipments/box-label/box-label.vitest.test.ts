import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createApiClient } from '../../../../lib/api/client'
import { ApiError } from '../../../../lib/api/errors'
import { LOCALES } from '../../../../lib/i18n/locales'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { labelsPdf, printLabels, readBoxLabel, saveBoxLabel } from './api'
import { designScreen, DUE, seedLabel, seedPanel } from './fixtures'
import { againOf, allOutdated, changedValues, dueKind, hasPanel, madeOutdated, needsPrinter, nothingToPrint, panelOf, pdfHeld, printHeld, saveHeld, shownValue, unreadWords } from './model'
import { BOX_LABEL_NS, BoxLabelUnread, BoxLabelView } from './view/BoxLabelView'

/** The shipment's "Box label" panel (box labels, 2026-12-22; preview.html 3b). Made-up data only (Seed …). */

describe('the values typed on the shipment', () => {
  it('no panel when the label asks for nothing, or was not read', () => {
    expect(hasPanel(null)).toBe(false)
    expect(hasPanel(seedLabel({ values: [] }))).toBe(false)
    expect(hasPanel(seedLabel())).toBe(true)
    expect(hasPanel(seedLabel({ values: [], due: DUE }))).toBe(true)
  })

  it('hidden only without the right or without such rows; a failed read is said, and never takes read rows away', () => {
    const unread = { key: 'problem.read.unavailable' }
    expect(panelOf({ manage: true, label: null, unread: null })).toBe('hidden')
    expect(panelOf({ manage: true, label: seedLabel({ values: [] }), unread: null })).toBe('hidden')
    expect(panelOf({ manage: false, label: null, unread })).toBe('hidden')
    expect(panelOf({ manage: true, label: null, unread })).toBe('unread')
    expect(panelOf({ manage: true, label: seedLabel(), unread })).toBe('rows')
    expect(unreadWords(new ApiError('forbidden', 403, 'forbidden', 'x'))).toBeNull()
    expect(unreadWords(new ApiError('unavailable', 503, 'unavailable', 'x'))).toMatchObject({ key: 'problem.read.unavailable' })
    expect(unreadWords(new Error('x'))).not.toBeNull()
  })

  it('only what changed is sent; an emptied value goes as null, spaces are no change', () => {
    const label = seedLabel()
    expect(changedValues(label, {})).toEqual([])
    expect(changedValues(label, { season: ' SS27 ', pallet: ' ' })).toEqual([])
    expect(changedValues(label, { season: '', pallet: 'P-7' })).toEqual([
      { rowId: 'season', value: null },
      { rowId: 'pallet', value: 'P-7' },
    ])
    expect(shownValue(seedPanel({ typed: { season: '' } }), 'season')).toBe('')
    expect(shownValue(seedPanel(), 'season')).toBe('SS27')
  })

  it('Save waits for a change; once the goods left nothing changes', () => {
    expect(saveHeld(seedPanel())?.key).toBe('held.nothing')
    expect(saveHeld(seedPanel({ typed: { pallet: 'P-7' } }))).toBeNull()
    expect(saveHeld(seedPanel({ typed: { pallet: 'P-7' }, label: seedLabel({ editable: false }) }))?.key).toBe('held.left')
  })
})

describe('print their labels again', () => {
  it('a box due only since the save was printed before it; one due already may never have been', () => {
    const before = seedLabel({ due: [DUE[1]!] })
    const after = seedLabel({ due: DUE })
    expect(madeOutdated(before, after, [])).toEqual([1])
    expect(madeOutdated(before, after, [2])).toEqual([1, 2])
    expect(allOutdated({ label: after, outdated: [1], boxes: null })).toBe(false)
    expect(allOutdated({ label: after, outdated: [1, 2], boxes: null })).toBe(true)
  })

  it('what is typed is saved first; printing needs its rights, the PDF only the right to pack', () => {
    const label = seedLabel({ due: DUE })
    expect(printHeld(seedPanel({ label }))).toBeNull()
    expect(printHeld(seedPanel({ label, typed: { pallet: 'P-7' } }))?.key).toBe('held.saveFirst')
    expect(printHeld(seedPanel({ label, can: { manage: true, pack: false, printLabels: true } }))?.key).toBe('held.noPack')
    const noPrinting = seedPanel({ label, can: { manage: true, pack: true, printLabels: false } })
    expect(printHeld(noPrinting)?.key).toBe('held.noPrint')
    expect(pdfHeld(noPrinting)).toBeNull()
  })

  it('says why there is no label to print: no box, one still open at the bench, an empty one, or all printed', () => {
    const box = (seq: number, over: object = {}) => ({ id: `box-${seq}`, seq, closed: false, garments: 0, marksCurrent: false, marksPrintedBefore: false, marksPrintedAt: null, ...over })
    const label = seedLabel()
    expect(nothingToPrint({ label, boxes: null })).toBeNull()
    expect(nothingToPrint({ label, boxes: [] })?.key).toBe('none')
    expect(nothingToPrint({ label, boxes: [box(1), box(2, { garments: 3 })] })).toEqual({ key: 'open', boxes: [2] })
    expect(nothingToPrint({ label, boxes: [box(1)] })).toEqual({ key: 'empty', boxes: [1] })
    expect(nothingToPrint({ label, boxes: [box(1, { closed: true, garments: 3, marksCurrent: true, marksPrintedAt: '2026-12-22T10:00:00.000Z' })] })?.key).toBe('current')
    // A box the office packed was never closed at the bench: the API names it as due, and it prints.
    expect(nothingToPrint({ label: seedLabel({ due: DUE }), boxes: [box(1), box(2)] })).toBeNull()
    expect(nothingToPrint({ label: seedLabel({ editable: false }), boxes: [box(1)] })).toBeNull()
  })

  it('a draft: a label printed there stays good; one printed and out of date since says so, not only that it can be printed', () => {
    const label = seedLabel({ shipment: { ...seedLabel().shipment, status: 'DRAFT' }, due: DUE.slice(0, 1) })
    const box = (over: object = {}) => ({ id: 'box-1', seq: 1, closed: false, garments: 0, marksCurrent: false, marksPrintedBefore: false, marksPrintedAt: null, ...over })
    expect(dueKind({ label, outdated: [], boxes: [box()] })).toBe('draft')
    expect(dueKind({ label, outdated: [], boxes: [box({ marksPrintedBefore: true })] })).toBe('before')
    expect(dueKind({ label: { ...label, due: DUE }, outdated: [], boxes: [box({ marksPrintedBefore: true }), box({ seq: 2 })] })).toBe('other')
    expect(nothingToPrint({ label: { ...label, due: [] }, boxes: [box({ marksPrintedBefore: true, marksPrintedAt: '2026-12-22T10:00:00.000Z' })] })?.key).toBe('current')
  })

  it('a site without a label printer is told apart from any other refusal', () => {
    expect(needsPrinter(new ApiError('invalid', 400, 'invalid', 'x', null, [{ path: 'body/printerId', message: 'x' }]))).toBe(true)
    expect(needsPrinter(new ApiError('invalid', 400, 'invalid', 'x', null, [{ path: 'body/parcelIds', message: 'x' }]))).toBe(false)
  })
})

describe('the API', () => {
  it('reads and saves the values, prints the due boxes on the bench\'s own routes', async () => {
    const calls: { url: string; method: string; body: unknown }[] = []
    let answer: unknown = seedLabel()
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined })
      return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof globalThis.fetch
    const api = createApiClient({ baseUrl: '/api', fetch, company: 'DEMO', csrfToken: () => 'csrf-demo' })
    expect(await readBoxLabel(api, 'seed-1')).toEqual(seedLabel())
    await saveBoxLabel(api, 'seed-1', [{ rowId: 'pallet', value: null }], 'k')
    answer = { jobs: [{ jobId: 'j1', parcelId: 'p1' }] }
    expect(await printLabels(api, 'seed-1', ['p1'])).toBe(1)
    await labelsPdf(api, 'seed-1', ['p1'])
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET /api/shipping/shipments/seed-1/mark-values',
      'PUT /api/shipping/shipments/seed-1/mark-values',
      'POST /api/shipping/packing/seed-1/cartons/marks/print',
      'POST /api/shipping/packing/seed-1/cartons/marks/pdf',
    ])
    expect(calls[1]!.body).toEqual({ values: [{ rowId: 'pallet', value: null }] })
    answer = { ...seedLabel(), due: 'none' }
    await expect(readBoxLabel(api, 'seed-1')).rejects.toMatchObject({ kind: 'contract' })
  })
})

describe('the panel', () => {
  const draw = (id: string, locale: (typeof LOCALES)[number] = 'en') =>
    renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [BOX_LABEL_NS, 'warehouse-shipments-depth', 'shell']) }, createElement(BoxLabelView, { model: designScreen.cases.find((entry) => entry.id === id)!.model })))

  it('a box of text per row, empty = left off the label; no Print again while nothing is due', () => {
    const html = draw('normal')
    expect(html).toContain('value="SS27"')
    expect(html).toContain('Empty · left off the label')
    expect(html).not.toContain('Print again')
  })

  it('names the boxes to print again, in both languages', () => {
    expect(draw('due')).toContain('The printed labels of boxes 1 and 2 are out of date: print them again.')
    expect(draw('due')).toContain('Print again')
    expect(draw('due', 'it')).toContain('Le etichette stampate dei colli 1 e 2 non sono più aggiornate')
    expect(draw('due-other')).toContain('are not printed yet, or are out of date')
    expect(draw('no-printer')).toContain('Open as PDF')
  })

  it('a save without a box to print says what comes next, never only "Saved."', () => {
    expect(draw('no-box')).toContain('the labels print once the boxes are packed')
    expect(draw('open')).toContain('Box 1 is still open')
    expect(draw('empty')).toContain('Box 1 has nothing in it yet')
    expect(draw('current', 'it')).toContain('è stampata e aggiornata')
    expect(draw('current', 'it')).toContain('Ristampa')
  })

  it('with nothing to type it is there for the labels to print alone: no field, no Save', () => {
    const html = draw('print-only')
    expect(html).toContain('Print the labels')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('type="submit"')
  })

  it('a draft the office packed prints now; goods that left still print a label never printed', () => {
    expect(draw('draft')).toContain('Box 1 can have its label now. The label stays good when the shipment is packed')
    expect(draw('draft', 'it')).toContain('Resta valida quando la spedizione è imballata')
    expect(draw('draft-again')).toContain('The printed label of box 1 is out of date: print it again.')
    expect(draw('draft-again')).toContain('Print again')
    expect(draw('left-due')).toContain('Print the labels')
    expect(printHeld(designScreen.cases.find((entry) => entry.id === 'left-due')!.model)).toBeNull()
  })

  it('a printed label prints again until the goods leave: the panel stays for it, with all of them or one', () => {
    const printed = (seq: number) => ({ id: `box-${seq}`, seq, closed: true, garments: 2, marksCurrent: true, marksPrintedBefore: true, marksPrintedAt: '2026-12-22T10:00:00.000Z' })
    const label = seedLabel({ values: [] })
    const boxes = [printed(1), printed(2), { ...printed(3), marksPrintedAt: null, marksCurrent: false }]
    expect(againOf({ label, boxes })).toEqual([{ parcelId: 'box-1', number: 1 }, { parcelId: 'box-2', number: 2 }])
    // One that is due is not printed "again" here: the panel's own button prints it.
    expect(againOf({ label: { ...label, due: [{ parcelId: 'box-2', number: 2 }] }, boxes })).toEqual([{ parcelId: 'box-1', number: 1 }])
    expect(againOf({ label: { ...label, editable: false }, boxes })).toEqual([])
    expect(panelOf({ manage: true, label, unread: null, boxes })).toBe('rows')
    expect(panelOf({ manage: true, label, unread: null, boxes: [boxes[2]!] })).toBe('hidden')
    expect(draw('again')).toContain('Print all 3 again')
    expect(draw('again')).toContain('Print the label of box 2 again')
    expect(draw('current')).toContain('Print again')
  })

  it('the last label printed here: the panel stays to say so', () => {
    const label = seedLabel({ values: [] })
    expect(panelOf({ manage: true, label, unread: null, printed: true })).toBe('rows')
    expect(panelOf({ manage: false, label, unread: null, printed: true })).toBe('hidden')
  })

  it('Save and Print are found again by the keyboard while they are held', () => {
    const { model } = designScreen.cases.find((entry) => entry.id === 'due')!
    const html = (busy: 'print' | null) =>
      renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [BOX_LABEL_NS, 'warehouse-shipments-depth', 'shell']) }, createElement(BoxLabelView, { model: { ...model, busy } })))
    for (const busy of ['print', null] as const) for (const id of ['fw-sbl-save', 'fw-sbl-print']) expect(html(busy).split(`id="${id}"`)).toHaveLength(2)
  })

  it('says that the rows could not be read, with Try again, in both languages', () => {
    const say = (locale: (typeof LOCALES)[number]) =>
      renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [BOX_LABEL_NS, 'warehouse-shipments-depth', 'shell']) }, createElement(BoxLabelUnread, { why: { key: 'problem.read.unavailable' } })))
    expect(say('en')).toContain('What is typed for this shipment’s box label could not be read.')
    expect(say('en')).toContain('Try again')
    expect(say('it')).toContain('Riprova')
    expect(draw('unread')).toContain('Try again')
    expect(draw('unread')).toContain('value="SS27"')
  })

  it('no key left on screen', () => {
    for (const locale of LOCALES) for (const item of designScreen.cases) expect(draw(item.id, locale), `${item.id} ${locale}`).not.toMatch(/>(?:due|held|sent|problem|nothing)\.[a-zA-Z.]+</)
  })

  it('is mounted once on the shipment\'s record, under its cartons', () => {
    const record = readFileSync(new URL('../queue/record-depth.tsx', import.meta.url), 'utf8')
    expect(record.match(/<BoxLabelPanel /g)).toHaveLength(1)
    expect(record.indexOf('<BoxLabelPanel ')).toBeGreaterThan(record.indexOf('<CartonsCard'))
  })
})
