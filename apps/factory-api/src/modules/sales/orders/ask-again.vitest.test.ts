import { beforeEach, describe, expect, it, vi } from 'vitest'
import { snapshotOf, type OrderSnapshot } from '@nexus/factory-domain/sales/amendments/amendments'
import type { CommandCaller, CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { askAgainStep, type WhoAsks } from './ask-again'
import type { OrderRow } from './store'

/**
 * An order that waits for the customer's yes and then changes again: who is asked, what is taken back, and when the order stops waiting
 * (the whole way on a database: line-asks/ask-the-yes.pg). Every name and number is made up.
 */

const written: Record<string, any>[] = []
const takenBack: { id: string; reason: string | null }[] = []
vi.mock('../../../platform/approvals-out/office', () => ({
  writeAskInCommand: async (_tools: unknown, ask: Record<string, any>) => (written.push(ask), null),
  withdrawOpenInCancel: async (_tools: unknown, id: string, _by: unknown, reason: string | null) => (takenBack.push({ id, reason }), true),
}))

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NOW = new Date('2026-12-17T10:00:00Z')
const CONTEXT = { audience: 'office', tenantId: uuid(1), actorId: uuid(2) } as unknown as OfficeContext
const AMOUNT = /€|EUR|\d+[.,]\d\d\b/

/** The order at a price: one line of 10 pieces. */
const at = (price: number, pieces = 10): OrderSnapshot =>
  snapshotOf({ customerRef: null, requestedDate: null, promiseDate: null, paymentTerms: null, currency: 'EUR', taxMode: 'IT_B2B', netAmount: price * pieces * 100, vatAmount: 0, grossAmount: price * pieces * 100 }, [
    { id: 'L1', seq: 10, kind: 'SIZE_GRID', styleId: 'S', colourwayId: 'C', description: null, note: null, quantity: pieces, unitPrice: String(price), netAmount: price * pieces * 100, vatRatePct: '22.00', vatAmount: 0, closedShortQuantity: null, sizes: [{ size: '52', quantity: pieces, unitPrice: null }] },
  ])

/**
 * An order whose versions are these (accepted: the first), with the ask of `openOn` still open; the act under test made the newest
 * version. `waits`: whether the order still waits once the act has written it.
 */
async function change(versions: readonly OrderSnapshot[], who: WhoAsks, more: { readonly openOn?: number; readonly waits?: boolean; readonly waitedBefore?: boolean; readonly putBack?: number; readonly theirs?: string } = {}) {
  const { openOn = 1, waits = true, waitedBefore = true } = more
  const rows = versions.slice(1).map((after, index) => ({ id: `a${index + 1}`, revision: index + 1, reason: '', before: versions[index]!, after, reacceptanceNeeded: after.header.netAmount > versions[index]!.header.netAmount, priceDeltaLines: null, feeAmount: null, depositRequestId: null, order: { number: 'SO-1', customerSeq: 7 } }))
  const cleared: unknown[] = []
  const audits: Record<string, any>[] = []
  const none = { findMany: async () => [], findUnique: async () => null, findFirst: async () => null }
  const tables: Record<string, unknown> = {
    salesOrder: {
      findUniqueOrThrow: async () => ({ id: 'order-1', number: 'SO-1', companyId: 'company-1', partyId: uuid(3), currency: 'EUR', taxMode: 'IT_B2B', status: 'CONFIRMED', reapprovalNeededAt: waits ? NOW : null }),
      update: async (write: unknown) => (cleared.push(write), {}),
    },
    salesOrderAmendment: { findFirst: async () => rows.at(-1), findMany: async () => rows },
    approvalRequest: { findMany: async (query: Record<string, any>) => (openOn === 0 ? [] : [{ id: 'ask-old', recordId: `a${openOn}`, status: query ? 'OPEN' : '' }]) },
    orderBrandPrice: { findMany: async () => (more.theirs ? [{ salesOrderLineId: 'L1', unitPrice: more.theirs, netAmount: null, currency: 'EUR' }] : []) },
  }
  const db = new Proxy(tables, { get: (known, name) => known[name as string] ?? none })
  const caller = { withClient: async (read: (client: unknown) => unknown) => read(db) } as unknown as CommandCaller
  const order = { id: 'order-1', companyId: 'company-1', partyId: uuid(3), reapprovalNeededAt: waitedBefore ? NOW : null } as unknown as OrderRow
  const step = await askAgainStep(caller, CONTEXT, order, who)
  await step?.({ now: NOW, tx: db, audit: (row: Record<string, any>) => audits.push(row) } as unknown as CommandTools, more.putBack === undefined ? undefined : { putBack: more.putBack })
  return { step, stopped: cleared.length > 0, audits }
}

beforeEach(() => {
  written.length = 0
  takenBack.length = 0
})
const asked = () => written.map((ask) => [ask.recordId, ask.quiet])

describe('an order that waits for a yes and changes again', () => {
  it('a change that lowers the total, not back to what was accepted: the newest version is asked, quietly, the older ask taken back', async () => {
    const done = await change([at(100), at(130), at(120)], 'WINDOW')
    expect([asked(), takenBack.map((ask) => ask.id), done.stopped]).toEqual([[['a2', true]], ['ask-old'], false])
    expect(JSON.stringify([written, takenBack])).not.toMatch(AMOUNT)
  })

  it('back to what the customer accepted, or below: the order stops waiting, nobody is asked, the ask still open ends', async () => {
    for (const last of [at(100), at(90), at(100, 6)]) {
      written.length = takenBack.length = 0
      const done = await change([at(100), at(130), last], 'WINDOW')
      expect([asked(), takenBack.map((ask) => ask.id), done.stopped]).toEqual([[], ['ask-old'], true])
      expect(done.audits).toMatchObject([{ action: 'orders.nothingLeftToAccept', after: { reapprovalNeededAt: null, revision: 2 } }])
      expect(takenBack[0]!.reason).toMatch(/nulla da accettare|Nothing is left/)
    }
  })

  it('a change that itself needs a yes: the order page asks, so only the older ask ends here; Finance › Prices has no window: asked here', async () => {
    const page = await change([at(100), at(130), at(140)], 'WINDOW')
    expect([asked(), takenBack.map((ask) => ask.id), page.stopped]).toEqual([[], ['ask-old'], false])
    takenBack.length = 0
    await change([at(100), at(130), at(140)], 'HERE')
    expect([asked(), takenBack.map((ask) => ask.id)]).toEqual([[['a2', true]], ['ask-old']])
  })

  it('an order that waits for nothing: the order page reads and writes nothing more; a price typed on Prices still asks', async () => {
    expect((await change([at(100), at(90)], 'WINDOW', { waitedBefore: false, waits: false, openOn: 0 })).step).toBeNull()
    await change([at(100), at(120)], 'HERE', { waitedBefore: false, openOn: 0 })
    expect(asked()).toEqual([['a1', true]])
  })

  it('a change put back that ended the wait already: the ask still open ends with it', async () => {
    const done = await change([at(100), at(130), at(100)], 'WINDOW', { waits: false, putBack: 1 })
    expect([asked(), takenBack.map((ask) => ask.id), done.stopped]).toEqual([[], ['ask-old'], false])
  })

  it("the price corrected to the customer's own price of the line: its yes already", async () => {
    const done = await change([at(100), at(130), at(120)], 'HERE', { theirs: '120' })
    expect([asked(), done.stopped]).toEqual([[], true])
  })
})
