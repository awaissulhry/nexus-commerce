/**
 * Bulk operations PAGE-3a (2026-12-08) — the channel writer moved out of `useChannelSheetAdapter` into
 * `useChannelSheetWriter` must send exactly what the adapter sent. Pinned on the wire: an eBay title edit and an Amazon offer
 * price edit, each written once through the OLD construction (the adapter's writer before the move, rebuilt here from the
 * same parts: `commitChannelRow` for one row, `runBulkOperation` with Shopify's ordered post for an operation) and once
 * through the NEW hook — the request URLs and bodies are the same (the operation's random id aside).
 *
 * Node has no React renderer, so only hook scheduling is replaced (as in `../master/useMasterSheet.readUrl.vitest.test.ts`).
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

import { CellSaveTracker, SheetWriter, type SheetWriteRequest } from '@/design-system/grid'
import { newOperationId, runBulkOperation } from '@/design-system/grid/sheet/sheetOperation'
import { createShopifyBulkPost, orderShopifyColumnRequests } from '../../shopify/channelSheetWriter'
import { preserveContentVersions } from '../contentVersions'
import { commitChannelRow } from './useChannelSheet'
import { useChannelSheetWriter, type ChannelSheetWriterInput } from './useChannelSheetWriter'
import type { ChannelScopeChannel, ChannelSheetRow, SheetColumn, StudioCellValue } from './types'

const cell = (over: Partial<StudioCellValue>): StudioCellValue => ({
  value: 'x', source: 'master', inheritedFrom: null, inherited: false, layer: 'master', pinned: false, follows: null, editable: true,
  linkGroupId: null, mapped: null, writeField: 'material', writeTarget: 'channelListing', writeVerb: 'channel', affectsAllChannels: false, writable: true,
  ...over,
}) as unknown as StudioCellValue

interface Case { name: string; channel: ChannelScopeChannel; colId: string; kind: string; value: unknown; row: ChannelSheetRow }
const CASES: Case[] = [
  {
    name: 'an eBay title edit', channel: 'EBAY', colId: 'ebay_title', kind: 'longtext', value: 'Giacca da moto DEMO',
    row: { id: 'p1', rowId: 'primary:p1', sku: 'DEMO-M', rowKind: 'variant', aliasId: null, version: 7, listing: { id: 'l1', version: 82 },
      values: { ebay_title: cell({ value: 'Old title', writeField: 'ebay_title', writeTarget: 'channelListing', writeVerb: 'master' }) } } as unknown as ChannelSheetRow,
  },
  {
    name: 'an Amazon offer price edit', channel: 'AMAZON', colId: 'price', kind: 'number', value: 59.9,
    row: { id: 'p2', rowId: 'primary:p2', sku: 'DEMO-L', rowKind: 'variant', aliasId: null, version: 4, listing: { id: 'l2', version: 12 },
      values: { price: cell({ value: 49.9, writeField: 'price', writeTarget: 'channelListing', writeVerb: 'channel' }) } } as unknown as ChannelSheetRow,
  },
]

let sent: Array<{ url: string; method: string; body: unknown }>
beforeEach(() => {
  hooks.state.slots = []; hooks.state.effects = []; hooks.state.index = 0
  sent = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) as { units?: Array<{ key: string }> } : null
    sent.push({ url: String(url), method: init?.method ?? 'GET', body })
    const units = body?.units?.map((unit) => ({ key: unit.key, status: 200, body: { updated: 1, currentVersion: 9 } })) ?? []
    return new Response(JSON.stringify({ units, updated: 1, currentVersion: 9 }), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
})
afterEach(() => {
  for (const slot of hooks.state.slots) slot.cleanup?.()
  vi.unstubAllGlobals()
})

/** The request without its random parts: the operation id (and anything derived from it). */
const wire = () => JSON.parse(JSON.stringify(sent).replace(/"operationId":"[^"]+"/g, '"operationId":"<op>"').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')) as typeof sent

const columnsOf = (c: Case): SheetColumn[] => [{ key: c.colId, writeField: c.colId, label: c.colId, kind: c.kind } as unknown as SheetColumn]

/** The adapter's writer BEFORE the move, rebuilt from its own parts (the options that shape a request). */
function oldWriter(c: Case, tracker: CellSaveTracker): SheetWriter<ChannelSheetRow> {
  const coord = { channel: c.channel, marketplace: 'IT', accountId: 'acc-1', locale: 'it' }
  const commitOne = (req: SheetWriteRequest<ChannelSheetRow>, bulkSend?: Parameters<typeof commitChannelRow>[1]['bulkSend']) => commitChannelRow(req, {
    ...coord, kindOf: (colId) => columnsOf(c).find((col) => col.key === colId)?.kind, familyRows: () => [c.row], onListingsCreated: () => undefined, bulkSend,
    onProductVersionsChanged: () => undefined, columnOf: (colId) => columnsOf(c).find((col) => col.key === colId), onStored: () => undefined, onFamilyChanged: () => undefined,
  })
  const writer: SheetWriter<ChannelSheetRow> = new SheetWriter<ChannelSheetRow>({
    mergeRow: preserveContentVersions, tracker, getApi: () => null,
    commit: (req) => commitOne(req),
    commitBatch: (requests) => runBulkOperation(orderShopifyColumnRequests(requests), commitOne, { retrySignal: writer.retrySignal,
      post: createShopifyBulkPost(newOperationId(), { signal: writer.retrySignal }) }),
    readBack: async () => null,
  })
  return writer
}

function newWriter(c: Case, tracker: CellSaveTracker): SheetWriter<ChannelSheetRow> {
  const input: ChannelSheetWriterInput = {
    channel: c.channel, marketplace: 'IT', accountId: 'acc-1', locale: 'it', writeInstanceId: 'w1', tracker, getGridApi: () => null,
    dataRef: { current: { columns: columnsOf(c) } }, rowsRef: { current: [c.row] },
    reporterRef: { current: { pending: () => undefined, resolved: () => undefined } }, savedAtRef: { current: () => undefined },
    onListingsCreatedRef: { current: () => undefined }, onMasterTouched: () => undefined, refreshReadinessSoonRef: { current: () => undefined },
    quietRefresh: async () => true, onRefused: () => undefined, readBackUrl: () => 'http://api.test/read-back',
  }
  hooks.state.index = 0
  const { writer } = useChannelSheetWriter(input)
  for (const effect of hooks.state.effects.splice(0)) effect()
  return writer
}

async function writeOnce(writer: SheetWriter<ChannelSheetRow>, c: Case) {
  const row = structuredClone(c.row)
  writer.seed([{ id: row.rowId, version: row.version, row }])
  writer.set(row.rowId, c.colId, c.value, { row })
  await writer.flush()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('the channel writer sends what the adapter sent before the move', () => {
  it.each(CASES)('$name: the same requests, old and new', async (c) => {
    await writeOnce(oldWriter(c, new CellSaveTracker()), c)
    const before = wire()
    expect(before.length).toBeGreaterThan(0)
    // Not an empty pin: the operation left as one bulk-save that carries the edited field and value.
    const save = before.find((request) => request.method === 'POST' && request.url.endsWith('/api/products/bulk-save'))
    const unit = (save?.body as { units?: Array<{ changes?: Array<{ field?: string; value?: unknown }> }> } | undefined)?.units?.[0]
    expect(unit?.changes?.[0]).toMatchObject({ field: c.colId, value: c.value })
    sent = []
    await writeOnce(newWriter(c, new CellSaveTracker()), c)
    expect(wire()).toEqual(before)
  }, 10_000)

  it('a host that passes its own post sends through it (the studio passes none)', async () => {
    const c = CASES[0]
    const post = vi.fn(async (_id: string, units: Array<{ key: string }>) => ({ status: 200, ok: true, json: async () => ({ units: units.map((unit) => ({ key: unit.key, status: 200, body: { updated: 1 } })) }) }))
    const tracker = new CellSaveTracker()
    hooks.state.index = 0
    const { writer } = useChannelSheetWriter({
      channel: c.channel, marketplace: 'IT', accountId: 'acc-1', locale: 'it', writeInstanceId: 'w1', tracker, getGridApi: () => null,
      dataRef: { current: { columns: columnsOf(c) } }, rowsRef: { current: [c.row] }, reporterRef: { current: { pending: () => undefined, resolved: () => undefined } },
      savedAtRef: { current: () => undefined }, onListingsCreatedRef: { current: () => undefined }, onMasterTouched: () => undefined,
      refreshReadinessSoonRef: { current: () => undefined }, quietRefresh: async () => true, onRefused: () => undefined, readBackUrl: () => 'http://api.test/read-back',
      post: () => post,
    })
    await writeOnce(writer, c)
    expect(post).toHaveBeenCalledTimes(1)
    expect(sent.filter((request) => request.method === 'POST')).toEqual([])
  }, 10_000)
})
