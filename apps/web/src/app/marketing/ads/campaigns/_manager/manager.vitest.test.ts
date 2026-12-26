/** The Ad Manager's view in the address, its columns, and what an old list left behind. Made-up names; nothing is read. */
import { describe, expect, it } from 'vitest'
import { CAMPAIGN_COLUMNS, OLD_COLUMN_KEYS, SETS, columnsFromOld, columnsOf, setsAsked, widthsFromOld } from './columnSets'
import { dayWords, money, percent, readNumber, whenWords } from './format'
import { FILTERS, LEVELS } from './levels'
import { presetView, viewWords } from './views'
import { START_VIEW, filtersFor, filtersOn, linesQuery, nextView, sortFor, viewFromAddress, withView, type ManagerView } from './view'
import { lineRow } from './rows'

const view = (over: Partial<ManagerView>): ManagerView => ({ ...START_VIEW, ...over })
const read = (s: string) => viewFromAddress(new URLSearchParams(s))

describe('the automatic aims of Amazon', () => {
  it('a line says them in words, so its button and its menu do too; the name of a campaign stays as it is', () => {
    const name = (level: string, n: string) => lineRow({ key: 'k', level, name: n } as never).name
    expect(name('keywords', 'QUERY_HIGH_REL_MATCHES')).toBe('Close match'); expect(name('keywords', 'rain jacket')).toBe('rain jacket')
    expect(name('campaigns', 'QUERY_HIGH_REL_MATCHES')).toBe('QUERY_HIGH_REL_MATCHES')
  })
})

describe('the view in the address', () => {
  it('a plain address is the start, and the start leaves the address plain', () => {
    expect(read('')).toEqual(START_VIEW)
    expect(withView('chs=ebay&open=x', START_VIEW)).toBe('chs=ebay&open=x')
  })
  it('goes there and back', () => {
    const v = view({ level: 'campaigns', set: 'delivery', q: 'red boots', filters: { status: ['on', 'paused'], product: ['p1'] }, ranges: { spend: '10..50', acos: '..30' }, sort: 'acos', dir: 'asc', page: 3, size: 100, days: { from: '2026-03-01', to: '2026-03-07' }, graph: true })
    expect(read(withView('chs=amazon', v))).toEqual(v)
  })
  it('own columns go along, unknown ones do not', () => {
    expect(read('level=campaigns&cols=name,spend,nonsense,acos')).toMatchObject({ set: 'own', cols: ['name', 'spend', 'acos'] })
    expect(withView('', view({ level: 'campaigns', set: 'own', cols: ['name', 'spend'] }))).toBe('level=campaigns&cols=name%2Cspend')
  })
  it('nonsense falls back and never breaks the page', () => {
    expect(read('level=castles&set=gold&sort=colour&page=-2&size=7&from=2026-05-02&to=2026-05-01')).toEqual(START_VIEW)
  })
  it('a filter of another level is not asked and not kept', () => {
    const v = view({ level: 'portfolios', filters: { match: ['exact'], cap: ['has'] }, ranges: { bid: '1..2', spend: '5..' } })
    expect(filtersFor('portfolios', v)).toEqual({ filters: { cap: ['has'] }, ranges: { spend: '5..' } })
    expect(filtersOn(v)).toBe(2)
  })
  it('the old link of the eBay dashboard still finds the campaigns whose budget is gone', () => {
    expect(read('level=campaigns&status=LIMITED').filters.status).toEqual(['budget_used_up'])
    expect(read('level=campaigns&status=ENABLED,PAUSED').filters.status).toEqual(['on', 'paused'])
  })
})

describe('the question to the API', () => {
  const where = { channels: 'amazon,ebay' }
  it('asks for the numbers the columns draw and for no others', () => {
    expect(linesQuery(view({ level: 'campaigns' }), where).get('sets')).toBe('settings,delivery')
    expect(linesQuery(view({ level: 'campaigns', set: 'auto' }), where).get('sets')).toBe('settings,auto')
    expect(linesQuery(view({ level: 'keywords' }), where).get('sets')).toBeNull()
    expect(setsAsked('own', ['spend', 'views'])).toEqual([])
  })
  it('new buyers are asked of Brands and Display only, unless a person picked a type', () => {
    expect(linesQuery(view({ level: 'campaigns', set: 'new' }), where).get('kind')).toBe('sb,sd')
    expect(linesQuery(view({ level: 'campaigns', set: 'new', filters: { kind: ['tv'] } }), where).get('kind')).toBe('tv')
  })
  it('never sorts by a number the level does not have', () => {
    expect(sortFor('campaigns', 'profit')).toBe('spend')
    expect(sortFor('products', 'profit')).toBe('profit')
    expect(sortFor('searches', 'status')).toBe('spend')
    expect(linesQuery(view({ level: 'keywords', sort: 'stock', dir: 'asc' }), where).get('dir')).toBe('desc')
  })
})

describe('the next view', () => {
  it('whatever is asked anew starts on page 1', () => {
    expect(nextView(view({ page: 4 }), { q: 'boots' }).page).toBe(1)
    expect(nextView(view({ page: 4 }), { page: 5 }).page).toBe(5)
    expect(nextView(view({ page: 4 }), { graph: true }).page).toBe(4)
  })
  it('another level forgets the words and an order it cannot give, and keeps the filters', () => {
    const next = nextView(view({ q: 'boots', sort: 'profit', dir: 'asc', filters: { product: ['p1'] } }), { level: 'campaigns' })
    expect(next).toMatchObject({ level: 'campaigns', q: '', sort: 'spend', dir: 'desc', filters: { product: ['p1'] } })
  })
})

describe('columns', () => {
  it('every column has its own id, and every set names columns that exist', () => {
    const ids = CAMPAIGN_COLUMNS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const s of Object.values(SETS)) for (const id of s.cols) expect(ids).toContain(id)
  })
  it('the name is always there and first; an empty choice is the set Money', () => {
    expect(columnsOf('own', ['spend', 'name'])[0]).toBe('name')
    expect(columnsOf('own', [])).toEqual([...SETS.money.cols])
    expect(columnsOf('delivery', null, true)).not.toContain('noHours')
  })
  it('every column of the old list has a place', () => {
    const all = columnsFromOld({ visible: OLD_COLUMN_KEYS.slice(1), order: OLD_COLUMN_KEYS })!
    for (const id of all) expect(CAMPAIGN_COLUMNS.some((c) => c.id === id)).toBe(true)
    expect(OLD_COLUMN_KEYS).toHaveLength(46)
  })
  it('takes over what a person chose, in their order; everything visible was no choice', () => {
    expect(columnsFromOld({ order: ['acos', 'spend', 'sales'], visible: ['spend', 'acos', 'gone'] })).toEqual(['name', 'acos', 'spend'])
    expect(columnsFromOld({ visible: OLD_COLUMN_KEYS })).toBeNull()
    expect(columnsFromOld(null)).toBeNull()
    expect(widthsFromOld({ spend: 180, bidAlgorithm: 300, sales: 'wide', ctr: 4000 })).toEqual({ spend: 180 })
  })
})

describe('filters', () => {
  it('no level has the same filter twice', () => {
    for (const l of LEVELS) { const keys = [...FILTERS[l].chips, ...FILTERS[l].more].map((f) => f.key); expect(new Set(keys).size).toBe(keys.length) }
  })
})

describe('numbers in words', () => {
  it('money in its own currency, also one without cents', () => {
    expect(money(1800, 'EUR')).toBe('€18.00')
    expect(money(1849, 'EUR', true)).toBe('€18')
    expect(money(750, 'JPY')).toContain('750')
    expect(money(null, 'EUR')).toBe('–')
  })
  it('small percents keep a digit', () => { expect([percent(6.34), percent(38.02), percent(null)]).toEqual(['6.3%', '38%', '–']) })
  it('reads what a person types', () => { expect(['0,47', '€ 12.5', '9', '', 'abc', '-3'].map(readNumber)).toEqual([0.47, 12.5, 9, null, null, null]) })
  it('days and times', () => {
    expect(dayWords('2026-12-03')).toBe('3 Dec')
    const now = new Date(2026, 5, 10, 12, 0)
    expect(whenWords(new Date(2026, 5, 10, 9, 5).toISOString(), now)).toBe('today 09:05')
    expect(whenWords(new Date(2026, 5, 9, 23, 5).toISOString(), now)).toBe('yesterday 23:05')
    expect(whenWords(null)).toBe('never')
  })
})

describe('what the old list kept', () => {
  it('a filter preset becomes a view', () => {
    const v = presetView({ name: ' Loses money ', statuses: ['ENABLED'], types: ['SP_AUTO', 'NEW'], portfolio: 'p7', campaigns: [], ranges: { acos: { min: '40', max: '' }, impressions: { min: '', max: '1000,5' }, cpc: { min: 'x', max: '' } }, rule: 'none' })!
    expect(v.name).toBe('Loses money')
    expect(v.view).toMatchObject({ level: 'campaigns', filters: { status: ['on'], kind: ['sp_auto'], portfolio: ['p7'], rule: ['no'] }, ranges: { acos: '40..', views: '..1000.5' } })
    expect(v.view.ranges.cpc).toBeUndefined()
  })
  it('"on and paused" was the start of the old list: no filter', () => expect(presetView({ name: 'a', statuses: ['ENABLED', 'PAUSED'], types: [], portfolio: '', campaigns: [], ranges: {} })!.view.filters).toEqual({}))
  it('nonsense is no view', () => { for (const x of [null, 3, {}, { name: '' }]) expect(presetView(x)).toBeNull() })
  it('says what a view shows', () => expect(viewWords('level=campaigns&status=on&acos=40..&set=delivery')).toBe('Campaigns · 2 filters · delivery'))
})

it('the columns of keywords about what was sold are asked only when one of them is on', () => {
  const view = viewFromAddress(new URLSearchParams('level=keywords'))
  expect(linesQuery(view, {}).get('sets')).toBeNull()
  expect(linesQuery({ ...view, cols: ['match', 'units'] }, {}).get('sets')).toBe('orders')
  expect(linesQuery({ ...view, level: 'groups', cols: ['units'] }, {}).get('sets')).toBeNull()
})
