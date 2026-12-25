/** What the browser keeps of a business: never in another business, never for another person, gone after a sign-out. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetBrowserPerson, setBrowserUserId } from './browser-identity'
import { forgetKept, keptLong, keptTab, unsavedDrafts, UNSAVED } from './kept'

function memory(): Storage {
  const kept = new Map<string, string>()
  return { get length() { return kept.size }, key: (i) => [...kept.keys()][i] ?? null, getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k), clear: () => kept.clear() }
}
let long: Storage, tab: Storage
/** The same browser, another business in the address. */
const at = (business: string | null) => vi.stubGlobal('window', { location: { pathname: business ? `/w/${business}/products` : '/profiles' }, localStorage: long, sessionStorage: tab })
const names = (store: Storage) => Array.from({ length: store.length }, (_, i) => store.key(i))

beforeEach(() => { long = memory(); tab = memory(); at('business_a'); setBrowserUserId('ann') })
afterEach(() => { forgetBrowserPerson(); vi.unstubAllGlobals() })

describe('what is kept of a business', () => {
  it.each([['keptLong', keptLong], ['keptTab', keptTab]] as const)('%s: one business never sees what another one kept', (_, kept) => {
    expect(kept.set('file', 'rows of A')).toBe(true)
    at('business_b')
    expect(kept.get('file')).toBeNull()
    expect(kept.names('fi')).toEqual([])
    kept.set('file', 'rows of B'); kept.drop('file')
    at('business_a')
    expect(kept.get('file')).toBe('rows of A')
    expect(kept.names('fi')).toEqual(['file'])
  })

  it('one person never sees what another one kept at the same computer', () => {
    keptLong.set('file', 'rows of Ann')
    setBrowserUserId('ben')
    expect(keptLong.get('file')).toBeNull()
  })

  it('finds it again after the session ended and before the next one is read', () => {
    keptLong.set('file', 'rows of Ann')
    setBrowserUserId(null)
    expect(keptLong.get('file')).toBe('rows of Ann')
  })

  it('reads a choice from before the business stood in the name until this business has its own', () => {
    long.setItem('last-market', 'DE')
    expect(keptLong.get('last-market')).toBeNull()
    expect(keptLong.get('last-market', 'last-market')).toBe('DE')
    keptLong.set('last-market', 'IT')
    expect(keptLong.get('last-market', 'last-market')).toBe('IT')
  })

  it('never throws where the browser keeps nothing', () => {
    const closed = { get length(): number { throw new Error('closed') }, key: () => { throw new Error('closed') }, getItem: () => { throw new Error('closed') }, setItem: () => { throw new Error('closed') }, removeItem: () => { throw new Error('closed') } }
    vi.stubGlobal('window', { location: { pathname: '/w/business_a' }, localStorage: closed, get sessionStorage() { throw new Error('closed') } })
    for (const kept of [keptLong, keptTab]) { expect(kept.get('a', 'b')).toBeNull(); expect(kept.set('a', '1')).toBe(false); expect(kept.drop('a')).toBe(false); expect(kept.names('')).toEqual([]) }
    expect(unsavedDrafts()).toBe(0)
    expect(() => forgetKept()).not.toThrow()
  })
})

it('a full store gives up copies of what the server has, in every business, before typed rows are lost', () => {
  keptLong.set('ff-manifest-IT-JACKET', 'copy'); at('business_b'); keptLong.set('ff-asin-cache-IT', 'copy'); keptLong.set('file', 'rows of B'); long.setItem('ff-manifest-DE-PANTS', 'old copy')
  const room = long.length, set = long.setItem
  long.setItem = (name, value) => { if (long.length >= room && long.getItem(name) === null) throw new Error('QuotaExceededError'); set(name, value) }
  expect(keptLong.set(`${UNSAVED}ebay-file:IT`, 'typed')).toBe(true)
  expect(names(long).filter((name) => /manifest|asin/.test(name ?? ''))).toEqual([])
  expect([keptLong.get('file'), keptLong.get(`${UNSAVED}ebay-file:IT`)]).toEqual(['rows of B', 'typed'])
})

describe('signing out', () => {
  it('counts what is unsaved in every business of this person, and no sheet that nobody typed in', () => {
    keptLong.set(`${UNSAVED}ebay-file:IT`, JSON.stringify({ v: 1, rows: [{ _dirty: true }] }))
    keptLong.set(`${UNSAVED}amazon-file:IT-JACKET`, JSON.stringify([{ sku: 'read only' }]))
    at('business_b')
    keptLong.set(`${UNSAVED}amazon-file:IT-JACKET`, JSON.stringify([{ sku: 'typed', _dirty: true }]))
    keptTab.set(`${UNSAVED}shopify:/x`, JSON.stringify({ draft: {} }))
    long.setItem('ff-rows-DE-PANTS', JSON.stringify([{ sku: 'old', _isNew: true }]))
    long.setItem('ff-rows-DE-GLOVES', JSON.stringify([{ sku: 'old' }]))
    at(null)
    expect(unsavedDrafts()).toBe(4)
    setBrowserUserId('ben')
    expect(unsavedDrafts()).toBe(1)
  })

  it('takes the content of all businesses along, old names too; the taste and what another person kept stay', () => {
    long.setItem('nexus:theme', 'dark'); long.setItem('nexus.rail.pinned', '1')
    setBrowserUserId('ben'); keptLong.set('file', 'rows of Ben'); const ben = names(long).find((name) => name?.includes('ben'))
    setBrowserUserId('ann')
    keptLong.set('file', 'a'); keptTab.set('import', 'a'); at('business_b'); keptLong.set('file', 'b')
    for (const name of ['ff-ebay-draft-IT', 'ff-rows-IT-JACKET', 'ff-asin-cache-IT', 'ff-versions-IT-JACKET', 'nexus_recent', 'nds-grid:/orders:v1']) long.setItem(name, '1')
    tab.setItem('nexus.stockImport.session', '{}')
    forgetKept()
    expect(names(long).sort()).toEqual([ben, 'nexus.rail.pinned', 'nexus:theme'].sort())
    expect(names(tab)).toEqual([])
  })
})
