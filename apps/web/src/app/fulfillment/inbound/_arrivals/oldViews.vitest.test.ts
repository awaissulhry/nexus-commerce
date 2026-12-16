/** ISR v2 IN-15 — the old Inbound page's saved views become Arrivals views, once (lead ruling 507). */
import { describe, expect, it } from 'vitest'
import { DEFAULT_ARRIVALS_PARAMS, parseArrivalsParams, serializeArrivalsParams } from '../_lib/inboundParams'
import { arrivalsViewOfOld, oldViewsToConvert, type ListedView } from './oldViews'

const plain = {
  stage: DEFAULT_ARRIVALS_PARAMS.stage, statuses: [], sort: 'eta', late: false, q: '', warehouse: [], supplier: [], eta: [], type: [],
  pageSize: DEFAULT_ARRIVALS_PARAMS.pageSize,
}

describe('an old view → the Arrivals state', () => {
  it('a status whose stage holds only it → that stage; search → q; delayed → Late; type → the Type chip', () => {
    expect(arrivalsViewOfOld({ status: 'IN_TRANSIT', search: ' PO-0412 ', delayed: 'true', type: 'SUPPLIER' }))
      .toEqual({ ...plain, stage: 'in-transit', q: 'PO-0412', late: true, type: ['SUPPLIER'] })
  })

  it('any other status, or Open, → All stages with the Status chip on it (the view lists what it listed before)', () => {
    expect(arrivalsViewOfOld({ status: 'ARRIVED' })).toEqual({ ...plain, stage: 'all', statuses: ['ARRIVED'] })
    expect(arrivalsViewOfOld({ status: 'OPEN' })).toEqual({ ...plain, stage: 'all', statuses: ['OPEN'] })
    expect(arrivalsViewOfOld({ status: 'cancelled' })).toEqual({ ...plain, stage: 'all', statuses: ['CANCELLED'] })
  })

  it('the old sort: createdAt desc → Newest, updatedAt desc → Updated, expectedAt asc → ETA; anything else → ETA', () => {
    expect(arrivalsViewOfOld({ sortBy: 'createdAt', sortDir: 'desc' }).sort).toBe('newest')
    expect(arrivalsViewOfOld({ sortBy: 'createdAt' }).sort).toBe('newest')
    expect(arrivalsViewOfOld({ sortBy: 'updatedAt', sortDir: 'desc' }).sort).toBe('updated')
    expect(arrivalsViewOfOld({ sortBy: 'expectedAt', sortDir: 'asc' }).sort).toBe('eta')
    expect(arrivalsViewOfOld({ sortBy: 'reference', sortDir: 'asc' }).sort).toBe('eta')
  })

  it('empty, broken or unknown filters → plain Arrivals; an unknown type or status is dropped', () => {
    expect(arrivalsViewOfOld({})).toEqual(plain)
    expect(arrivalsViewOfOld(null)).toEqual(plain)
    expect(arrivalsViewOfOld(['x'])).toEqual(plain)
    expect(arrivalsViewOfOld({ type: 'RETURN', delayed: 'false', search: 42 })).toEqual(plain)
    expect(arrivalsViewOfOld({ status: 'NOPE' })).toEqual({ ...plain, stage: 'all' })
  })

  it('the state reads back through the Arrivals address unchanged (applyPageState parses it again)', () => {
    const view = arrivalsViewOfOld({ status: 'OPEN', search: 'x', delayed: 'true', type: 'FBA', sortBy: 'updatedAt' })
    const again = parseArrivalsParams(serializeArrivalsParams({ ...DEFAULT_ARRIVALS_PARAMS, ...view }))
    expect({ ...again, trash: undefined, view: undefined, page: undefined, newInbound: undefined }).toMatchObject(view)
  })
})

describe('which views are written', () => {
  const old = (id: string, name: string, more: Partial<ListedView> = {}): ListedView => ({ id, name, filters: { status: 'IN_TRANSIT' }, isDefault: false, owned: true, ...more })

  it('one Arrivals view per own old view, as a grid view (v 1) with the Arrivals state as its page', () => {
    expect(oldViewsToConvert([old('o1', 'On the way')], [])).toEqual([{
      from: 'o1', name: 'On the way', isDefault: false,
      payload: { v: 1, gridState: {}, page: { ...plain, stage: 'in-transit' } },
    }])
  })

  it('never twice: a name already in Arrivals (any letter case) is skipped, and each name is written once', () => {
    const out = oldViewsToConvert([old('o1', 'Late'), old('o2', 'Mine'), old('o3', 'mine ')], [{ id: 'n1', name: 'late' }])
    expect(out.map(v => v.name)).toEqual(['Mine'])
    expect(oldViewsToConvert([old('o1', 'Late')], [{ id: 'n1', name: 'Late' }])).toEqual([])
  })

  it('a shared template or a teammate\'s view is not copied; a blank name is skipped', () => {
    expect(oldViewsToConvert([old('o1', 'A', { owned: false }), old('o2', 'B', { legacyShared: true }), old('o3', '  ')], [])).toEqual([])
  })

  it('the old default becomes the Arrivals default only when Arrivals has none, and only one', () => {
    expect(oldViewsToConvert([old('o1', 'A', { isDefault: true })], []).map(v => v.isDefault)).toEqual([true])
    expect(oldViewsToConvert([old('o1', 'A', { isDefault: true })], [{ id: 'n1', name: 'B', isDefault: true }]).map(v => v.isDefault)).toEqual([false])
    expect(oldViewsToConvert([old('o1', 'A', { isDefault: true }), old('o2', 'B', { isDefault: true })], []).map(v => v.isDefault)).toEqual([true, false])
  })
})
