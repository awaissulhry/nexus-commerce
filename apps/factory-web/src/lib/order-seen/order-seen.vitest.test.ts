import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../api/client'
import { MARK_MANY_MAX, markOrders } from './api'
import { rememberNewOrders, wasNewOrder } from './new-orders'
import { useOrderSeen } from './use-order-seen'

/**
 * N15 (owner round 2026-12-17, Session 3 PR 2; contract § 9.3): opening an order says "seen" ONCE; "Mark as not read" holds on the open page; the
 * office's preview of the portal says nothing. The hook runs here with a small React of its own (node, no DOM): `draw()` is one render,
 * an effect runs when its inputs changed.
 */
const react = vi.hoisted(() => {
  const cells: unknown[] = []
  let at = 0
  const same = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) => !!a && !!b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
  return {
    start: () => void (at = 0),
    reset: () => void (cells.length = 0),
    useState: (first: unknown) => {
      const index = at++
      if (!(index in cells)) cells[index] = first
      return [cells[index], (next: unknown) => void (cells[index] = next)]
    },
    useRef: (first: unknown) => {
      const index = at++
      if (!(index in cells)) cells[index] = { current: first }
      return cells[index]
    },
    useCallback: (fn: unknown) => fn,
    useEffect: (effect: () => void, deps: readonly unknown[]) => {
      const index = at++
      if (same(cells[index] as readonly unknown[] | undefined, deps)) return
      cells[index] = deps
      effect()
    },
  }
})
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useState: react.useState, useRef: react.useRef, useCallback: react.useCallback, useEffect: react.useEffect }))

const calls: string[] = []
let fails = false
const api = { post: async (path: string) => (calls.push(path), fails ? Promise.reject(new Error('offline')) : { marked: 1 }) } as unknown as ApiClient
const draw = (over: Partial<Parameters<typeof useOrderSeen>[0]> = {}) => {
  react.start()
  return useOrderSeen({ api, door: 'office', kind: 'ORDER', id: 'o-1', ready: true, enabled: true, ...over })
}

beforeEach(() => {
  react.reset()
  calls.length = 0
  fails = false
})

describe('N15: an order opened is read, once', () => {
  it('no call before the read is there; then one; none on later renders or live reads', () => {
    draw({ ready: false })
    expect(calls).toEqual([])
    draw()
    draw()
    draw({ ready: false })
    draw()
    expect(calls).toEqual(['/sales/orders/o-1/seen'])
  })
  it('each record on each door goes to its own route; another order opened in the same page: its own call', () => {
    draw({ kind: 'REQUEST' })
    draw({ kind: 'REQUEST', id: 'r-2' })
    react.reset()
    draw({ door: 'portal' })
    react.reset()
    draw({ door: 'portal', kind: 'REQUEST' })
    expect(calls).toEqual(['/sales/order-requests/o-1/seen', '/sales/order-requests/r-2/seen', '/portal/sales-orders/o-1/seen', '/portal/order-requests/o-1/seen'])
  })
  it('a preview (or a draft nobody sent) marks nothing and offers no mark', () => {
    expect(draw({ door: 'portal', enabled: false }).mark).toBeNull()
    draw({ door: 'portal', enabled: false })
    expect(calls).toEqual([])
  })
  it('"Mark as not read" is not undone by the open page; "Mark as read" takes it back', () => {
    draw()
    draw().mark!(true)
    expect(draw().unread).toBe(true)
    draw({ ready: false }) // a live read
    expect(draw().unread).toBe(true)
    expect(calls).toEqual(['/sales/orders/o-1/seen', '/sales/orders/o-1/unread'])
    draw().mark!(false)
    expect(draw().unread).toBe(false)
    expect(calls.at(-1)).toBe('/sales/orders/o-1/seen')
  })
  it('a mark that did not go through is taken back on the page (never a false "Not read")', async () => {
    draw()
    fails = true
    draw().mark!(true)
    expect(draw().unread).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(draw().unread).toBe(false)
  })
  it('a "New order" of the list is new on its page too, until it is read in the list', () => {
    rememberNewOrders([{ id: 'o-1', isNew: true }])
    draw()
    expect(draw().isNew).toBe(true)
    rememberNewOrders([{ id: 'o-1', isNew: false }])
    expect(wasNewOrder('o-1')).toBe(false)
  })
})

describe('N15: the bulk mark', () => {
  it('one call for the chosen rows, at most 100 ids, on each door', async () => {
    const sent: [string, number][] = []
    const many = { post: async (path: string, options: { body: { ids: string[] }; schema: { parse: (value: unknown) => unknown } }) => (sent.push([path, options.body.ids.length]), options.schema.parse({ marked: options.body.ids.length })) } as unknown as ApiClient
    const ids = Array.from({ length: 130 }, (_, n) => `o-${n}`)
    expect(await markOrders(many, 'office', ids, true)).toEqual({ marked: MARK_MANY_MAX })
    await markOrders(many, 'portal', ['o-1'], false)
    expect(sent).toEqual([['/sales/orders/unread-many', 100], ['/portal/sales-orders/seen-many', 1]])
  })
})
