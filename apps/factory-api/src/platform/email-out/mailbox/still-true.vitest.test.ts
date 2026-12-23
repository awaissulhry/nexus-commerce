import { describe, expect, it } from 'vitest'
import type { FactoryClient } from '@nexus/factory-db'
import { isOldMail, notTrueAnyMore, type WrittenMail } from './still-true'

/** The two answers a paper and an order give (the people and the money: still-true.pg.vitest.test.ts, on a real database). */

const WRITTEN = new Date('2026-12-20T09:00:00.000Z')
const NOW = new Date('2026-12-22T09:00:00.000Z')
const mail = (change: Partial<WrittenMail> = {}): WrittenMail => ({ id: 'm', to: ['ada@customer.example'], cc: [], bcc: [], threadId: null, messageId: 'w', recordType: 'SalesOrder', recordId: 'o', queuedAt: WRITTEN, ...change })
const later = new Date('2026-12-21T09:00:00.000Z')
const before = new Date('2026-12-19T09:00:00.000Z')

/** A stand-in for the few reads: the order, the purchase order, the attached paper (version 1) and its newest version. */
const db = (facts: { order?: { status: string; closedAt: Date | null }; purchase?: { status: string; cancelledAt: Date | null }; newerPaperAt?: Date }) =>
  ({
    salesOrder: { findUnique: async () => facts.order ?? { status: 'CONFIRMED', closedAt: null } },
    purchaseOrder: { findUnique: async () => facts.purchase ?? null },
    user: { findMany: async () => [] },
    emailOutbound: { findMany: async () => [] },
    message: { findUnique: async () => ({ attachmentFileIds: facts.newerPaperAt ? ['f1'] : [], bodyText: 'Hello.' }) },
    generatedDocument: {
      findMany: async () => [{ recordType: 'SalesOrder', recordId: 'o', fileId: 'f1', kind: 'PACKING_LIST', version: 1 }],
      findFirst: async ({ where }: { where: { createdAt: { gt: Date } } }) => (facts.newerPaperAt! > where.createdAt.gt ? { id: 'd2' } : null),
    },
  }) as unknown as FactoryClient

describe('a mail that waited', () => {
  it('is asked once it is older than ten minutes', () => {
    expect([isOldMail(mail(), new Date(WRITTEN.getTime() + 9 * 60_000)), isOldMail(mail(), new Date(WRITTEN.getTime() + 11 * 60_000))]).toEqual([false, true])
  })

  it('does not go when its order was cancelled after it was written; a mail about the cancellation does', async () => {
    expect(await notTrueAnyMore(db({}), mail(), NOW)).toBeNull()
    expect(await notTrueAnyMore(db({ order: { status: 'CANCELLED', closedAt: later } }), mail(), NOW)).toBe('RECORD_OVER')
    expect(await notTrueAnyMore(db({ order: { status: 'CANCELLED', closedAt: before } }), mail(), NOW)).toBeNull()
    expect(await notTrueAnyMore(db({ order: { status: 'CLOSED', closedAt: later } }), mail(), NOW)).toBeNull() // done, not called off
    expect(await notTrueAnyMore(db({ purchase: { status: 'CANCELLED', cancelledAt: later } }), mail({ recordType: 'PurchaseOrder' }), NOW)).toBe('RECORD_OVER')
  })

  it('does not go with a paper that has a newer version now; an old version sent on purpose does', async () => {
    expect(await notTrueAnyMore(db({ newerPaperAt: later }), mail(), NOW)).toBe('OLD_PAPER')
    expect(await notTrueAnyMore(db({ newerPaperAt: before }), mail(), NOW)).toBeNull()
  })
})
