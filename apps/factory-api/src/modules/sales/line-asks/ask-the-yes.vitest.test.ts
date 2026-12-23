import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customerAsked } from '@nexus/factory-domain/sales/amendments/amendments'
import type { CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { askRevisedInCommand, type RevisedAsk } from '../orders/ask-revised'
import { confirmAsksContract } from './contract'

/**
 * s2-lines-tabs: a Confirm of new lines that raises the total asks the customer for its yes, once (the whole way, with the command, the
 * portal and the wall: ask-the-yes.pg). Every name and number is made up.
 */

const written: Record<string, any>[] = []
const takenBack: { id: string; reason: string | null }[] = []
vi.mock('../../../platform/approvals-out/office', () => ({
  writeAskInCommand: async (_tools: unknown, ask: Record<string, any>) => (written.push(ask), null),
  withdrawOpenInCancel: async (_tools: unknown, id: string, _by: unknown, reason: string | null) => (takenBack.push({ id, reason }), true),
}))

const UUID = '00000000-0000-4000-8000-000000000001'
const NOW = new Date('2026-12-17T10:00:00Z')
const CONTEXT = { audience: 'office', tenantId: 'tenant-1', actorId: 'person-1' } as unknown as OfficeContext
const ASK: RevisedAsk = { quiet: false, requestId: 'ask-new', linkId: 'link-1', token: 'made-up-token', to: null, contactId: null, locale: 'en', timeZone: 'Europe/Rome', companyName: 'Made-up Leather', sender: null }

/** An order at revision 2 (its amendments a1, a2), waiting or not, with these asks of a changed order still open. */
function order(waits: boolean, open: readonly { id: string; recordId: string }[]) {
  const amendments = [1, 2].map((revision) => ({ id: `a${revision}`, revision, order: { number: 'SO-1', customerSeq: 7 } }))
  const tx = {
    salesOrder: { findUniqueOrThrow: async () => ({ number: 'SO-1', companyId: 'company-1', partyId: 'customer-1', status: 'CONFIRMED', reapprovalNeededAt: waits ? NOW : null }) },
    salesOrderAmendment: { findFirst: async () => amendments[1], findMany: async () => amendments },
    approvalRequest: { findMany: async () => open },
  }
  return { now: NOW, tx: new Proxy(tx, { get: (known, name) => (known as Record<string | symbol, unknown>)[name] ?? { findMany: async () => [], findFirst: async () => null } }) } as unknown as CommandTools
}

beforeEach(() => {
  written.length = 0
  takenBack.length = 0
})

describe('the yes to the new total after a Confirm of new lines', () => {
  it('only the total decides: up is asked; no price yet, or price 0, is not; the office sends no tick', () => {
    expect(customerAsked(undefined, { netBefore: 40_000, netAfter: 60_000 })).toBe(true)
    expect(customerAsked(undefined, { netBefore: 40_000, netAfter: 40_000 })).toBe(false)
    const body = { asks: [{ askId: UUID, version: 1 }, { askId: UUID.replace(/1$/, '2'), version: 1 }] }
    expect(confirmAsksContract.body!.safeParse(body).success).toBe(true)
    expect(confirmAsksContract.body!.safeParse({ ...body, askCustomer: false }).success).toBe(false)
  })

  it('the order waits: ONE ask on its newest version, the older ask still open taken back, no amount in the words', async () => {
    expect(await askRevisedInCommand(order(true, [{ id: 'ask-old', recordId: 'a1' }]), CONTEXT, 'order-1', ASK)).toMatchObject({ requestId: 'ask-new' })
    expect(takenBack.map((row) => row.id)).toEqual(['ask-old'])
    expect(written).toMatchObject([{ kind: 'REVISED_ORDER', recordId: 'a2', partyId: 'customer-1' }])
    expect(JSON.stringify([written, takenBack])).not.toMatch(/€|EUR|\d+[.,]\d\d\b|netAmount|grossAmount/)
  })

  it('the total did not go up and nothing waited: nobody is asked; a version asked already is not asked twice', async () => {
    expect(await askRevisedInCommand(order(false, []), CONTEXT, 'order-1', ASK)).toBeNull()
    expect(await askRevisedInCommand(order(true, [{ id: 'ask-now', recordId: 'a2' }]), CONTEXT, 'order-1', ASK)).toBeNull()
    expect([written, takenBack]).toEqual([[], []])
  })

  it('a quiet ask says so to the writer (its mail and its notice wait ten minutes); one at once does not', async () => {
    await askRevisedInCommand(order(true, []), CONTEXT, 'order-1', { ...ASK, quiet: true })
    await askRevisedInCommand(order(true, []), CONTEXT, 'order-1', ASK)
    expect(written.map((ask) => ask.quiet)).toEqual([true, false])
  })
})
