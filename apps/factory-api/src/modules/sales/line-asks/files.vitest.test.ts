import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { FILES_DELETE, FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { familyPlaceOf, familyRecordsOf, isOrderFamily } from '../file-acts/family'
import { FILE_ACT_REFUSALS } from '../file-acts/rules'
import { askFilesOf } from './files'
import { askEnded, askView, type AskFileRow, type AskRow } from './store'

/**
 * s2-lines-tabs (owner round 2026-12-17, session 2 PR 3) with session 3's files like Gmail: an ask is of the order's file family; what each
 * door reads of its files, the ones taken out too — on a stand-in reader (no database). Every name is made up.
 */
vi.mock('../../../platform/files/content-wall', async (original) => ({ ...(await original<typeof import('../../../platform/files/content-wall')>()), contentWalledFor: vi.fn(async () => new Set<string>()) }))

const order = { id: 'order-1', companyId: 'company-1', partyId: 'party-a' }
const customer = { audience: 'partner', tenantId: 'tenant-1', partyId: 'party-a', grants: [{ permissions: [PORTAL_UPLOAD], companies: 'all', sites: 'all', parties: ['party-a'] }] } as never
const officePerson = { audience: 'office', tenantId: 'tenant-1', grants: [{ permissions: [FILES_UPLOAD, FILES_DELETE], companies: 'all', sites: 'all', parties: 'all' }] } as never
const at = new Date('2026-12-17T10:00:00Z')

const ask = (id: string, over: Partial<AskRow> = {}): AskRow =>
  ({ id, companyId: 'company-1', partyId: 'party-a', orderId: 'order-1', clientKey: null, status: 'ASKED', kind: 'CUSTOM', styleId: null, colourwayId: null, description: 'Made-up vest', garmentType: null, colourText: null, size: 'M', quantity: 1, choices: null, note: null, ownValues: {}, shipTo: null, shipToAddressId: null, againOfId: null, refuseReason: null, answeredAt: null, withdrawnAt: null, salesOrderLineId: null, version: 1, createdAt: at, createdById: null, ...over }) as AskRow
const file = (id: string, askId: string, over: Partial<AskFileRow> = {}): AskFileRow =>
  ({ id, recordType: 'OrderLineAsk', recordId: askId, seriesId: null, category: null, kind: 'DOCUMENT', originalName: `${id}.pdf`, contentType: 'application/pdf', sizeBytes: 2048, sha256: 'a'.repeat(64), priced: false, status: 'AVAILABLE', version: 1, createdAt: at, updatedAt: at, ...over }) as AskFileRow

/** Files added by customer A's person (but `factory-…`, the office's); taken out by the customer's person (but `…-by-factory`). */
function readerOf(files: readonly AskFileRow[]) {
  const none = { findMany: async () => [] }
  return {
    storedFile: {
      findMany: async ({ where }: { where: { id?: { in: string[] }; status?: unknown; recordId?: { in: string[] } } }) =>
        files
          .filter((row) => (where.id ? where.id.in.includes(row.id) : where.recordId!.in.includes(row.recordId) && (where.status === 'REMOVED') === (row.status === 'REMOVED')))
          .map((row) => ({ ...row, sourceFileId: null, createdById: row.id.startsWith('factory') ? 'person-o' : null })),
    },
    auditLog: {
      findMany: async ({ select }: { select: { action?: boolean } }) =>
        select.action
          ? files.filter((row) => row.status === 'REMOVED').map((row) => ({ at, recordId: row.id, after: { fileIds: [row.id] }, ...(row.id.endsWith('-by-factory') ? { action: 'files.remove', audience: 'OFFICE', actorId: 'person-o', partyId: null } : { action: 'portal.files.remove', audience: 'PARTNER', actorId: 'person-a', partyId: 'party-a' }) }))
          : files.filter((row) => !row.id.startsWith('factory')).map((row) => ({ actorId: 'person-a', partyId: 'party-a', recordType: 'SalesOrder', recordId: 'order-1', after: { fileId: row.id } })),
    },
    salesOrder: { findUnique: async () => ({ status: 'CONFIRMED' }) },
    user: { findMany: async () => [{ id: 'person-a', displayName: 'Made-up Anna' }, { id: 'person-o', displayName: 'Made-up Otto' }] },
    generatedDocument: none,
    invoice: none,
    shipment: none,
    returnLabel: none,
  } as never
}
const read = (door: 'portal' | 'office', asks: readonly AskRow[], files: readonly AskFileRow[], seesPrices = true) => {
  const run = (work: (client: never) => unknown) => Promise.resolve(work(readerOf(files)))
  return askFilesOf({ door, preview: false, actor: door === 'portal' ? customer : officePerson, seesPrices, scoped: run as never, inTenant: run as never }, order, asks)
}

beforeEach(() => void vi.mocked(contentWalledFor).mockResolvedValue(new Set()))
afterEach(() => void vi.clearAllMocks())

describe('the files of a new line the customer asks for', () => {
  it('the customer changes its own and puts back what it took out, never what the factory took out; the factory both', async () => {
    const files = [file('mine', 'ask-1'), file('factory-sheet', 'ask-1'), file('out', 'ask-1', { status: 'REMOVED' }), file('out-by-factory', 'ask-1', { status: 'REMOVED' })]
    const portal = await read('portal', [ask('ask-1')], files)
    expect(portal.files.map((one) => one.id)).toEqual(['mine', 'factory-sheet'])
    expect([portal.faces.get('mine')!.canChange.remove, portal.faces.get('factory-sheet')!.canChange.remove]).toEqual([true, false])
    expect(portal.faces.get('factory-sheet')!.from).toEqual({ side: 'FACTORY', name: 'The factory' })
    expect(portal.removed.map((one) => [one.file.id, one.canPutBack, one.removedBy.name])).toEqual([['out', true, 'Made-up Anna'], ['out-by-factory', false, 'The factory']])
    const office = await read('office', [ask('ask-1')], files)
    expect(office.removed.map((one) => [one.file.id, one.canPutBack])).toEqual([['out', true], ['out-by-factory', true]])
  })

  it('refused or withdrawn and not asked again: nothing changes from the portal; asked again, its files follow the new ask', async () => {
    const files = [file('mine', 'ask-1'), file('out', 'ask-1', { status: 'REMOVED' })]
    for (const status of ['REFUSED', 'WITHDRAWN'] as const) {
      const ended = await read('portal', [ask('ask-1', { status })], files)
      expect([ended.faces.get('mine')!.canChange, ended.removed[0]!.canPutBack]).toEqual([{ rename: false, replace: false, remove: false }, false])
      expect((await read('office', [ask('ask-1', { status })], files)).faces.get('mine')!.canChange.remove).toBe(true)
      const again = await read('portal', [ask('ask-1', { status }), ask('ask-2', { againOfId: 'ask-1' })], files)
      expect([again.faces.get('mine')!.canChange.remove, again.removed[0]!.canPutBack]).toEqual([true, true])
    }
    expect(askEnded({ id: 'a', status: 'REFUSED' }, [{ id: 'b', status: 'WITHDRAWN', againOfId: 'a' }])).toBe(true)
    expect(askEnded({ id: 'a', status: 'CONFIRMED' }, [])).toBe(false)
    for (const words of Object.values(FILE_ACT_REFUSALS.ENDED_ASK)) expect(words.length).toBeGreaterThan(20)
  })

  it('the walls: a file of another customer’s content is not there (nor counted), a priced one only with the price right; a sheet without its right has no name', async () => {
    const files = [file('mine', 'ask-1'), file('walled', 'ask-1'), file('walled-out', 'ask-1', { status: 'REMOVED' }), file('priced', 'ask-1', { priced: true }), file('sheet', 'ask-1', { category: 'MEASUREMENTS' }), file('sheet-out', 'ask-1', { category: 'MEASUREMENTS', status: 'REMOVED' })]
    vi.mocked(contentWalledFor).mockResolvedValue(new Set(['walled', 'walled-out']))
    const portal = await read('portal', [ask('ask-1')], files, false)
    expect(portal.files.map((one) => one.id)).toEqual(['mine', 'sheet'])
    expect(portal.removed.map((one) => one.file.id)).toEqual(['sheet-out'])
    const row = ask('ask-1')
    const view = askView(row, { all: new Map([[row.id, row]]), names: { styles: new Map(), colourways: new Map() } as never, ...(await read('office', [row], files)), seesSheets: false })
    expect(view.files.find((one) => one.id === 'sheet')).toMatchObject({ locked: true, originalName: null, canChange: { rename: false, replace: false, remove: false } })
    expect(view.removedFiles.find((one) => one.id === 'sheet-out')).toMatchObject({ locked: true, originalName: null, canPutBack: false, removedBy: { side: 'CUSTOMER' } })
  })
})

describe('an ask is of the order’s file family', () => {
  const db = (asks: readonly AskRow[]) =>
    ({
      orderLineAsk: {
        findUnique: async ({ where }: { where: { id: string } }) => asks.filter((one) => one.id === where.id).map((one) => ({ ...one, order: { status: 'CONFIRMED' } }))[0] ?? null,
        findMany: async ({ where }: { where: { againOfId?: unknown } }) => asks.filter((one) => !where.againOfId || one.againOfId !== null),
      },
      salesOrderLine: { findMany: async () => [{ id: 'line-1' }] },
      portalOrderRequest: { findFirst: async () => ({ id: 'request-1', status: 'ACCEPTED' }), findMany: async () => [] },
      portalOrderRequestLine: { findMany: async () => [] },
    }) as never

  it('its place is its order and its customer (the brand wall), and the order’s records hold its asks', async () => {
    expect(isOrderFamily('OrderLineAsk')).toBe(true)
    const asks = [ask('ask-1', { status: 'REFUSED' }), ask('ask-2')]
    expect(await familyPlaceOf(db(asks), { recordType: 'OrderLineAsk', recordId: 'ask-2' })).toEqual({ recordType: 'OrderLineAsk', recordId: 'ask-2', companyId: 'company-1', partyId: 'party-a', orderId: 'order-1', requestId: 'request-1', lineId: null, orderStatus: 'CONFIRMED', requestStatus: 'ACCEPTED', askEnded: false })
    expect(await familyPlaceOf(db(asks), { recordType: 'OrderLineAsk', recordId: 'ask-1' })).toMatchObject({ askEnded: true })
    expect(await familyPlaceOf(db(asks), { recordType: 'OrderLineAsk', recordId: 'nobody' })).toBeNull()
    expect([...(await familyRecordsOf(db(asks), { orderId: 'order-1', requestId: 'request-1' }))]).toEqual(expect.arrayContaining(['SalesOrder:order-1', 'SalesOrderLine:line-1', 'OrderLineAsk:ask-1', 'OrderLineAsk:ask-2']))
  })
})
