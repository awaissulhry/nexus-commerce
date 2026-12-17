import { describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { fileRecordScope, reachesFileRecord } from './record-scope'

/**
 * Session 6 (Owner round 2026-12-17, N22): a quote's files ask quotes.view; the artwork of a line and the proofs of a version an order
 * took are read as the order's. Pure: the client answers made-up rows.
 */

const companyId = newId()
const partyId = newId()
const quote = newId()
const version = newId()
const line = newId()

const office = (...permissions: string[]): Actor => ({ audience: 'office', tenantId: newId(), grants: [{ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties: 'all' }] })
const onlyParty = (party: string, ...permissions: string[]): Actor => ({ audience: 'office', tenantId: newId(), grants: [{ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties: [party] }] })
const found = (row: unknown) => ({ findUnique: async () => row, findFirst: async () => row })
const client = (taken: boolean) =>
  ({
    quote: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === quote ? { companyId, partyId } : null) },
    quoteVersion: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === version ? { quoteId: quote } : null) },
    quoteLine: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === line ? { versionId: version } : null) },
    salesOrderLine: found(taken ? { id: newId() } : null),
    salesOrder: found(taken ? { id: newId() } : null),
  }) as never
const reads = async (actor: Actor, recordType: string, recordId: string, taken: boolean) => reachesFileRecord(actor, 'files.read' as Permission, await fileRecordScope(client(taken), newId(), { recordType, recordId }), companyId)

describe('session 6 (N22): the files of a quote', () => {
  it('ask quotes.view beside files.read: the quote’s own, its versions’ and its lines’', async () => {
    for (const [type, id] of [['Quote', quote], ['QuoteVersion', version], ['QuoteLine', line]] as const) {
      expect(await reads(office('files.read'), type, id, false), type).toBe(false)
      expect(await reads(office('files.read', 'quotes.view'), type, id, false), type).toBe(true)
      expect(await reads(office('quotes.view'), type, id, false), type).toBe(false)
    }
  })

  it('a line’s and a version’s an order took are read as the order’s, in the quote’s company and customer; the quote’s own still ask', async () => {
    for (const [type, id] of [['QuoteVersion', version], ['QuoteLine', line]] as const) {
      expect(await reads(office('files.read'), type, id, true), type).toBe(true)
      expect(await reads(onlyParty(partyId, 'files.read'), type, id, true), type).toBe(true)
      expect(await reads(onlyParty(newId(), 'files.read'), type, id, true), type).toBe(false)
    }
    expect(await reads(office('files.read'), 'Quote', quote, true)).toBe(false)
  })
})
