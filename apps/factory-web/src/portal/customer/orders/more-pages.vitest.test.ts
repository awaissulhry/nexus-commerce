import { describe, expect, it } from 'vitest'
import { nextOffsetOf } from './list-view-model'

/**
 * "Show more" on Orders & requests: the server pages its orders and Sent orders by offset and sends the drafts beside its FIRST page
 * only, never counted (factory-api portal-orders/sheet.ts). The next page is asked by the server's own offset.
 */
const orders = Array.from({ length: 60 }, (_, at) => ({ kind: 'ORDER' as const, id: `o${at + 1}` }))
const drafts = [1, 2, 3].map((at) => ({ kind: 'DRAFT' as const, id: `d${at}` }))
const page = (offset: number): Row[] => [...(offset === 0 ? drafts : []), ...orders.slice(offset, offset + 50)]
type Row = { readonly kind: 'ORDER' | 'DRAFT'; readonly id: string }
const withPage = (rows: readonly Row[], next: readonly Row[]): Row[] => [...rows, ...next.filter((row) => !rows.some((old) => old.id === row.id))]

describe('Show more after a first page with drafts', () => {
  it('page 2 skips no order and repeats none, and "Show more" goes away after the last one', () => {
    const first = page(0)
    expect(nextOffsetOf(first)).toBe(50)
    expect(nextOffsetOf(first) < orders.length).toBe(true)
    const both = withPage(first, page(nextOffsetOf(first)))
    expect(both.filter((row) => row.kind === 'ORDER').map((row) => row.id)).toEqual(orders.map((row) => row.id))
    expect(nextOffsetOf(both) < orders.length).toBe(false)
  })

  it('the length of every row held (the old way) skipped as many orders as page 1 had drafts', () => {
    const first = page(0)
    const both = withPage(first, page(first.length))
    const missing = orders.filter((order) => !both.some((row) => row.id === order.id)).map((row) => row.id)
    expect(missing).toEqual(['o51', 'o52', 'o53'])
  })
})
