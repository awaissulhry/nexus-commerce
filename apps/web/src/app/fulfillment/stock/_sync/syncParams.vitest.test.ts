import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SYNC_PARAMS, clearedSyncFilters, hasProductScope, parseSyncParams, productScope, serializeSyncParams, serverFilterQuery, syncFiltersOn,
} from './syncParams'

describe('Stock sync address (ST-13)', () => {
  it('a plain visit is the Overview in the Products view, 50 rows', () => {
    expect(parseSyncParams('')).toEqual(DEFAULT_SYNC_PARAMS)
    expect(serializeSyncParams(DEFAULT_SYNC_PARAMS)).toBe('')
  })

  it('reads every tab, the view, the filters and the page, and writes them back', () => {
    const q = 'tab=routes&view=listings&q=GALE&channel=AMAZON,EBAY&market=IT&mode=PINNED,PAUSED&lane=SHARED&family=GALE-JKT&drift=1&page=3&pageSize=500'
    const s = parseSyncParams(q)
    expect(s).toMatchObject({
      tab: 'routes', view: 'listings', q: 'GALE', channels: ['AMAZON', 'EBAY'], markets: ['IT'], modes: ['PINNED', 'PAUSED'],
      lanes: ['SHARED'], family: 'GALE-JKT', drift: true, page: 3, pageSize: 500,
    })
    expect(decodeURIComponent(serializeSyncParams(s))).toBe(q)
    expect(parseSyncParams(serializeSyncParams(s))).toEqual(s)
  })

  it('?tab=listings (P2 §3b) is the Overview in the Listings view; unknown values fall back', () => {
    expect(parseSyncParams('tab=listings')).toMatchObject({ tab: 'overview', view: 'listings' })
    expect(parseSyncParams('tab=nope&view=cards&mode=NOPE,follow&lane=x&pageSize=7&page=-2')).toMatchObject({
      tab: 'overview', view: 'products', modes: ['FOLLOW'], lanes: [], pageSize: 50, page: 1,
    })
  })

  it('counts the filters and Clear keeps the tab, the view and the page size', () => {
    const s = parseSyncParams('tab=overview&view=listings&q=x&channel=ETSY&drift=1&page=2&pageSize=100')
    expect(syncFiltersOn(s)).toBe(3)
    expect(clearedSyncFilters(s)).toEqual({ ...DEFAULT_SYNC_PARAMS, view: 'listings', pageSize: 100 })
  })

  it('the server filters and a product action scope are the same four filters (Lane and Family stay on the page)', () => {
    const s = parseSyncParams('channel=EBAY&market=IT&mode=FOLLOW&drift=1&lane=SHARED&family=F&q=abc')
    expect(serverFilterQuery(s).toString()).toBe('channel=EBAY&market=IT&mode=FOLLOW&q=abc&drift=1')
    expect(productScope(s)).toEqual({ channels: ['EBAY'], markets: ['IT'], modes: ['FOLLOW'], drift: true })
    expect(hasProductScope(s)).toBe(true)
    expect(hasProductScope(parseSyncParams('q=abc&family=F'))).toBe(false)
  })
})

describe('Stock sync address — History and Excel (ST-14)', () => {
  it('History keeps its scope, field and 50 · 100 · 200 rows; another size falls back to 50', () => {
    const s = parseSyncParams('tab=history&scope=policy&field=pushesPaused&page=2&pageSize=200')
    expect(s).toMatchObject({ tab: 'history', scope: 'POLICY', field: 'pushesPaused', page: 2, pageSize: 200 })
    expect(parseSyncParams(serializeSyncParams(s))).toEqual(s)
    expect(parseSyncParams('tab=history&pageSize=500').pageSize).toBe(50)
    expect(parseSyncParams('tab=history&scope=nope&field=a-b%20c')).toMatchObject({ scope: '', field: 'abc' })
  })

  it('History keeps the person, the days and its own search; the listings search stays another word', () => {
    const s = parseSyncParams('tab=history&actor=anna@example.test,excel:b@example.test&from=2026-12-01&to=2026-12-31&hq=GALE&q=jacket')
    expect(s).toMatchObject({ actors: ['anna@example.test', 'excel:b@example.test'], from: '2026-12-01', to: '2026-12-31', hq: 'GALE', q: 'jacket' })
    expect(parseSyncParams(serializeSyncParams(s))).toEqual(s)
    expect(parseSyncParams('tab=history&from=2026-02-31&to=soon')).toMatchObject({ from: '', to: '' })
  })

  it('the Excel round trip is ?excel=1, one product with &master=', () => {
    const s = parseSyncParams('excel=1&master=abc&market=IT')
    expect(s).toMatchObject({ excel: true, master: 'abc', markets: ['IT'] })
    expect(serializeSyncParams(s)).toBe('market=IT&excel=1&master=abc')
  })
})
