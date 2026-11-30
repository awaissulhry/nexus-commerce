import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { listContract, sheetContract } from './contract'
import { orderSubjects, type Reader } from './store'

/**
 * owr-s2-23 (S4's ask, shared-asks 2026-11-30 14:5x; design prod.js:80 "Your orders with it": `orderPic(o, 28)` + "Your order 11 ·
 * Spring kit 2026") — the portal orders list's rows, the pure halves (the database half and the brand wall:
 * portal-pictures.pg.vitest.test.ts "owr-s2-23"):
 *
 *   subject   an ORDER row says the subject of the Draft/Sent order it was confirmed from — ONE helper (store.ts orderSubjects) for
 *             the list and the order record: the newest decided request first; an order with none is absent (null on the row)
 *   picture   only with `pictures=true`: `{ small, styleCount }` from the ONE order picture rule (./pictures.ts orderPictures, the
 *             POST's answer); the contract strips everything else (never a file id, a style code or a file name)
 */

const row = listContract.response[200].shape.items.element.shape

describe('owr-s2-23 orderSubjects: an order’s subject, ONE rule for the list and the record', () => {
  it('no order: nothing is read', async () => {
    const findMany = vi.fn(async () => [])
    expect(await orderSubjects({ portalOrderRequest: { findMany } } as unknown as Reader, [])).toEqual(new Map())
    expect(findMany).not.toHaveBeenCalled()
  })

  it('the newest decided request it was confirmed from names it (the database orders them); an order without one is absent', async () => {
    // As the database answers `orderBy: [{ decidedAt: 'desc' }, { id: 'asc' }]`: o1's newest first, then its older one.
    const findMany = vi.fn(async () => [
      { id: 'r-new', salesOrderId: 'o1', subject: 'Made-up spring kit 2026' },
      { id: 'r-old', salesOrderId: 'o1', subject: 'Made-up first try' },
      { id: 'r-none', salesOrderId: 'o2', subject: null },
    ])
    const subjects = await orderSubjects({ portalOrderRequest: { findMany } } as unknown as Reader, ['o1', 'o2', 'o3'])
    expect(findMany).toHaveBeenCalledWith({ where: { salesOrderId: { in: ['o1', 'o2', 'o3'] } }, select: { id: true, salesOrderId: true, subject: true }, orderBy: [{ decidedAt: 'desc' }, { id: 'asc' }] })
    expect(subjects).toEqual(
      new Map([
        ['o1', { requestId: 'r-new', subject: 'Made-up spring kit 2026' }],
        ['o2', { requestId: 'r-none', subject: null }],
      ]),
    )
    expect(subjects.has('o3')).toBe(false)
  })

  it('the record and the list read it through this ONE helper (no second request read for an order’s subject)', () => {
    const orders = readFileSync(new URL('./orders.ts', import.meta.url), 'utf8')
    expect(orders).not.toMatch(/portalOrderRequest\.findFirst\(\{ where: \{ salesOrderId/)
    expect(orders.match(/await orderSubjects\(client, /g)).toHaveLength(2) // the list (every order) and the record (one)
    expect(orders).toContain('subject: read.subjects.get(order.id)?.subject ?? null')
  })
})

describe('owr-s2-23 the list’s contract: the subject on every row, the picture only when asked', () => {
  it('`pictures` is asked with true; an older web asks without it (false); any other word is refused; the sheet takes it too', () => {
    expect(listContract.querystring.parse({}).pictures).toBe('false')
    expect(listContract.querystring.parse({ pictures: 'true' }).pictures).toBe('true')
    expect(listContract.querystring.safeParse({ pictures: 'yes' }).success).toBe(false)
    expect(sheetContract.querystring.parse({ pictures: 'true', drafts: 'true' })).toMatchObject({ pictures: 'true', drafts: 'true' })
  })

  it('a row’s picture: absent, null, or its small address + styles — never a file id, a style code or a file name', () => {
    expect(row.picture.parse(undefined)).toBeUndefined()
    expect(row.picture.parse(null)).toBeNull()
    expect(row.picture.parse({ small: null, styleCount: 2 })).toEqual({ small: null, styleCount: 2 })
    const small = { url: 'https://files.example.com/small/one', expiresAt: '2026-11-30T10:01:00.000Z' }
    // The batch answer's other fields never leave through the row (the contract strips them).
    expect(row.picture.parse({ small, styleCount: 1, fileId: 'f-1', styleId: 's-1', styleCode: 'SEED-JKT-01', styleName: 'Made-up jacket', contentType: 'image/jpeg', originalName: 'front.jpg' })).toEqual({ small, styleCount: 1 })
    expect(row.picture.safeParse({ small }).success).toBe(false) // styleCount is part of it ("+N")
  })

  it('a row’s subject: the customer’s own words, or null', () => {
    expect(row.subject.parse('Made-up spring kit 2026')).toBe('Made-up spring kit 2026')
    expect(row.subject.parse(null)).toBeNull()
  })
})
