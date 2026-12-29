import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IServerSideGetRowsParams } from '@/design-system/grid'
import { createProductsDatasource, isFamilyFooter } from './productsDatasource'
import { EMPTY_CONTEXT_FILTERS } from './productsServerContract'

vi.mock('@/lib/backend-url', () => ({ getBackendUrl: () => 'http://api.test' }))
type Row = { id: string; status?: string }
const context = { tile: null, familyId: null, salesDays: 7, filters: EMPTY_CONTEXT_FILTERS }
const answer = (rows: Row[], rowCount = rows.length) => new Response(JSON.stringify({ rows, rowCount, unsupported: [] }))
const fetcher = vi.fn()
beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); fetcher.mockReset(); vi.stubGlobal('fetch', fetcher) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const refreshServerSide = vi.fn()
const ask = (groupKeys: string[] = [], over: Record<string, unknown> = {}) => {
  const success = vi.fn()
  const params = { request: { startRow: 0, endRow: 100, groupKeys, rowGroupCols: [], valueCols: [], sortModel: [], filterModel: {}, ...over }, success, fail: vi.fn(), api: { isDestroyed: () => false, refreshServerSide } } as unknown as IServerSideGetRowsParams<Row>
  return { params, success, rows: () => success.mock.calls.at(-1)?.[0].rowData as Row[], fail: params.fail as unknown as ReturnType<typeof vi.fn> }
}

describe('a server that does not answer', () => {
  it('a refresh keeps the rows of the last good answer and says so', async () => {
    const onError = vi.fn()
    const source = createProductsDatasource<Row>({ getContext: () => context, onError })
    fetcher.mockResolvedValueOnce(answer([{ id: 'a' }], 37))
    await source.getRows(ask().params)
    fetcher.mockResolvedValueOnce(new Response('', { status: 502 }))
    const again = ask()
    await source.getRows(again.params)
    expect(again.success).toHaveBeenCalledWith({ rowData: [{ id: 'a' }], rowCount: 37 })
    expect(onError).toHaveBeenCalledWith('HTTP 502', true, false)
    expect(again.fail).not.toHaveBeenCalled()
  })
  it('🔴 a filter or a search typed while Nexus is silent: the rows of before stay, and are named as such', async () => {
    const onError = vi.fn()
    const source = createProductsDatasource<Row>({ getContext: () => context, onError })
    fetcher.mockResolvedValueOnce(answer([{ id: 'a' }], 37))
    await source.getRows(ask().params)
    fetcher.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const other = ask([], { filterModel: { status: { filterType: 'set', values: ['DRAFT'] } } })
    await source.getRows(other.params)
    expect(other.success).toHaveBeenCalledWith({ rowData: [{ id: 'a' }], rowCount: 37 })
    expect(onError).toHaveBeenLastCalledWith('Failed to fetch', true, true)
    // Nexus is back: the question on the screen is asked, never answered with those rows.
    fetcher.mockResolvedValueOnce(answer([{ id: 'b' }]))
    const back = ask([], { filterModel: { status: { filterType: 'set', values: ['DRAFT'] } } })
    await source.getRows(back.params)
    expect(back.rows()).toEqual([{ id: 'b' }])
    // Another page of the list has no rows of before.
    fetcher.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const page2 = ask([], { startRow: 100, endRow: 200 })
    await source.getRows(page2.params)
    expect(page2.rows()).toEqual([])
  })
  it('a first read, or a filter that the server refuses, has no rows to keep', async () => {
    const onError = vi.fn()
    const source = createProductsDatasource<Row>({ getContext: () => context, onError })
    fetcher.mockResolvedValueOnce(answer([{ id: 'a' }]))
    await source.getRows(ask().params)
    fetcher.mockResolvedValueOnce(new Response('{}', { status: 400 }))
    const other = ask([], { filterModel: { status: { filterType: 'set', values: ['DRAFT'] } } })
    await source.getRows(other.params)
    expect(other.success).toHaveBeenCalledWith({ rowData: [], rowCount: 0 })
    expect(onError).toHaveBeenCalledWith('HTTP 400', false, false)
  })
})

describe('a family that opens', () => {
  it('shows its sizes at once when the arrow was pointed at, with one read', async () => {
    const source = createProductsDatasource<Row>({ getContext: () => context })
    let finish!: (r: Response) => void
    fetcher.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    source.prefetch('p', [])
    const opened = ask(['p'])
    const waiting = source.getRows(opened.params)
    finish(answer([{ id: 'p-1' }, { id: 'p-2' }], 12))
    await waiting
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(opened.rows().map((r) => r.id)).toEqual(['p-1', 'p-2', '__family_footer__p'])
    expect(opened.rows()[2]).toMatchObject({ shown: 2, total: 12 })
  })
  it('opened again later: the known sizes at once, then a quiet read; AG is asked again only when something changed', async () => {
    refreshServerSide.mockReset()
    const source = createProductsDatasource<Row>({ getContext: () => context })
    fetcher.mockResolvedValueOnce(answer([{ id: 'p-1', status: 'ACTIVE' }]))
    await source.getRows(ask(['p']).params)
    vi.advanceTimersByTime(60_000)
    fetcher.mockResolvedValueOnce(answer([{ id: 'p-1', status: 'ACTIVE' }]))
    const same = ask(['p'])
    await source.getRows(same.params)
    expect(same.success).toHaveBeenCalledTimes(1)
    expect(refreshServerSide).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60_000)
    fetcher.mockResolvedValueOnce(answer([{ id: 'p-1', status: 'DRAFT' }]))
    await source.getRows(ask(['p']).params)
    expect(refreshServerSide).toHaveBeenCalledWith({ route: ['p'], purge: false })
    const after = ask(['p'])
    await source.getRows(after.params)
    expect(after.rows()[0]).toMatchObject({ status: 'DRAFT' })
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it('the page’s refresh of an open family reads the server', async () => {
    const source = createProductsDatasource<Row>({ getContext: () => context })
    fetcher.mockResolvedValueOnce(answer([{ id: 'p-1', status: 'ACTIVE' }]))
    await source.getRows(ask(['p']).params)
    source.expectFresh(['p'])
    fetcher.mockResolvedValueOnce(answer([{ id: 'p-1', status: 'DRAFT' }]))
    const refreshed = ask(['p'])
    await source.getRows(refreshed.params)
    expect(refreshed.rows()[0]).toMatchObject({ status: 'DRAFT' })
  })
  it('sizes that do not come: one row that says why, never an empty family', async () => {
    const onError = vi.fn()
    const source = createProductsDatasource<Row>({ getContext: () => context, onError })
    fetcher.mockResolvedValueOnce(new Response('', { status: 500 }))
    const opened = ask(['p'])
    await source.getRows(opened.params)
    expect(opened.rows()).toHaveLength(1)
    expect(isFamilyFooter(opened.rows()[0]) && (opened.rows()[0] as { error?: string }).error).toBe('HTTP 500')
    expect(onError).not.toHaveBeenCalled() // the page itself is fine
  })
})

describe('a value a person has just set', () => {
  it('lies over an answer that was already on its way, until the write is settled', async () => {
    const source = createProductsDatasource<Row>({ getContext: () => context })
    const settle = source.patch('a', { status: 'DRAFT' })
    fetcher.mockResolvedValueOnce(answer([{ id: 'a', status: 'ACTIVE' }, { id: 'b', status: 'ACTIVE' }]))
    const during = ask()
    await source.getRows(during.params)
    expect(during.rows()).toEqual([{ id: 'a', status: 'DRAFT' }, { id: 'b', status: 'ACTIVE' }])
    settle()
    fetcher.mockResolvedValueOnce(answer([{ id: 'a', status: 'ACTIVE' }]))
    const after = ask()
    await source.getRows(after.params)
    expect(after.rows()).toEqual([{ id: 'a', status: 'ACTIVE' }])
  })
})

describe('a question that was asked before', () => {
  const draft = { filterModel: { status: { filterType: 'set', values: ['DRAFT'] } } }
  const make = () => {
    refreshServerSide.mockReset()
    const heard = { totals: [] as number[], requests: 0 }
    const source = createProductsDatasource<Row>({ getContext: () => context, onTopLevel: ({ total }) => heard.totals.push(total), onRequest: () => { heard.requests += 1 } })
    return { source, heard }
  }
  it('🔴 back to it (a filter off again, a search cleared): the rows and the count at once, then a quiet read', async () => {
    const { source, heard } = make()
    fetcher.mockResolvedValueOnce(answer([{ id: 'a' }], 65))
    await source.getRows(ask().params)
    fetcher.mockResolvedValueOnce(answer([{ id: 'd' }], 3))
    await source.getRows(ask([], draft).params)
    vi.advanceTimersByTime(60_000)
    let finish!: (r: Response) => void
    fetcher.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const back = ask()
    const waiting = source.getRows(back.params)
    expect(back.success).toHaveBeenCalledWith({ rowData: [{ id: 'a' }], rowCount: 65 })
    expect(heard.totals).toEqual([65, 3, 65])
    finish(answer([{ id: 'a' }, { id: 'b' }], 66))
    await waiting
    // Something changed meanwhile: AG asks again in place and gets the new answer from here, without a second read.
    expect(refreshServerSide).toHaveBeenCalledWith({ purge: false })
    const again = ask()
    await source.getRows(again.params)
    expect(again.rows().map((r) => r.id)).toEqual(['a', 'b'])
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(heard.totals.at(-1)).toBe(66)
  })
  it('🔴 nothing changed: nothing moves', async () => {
    const { source } = make()
    fetcher.mockImplementation(async (_url: string, init: RequestInit) => (String(init.body).includes('DRAFT') ? answer([{ id: 'd' }]) : answer([{ id: 'a' }])))
    await source.getRows(ask().params); await source.getRows(ask([], draft).params)
    vi.advanceTimersByTime(60_000)
    await source.getRows(ask().params)
    expect(refreshServerSide).not.toHaveBeenCalled()
  })
  it('🔴 a refresh of the question on the screen always asks the server; an answer that is too old is not shown', async () => {
    const { source } = make()
    fetcher.mockImplementation(async (_url: string, init: RequestInit) => (String(init.body).includes('DRAFT') ? answer([{ id: 'd' }]) : answer([{ id: 'a' }])))
    await source.getRows(ask().params)
    await source.getRows(ask().params)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await source.getRows(ask([], draft).params)
    vi.advanceTimersByTime(6 * 60_000)
    const late = ask()
    const waiting = source.getRows(late.params)
    expect(late.success).not.toHaveBeenCalled()
    await waiting
    expect(late.rows()).toEqual([{ id: 'a' }])
  })
  it('🔴 a question read ahead (the pointer rests on a column head) is answered without waiting, and asked once', async () => {
    const { source } = make()
    fetcher.mockResolvedValueOnce(answer([{ id: 'a' }]))
    await source.getRows(ask().params)
    const sorted = { sortModel: [{ colId: 'price', sort: 'asc' as const }] }
    let finish!: (r: Response) => void
    fetcher.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const ahead = source.readAhead(sorted)
    const pressed = ask([], sorted)
    const waiting = source.getRows(pressed.params)
    finish(answer([{ id: 'z' }], 65))
    await Promise.all([ahead, waiting])
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(pressed.success).toHaveBeenCalledTimes(1)
    expect(pressed.rows()).toEqual([{ id: 'z' }])
  })
})

describe('two presses in one list, one right after the other', () => {
  const withCode = (barCode: string[]) => ({ ...context, filters: { ...EMPTY_CONTEXT_FILTERS, barCode } })
  it('🔴 a filter changed while its first answer was on the way is asked again, although the grid forgot to', async () => {
    refreshServerSide.mockReset()
    let now = withCode(['has'])
    const source = createProductsDatasource<Row>({ getContext: () => now })
    let finish!: (r: Response) => void
    fetcher.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const waiting = source.getRows(ask().params)
    now = withCode(['has', 'part'])
    finish(answer([{ id: 'a' }]))
    await waiting
    vi.advanceTimersByTime(100)
    expect(refreshServerSide).toHaveBeenCalledTimes(1)
    expect(refreshServerSide).toHaveBeenCalledWith({ purge: false })
  })
  it('the grid that did ask again is not asked a third time, and an answer to the question on the screen asks nothing', async () => {
    refreshServerSide.mockReset()
    let now = withCode(['has'])
    const source = createProductsDatasource<Row>({ getContext: () => now })
    fetcher.mockImplementation(async () => answer([{ id: 'a' }]))
    const first = source.getRows(ask().params)
    now = withCode(['has', 'part'])
    await first
    await source.getRows(ask().params)
    vi.advanceTimersByTime(100)
    expect(refreshServerSide).not.toHaveBeenCalled()
  })
})
