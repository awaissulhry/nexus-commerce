import { afterEach, describe, expect, it } from 'vitest'
import { PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { FILES_DELETE, FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { useScanner } from '../../../platform/files/scan/service'
import { draftFilesWhere, everyDraftFileWhere, removedDraftFilesWhere } from '../portal-ordering/store'
import { NO_CHANGE, officeCanChange, portalCanChange, portalNewVersion, removedFactsOf, requestFileActsOf, requestRemovedFilesOf, type ListedFile } from './acts'
import { caseChangeRefusal, FILE_ACT_REFUSALS, isClosedOrder, isEndedRequest, isRequestSheet, portalChangeRefusal, portalPutBackRefusal, putBackOffered } from './rules'

/**
 * s3-files (owner round 2026-12-17, the round lead's review of PR 1): what the customer may not change on an order's files — one rule
 * for the lists and the routes — and the reads that show it, on a stand-in reader (no database). Every name is made up.
 */

const PARTY = 'party-a'
const COMPANY = 'company-1'
const scope = { companyId: COMPANY, partyId: PARTY }
const customer = { audience: 'partner', tenantId: 'tenant-1', partyId: PARTY, grants: [{ permissions: [PORTAL_UPLOAD], companies: 'all', sites: 'all', parties: [PARTY] }] } as never
const officePerson = { audience: 'office', tenantId: 'tenant-1', grants: [{ permissions: [FILES_UPLOAD, FILES_DELETE], companies: 'all', sites: 'all', parties: 'all' }] } as never

const file = (id: string, over: Partial<ListedFile> = {}): ListedFile => ({ id, seriesId: null, kind: 'DOCUMENT', contentType: 'application/pdf', sizeBytes: 2048, sha256: 'a'.repeat(64), recordType: 'SalesOrder', recordId: 'order-1', category: null, ...over }) as ListedFile

/** A reader whose every file was added by customer A's person; `removals` are the audit rows of its removes, the newest first. */
const reader = (files: readonly ListedFile[], more: { readonly orderStatus?: string; readonly removals?: readonly Record<string, unknown>[] } = {}) => {
  const none = { findMany: async () => [] }
  return {
    storedFile: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => files.filter((row) => where.id.in.includes(row.id)).map((row) => ({ ...row, sourceFileId: null, createdById: null })) },
    // Two reads of the log: who removed (it asks the action) and who added.
    auditLog: { findMany: async ({ select }: { select: { action?: boolean } }) => select.action ? (more.removals ?? []) : files.map((row) => ({ actorId: 'person-a', partyId: PARTY, recordType: 'PortalOrderRequest', recordId: 'request-1', after: { fileId: row.id } })) },
    salesOrder: { findUnique: async () => (more.orderStatus ? { status: more.orderStatus } : null) },
    user: { findMany: async () => [{ id: 'person-a', displayName: 'Made-up Anna' }] },
    generatedDocument: none,
    invoice: none,
    shipment: none,
    returnLabel: none,
  } as never
}

/** As on staging with no virus scanner: uploads from outside are closed. */
async function uploadsClosed<R>(work: () => Promise<R>): Promise<R> {
  const before = process.env.FACTORY_ENV
  useScanner(null)
  process.env.FACTORY_ENV = 'staging'
  try {
    return await work()
  } finally {
    if (before === undefined) delete process.env.FACTORY_ENV
    else process.env.FACTORY_ENV = before
    useScanner(undefined)
  }
}
afterEach(() => useScanner(undefined))

describe('s3-files: what the customer may not change', () => {
  it('1: a closed or cancelled order changes nothing — the list and the rule of the routes say the same, in both languages', async () => {
    for (const status of ['CLOSED', 'CANCELLED']) {
      expect(isClosedOrder(status)).toBe(true)
      expect(portalChangeRefusal(file('f'), status)).toBe('CLOSED')
      expect((await portalCanChange(reader([file('f')]), { preview: false, actor: customer }, scope, [file('f')], status)).size).toBe(0)
    }
    for (const status of ['CONFIRMED', 'SHIPPED', null]) expect(portalChangeRefusal(file('f'), status)).toBeNull()
    expect((await portalCanChange(reader([file('f')]), { preview: false, actor: customer }, scope, [file('f')], 'CONFIRMED')).get('f')).toEqual({ rename: true, replace: true, remove: true })
    for (const words of Object.values(FILE_ACT_REFUSALS)) for (const locale of ['en', 'it'] as const) expect(words[locale].length).toBeGreaterThan(20)
  })

  it('1: a Draft / Sent order that became an order now closed: its read says nothing may change', async () => {
    const own = file('f', { recordType: 'PortalOrderRequest', recordId: 'request-1' })
    const who = { door: 'portal' as const, preview: false, actor: customer }
    expect((await requestFileActsOf(reader([own], { orderStatus: 'CLOSED' }), who, { ...scope, status: 'ACCEPTED', salesOrderId: 'order-1' }, [own])).get('f')).toMatchObject({ from: { side: 'CUSTOMER' }, canChange: NO_CHANGE })
    expect((await requestFileActsOf(reader([own]), who, { ...scope, status: 'SENT', salesOrderId: null }, [own])).get('f')).toMatchObject({ canChange: { rename: true, replace: true, remove: true } })
  })

  it('a withdrawn or refused Draft / Sent order changes nothing, at either door; a sent one does', async () => {
    const own = file('f', { recordType: 'PortalOrderRequestLine', recordId: 'line-1' })
    for (const status of ['WITHDRAWN', 'REFUSED']) {
      expect(isEndedRequest(status)).toBe(true)
      expect(portalChangeRefusal(own, null, status)).toBe('ENDED_REQUEST')
      // An order's own file never asks its request.
      expect(portalChangeRefusal(file('o'), 'CONFIRMED', status)).toBeNull()
      for (const [door, actor] of [['portal', customer], ['office', officePerson]] as const) expect((await requestFileActsOf(reader([own]), { door, preview: false, actor }, { ...scope, status, salesOrderId: null }, [own])).get('f')).toMatchObject({ canChange: NO_CHANGE })
    }
    for (const status of ['DRAFT', 'SENT', 'ACCEPTED', null]) expect(portalChangeRefusal(own, null, status)).toBeNull()
  })

  it('2: while uploads from outside are closed there is no Replace, and the new version is refused before anything is read', async () => {
    await uploadsClosed(async () => {
      expect((await portalCanChange(reader([file('f')]), { preview: false, actor: customer }, scope, [file('f')], 'CONFIRMED')).get('f')).toEqual({ rename: true, replace: false, remove: true })
      await expect(portalNewVersion({} as never, {} as never, {} as never, 'f', { originalName: 'x.pdf', contentType: 'application/pdf', sizeBytes: 1, sha256: 'a'.repeat(64) })).rejects.toThrow('virus scanner is not running')
    })
  })

  it('3: a Draft / Sent order lists each document once — its version in force; a discarded draft still takes every version', () => {
    expect(draftFilesWhere(['r'], ['l'])).toMatchObject({ supersededAt: null, NOT: { versionNo: { gt: 1 }, status: { not: 'AVAILABLE' } }, status: { notIn: ['DELETED', 'REMOVED'] } })
    const every = everyDraftFileWhere(['r'], ['l'])
    expect(every).not.toHaveProperty('supersededAt')
    expect(every.OR).toEqual(draftFilesWhere(['r'], ['l']).OR)
  })

  it('4: a measurement sheet of a Draft / Sent order is changed by neither door here; an order’s own file of that category is', async () => {
    const sheets = [file('s1', { recordType: 'PortalOrderRequest', category: 'MEASUREMENTS' }), file('s2', { recordType: 'PortalOrderRequestLine', category: 'MEASUREMENTS' })]
    for (const sheet of sheets) {
      expect(isRequestSheet(sheet)).toBe(true)
      expect(portalChangeRefusal(sheet, null)).toBe('REQUEST_SHEET')
    }
    expect((await portalCanChange(reader(sheets), { preview: false, actor: customer }, scope, sheets, null)).size).toBe(0)
    expect([...(await officeCanChange(reader(sheets), officePerson, scope, sheets)).values()]).toEqual([NO_CHANGE, NO_CHANGE])
    expect(isRequestSheet(file('o', { category: 'MEASUREMENTS' }))).toBe(false)
    expect(isRequestSheet(file('logo', { recordType: 'PortalOrderRequest', category: 'ARTWORK' }))).toBe(false)
  })

  it('6: the customer puts back only what its own side removed — the newest remove decides; a half-written act is still its own', async () => {
    const at = new Date('2026-12-17T10:00:00Z')
    const removed = { id: 'f', updatedAt: at }
    const row = (over: Record<string, unknown>) => ({ at, action: 'files.remove', audience: 'OFFICE', actorId: 'person-a', partyId: null, recordId: 'f', after: { fileIds: ['f'] }, ...over })
    const byFactory = row({})
    const byPerson = row({ action: 'portal.files.remove', audience: 'PARTNER', partyId: PARTY })
    const bySystemHalf = row({ action: 'files.removeForCustomer', audience: 'SYSTEM', actorId: 'system' })
    const fromDraft = row({ action: 'portalOrdering.removeDraftFile', audience: 'PARTNER', partyId: PARTY, recordId: 'request-1', after: { fileId: 'f', removed: true } })
    const refusalWith = async (...removals: Record<string, unknown>[]) => portalPutBackRefusal((await removedFactsOf(reader([], { removals }), 'portal', PARTY, [removed])).get('f')?.removedBy)
    expect(await refusalWith(byPerson)).toBeNull()
    expect(await refusalWith(bySystemHalf)).toBeNull()
    expect(await refusalWith(fromDraft)).toBeNull()
    expect(await refusalWith(byFactory)).toBe('FACTORY_REMOVED')
    expect(await refusalWith(byFactory, byPerson)).toBe('FACTORY_REMOVED')
    expect(await refusalWith(byPerson, byFactory)).toBeNull()
    expect(await refusalWith()).toBe('FACTORY_REMOVED')
    expect(FILE_ACT_REFUSALS.FACTORY_REMOVED.en).toBe('The factory removed this file: ask the factory.')
  })

  it('removedFiles of a Draft / Sent order: who sent, who removed, Put back — never on an ended request or a closed order, never a factory’s remove for the customer', async () => {
    const at = new Date('2026-12-17T10:00:00Z')
    const gone = [file('mine', { recordType: 'PortalOrderRequest' }), file('theirs', { recordType: 'PortalOrderRequestLine' })].map((row) => ({ ...row, updatedAt: at }))
    const removals = [
      { at, action: 'portal.files.remove', audience: 'PARTNER', actorId: 'person-a', partyId: PARTY, recordId: 'mine', after: { fileIds: ['mine'] } },
      { at, action: 'files.remove', audience: 'OFFICE', actorId: 'person-o', partyId: null, recordId: 'theirs', after: { fileIds: ['theirs'] } },
    ]
    const read = async (door: 'portal' | 'office', status: string, orderStatus?: string) => {
      const faces = await requestRemovedFilesOf(reader(gone, { removals, ...(orderStatus ? { orderStatus } : {}) }), { door, preview: false, actor: door === 'portal' ? customer : officePerson }, { ...scope, status, salesOrderId: orderStatus ? 'order-1' : null }, gone)
      return gone.map((row) => faces.get(row.id)!.canPutBack)
    }
    for (const status of ['DRAFT', 'SENT']) {
      expect(await read('portal', status)).toEqual([true, false])
      expect(await read('office', status)).toEqual([true, true])
    }
    for (const status of ['WITHDRAWN', 'REFUSED']) for (const door of ['portal', 'office'] as const) expect(await read(door, status)).toEqual([false, false])
    for (const door of ['portal', 'office'] as const) expect(await read(door, 'ACCEPTED', 'CLOSED')).toEqual([false, false])
    expect(await read('portal', 'ACCEPTED', 'CONFIRMED')).toEqual([true, false])
    const faces = await requestRemovedFilesOf(reader(gone, { removals }), { door: 'portal', preview: false, actor: customer }, { ...scope, status: 'SENT', salesOrderId: null }, gone)
    expect(faces.get('mine')).toEqual({ from: { side: 'CUSTOMER', name: 'Made-up Anna' }, removedAt: at, removedBy: { side: 'CUSTOMER', name: 'Made-up Anna' }, canPutBack: true })
    expect(faces.get('theirs')!.removedBy).toEqual({ side: 'FACTORY', name: 'The factory' })
    expect(putBackOffered({ door: 'office', mayRemove: false, requestStatus: 'SENT', orderStatus: null, removedBy: { side: 'FACTORY' } })).toBe(false)
    // What is read: removed only, the version in force, never a sheet; the portal's shared files, a priced one only with the price grain.
    expect(removedDraftFilesWhere('r', ['l'], { door: 'portal', seesPrices: false })).toMatchObject({ status: 'REMOVED', supersededAt: null, visibility: { has: 'PARTNER' }, priced: false, AND: [{ OR: [{ category: null }, { category: { not: 'MEASUREMENTS' } }] }] })
    expect(removedDraftFilesWhere('r', ['l'], { door: 'office', seesPrices: true })).not.toHaveProperty('priced')
  })

  it('s4 (N30): a case’s photos: the customer until the factory decided, the office until the return is closed; an order’s file has no case', () => {
    const at = (kind: 'RETURN' | 'COMPLAINT', status: string) => [caseChangeRefusal('portal', { kind, status }), caseChangeRefusal('office', { kind, status })]
    for (const status of ['REQUESTED', 'AUTHORISED', 'RECEIVED']) expect(at('RETURN', status), status).toEqual([null, null])
    expect(at('RETURN', 'INSPECTED')).toEqual(['CASE_DECIDED', null])
    for (const status of ['CLOSED', 'REJECTED', 'CANCELLED']) expect(at('RETURN', status), status).toEqual(['CASE_DECIDED', 'CASE_CLOSED'])
    for (const status of ['NEW', 'TRIAGED', 'INVESTIGATING']) expect(at('COMPLAINT', status), status).toEqual([null, null])
    expect(at('COMPLAINT', 'CLOSED')).toEqual(['CASE_DECIDED', null])
    expect([caseChangeRefusal('portal', undefined), caseChangeRefusal('office', undefined)]).toEqual([null, null])
  })
})
