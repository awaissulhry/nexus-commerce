/**
 * Bulk operations PAGE-1 (2026-12-08) — the sender of one sheet operation is a parameter (`post`).
 *
 * The studio passes none: an operation leaves as ONE `POST /api/products/bulk-save` whose body is exactly
 * `{ operationId, units }` (no other key, so no `startDrafts`), as before. A host that passes `post` gets the operation's
 * id and units, and the default sender is not called.
 *
 * Node has no React renderer, so only hook scheduling is replaced (as in `useMasterSheet.readUrl.vitest.test.ts`); the
 * real hook, SheetWriter and bulk batching run against a stubbed fetch.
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

import { useMasterSheet, type MasterSheetState, type UseMasterSheetOptions } from './useMasterSheet'
import type { StudioSheet } from './types'

let current: MasterSheetState
let posts: Array<{ url: string; body: string }>

const cell = (value: string) => ({ value, writeField: 'brand', writeTarget: 'master', writable: true, editable: true })
const page = (): StudioSheet => ({
  family: { id: 'demo-parent' }, scope: { kind: 'master', label: 'Shared Italian', marketplace: 'IT', locale: 'it' },
  columns: [{ key: 'brand', writeField: 'brand', label: 'Brand', kind: 'text', group: 'content', storage: 'column', scope: 'global', requiredBy: [], editable: true }],
  rows: [
    { id: 'demo-parent', parentId: null, sku: 'DEMO', rowKind: 'parent', version: 3, values: { brand: cell('A') } },
    { id: 'demo-child', parentId: 'demo-parent', sku: 'DEMO-S', rowKind: 'variant', version: 5, values: { brand: cell('A') } },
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
  posts = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (!init?.method || init.method === 'GET') return new Response(JSON.stringify(page()))
    posts.push({ url: String(url), body: String(init.body) })
    const { units } = JSON.parse(String(init.body)) as { units: Array<{ key: string }> }
    return new Response(JSON.stringify({ units: units.map(unit => ({ key: unit.key, status: 200, body: { updated: 1 } })) }))
  }))
})
afterEach(() => {
  for (const slot of hooks.state.slots) slot.cleanup?.()
  vi.unstubAllGlobals()
})

/** One operation (a fill of two rows): both rows leave together. */
const fillTwoRows = async (opts: UseMasterSheetOptions) => {
  render(opts); await settle(opts)
  const rows = current.sheet!.rows
  current.writer.beginOperation()
  for (const row of rows) current.writer.set(row.id, 'brand', 'B', { row })
  current.writer.endOperation()
  await current.writer.flush()
  await settle(opts)
}

describe('the studio passes no post: the operation leaves as before', () => {
  it('one POST /api/products/bulk-save, body exactly { operationId, units, source: "studio" } (HIST-2b: the page that made the save)', async () => {
    await fillTwoRows({ productId: 'demo-child', market: 'IT', locale: 'it' })
    expect(posts).toHaveLength(1)
    expect(posts[0].url).toBe('http://api.test/api/products/bulk-save')
    const body = JSON.parse(posts[0].body) as { operationId: string; units: Array<{ key: string }> }
    expect(Object.keys(body)).toEqual(['operationId', 'units', 'source'])
    expect(posts[0].body).toBe(JSON.stringify({ operationId: body.operationId, units: body.units, source: 'studio' }))
    expect(body.units).toHaveLength(2)
  }, 10_000)
})

describe('a host passes its own post', () => {
  it('gets the operation id and its units; the default sender is not called', async () => {
    const post = vi.fn(async (_operationId: string, units: Array<{ key: string }>) => ({
      status: 200, ok: true, json: async () => ({ units: units.map(unit => ({ key: unit.key, status: 200, body: { updated: 1 } })) }),
    }))
    await fillTwoRows({ read: { url: () => 'http://api.test/api/products/studio/sheet?market=IT' }, market: 'IT', locale: 'it', post })
    expect(post).toHaveBeenCalledTimes(1)
    expect(post.mock.calls[0][1]).toHaveLength(2)
    expect(posts).toEqual([])
  }, 10_000)
})
