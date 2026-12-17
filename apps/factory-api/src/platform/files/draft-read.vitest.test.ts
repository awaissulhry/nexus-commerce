import { describe, expect, it } from 'vitest'
import type { Permission, Actor } from '@nexus/factory-domain/core/permissions'
import { newId } from '@nexus/factory-domain/core/ids'
import type { CommandCaller } from '../../core/command'
import type { RequestContext } from '../../core/context'
import { draftRecordsWalledFor, isRequestRecord, opensRequestFile, withoutDraftFiles } from './draft-read'
import { getFile, listFiles } from './files'

/**
 * s2-draft-files: a draft's files follow the draft's read right — the rule, the request each record leads to, and the two reads of the
 * files module that ask it (by id, a record's list). The doors on real data: modules/sales/portal-ordering/draft-files.pg.vitest.test.ts.
 */

const tenantId = newId()
const companyId = newId()
const P = newId()
const OTHER = newId()
const DRAFT = newId()
const SENT = newId()
const GONE = newId()
const LINE_OF_DRAFT = newId()
const LINE_OF_SENT = newId()
const grant = (permissions: string[], partyId: string) => [{ permissions: permissions as Permission[], companies: 'all' as const, sites: [] as string[], parties: [partyId] }]
const partner = (permissions: string[], partyId = P): RequestContext => ({ audience: 'partner', tenantId, actorId: newId(), partyId, grants: grant(permissions, partyId), requestId: 'r' })
const actor = (permissions: string[], partyId = P): Actor => ({ audience: 'partner', tenantId, partyId, grants: grant(permissions, partyId) })
const KEEPS = ['files.read', 'portal.orderDrafts.edit']

const asked: string[] = []
const tables: Record<string, Record<string, unknown>[]> = {
  portalOrderRequest: [
    { id: DRAFT, status: 'DRAFT', companyId, partyId: P },
    { id: SENT, status: 'SENT', companyId, partyId: P },
  ],
  portalOrderRequestLine: [
    { id: LINE_OF_DRAFT, requestId: DRAFT },
    { id: LINE_OF_SENT, requestId: SENT },
  ],
}
const client = new Proxy({}, {
  get: (_target, model: string) => ({
    findMany: async ({ where }: { where: { id: { in: string[] } } }) => {
      asked.push(model)
      return (tables[model] ?? []).filter((row) => where.id.in.includes(row.id as string))
    },
    findUnique: async ({ where }: { where: { id: string } }) => {
      asked.push(model)
      return (tables[model] ?? []).find((row) => row.id === where.id) ?? null
    },
  }),
}) as never

const request = (recordId: string) => ({ recordType: 'PortalOrderRequest', recordId })
const line = (recordId: string) => ({ recordType: 'PortalOrderRequestLine', recordId })

describe('the rule', () => {
  const facts = (status: string, partyId = P) => ({ status, companyId, partyId })

  it('a DRAFT’s file: who keeps the customer’s drafts; once Sent (or decided): any reader it is shared with; a request gone: nobody', () => {
    expect(opensRequestFile(actor(KEEPS), facts('DRAFT'))).toBe(true)
    expect(opensRequestFile(actor(['files.read']), facts('DRAFT'))).toBe(false)
    for (const status of ['SENT', 'ACCEPTED', 'REFUSED', 'WITHDRAWN']) expect(opensRequestFile(actor(['files.read']), facts(status)), status).toBe(true)
    expect(opensRequestFile(actor(KEEPS), null)).toBe(false)
  })

  it('who keeps another customer’s drafts keeps none of this one’s', () => {
    expect(opensRequestFile(actor(KEEPS, OTHER), facts('DRAFT'))).toBe(false)
  })

  it('a request and its lines only', () => {
    expect(['PortalOrderRequest', 'PortalOrderRequestLine', 'SalesOrder', 'OrderLineAsk', 'Inquiry'].map(isRequestRecord)).toEqual([true, true, false, false, false])
  })
})

describe('the request of each record', () => {
  const files = [request(DRAFT), line(LINE_OF_DRAFT), request(SENT), line(LINE_OF_SENT), request(GONE), line(GONE), { recordType: 'SalesOrder', recordId: DRAFT }]

  it('a line is read through its request; a record that is gone is walled; another type never is', async () => {
    expect(await withoutDraftFiles(client, actor(['files.read']), files)).toEqual([files[2], files[3], files[6]])
    expect(await withoutDraftFiles(client, actor(KEEPS), files)).toEqual([files[0], files[1], files[2], files[3], files[6]])
  })

  it('no request’s file among them: nothing is read', async () => {
    asked.length = 0
    expect(await draftRecordsWalledFor(client, actor([]), [{ recordType: 'SalesOrder', recordId: SENT }])).toEqual(new Set())
    expect(asked).toEqual([])
  })
})

describe('the files module asks it, as the tenant’s system', () => {
  const file = (record: { recordType: string; recordId: string }) => ({
    ...record, id: newId(), companyId, partyId: P, floorSiteId: null, kind: 'DOCUMENT', status: 'AVAILABLE', visibility: ['OFFICE', 'PARTNER'], priced: false, category: null, originalName: 'made-up.pdf', contentType: 'application/pdf',
  })
  /** A request as the routes pass it (`server`): its client reads by ITS context; `seen` keeps the audiences that read a request. */
  const callerOf = (context: RequestContext, seen: string[] = [], asRequest = true): CommandCaller =>
    ({
      ...(asRequest ? { server: {} } : {}),
      factoryContext: context,
      withClient(work: (db: never) => Promise<unknown>) {
        const audience = (this as unknown as { factoryContext: RequestContext }).factoryContext.audience
        const db = new Proxy(client as object, { get: (target, model: string) => (model.startsWith('portalOrderRequest') ? (seen.push(audience), Reflect.get(target, model)) : Reflect.get(target, model)) })
        return work(db as never)
      },
    }) as unknown as CommandCaller

  it('by its id: "File not found." for who keeps no drafts, on the draft and on its line', async () => {
    const rows = [file(request(DRAFT)), file(line(LINE_OF_DRAFT))]
    tables.storedFile = rows
    for (const row of rows) {
      const seen: string[] = []
      asked.length = 0
      await expect(getFile(callerOf(partner(['files.read']), seen), row.id)).rejects.toThrow('File not found.')
      expect(new Set(seen)).toEqual(new Set(['system']))
      // Refused by this rule: nothing after it (the content wall reads the file again) was asked.
      expect(asked.filter((model) => model === 'storedFile')).toEqual(['storedFile'])
    }
  })

  it('a record’s list: nothing, and no file is read; a caller that is no request: nothing either', async () => {
    asked.length = 0
    expect(await listFiles(callerOf(partner(['files.read'])), request(DRAFT))).toEqual([])
    expect(await listFiles(callerOf(partner(KEEPS), [], false), request(DRAFT))).toEqual([])
    expect(asked).not.toContain('storedFile')
  })

  it('a floor keeps no drafts', async () => {
    const floor: RequestContext = { audience: 'floor', tenantId, siteId: newId(), actorId: newId(), grants: [{ permissions: ['files.read'] as Permission[], companies: 'all', sites: 'all', parties: 'all' }], requestId: 'r' } as never
    expect(await listFiles(callerOf(floor), line(LINE_OF_DRAFT))).toEqual([])
  })
})
