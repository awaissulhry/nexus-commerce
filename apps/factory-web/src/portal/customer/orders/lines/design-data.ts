import type { ApiClient } from '../../../../lib/api/client'
import type { Typed } from '../../../../lib/lines-grid/order/typed'
import type { OwnColumnsPort } from '../../../../lib/order-lines'
import type { OrderRecord } from '../api'
import { NOW, rulesOf } from '../design-data'
import type { PortalLinesHost } from './PortalLines'

/** Session 2 PR 4 — the customer's Lines tab with made-up data (the design index and the tests): no server is ever asked. */
const NO_ASKS = { asOf: new Date(NOW).toISOString(), newLines: { possible: true, words: null }, asks: [] }

export function linesHostOf(record: OrderRecord, over: Partial<PortalLinesHost> = {}): PortalLinesHost {
  const api = { get: (path: string) => (path.endsWith('/line-asks') ? Promise.resolve({ ...NO_ASKS, orderId: record.order.id }) : Promise.reject(new Error('made-up data'))) } as unknown as ApiClient
  return {
    api,
    orderId: record.order.id,
    record,
    rules: { state: 'ready', read: rulesOf() },
    typed: [],
    setTyped: () => undefined,
    onCount: () => undefined,
    priceCheck: { model: null, saveLine: async () => null },
    may: { ask: true, own: true },
    stopped: null,
    customer: 'Seed Racing',
    ownPort: {} as OwnColumnsPort,
    refreshKey: '',
    reread: async () => undefined,
    onAsked: () => undefined,
    onTakeOutLines: () => undefined,
    onFiles: () => undefined,
    onWaiting: () => undefined,
    onMockup: () => undefined,
    ...over,
  }
}

/** Two pieces more typed on the order's first line with a size, not asked yet. */
export function typedPieces(record: OrderRecord): Typed {
  const line = record.lines.find((entry) => entry.sizes.some((size) => size.size !== null && size.ordered > 0))!
  const size = line.sizes.find((entry) => entry.size !== null && entry.ordered > 0)!
  return [[{ key: `${line.id}~${size.size}`, cells: { pieces: { kind: 'number', value: size.ordered + 2 } } }]]
}
