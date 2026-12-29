import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IServerSideGetRowsParams } from '@/design-system/grid'
import { createReadinessDatasource } from './readinessDatasource'
import { EMPTY_READINESS_QUERY } from './readinessQuery'
import { isReadinessFooter, type ReadinessGridRow } from './readinessRows'

const transferApi = vi.hoisted(() => vi.fn())
vi.mock('@/app/products/catalog-transfer/transferApi', () => ({ transferApi }))
beforeEach(() => transferApi.mockReset())

const page = (ids: string[], total = ids.length) => ({ rows: ids.map((id) => ({ id })), total, destinations: [] })
const ask = (groupKeys: string[] = []) => {
  const success = vi.fn(), fail = vi.fn()
  return { success, fail, params: { request: { startRow: 0, endRow: 50, groupKeys, sortModel: [], filterModel: {} }, success, fail } as unknown as IServerSideGetRowsParams<ReadinessGridRow> }
}
const source = (q = '') => {
  const onError = vi.fn()
  let query = { ...EMPTY_READINESS_QUERY, q }
  return { onError, search: (next: string) => { query = { ...query, q: next } }, ...createReadinessDatasource({ getQuery: () => query, onTopLevel: vi.fn(), onError }) }
}

describe('a server that does not answer', () => {
  it('a refresh keeps the rows of the last good answer, and the page hears that they are old', async () => {
    const s = source()
    transferApi.mockResolvedValueOnce(page(['a', 'b'], 37)).mockRejectedValueOnce(new Error('Request failed (502)'))
    await s.getRows(ask().params)
    const again = ask()
    await s.getRows(again.params)
    expect(again.success).toHaveBeenCalledWith({ rowData: [{ id: 'a' }, { id: 'b' }], rowCount: 37 })
    expect(again.fail).not.toHaveBeenCalled()
    expect(s.onError).toHaveBeenCalledWith('Request failed (502)', true, false)
  })
  it('🔴 a search typed while Nexus is silent: the rows of before stay, and are named as such', async () => {
    const s = source()
    transferApi.mockResolvedValueOnce(page(['a'], 37)).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(page(['b']))
    await s.getRows(ask().params)
    s.search('other')
    const next = ask()
    await s.getRows(next.params)
    expect(next.success).toHaveBeenCalledWith({ rowData: [{ id: 'a' }], rowCount: 37 })
    expect(s.onError).toHaveBeenCalledWith('Failed to fetch', true, true)
    const back = ask()
    await s.getRows(back.params)
    expect(back.success).toHaveBeenCalledWith({ rowData: [{ id: 'b' }], rowCount: 1 })
  })
  it('a search that the server refuses never shows the rows of the one before', async () => {
    const s = source()
    transferApi.mockResolvedValueOnce(page(['a'])).mockRejectedValueOnce(new Error('down'))
    await s.getRows(ask().params)
    s.search('other')
    const next = ask()
    await s.getRows(next.params)
    expect(next.success).toHaveBeenCalledWith({ rowData: [], rowCount: 0 })
    expect(s.onError).toHaveBeenCalledWith('down', false, false)
  })
  it('a family that does not load says so in its own row; the page does not report a failure', async () => {
    const s = source()
    transferApi.mockRejectedValueOnce(new Error('down'))
    const open = ask(['parent'])
    await s.getRows(open.params)
    const [row] = open.success.mock.calls[0][0].rowData as ReadinessGridRow[]
    expect(isReadinessFooter(row) && row).toMatchObject({ parentId: 'parent', error: 'down' })
    expect(s.onError).not.toHaveBeenCalled()
  })
})
