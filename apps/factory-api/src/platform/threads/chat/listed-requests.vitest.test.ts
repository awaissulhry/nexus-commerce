import { describe, expect, it } from 'vitest'
import { listedRequestWhere, listedRequests, offeredRequestIds } from './listed-requests'

/** The sent orders whose chat stands in the lists of both sides (./listed-requests.ts); the walls and the reads: ./portal-conversations.pg, ./conversations.pg. */
const today = new Date()
const day = (days: number) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days))
const quote = (id: string, status: string, until: Date | null = day(5)) => ({ id, companyId: 'c', partyId: 'p', contactId: null, status, customerSeq: 3, versions: until ? [{ validUntil: until, sentAt: day(-3) }] : [] })

/** A made-up reader: it answers what is asked of the quotes and orders, and keeps the wheres it was given. */
function reader(rows: { id: string; quoteId: string | null }[], quotes: ReturnType<typeof quote>[], ordered: string[] = []) {
  const wheres: unknown[] = []
  const db = {
    portalOrderRequest: { findMany: async ({ where }: { where: unknown }) => (wheres.push(where), rows) },
    quote: { findMany: async () => quotes },
    company: { findMany: async () => [{ id: 'c', timezone: 'Europe/Rome' }] },
    salesOrder: { findMany: async () => ordered.map((quoteId) => ({ id: `order-of-${quoteId}`, quoteVersion: { quoteId } })) },
  }
  return { db: db as unknown as Parameters<typeof offeredRequestIds>[0], wheres }
}

describe('the chat of a sent order that was answered with an offer', () => {
  it('stands while the offer is made, waits, or was said yes to and its order is not made yet; not after', async () => {
    const states = { made: 'DRAFT', waits: 'SENT', yes: 'ACCEPTED', no: 'DECLINED', back: 'CANCELLED', over: 'EXPIRED' }
    const rows = [...Object.keys(states), 'late', 'ordered', 'none'].map((id) => ({ id, quoteId: id === 'none' ? null : `q-${id}` }))
    const quotes = [...Object.entries(states).map(([id, status]) => quote(`q-${id}`, status)), quote('q-late', 'SENT', day(-2)), quote('q-ordered', 'ACCEPTED')]
    expect(await offeredRequestIds(reader(rows, quotes, ['q-ordered']).db)).toEqual(['made', 'waits', 'yes'])
  })
  it('a refused, a taken back or an ordered one is in no list; a draft only where the reader keeps drafts', () => {
    const open = { status: 'SENT', salesOrderId: null }
    expect(listedRequestWhere(['a'])).toEqual({ OR: [open, { id: { in: ['a'] } }] })
    expect(listedRequestWhere([], { partyId: 'p' })).toEqual({ OR: [open, { id: { in: [] } }, { AND: [{ status: 'DRAFT', discardAt: null, salesOrderId: null }, { partyId: 'p' }] }] })
  })
  it('asks nothing for no request', async () => {
    const { db, wheres } = reader([], [])
    expect([await listedRequests(db, []), wheres]).toEqual([new Set(), []])
  })
})
