/**
 * Contract C3 (Bulk operations DS-3, 2026-12-08) — the sheet's read address is a parameter.
 *
 * The studio passes none: its read and its read-back after a lost answer must be byte for byte the addresses it used
 * before (`masterSheetUrl`, and the same string the hook built by hand). Another host passes `read`: the page on screen
 * is `read.url()`, a read-back is `read.url(<the touched families>)` — a variation's family is its parent.
 *
 * Node has no React renderer, so only hook scheduling is replaced (as in `useMasterSheet.contentTokens.vitest.test.ts`);
 * the real hook, SheetWriter and bulk client run against a stubbed fetch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hooks = vi.hoisted(() => {
  type Slot = { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }
  const state = { slots: [] as Slot[], index: 0, effects: [] as Array<() => void> }
  const same = (a?: readonly unknown[], b?: readonly unknown[]) => !!a && !!b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]))
  const memo = (make: () => unknown, deps: readonly unknown[]) => {
    const index = state.index++, prior = state.slots[index]
    if (!prior || !same(prior.deps, deps)) state.slots[index] = { deps, value: make() }
    return state.slots[index].value
  }
  return { state, react: {
    useState: (initial: unknown) => {
      const index = state.index++
      if (!state.slots[index]) state.slots[index] = { value: typeof initial === 'function' ? (initial as () => unknown)() : initial }
      const slot = state.slots[index]
      return [slot.value, (next: unknown) => { slot.value = typeof next === 'function' ? (next as (old: unknown) => unknown)(slot.value) : next }]
    },
    useMemo: memo,
    useRef: (initial: unknown) => memo(() => ({ current: initial }), []),
    useCallback: (fn: unknown, deps: readonly unknown[]) => memo(() => fn, deps),
    useEffect: (run: () => void | (() => void), deps: readonly unknown[]) => {
      const index = state.index++, prior = state.slots[index]
      if (prior && same(prior.deps, deps)) return
      const slot: Slot = { deps }
      state.slots[index] = slot
      state.effects.push(() => { prior?.cleanup?.(); const cleanup = run(); if (cleanup) slot.cleanup = cleanup })
    },
  } }
})
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...hooks.react }))
vi.mock('@/lib/backend-url', () => ({ getBackendUrl: () => 'http://api.test' }))

import { compactSheetUrl, masterSheetUrl } from '../../sheetUrls'
import { channelScopeUrl, useChannelSheet } from '../channel/useChannelSheet'
import { touchedRootIds, useMasterSheet, type MasterSheetState, type UseMasterSheetOptions } from './useMasterSheet'
import type { StudioSheet } from './types'

let current: MasterSheetState
let reads: string[]
let loseSaves: boolean

const page = (): StudioSheet => ({
  family: { id: 'demo-parent' }, scope: { kind: 'master', label: 'Shared German', marketplace: 'DE', locale: 'de' },
  columns: [{ key: 'brand', writeField: 'brand', label: 'Brand', kind: 'text', group: 'content', storage: 'column', scope: 'global', requiredBy: [], editable: true }],
  rows: [
    { id: 'demo-parent', parentId: null, sku: 'DEMO', rowKind: 'parent', version: 3, values: { brand: { value: 'A', writeField: 'brand', writeTarget: 'master', writable: true, editable: true } } },
    { id: 'demo-child', parentId: 'demo-parent', sku: 'DEMO-S', rowKind: 'variant', version: 5, values: { brand: { value: 'A', writeField: 'brand', writeTarget: 'master', writable: true, editable: true } } },
  ],
  meta: { source: 'studio' },
} as unknown as StudioSheet)

const render = (opts: UseMasterSheetOptions) => {
  hooks.state.index = 0
  current = useMasterSheet(opts)
  for (const effect of hooks.state.effects.splice(0)) effect()
  return current
}
const settle = async (opts: UseMasterSheetOptions) => {
  for (let i = 0; i < 12; i++) { await Promise.resolve(); render(opts) }
  return current
}

beforeEach(() => {
  hooks.state.slots = []; hooks.state.effects = []; hooks.state.index = 0
  reads = []; loseSaves = false
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (!init?.method || init.method === 'GET') { reads.push(String(url)); return new Response(JSON.stringify(page())) }
    if (loseSaves) throw new TypeError('Failed to fetch')
    return new Response(JSON.stringify({ units: [] }))
  }))
})
afterEach(() => {
  for (const slot of hooks.state.slots) slot.cleanup?.()
  vi.unstubAllGlobals()
})

/** A save whose answer is lost: the writer reads the row back after its first 2 s wait. */
const loseAnEdit = async (opts: UseMasterSheetOptions, rowId: string) => {
  const row = current.sheet!.rows.find(r => r.id === rowId)!
  loseSaves = true
  current.writer.set(row.id, 'brand', 'B', { row })
  await current.writer.flush()
  await settle(opts)
  await new Promise(resolve => setTimeout(resolve, 2300))
  await settle(opts)
}

describe('the studio passes no read: its addresses are byte for byte as before', () => {
  it.each([[undefined], [['de', 'en']]] as const)('the page read and the read-back, languages %j', async locales => {
    const opts: UseMasterSheetOptions = { productId: 'demo-child', market: 'DE', locale: 'de', locales: locales ? [...locales] : undefined }
    render(opts); await settle(opts)
    expect(current.loading).toBe(false)
    const handBuilt = `http://api.test/api/products/demo-child/studio/sheet?market=DE&locale=de${locales ? `&locales=${encodeURIComponent(locales.join(','))}` : ''}`
    expect(handBuilt).toBe(masterSheetUrl('demo-child', 'DE', 'de', locales ? [...locales] : undefined))
    expect(reads).toEqual([compactSheetUrl(handBuilt)])
    await loseAnEdit(opts, 'demo-child')
    expect(reads.slice(1)[0]).toBe(handBuilt)
  }, 10_000)
})

describe('a host passes its own read', () => {
  it('reads the page with url() and reads back only the touched families', async () => {
    const url = vi.fn((rootIds?: readonly string[]) => `http://api.test/api/products/studio/sheet?market=DE${rootIds ? `&rootIds=${rootIds.join(',')}` : '&page=1&limit=25'}`)
    const opts: UseMasterSheetOptions = { read: { url }, market: 'DE', locale: 'de' }
    render(opts); await settle(opts)
    expect(current.loading).toBe(false)
    expect(reads).toEqual([compactSheetUrl('http://api.test/api/products/studio/sheet?market=DE&page=1&limit=25')])
    expect(url.mock.calls.every(call => call.length === 0)).toBe(true)
    await loseAnEdit(opts, 'demo-child')
    expect(url).toHaveBeenCalledWith(['demo-parent'])
    expect(reads.slice(1)[0]).toBe('http://api.test/api/products/studio/sheet?market=DE&rootIds=demo-parent')
  }, 10_000)
})

describe('touchedRootIds', () => {
  it('names each touched family once: a variation by its parent, a parent by itself, a row not held by its id', () => {
    expect(touchedRootIds([
      { rowId: 'c1', row: { id: 'c1', parentId: 'p1' } },
      { rowId: 'p1', row: { id: 'p1', parentId: null } },
      { rowId: 'c2', row: { id: 'c2', parentId: 'p2' } },
      { rowId: 'x', row: null },
    ])).toEqual(['p1', 'p2', 'x'])
  })
})

describe('the channel read', () => {
  const renderChannel = (opts: Parameters<typeof useChannelSheet>[0]) => {
    hooks.state.index = 0
    useChannelSheet(opts)
    for (const effect of hooks.state.effects.splice(0)) effect()
  }
  it('the studio passes no read: the address is channelScopeUrl, as before', () => {
    const opts = { productId: 'demo-child', channel: 'EBAY' as const, marketplace: 'IT', locale: 'it' }
    renderChannel(opts)
    expect(reads).toEqual([compactSheetUrl(channelScopeUrl(opts))])
    expect(channelScopeUrl(opts)).toBe('http://api.test/api/products/demo-child/studio/sheet?scope=channel&channel=EBAY&market=IT&locale=it')
  })
  it('a host passes its own read: the page is read.url()', () => {
    renderChannel({ read: { url: () => 'http://api.test/api/products/studio/sheet?channel=EBAY&market=IT&page=2' }, channel: 'EBAY', marketplace: 'IT' })
    expect(reads).toEqual([compactSheetUrl('http://api.test/api/products/studio/sheet?channel=EBAY&market=IT&page=2')])
  })
})
