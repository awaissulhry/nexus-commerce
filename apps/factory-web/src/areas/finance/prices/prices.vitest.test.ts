import { AGREED_WORDS } from '@nexus/factory-domain/pricing/agreed'
import { PRICES_WRITE_WORDS } from '@nexus/factory-domain/pricing/write-words'
import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { countsOf as countsWhile, wayBackOf } from '../../../lib/agreed-grid/model'
import type { AgreedCell, AgreedSheet } from '../../../lib/agreed-grid/schema'
import { SEED_SHEET } from '../../../lib/agreed-grid/fixtures'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen, ORDERS } from './agree/demo/fixtures'
import { allEqual, countsOf, fromOf, mayTake, noOf, partsOf, putAllBack, putBack, rowsOf, setPrice, shownRows, showOf, wasOf } from './agree/model'
import { sums } from '../../../lib/testing/sums'

/** Finance › Prices: do we agree, our price and its way back, what counts while a new agreed price waits. Everything is made up. */
const rows = rowsOf({ orders: ORDERS })
const rowOf = (lineId: string) => rows.find((row) => row.line.lineId === lineId)!
const drawn = (id: string, locale: (typeof LOCALES)[number] = 'en'): string => {
  const item = designScreen.cases.find((entry) => entry.id === id)!
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(designScreen.view as unknown as ComponentType<{ model: unknown }>, { model: item.model })))
}

describe('"Do we agree?"', () => {
  it('what is not equal stands on top; a line they named no price for is not one without a price', () => {
    expect(rows.map((row) => [row.line.lineId, row.group])).toEqual([['l1', 'neq'], ['l3', 'neq'], ['l7', 'neq'], ['l4', 'open'], ['l6', 'open'], ['l2', 'eq'], ['l5', 'eq'], ['l8', 'silent']])
    expect(countsOf(rows)).toEqual({ all: 8, neq: 3, open: 2, eq: 2, silent: 1 })
    expect(shownRows(rows, 'eq').map((row) => row.line.lineId)).toEqual(['l2', 'l5'])
    expect(rowsOf({ orders: ORDERS }, ['open']).map((row) => row.group)).toEqual(['open', 'open', 'silent'])
    expect(partsOf(rows, 4).map((part) => [part.group, part.count, part.rows.length])).toEqual([['neq', 3, 3], ['open', 2, 1]])
    expect(allEqual(countsOf(rows))).toBe(false)
    expect(allEqual(countsOf(rows.filter((row) => row.group === 'eq' || row.group === 'silent')))).toBe(true)
    expect(['neq', 'silent', 'other', null].map(showOf)).toEqual(['neq', 'silent', 'all', 'all'])
  })

  it('a line whose price somebody types in stays in the group it stood in, also when the bar shows that group alone', () => {
    const first = rows.find((row) => row.group === 'neq')!
    const held = new Map([[first.key, first.group]] as const)
    const agreed = ORDERS.map((order) => ({ ...order, lines: order.lines.map((line) => (line.lineId === first.line.lineId ? { ...line, factory: { ...line.factory, price: line.own.price }, equal: 'EQUAL' as const } : line)) }))
    const place = (states: string[], hands?: typeof held) => rowsOf({ orders: agreed }, states, hands).find((row) => row.key === first.key)?.group
    expect([place([]), place(['neq'])]).toEqual(['eq', undefined])
    expect([place([], held), place(['neq'], held)]).toEqual(['neq', 'neq'])
  })
  it('says where our price comes from, and takes only a price that is another one', () => {
    expect(['l1', 'l3', 'l4', 'l6', 'l5', 'l8'].map((id) => fromOf(rowOf(id).line))).toEqual([{ key: 'from.hand' }, { key: 'from.agreedIs', price: '520' }, { key: 'from.noMaterial' }, { key: 'from.nothing' }, { key: 'from.agreed' }, { key: 'from.list' }])
    expect(rows.filter(mayTake).map((row) => row.line.lineId)).toEqual(['l1', 'l3', 'l7', 'l4'])
  })
  it('the way back: a typed price is typed again, a filled-in one is asked back, a price is never taken off an order', () => {
    const back = (id: string, source?: 'AGREED' | 'LIST') => {
      const { order, line } = rowOf(id)
      return wasOf(order, source ? { ...line, factory: { ...line.factory, source } } : line).back
    }
    expect(back('l1')).toEqual({ kind: 'price', price: '210' })
    expect(back('l5')).toEqual({ kind: 'agreed' })
    // The agreed price is another one by now: the number that stood on the line comes back, never the new one.
    expect(back('l3', 'AGREED')).toEqual({ kind: 'price', price: '500' })
    expect(back('l7')).toEqual({ kind: 'price', price: '28' })
    expect(back('l4')).toBeNull()
    expect(back('l6')).toEqual({ kind: 'agreed' })
  })
  it('the price goes at the version read, the way back at the version after', async () => {
    const calls: unknown[] = []
    const answer = { line: { ...rowOf('l5').line, factory: { ...rowOf('l5').line.factory, version: 4 } } }
    const api = { request: async (method: string, path: string, options: { body: unknown }) => (calls.push([method, path, options.body]), answer), post: async (path: string, options: { body: unknown }) => (calls.push(['POST', path, options.body]), answer) } as unknown as ApiClient
    await putBack(api, await setPrice(api, rowOf('l5'), '550'), 'free before')
    expect(calls).toEqual([['PUT', '/pricing/prices/lines/l5', { orderId: 'o2', price: '550', version: 3 }], ['POST', '/pricing/prices/lines/l5/back', { orderId: 'o2', version: 4, undo: true }]])
  })
  it('a line that was free comes back free, with its words; one that is refused never stops the others, and is tried again alone', async () => {
    const calls: [string, unknown][] = []
    let refuse = 'b'
    const api = { request: async (_: string, path: string, { body }: { body: { price: string; freeReason?: string } }) => {
      const id = path.split('/').at(-1)!
      if (id === refuse) throw new ApiError('conflict', 409, 'conflict', 'Made-up: not now.')
      calls.push([id, body.freeReason === undefined ? body.price : [body.price, body.freeReason]])
      return { line: rowOf('l5').line }
    } } as unknown as ApiClient
    const was = (lineId: string, price: string) => ({ was: { orderId: 'o', lineId, back: { kind: 'price' as const, price } }, version: 2 })
    const left = [was('a', '0'), was('b', '20'), was('c', '30')]
    await expect(putAllBack(api, left, 'It was free before.')).rejects.toThrow('Made-up: not now.')
    expect([calls, left.map((set) => set.was.lineId)]).toEqual([[['a', ['0', 'It was free before.']], ['c', '30']], ['b']])
    refuse = ''
    await putAllBack(api, left, 'It was free before.')
    expect([calls.at(-1), left]).toEqual([['b', '20'], []])
    for (const locale of LOCALES) expect((messagesFor(locale, ['finance-prices'])['finance-prices'] as Record<string, string>)['done.wasFree'], locale).toBeTruthy()
  })
  it('the page: a field and "Take" where it may change, neither past ready nor for a reader; honest when nothing waits', () => {
    const page = drawn('lines')
    expect(page).toContain(sums('Take € 190'))
    expect(page).not.toContain(sums('Take € 27'))
    expect(page).toContain(sums('agreed price: € 520'))
    expect(drawn('picked')).toContain('Take their price on 2 lines')
    expect(drawn('going')).toContain('Line 2 of 3 …')
    expect(drawn('going')).not.toContain('Take their price on')
    expect(drawn('equal')).toContain('All prices are equal.')
    const reader = drawn('reader')
    expect(reader).not.toContain('Take € ')
    expect(reader).toContain('Who changes orders changes our price here.')
    expect(drawn('reading')).not.toMatch(/All · \d/)
    for (const locale of LOCALES) for (const item of designScreen.cases) expect(drawn(item.id, locale), `${item.id} ${locale}`).not.toMatch(/>(finance-prices|agreed-prices)?:?(show|col|state|from|take|empty|info|tab|row)\.[a-zA-Z.]+</)
  })
})

describe('a new agreed price', () => {
  const cell = (over: Partial<AgreedCell>): AgreedCell => ({ stepId: 's', priceId: 'p', price: '550', state: 'OFFER', standing: '540', ask: null, version: 5, ...over })
  it('says which price counts until the yes, and until our answer to an ask', () => {
    expect(countsWhile(cell({}))).toEqual({ price: '540', until: 'yes' })
    expect(countsWhile(cell({ state: 'AGREED', price: '40', standing: null, ask: { id: 'a', wish: '38', at: '' } }))).toEqual({ price: '40', until: 'answer' })
    expect(countsWhile(cell({ standing: null }))).toBeNull()
    expect(countsWhile(cell({ state: null, price: null, standing: null, ask: { id: 'a', wish: null, at: '' } }))).toBeNull()
  })
  it('the way back of a typed price and of a yes to an ask; none where there was no price before', () => {
    const row = SEED_SHEET.rows[0]!
    const ref = { styleId: row.styleId, materialValueId: row.materialValueId }
    const sheet = (one: AgreedCell): AgreedSheet => ({ ...SEED_SHEET, rows: [{ ...row, cells: [one] }] })
    const typed = { kind: 'price', ref, stepId: 's', price: '550', version: 4 } as const
    expect(wayBackOf(typed, sheet(cell({ state: 'AGREED', price: '540', standing: null, version: 4 })), sheet(cell({})))).toEqual({ kind: 'takeBack', ref, stepId: 's', version: 5 })
    expect(wayBackOf(typed, sheet(cell({ price: '545', version: 4 })), sheet(cell({})))).toEqual({ kind: 'price', ref, stepId: 's', price: '545', version: 5 })
    expect(wayBackOf(typed, sheet(cell({ price: null, state: null, standing: null, version: null })), sheet(cell({})))).toBeNull()
    const asked = { id: 'a', wish: '38', at: '' }
    const yes = { kind: 'accept', askIds: ['a'], bulk: false } as const
    expect(wayBackOf(yes, sheet(cell({ ask: asked })), sheet(cell({ state: 'AGREED' })))).toEqual({ kind: 'undoAccept', askIds: ['a'] })
    expect(wayBackOf(yes, sheet(cell({ price: null, state: null, ask: asked })), sheet(cell({ state: 'AGREED' })))).toBeNull()
  })
})

describe('a price that does not go says why; "try again" only where another try can help', () => {
  const rule = (message: string) => new ApiError('invalid', 400, 'validation_failed', 'The order cannot be amended like this.', null, [{ path: 'body/lines/0/sizes', message }])
  it('the order\'s own reason in the reader\'s language; one that is not translated points to the order', () => {
    expect(noOf(new ApiError('conflict', 409, 'conflict', PRICES_WRITE_WORDS.frozenLine.en), 'it')).toEqual({ words: PRICES_WRITE_WORDS.frozenLine.it })
    expect(noOf(rule(PRICES_WRITE_WORDS.closedShort.en), 'it')).toEqual({ words: PRICES_WRITE_WORDS.closedShort.it })
    expect(noOf(rule('Made-up: a rule nobody translated.'), 'en')).toEqual({ words: 'Made-up: a rule nobody translated.' })
    expect(noOf(rule('Made-up: a rule nobody translated.'), 'it')).toEqual({ key: 'no.order' })
  })
  it('changed meanwhile, no right, no connection, and what nobody knows', () => {
    expect(noOf(new ApiError('conflict', 409, 'conflict', AGREED_WORDS.stale.en), 'it')).toEqual({ key: 'no.moved' })
    expect(noOf(new ApiError('forbidden', 403, 'forbidden', 'no'), 'en')).toEqual({ sheet: 'refused.forbidden.office' })
    expect(noOf(new ApiError('unavailable', 0, 'network', 'gone'), 'en')).toEqual({ sheet: 'refused.offline' })
    expect(noOf(new ApiError('internal', 500, 'internal', 'boom'), 'en')).toEqual({ key: 'no.failed' })
    for (const locale of LOCALES) for (const key of ['no.moved', 'no.failed', 'no.order']) expect((messagesFor(locale, ['finance-prices'])['finance-prices'] as Record<string, string>)[key], `${locale} ${key}`).toBeTruthy()
  })

  it('many lines say how far they are, the change and its Undo, and the browser asks before the page is closed in the middle', async () => {
    const seen: string[] = []
    const set = (lineId: string) => ({ was: { orderId: 'o', lineId, back: { kind: 'agreed' as const } }, version: 1 })
    const calls: string[] = []
    const api = { request: async (_: string, path: string) => void calls.push(path), post: async (path: string) => void calls.push(path), put: async (path: string) => void calls.push(path), delete: async (path: string) => void calls.push(path) } as never
    await putAllBack(api, [set('l1'), set('l2')], 'free', (at, all) => seen.push(`${at}/${all}`)).catch(() => undefined)
    await putAllBack(api, [set('l3')], 'free', (at, all) => seen.push(`${at}/${all}`)).catch(() => undefined)
    expect(seen).toEqual(['1/2', '2/2'])
    const page = readFileSync(new URL('./agree/AgreePage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('keepsPage(() => changeAll(list, priceOf))')
    expect(page).toContain("keepsPage(() => putAllBack(api, left, t('done.wasFree'), (at, all) => say(t('take.back', { at, all }))))")
    expect(page).toContain('if (list.length > 1) setFar({ at: index + 1, all: list.length })')
  })
})
