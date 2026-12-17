import { describe, expect, it, vi } from 'vitest'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { Reader } from './store'

/**
 * N15 "Not read" (owner round 2026-12-17, Session 3 PR 2): the customer's door says nothing new that the person cannot open — a file the brand
 * wall hides is left out and uncounted (platform/files/content-wall), a message counts only with the chat right. The whole way, on a real
 * database: ../portal-orders/order-page.pg (PP-2). Made-up ids; a stand-in database.
 */

const WALLED = 'file-walled'
vi.mock('../../../platform/files/content-wall', () => ({ contentWalledFor: async (_db: unknown, _partyId: string, ids: string[]) => new Set(ids.filter((id) => id === WALLED)) }))
vi.mock('../file-acts/acts', () => ({ ownersOf: async (_db: unknown, files: { id: string }[]) => new Map(files.map((file) => [file.id, { side: 'FACTORY' }])) }))

const { rowNewsFor } = await import('./seen')

const START = new Date('2026-12-01T08:00:00Z')
const LATER = new Date('2026-12-10T08:00:00Z')
const PARTY = 'party-a'
const file = (id: string) => ({ id, seriesId: null, recordType: 'SalesOrder', recordId: 'order-1', partyId: PARTY, companyId: 'company-1', createdAt: LATER, updatedAt: LATER, priced: false })
const none = { findMany: async () => [] }

const stand = (facts: { files?: string[]; message?: boolean }) => {
  const groupBy = vi.fn(async (_query: { where: { authorKind: unknown } }) => (facts.message ? [{ threadId: 'thread-1', _max: { at: LATER } }] : []))
  const db = {
    salesSettings: { aggregate: async () => ({ _max: { ordersUnreadSince: START } }) },
    user: { findUnique: async () => ({ createdAt: START }), findMany: async () => [] },
    portalOrderRequest: none,
    orderSeen: none,
    salesOrder: none,
    salesOrderLine: none,
    portalOrderRequestLine: none,
    storedFile: { findMany: async () => (facts.files ?? []).map(file) },
    thread: { findMany: async () => [{ id: 'thread-1', recordType: 'SalesOrder', recordId: 'order-1', companyId: 'company-1', siteId: null, partyId: PARTY }] },
    message: { groupBy },
  }
  return { db: db as unknown as Reader, groupBy }
}
const person = (permissions: string[]): Actor => ({ audience: 'partner', tenantId: 'tenant-1', partyId: PARTY, grants: [{ permissions: permissions as Actor['grants'][number]['permissions'], companies: ['company-1'], sites: [], parties: [PARTY] }] })
const read = async (db: Reader, permissions: string[]) => (await rowNewsFor(db, { door: 'portal', personId: 'person-1', preview: false, actor: person(permissions) }, [{ kind: 'ORDER', id: 'order-1', partyId: PARTY }])).get('order-1')

describe('N15 on the customer’s door', () => {
  it('a file the brand wall hides is no news: not bold, not counted; a file they may open is', async () => {
    expect(await read(stand({ files: [WALLED] }).db, ['threads.read'])).toEqual({ unread: false, newOrder: false, newFiles: 0 })
    expect(await read(stand({ files: [WALLED, 'file-1'] }).db, ['threads.read'])).toEqual({ unread: true, newOrder: false, newFiles: 1 })
  })
  it('a message makes the row bold only for a person who may read the chat; a floor message shown to them counts too', async () => {
    const may = stand({ message: true })
    expect(await read(may.db, ['threads.read'])).toMatchObject({ unread: true })
    expect(may.groupBy.mock.calls[0]![0].where).toMatchObject({ audience: 'PARTNER', eventKey: null, authorKind: { in: ['USER', 'WORKER'] } })
    const mayNot = stand({ message: true })
    expect(await read(mayNot.db, ['portal.salesOrders.view'])).toMatchObject({ unread: false })
    expect(mayNot.groupBy).not.toHaveBeenCalled()
  })
})
