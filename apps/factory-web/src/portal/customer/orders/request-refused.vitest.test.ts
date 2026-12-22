import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { orderWords, PREFIX } from './design-data'
import { draftOf } from './request/fixtures'
import { requestDeliveryOf, requestFilesReadOf, requestFilesSideOf, requestLinesOf, requestMaterialsOf, requestStepsOf, requestWaitRowsOf } from './request-look'
import { changesStageOf, requestFrameOf, requestTabOf } from './request-record'
import { AsksChangesBody, canChangeOf, type AsksChangesModel } from './view/AsksChangesWindow'
import { RequestOrderView, type RequestOrderViewModel } from './view/RequestOrderView'
import type { RequestLook, RequestTabActions } from './view/RequestTabs'

/**
 * An order the factory said no to says so, with the factory's reason and the ways on that are there; a withdrawn one says that. Neither
 * promises a step, a date, a price or a parcel. "Can it still change?" tells what the customer really can do. Made-up data only.
 */

type Status = 'DRAFT' | 'SENT' | 'REFUSED' | 'WITHDRAWN'
const REASON = 'We do not make kids’ sizes in this leather.'

function modelOf(status: Status, over: { reason?: string | null; tab?: RequestOrderViewModel['tab']; newOrder?: boolean; locale?: 'en' | 'it' } = {}): RequestOrderViewModel {
  const locale = over.locale ?? 'en'
  const record = draftOf({ status, lines: true, ...(over.reason === undefined ? {} : { reason: over.reason }) })
  const words = orderWords(locale)
  const frame = requestFrameOf(record, { orderName: 'Your order', locale }, { mayOrder: true, mayDraft: true, preview: false })
  const lines = requestLinesOf(record, locale)
  const side = requestFilesSideOf({ asks: [], mayAsk: false }, false)
  const look = {
    lines,
    steps: requestStepsOf(frame.status, frame.pieces, words),
    waiting: requestWaitRowsOf({ status: frame.status, asks: [], filesHref: '/f', waitingLines: 1, designerHelps: true, priceToSet: true }, words),
    materials: requestMaterialsOf(lines, 'Not decided yet'),
    delivery: requestDeliveryOf(record),
    currency: 'EUR',
    remake: null,
    designerHelps: true,
    agreedHref: null,
    pricesHref: null,
    held: null,
    newOrderHref: frame.closed && over.newOrder !== false ? `${PREFIX}/orders/new` : null,
    files: { read: requestFilesReadOf(record, frame.name, (key) => key), asks: side.asks, acts: null, viewer: null, picture: false },
  } as RequestLook
  return { state: 'ready', frame, tab: over.tab ?? 'overview', href: `${PREFIX}/orders/requests/r`, prefix: PREFIX, notice: null, look }
}
const pageOf = (model: RequestOrderViewModel, actions: RequestTabActions = { onWrite: () => undefined }, locale: 'en' | 'it' = 'en') => render(createElement(RequestOrderView, { model, actions }), locale)

describe('an order the factory said no to', () => {
  it('says so with the reason, and offers the chat and a new order; nothing says that the factory still reads it', () => {
    const html = pageOf(modelOf('REFUSED'))
    const text = textOf(html)
    for (const words of ['The factory said no.', `Why: ${REASON}`, 'This order goes no further.', 'Write to the factory', 'New order']) expect(text, words).toContain(words)
    expect(html).toContain(`href="${PREFIX}/orders/new"`)
    for (const words of ['reads it and confirms it', 'reads your order', 'Set when the order is confirmed', 'answers with its price', 'To come', 'Money', 'Shipments', 'helps you']) expect(text, words).not.toContain(words)
    const italian = textOf(pageOf(modelOf('REFUSED', { locale: 'it' }), { onWrite: () => undefined }, 'it'))
    expect(italian).toContain('La fabbrica ha detto no.')
    expect(italian).toContain(`Perché: ${REASON}`)
  })

  it('offers only what the person may do; an order with no reason kept says that', () => {
    const text = textOf(pageOf(modelOf('REFUSED', { reason: null, newOrder: false }), {}))
    expect(text).toContain('No reason is written here.')
    expect(text).not.toContain('New order')
    expect(pageOf(modelOf('REFUSED', { newOrder: false }), {})).not.toContain('Write to the factory</button>')
  })

  it('a withdrawn one says that; a sent one keeps its words', () => {
    const withdrawn = textOf(pageOf(modelOf('WITHDRAWN')))
    expect(withdrawn).toContain('This order was withdrawn.')
    expect(withdrawn).not.toContain('The factory said no')
    expect(withdrawn).not.toContain('reads it and confirms it')
    const sent = textOf(pageOf(modelOf('SENT')))
    expect(sent).toContain('The factory reads it and confirms it.')
    expect(sent).not.toContain('goes no further')
  })

  it('an old address of its Money or Shipments opens the Overview', () => {
    expect([requestTabOf('money', true, true), requestTabOf('shipments', true, true), requestTabOf('files', true, true)]).toEqual(['overview', 'overview', 'files'])
    expect([requestTabOf('money', true), requestTabOf('shipments', true)]).toEqual(['money', 'shipments'])
  })
})

describe('"Can it still change?" before the factory answers', () => {
  const frame = (status: Status) => modelOf(status).frame!
  it('a draft changes freely; a sent one is taken back; once the design is begun only with the factory’s yes; a closed one not at all', () => {
    expect([changesStageOf(frame('DRAFT'), false), changesStageOf(frame('SENT'), false), changesStageOf(frame('SENT'), true), changesStageOf(frame('REFUSED'), true), changesStageOf(frame('WITHDRAWN'), false)]).toEqual(['draft', 'pre', 'started', 'refused', 'withdrawn'])
    expect(canChangeOf('started', true).parts.every((row) => row.now === 'yes')).toBe(true)
    expect(canChangeOf('refused', true).parts).toEqual([])
  })

  it('the window says it in words, and never that a refused order waits for the factory', () => {
    const model = (stage: AsksChangesModel['stage']): AsksChangesModel => ({
      open: true,
      title: 'Your order 7',
      record: { seesPrices: true, milestones: [], order: { status: 'REQUESTED', reconfirmNeeded: false, design: null, orderDate: '2026-11-20T09:00:00.000Z' } },
      stage: stage!,
      you: [],
      factory: [],
      requests: null,
      items: [],
      log: null,
      ask: false,
    })
    const said = (stage: AsksChangesModel['stage']) => textOf(render(createElement(AsksChangesBody, { model: model(stage) })))
    expect(said('pre')).toContain('Take it back, change it, send it again.')
    expect(said('draft')).toContain('You did not send it yet.')
    expect(said('started')).toContain('It works on the design already.')
    expect(said('refused')).toContain('Not agreed')
    expect(said('refused')).not.toContain('did not confirm the order yet')
  })

  it('the page hands the reason, the stage and the buttons on', () => {
    const page = readFileSync(new URL('./RequestOrderPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('changesStageOf(shown, record?.request.designStarted === true)')
    expect(page).toContain('shown?.closed && chat && !preview ? { onWrite: chat }')
  })
})
