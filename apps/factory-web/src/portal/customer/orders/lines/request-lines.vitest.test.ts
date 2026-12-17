import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import type { DraftGridHost } from '../../../../lib/lines-grid/draft/DraftLinesGrid'
import type { DraftLinesActions, DraftLinesModel } from '../../../../lib/lines-grid/draft/model'
import type { OrderDraftPort } from '../../../../lib/order-draft/api-port'
import type { DraftRecord, GridRowInput, RowVerdict } from '../../../../lib/order-draft/schema'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { kindsRecord } from '../../neworder/design-data'
import { requestLinesHostOf } from './design-data'
import { RequestLines, type RequestLinesHost } from './RequestLines'

/**
 * Session 2 PR 4 — the Lines tab of an order that is not confirmed yet, on the one grid: a Draft changes there with the New order window's
 * rights and words; a Sent order is only read. What the tab gives the grid is looked at here (the grid itself: lib/lines-grid). Made-up data.
 */

interface Given {
  readonly model: DraftLinesModel
  readonly actions?: DraftLinesActions
  readonly grid: DraftGridHost
}
const given = vi.hoisted(() => ({ last: null as unknown }))
const priceAsk = vi.hoisted(() => ({ offers: () => true, ask: async () => 'asked' }))
vi.mock('../../prices/agreed/use-price-ask', () => ({ usePriceAsk: (_api: unknown, on: boolean) => (on ? priceAsk : null) }))
vi.mock('../../../../lib/lines-grid/draft/DraftLinesGrid', () => ({ DraftLinesGrid: (props: unknown) => ((given.last = props), null) }))

const recordOf = (over: Partial<DraftRecord['request']> = {}, seesPrices = true): DraftRecord => {
  const base = kindsRecord()
  return { ...base, seesPrices, request: { ...base.request, ...over } }
}
const draw = (over: Partial<RequestLinesHost> & { readonly record: DraftRecord }): { readonly html: string; readonly to: Given } => {
  const html = render(createElement(RequestLines, requestLinesHostOf(over.record, over)), 'en')
  return { html, to: given.last as Given }
}
const ROWS = [{ key: 'r-1', pieces: 2 }] as unknown as GridRowInput[]
const portOf = (record: DraftRecord, over: Partial<Record<keyof OrderDraftPort, unknown>> = {}) => {
  let version = record.request.version
  const next = () => ({ ...record, request: { ...record.request, version: (version += 1) } })
  const verdicts: RowVerdict[] = [{ key: 'r-1', ok: true, lineId: 'line-1' } as RowVerdict]
  const port = { saveRows: vi.fn(async () => ({ ...next(), rows: verdicts })), removeLine: vi.fn(async () => next()), copyLine: vi.fn(async () => next()), putBackLine: vi.fn(async () => next()), ...over }
  return port as typeof port & OrderDraftPort
}

beforeEach(() => {
  given.last = null
})

describe('a Draft', () => {
  it('is written by who keeps drafts: the cells, Copy, Take out, Put it back, New…, its own price on every kind of line', () => {
    const record = recordOf()
    const { to } = draw({ record, port: portOf(record) })
    expect(to.model).toMatchObject({ mode: 'draft', writeHeld: null, door: 'portal' })
    expect(Object.keys(to.actions ?? {}).sort()).toEqual(['onColumns', 'onCopy', 'onPutBack', 'onSizes', 'onTakeOut'])
    expect(to.model.prices?.edit).toBe(true)
    expect(Object.keys(to.model.prices?.byLine ?? {}).sort()).toEqual([...record.request.lines, ...record.request.customLines!].map((line) => line.id).sort())
    expect(to.grid.newProduct).toBeDefined()
    expect(to.grid.customer).toBeNull()
  })

  it('MONEY WALL: without the price right the grid is given no price at all', () => {
    expect(draw({ record: recordOf({}, false) }).to.model.prices).toBeNull()
  })

  it('"Ask for a price" is for a person with the price right who may ask, on a Draft that takes changes', () => {
    const askOf = (over: Partial<RequestLinesHost> & { readonly record: DraftRecord }) => draw(over).to.grid.priceAsk
    expect(askOf({ record: recordOf() })).toBe(priceAsk)
    for (const without of [{ record: recordOf({}, false) }, { record: recordOf(), mayAsk: false }, { record: recordOf(), stopped: 'Offline.' }, { record: recordOf({ status: 'SENT' }) }]) expect(askOf(without)).toBeNull()
  })

  it('every write goes out at the version the one before was answered with, one after the other', async () => {
    const record = recordOf({ version: 4 })
    const port = portOf(record)
    const onRecord = vi.fn()
    const { to } = draw({ record, port, onRecord })
    const line = record.request.lines[0]!.id
    const [verdicts] = await Promise.all([to.grid.saveRows(ROWS), to.grid.saveRows([], null), Promise.resolve(to.actions!.onTakeOut!(line))])
    await vi.waitFor(() => expect(port.removeLine).toHaveBeenCalled())
    expect(verdicts).toEqual([{ key: 'r-1', ok: true, lineId: 'line-1' }])
    expect(port.saveRows).toHaveBeenNthCalledWith(1, record.request.id, { version: 4, rows: ROWS }, expect.any(String))
    expect(port.saveRows).toHaveBeenNthCalledWith(2, record.request.id, { version: 5, rows: [], lineLayout: null }, expect.any(String))
    expect(port.removeLine).toHaveBeenCalledWith(record.request.id, line, 6, expect.any(String))
    expect(onRecord.mock.calls[0]![0]).not.toHaveProperty('rows')
  })

  it('a draft that changed meanwhile: nothing is claimed saved, the page says it and what it holds now is read', async () => {
    const record = recordOf()
    const port = portOf(record, { saveRows: vi.fn(async () => Promise.reject(new ApiError('conflict', 409, 'conflict', 'It changed.'))) })
    const onRead = vi.fn(async () => undefined)
    const onSaid = vi.fn()
    const onRecord = vi.fn()
    expect(await draw({ record, port, onRead, onSaid, onRecord }).to.grid.saveRows(ROWS)).toBeNull()
    expect(onRead).toHaveBeenCalledOnce()
    expect(onSaid).toHaveBeenCalledWith('danger', 'The line was not saved. Try again in a moment.')
    expect(onRecord).not.toHaveBeenCalled()
  })

  it('who may only read drafts, a preview or offline: why not in words, and nothing is written', async () => {
    const record = recordOf()
    const port = portOf(record)
    const reader = draw({ record, port, mayDraft: false })
    const why = 'Your role reads draft orders: a colleague who may change drafts changes the lines.'
    expect(reader.to.model.writeHeld).toBe(why)
    expect(textOf(reader.html)).toContain(why)
    const offline = draw({ record, port, stopped: 'You are offline.' })
    expect(offline.to.model.writeHeld).toBe('You are offline.')
    for (const { to } of [reader, offline]) {
      expect(to.actions).toBeUndefined()
      expect(to.grid.newProduct).toBeUndefined()
      expect(to.model.prices?.edit).toBe(false)
      expect(to.grid.files?.each?.door).not.toHaveProperty('onRemove')
      expect(await to.grid.saveRows(ROWS)).toBeNull()
    }
    expect(port.saveRows).not.toHaveBeenCalled()
  })
})

describe('a Sent order', () => {
  it('is only read: no act, no change of a price or a file, and the words say the way on', async () => {
    const record = recordOf({ status: 'SENT' })
    const port = portOf(record)
    const { html, to } = draw({ record, port })
    expect(to.model).toMatchObject({ mode: 'sent', writeHeld: null, removed: [] })
    expect(to.model.sentAdds).toBeUndefined()
    expect(to.actions).toBeUndefined()
    expect(to.model.prices?.edit).toBe(false)
    expect(Object.keys(to.grid.files?.each?.door ?? {}).sort()).toEqual(['onDownload', 'onView'])
    expect(await to.grid.saveRows(ROWS)).toBeNull()
    expect(port.saveRows).not.toHaveBeenCalled()
    expect(textOf(html)).toContain('The order is sent: take it back to change it.')
  })
})

describe('the request’s page', () => {
  const page = readFileSync(new URL('../RequestOrderPage.tsx', import.meta.url), 'utf8')
  it('what is typed gets its answer before the order is sent, its window opened or the tab left', () => {
    expect(page).toContain("linesDoor.settled('send').then((go) => (go ? setReview({ busy: false }) : undefined))")
    expect(page).toContain("linesDoor.settled('leave').then((go) => (go ? router.push(windowHref) : undefined))")
    expect(page).toContain('useLeaveLines(linesDoor,')
    expect(page).toContain('<NotSavedWindow ask={linesDoor.ask} />')
  })
  it('a read that started before a save never takes its answer back', () => {
    expect(page).toContain('setRecord((now) => (now && answer && answer.request.version < now.request.version ? now : answer))')
  })
})
