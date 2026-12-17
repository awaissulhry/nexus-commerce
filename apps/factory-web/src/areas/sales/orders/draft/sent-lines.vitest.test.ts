import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../lib/api/client'
import { orderLogPath, orderLogReader } from '../../../../lib/change-log/api'
import { createTranslator, catalogueFor } from '../../../../lib/i18n/messages'
import { rowMenuOf } from '../../../../lib/lines-grid/view/LineCards'
import { LINES_GRID_NS } from '../../../../lib/lines-grid/model'
import type { RemovedLine } from '../../../../lib/order-lines/schema'
import { render } from '../../../../lib/record-thread/parts/testing'
import { DraftDoorProvider } from '../../../../lib/order-draft/words'
import { designScreen } from './fixtures'
import { OfficeDraftView } from './view/OfficeDraftView'

/** Session 2 PR 4 (pr4-list 16): a Sent order's lines taken out stay to be seen and come back; the history of one line. */
const t = (locale: 'en' | 'it') => createTranslator(locale, catalogueFor(locale, LINES_GRID_NS, 'office'))
const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

type Model = Parameters<typeof OfficeDraftView>[0]['model']
const sentWith = (removedLines: RemovedLine[] | undefined, locale: 'en' | 'it' = 'en') => {
  const now = (designScreen.cases.find((entry) => entry.id === 'sent-lines')!.model as unknown as (locale: string) => Model)(locale)
  const model = { ...now, record: { ...now.record!, request: { ...now.record!.request, removedLines } } } as Model
  return render(createElement(DraftDoorProvider, { door: 'office' }, createElement(OfficeDraftView, { model, actions: { lines: { onPutBack: () => undefined } } as never })), locale)
}

describe('a Sent order in the office: a line taken out is not gone', () => {
  it('the fold under the grid counts them (Put it back is in it); none taken out: no fold', () => {
    const gone = [{ id: 'l-9', seq: 4, words: 'Race suit', removedAt: '2026-12-17T10:00:00.000Z' }]
    for (const locale of ['en', 'it'] as const) {
      expect(sentWith(gone, locale), locale).toContain(t(locale)('removed.title', { count: 1 }))
      expect(sentWith([], locale), locale).not.toContain(t(locale)('removed.title', { count: 1 }))
      expect(sentWith(undefined, locale), locale).not.toContain(t(locale)('removed.title', { count: 1 }))
    }
  })
  it('it comes back by the request’s own route, at its version', () => {
    expect(src('./OfficeDraftPage.tsx')).toContain('port.putBackLine!(id, lineId, version, key)')
    expect(src('./api.ts')).toContain('`${path(id)}/lines/${encodeURIComponent(lineId)}/put-back`, { body: { version }')
  })
})

describe('History in a row’s menu: one line of the order’s log, the office only', () => {
  it('the menu offers it where the host reads it; an empty row has no menu', () => {
    const menu = (line: { id: string } | null, onHistory?: () => void) => rowMenuOf({ id: 'r', line } as never, (onHistory ? { onHistory } : {}) as never, t('en')).map((entry) => (entry as { id: string }).id)
    expect(menu({ id: 'l' }, () => undefined)).toEqual(['history'])
    expect(menu({ id: 'l' })).toEqual([])
    expect(menu(null, () => undefined)).toEqual([])
  })
  it('it asks the request’s log for that line, page by page', async () => {
    const asked: unknown[] = []
    const api = { get: async (path: string, init: { query: unknown }) => (asked.push([path, init.query]), { rows: [], nextCursor: null }) } as unknown as ApiClient
    const read = orderLogReader(api, orderLogPath('office', 'request', 'rq-1'), 'l-2')
    await read(null, new AbortController().signal)
    await read('c-2', new AbortController().signal)
    expect(asked).toEqual([
      ['/sales/order-requests/rq-1/log', { cursor: undefined, limit: 50, lineId: 'l-2' }],
      ['/sales/order-requests/rq-1/log', { cursor: 'c-2', limit: 50, lineId: 'l-2' }],
    ])
  })
  it('the customer’s window has no History of a line (the server gives it to the office only)', () => {
    expect(src('./OfficeDraftPage.tsx')).toContain('...(lineHistory ? { history: lineHistory } : {}),')
    expect(src('../../../../portal/customer/neworder/NewOrderPage.tsx')).not.toContain('history:')
  })
  it('its title names the line in both languages', () => {
    expect(t('en')('row.historyOf', { line: '2 · Race suit' })).toBe('History · 2 · Race suit')
    expect(t('it')('row.historyOf', { line: '2 · Race suit' })).toBe('Cronologia · 2 · Race suit')
  })
})
