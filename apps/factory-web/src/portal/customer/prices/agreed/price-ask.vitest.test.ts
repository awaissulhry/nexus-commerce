import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PORTAL_READ } from '../../../../lib/agreed-grid/fixtures'
import type { ApiClient } from '../../../../lib/api/client'
import { ApiError } from '../../../../lib/api/errors'
import { catalogueFor, createTranslator } from '../../../../lib/i18n/messages'
import { LINES_GRID_NS } from '../../../../lib/lines-grid/model'
import { askPriceActs, type PriceAskAnswer, type PriceAskLine, type SaidTone } from '../../../../lib/lines-grid/price-ask'
import { SaveWords } from '../../../../lib/lines-grid/view/LinesGrid'
import { askPriceOf, askRefOf } from './use-price-ask'

/** Session 2 PR 4 — "Ask for a price" in a row's ⋯ at the customer's door: which rows have it, the two calls behind it, its answer in words. */

const words = (locale: 'en' | 'it') => createTranslator(locale, catalogueFor(locale, LINES_GRID_NS, 'outside'))
const { year, sheet } = PORTAL_READ
const ROW = sheet.rows.find((row) => row.materialValueId !== null)!
const REF = { styleId: ROW.styleId, materialValueId: ROW.materialValueId }
const cellsAsked = (asked: (at: number) => boolean) => ROW.cells.map((cell, at) => ({ ...cell, ask: asked(at) ? { id: `a-${at}`, wish: null, at: '2026-12-17T09:00:00Z' } : null }))
const readWith = (cells: typeof ROW.cells | null) => ({ ...PORTAL_READ, sheet: { ...sheet, rows: cells ? [{ ...ROW, cells }] : [] } })

function apiOf(read: unknown, answer: () => Promise<unknown>): { readonly api: ApiClient; readonly posts: { path: string; body: unknown }[] } {
  const posts: { path: string; body: unknown }[] = []
  const post = (path: string, options: { body: unknown }) => (posts.push({ path, body: options.body }), answer())
  return { api: { get: async () => read, post } as unknown as ApiClient, posts }
}

describe('which rows have it', () => {
  const choices = [
    { styleId: 'st-1', materialValueId: 'mv-cow', product: 'Race suit', material: 'Cowhide' },
    { styleId: 'st-2', materialValueId: null, product: 'Cap', material: null },
  ]
  const line = (id: string | null, material: string | null): PriceAskLine => ({ product: id ? { id, name: 'Race suit' } : null, material })
  it('a product in a leather of the list; every other row has none', () => {
    expect(askRefOf(choices, line('st-1', ' cowhide '))).toEqual({ styleId: 'st-1', materialValueId: 'mv-cow' })
    for (const other of [line('st-1', 'Kangaroo'), line('st-1', null), line('st-1', ' '), line('st-2', 'Cowhide'), line('st-2', null), line('st-9', 'Cowhide'), line(null, 'Cowhide')]) expect(askRefOf(choices, other)).toBeNull()
  })
  it('no entry without the door (the office; no price right), on an empty row, or on a row not of the list', () => {
    const ask = { offers: (asked: PriceAskLine) => askRefOf(choices, asked) !== null, ask: async (): Promise<PriceAskAnswer> => 'asked' }
    const entries = (asked: PriceAskLine | null, door: typeof ask | null | undefined) => askPriceActs(asked, door, words('en'), () => undefined)
    expect(entries(line('st-1', 'Cowhide'), ask).map((entry) => entry.label)).toEqual(['Ask for a price'])
    for (const none of [entries(line('st-1', 'Cowhide'), null), entries(line('st-1', 'Cowhide'), undefined), entries(null, ask), entries(line('st-2', 'Cowhide'), ask)]) expect(none).toEqual([])
  })
})

describe('what a press asks', () => {
  it('a product and leather not in the list yet: the row’s own call, an ask on each step', async () => {
    const { api, posts } = apiOf(readWith(null), async () => ({ sheet }))
    expect(await askPriceOf(api, REF)).toBe('asked')
    expect(posts).toEqual([{ path: '/portal/pricing/agreed/rows', body: { year, ref: REF } }])
  })
  it('a row of the list: the steps nobody asked about yet, without a wish', async () => {
    const { api, posts } = apiOf(readWith(cellsAsked((at) => at === 0)), async () => ({ asked: 2, sheet }))
    expect(await askPriceOf(api, REF)).toBe('asked')
    expect(posts).toEqual([{ path: '/portal/pricing/agreed/asks', body: { year, cells: ROW.cells.slice(1).map((cell) => ({ ref: REF, stepId: cell.stepId })), wish: null } }])
  })
  it('asked already: nothing is sent; a colleague was first: the same words', async () => {
    const all = apiOf(readWith(cellsAsked(() => true)), async () => ({ asked: 0, sheet }))
    expect(await askPriceOf(all.api, REF)).toBe('before')
    expect(all.posts).toEqual([])
    expect(await askPriceOf(apiOf(readWith(cellsAsked(() => false)), async () => ({ asked: 0, sheet })).api, REF)).toBe('before')
  })
  it('refused: the server’s words; no connection: none', async () => {
    const refused = (kind: 'conflict' | 'unavailable') => apiOf(readWith(null), () => Promise.reject(new ApiError(kind, kind === 'conflict' ? 409 : 503, kind, 'This product is in the list already.')))
    expect(await askPriceOf(refused('conflict').api, REF)).toEqual({ words: 'This product is in the list already.' })
    expect(await askPriceOf(refused('unavailable').api, REF)).toEqual({ words: null })
  })
})

describe('its answer', () => {
  const line = { product: { id: 'st-1', name: 'Race suit' }, material: 'Cowhide' }
  const told = async (locale: 'en' | 'it', answer: PriceAskAnswer) => {
    const out: (readonly [string, SaidTone])[] = []
    askPriceActs(line, { offers: () => true, ask: async () => answer }, words(locale), (text, tone) => out.push([text, tone]))[0]!.onSelect()
    await Promise.resolve()
    await Promise.resolve()
    return out
  }
  const said = async (locale: 'en' | 'it', answer: PriceAskAnswer) => (await told(locale, answer)).map(([text]) => text)
  it('says what was asked, or that it was asked already, or why not', async () => {
    expect(await said('en', 'asked')).toEqual(['Price asked: Race suit, Cowhide. The factory answers in Agreed prices.'])
    expect(await said('en', 'before')).toEqual(['This price was asked already: Race suit, Cowhide. The factory answers in Agreed prices.'])
    expect(await said('it', 'asked')).toEqual(['Prezzo chiesto: Race suit, Cowhide. La fabbrica risponde in Prezzi concordati.'])
    expect(await said('en', { words: 'In words.' })).toEqual(['In words.'])
    expect(await said('it', { words: null })).toEqual([words('it')('save.failed')])
    expect(words('it')('row.askPrice')).toBe('Chiedete un prezzo')
  })
  it('asked, or asked already, is a note (✓) of the grid; why not stays a refusal (⚠)', async () => {
    expect((await told('en', 'asked')).map(([, tone]) => tone)).toEqual(['note'])
    expect((await told('en', 'before')).map(([, tone]) => tone)).toEqual(['note'])
    expect((await told('en', { words: 'In words.' })).map(([, tone]) => tone)).toEqual(['refused'])
    expect((await told('en', { words: null })).map(([, tone]) => tone)).toEqual(['refused'])
    const bar = (tone: SaidTone, text: string) => renderToStaticMarkup(createElement(SaveWords, { save: { kind: tone, words: text }, unsaved: new Map(), waitsHere: null, saved: null, t: words('en') }))
    const [[asked, tone]] = await told('en', 'asked')
    expect(bar(tone, asked)).toContain('is-note')
    expect(bar(tone, asked)).not.toContain('is-refused')
    expect(bar(tone, asked)).toContain('Price asked: Race suit, Cowhide.')
    expect(bar('refused', 'In words.')).toContain('is-refused')
  })
})
