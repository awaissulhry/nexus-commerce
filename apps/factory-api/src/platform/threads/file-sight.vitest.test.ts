import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { namedFilesOn, quietLinesHeld, readableLinesOn, readableLinesOutside } from './file-sight'
import { useThreadRecords } from './records'

/** Session 6 (N22): a quiet line about a file a reader may not open is not theirs to read, whatever it keeps (a fake database). */
const company = newId()
const order = newId()
const priced = newId()
const plain = newId()
const sheet = newId()
const gone = newId()

const officeWith = (...permissions: Permission[]): Actor => ({ audience: 'office', tenantId: newId(), grants: [{ permissions: ['threads.read', 'files.read', ...permissions], companies: 'all', sites: 'all', parties: 'all' }] })
const party = newId()
const portalWith = (...permissions: Permission[]): Actor => ({ audience: 'partner', tenantId: newId(), partyId: party, grants: [{ permissions: ['threads.read', 'files.read', ...permissions], companies: 'all', sites: 'all', parties: [party] }] })

const FILES = [
  { id: priced, priced: true, category: null, recordType: 'SalesOrder', recordId: order, companyId: company },
  { id: plain, priced: false, category: null, recordType: 'SalesOrder', recordId: order, companyId: company },
  { id: sheet, priced: false, category: 'MEASUREMENTS', recordType: 'SalesOrder', recordId: order, companyId: company },
]
const line = (id: string, eventKey: string | null, eventArgs: unknown) => ({ id, eventKey, eventArgs })
const LINES = [
  line('priced', 'quiet.fileShared', { by: 'FACTORY', fileId: priced, fileName: 'confirmation.pdf' }),
  line('picture', 'quiet.pictureSet', { by: 'CUSTOMER', fileId: priced }),
  line('plain', 'quiet.fileShared', { by: 'FACTORY', fileId: plain, fileName: 'artwork.pdf' }),
  line('sheet', 'quiet.fileShared', { by: 'CUSTOMER', fileId: sheet, fileName: 'measures.pdf' }),
  line('gone', 'quiet.fileRemoved', { by: 'FACTORY', fileId: gone, fileName: 'old.pdf' }),
  line('no-id', 'quiet.fileReplaced', { by: 'FACTORY' }),
  line('off', 'quiet.pictureSet', { by: 'CUSTOMER', fileId: '' }),
  line('asked', 'quiet.fileAskedAgain', { by: 'FACTORY', what: 'the order paper', why: 'unreadable' }),
  line('words', null, null),
]

type Asked = { files: number; messages: unknown[] }
function fakeDb(asked: Asked = { files: 0, messages: [] }) {
  return {
    storedFile: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) => {
        asked.files += 1
        return FILES.filter((file) => where.id.in.includes(file.id))
      },
    },
    message: {
      findMany: async ({ where }: { where: { threadId: string; eventKey: { in: string[] } } }) => {
        asked.messages.push(where)
        return LINES.filter((row) => row.eventKey !== null && where.eventKey.in.includes(row.eventKey))
      },
    },
  } as never
}
const heldBy = async (actor: Actor, office: boolean) => [...(await quietLinesHeld(fakeDb(), { actor, office }, LINES))]

beforeAll(() => useThreadRecords({ SalesOrder: async (_client, id) => (id === order ? { companyId: company, siteId: null, partyId: party } : null) }))
afterAll(() => useThreadRecords(undefined))

describe('quiet lines about a file', () => {
  it('an office person who sees prices and opens the measurement sheets reads them all', async () => {
    expect(await heldBy(officeWith('money.price', 'sales.measurements.view'), true)).toEqual([])
  })

  it('an office person without the price right does not get a line about a file that shows prices, nor one that cannot be checked', async () => {
    expect(await heldBy(officeWith('sales.measurements.view'), true)).toEqual(['priced', 'picture', 'gone', 'no-id'])
  })

  it('an office person without the measurement right does not get a line about a measurement sheet', async () => {
    expect(await heldBy(officeWith('money.price'), true)).toEqual(['sheet', 'gone', 'no-id'])
  })

  it('a portal person without the price right does not get a priced one, and reads their own measurement sheets', async () => {
    expect(await heldBy(portalWith(), false)).toEqual(['priced', 'picture', 'gone', 'no-id'])
    expect(await heldBy(portalWith('money.price'), false)).toEqual([])
  })

  it('a page without such a line reads no file', async () => {
    const asked: Asked = { files: 0, messages: [] }
    expect((await quietLinesHeld(fakeDb(asked), { actor: officeWith(), office: true }, LINES.filter((row) => ['asked', 'words', 'off'].includes(row.id)))).size).toBe(0)
    expect(asked.files).toBe(0)
  })
})

describe('the part of a page’s where', () => {
  it('names the lines the reader does not read, over the whole conversation', async () => {
    const asked: Asked = { files: 0, messages: [] }
    expect(await readableLinesOn(fakeDb(asked), { actor: officeWith('sales.measurements.view'), office: true }, 'thread')).toEqual({ id: { notIn: ['priced', 'picture', 'gone', 'no-id'] } })
    expect(asked.messages).toEqual([{ threadId: 'thread', eventKey: { in: ['quiet.pictureSet', 'quiet.fileShared', 'quiet.fileRenamed', 'quiet.fileReplaced', 'quiet.fileRemoved', 'quiet.filePutBack'] } }])
    expect(await readableLinesOn(fakeDb(), { actor: officeWith('money.price', 'sales.measurements.view'), office: true }, 'thread')).toEqual({})
  })

  it('a portal person who sees prices needs no read; a caller with no tenant scope gets no line about a file', async () => {
    const asked: Asked = { files: 0, messages: [] }
    expect(await readableLinesOn(fakeDb(asked), { actor: portalWith('money.price'), office: false }, 'thread')).toEqual({})
    expect(asked.messages).toEqual([])
    expect(await readableLinesOutside({} as never, newId(), portalWith('money.price'), 'thread')).toEqual({})
    expect(await readableLinesOutside({} as never, newId(), portalWith(), 'thread')).toEqual({ OR: [{ eventKey: null }, { eventKey: { notIn: ['quiet.pictureSet', 'quiet.fileShared', 'quiet.fileRenamed', 'quiet.fileReplaced', 'quiet.fileRemoved', 'quiet.filePutBack'] } }] })
  })
})

describe('the files a record’s timeline names', () => {
  it('asks the price right and the measurement right, each on its own', async () => {
    const record = { type: 'SalesOrder', id: order, companyId: company }
    const noSheets = { OR: [{ category: null }, { category: { not: 'MEASUREMENTS' } }] }
    expect(await namedFilesOn(fakeDb(), officeWith('money.price', 'sales.measurements.view'), record)).toEqual({ AND: [] })
    expect(await namedFilesOn(fakeDb(), officeWith('sales.measurements.view'), record)).toEqual({ AND: [{ priced: false }] })
    expect(await namedFilesOn(fakeDb(), officeWith('money.price'), record)).toEqual({ AND: [noSheets] })
    expect(await namedFilesOn(fakeDb(), officeWith(), record)).toEqual({ AND: [{ priced: false }, noSheets] })
  })

  it('of a record that is money: only what its page shows, and of an order to a supplier all but the order itself', async () => {
    const rest = ['ATTACHMENT', 'DOCUMENT', 'PHOTO', 'CERTIFICATE', 'FISCAL_ARCHIVE', 'AUDIO']
    const kindsOf = async (type: string, ...rights: Parameters<typeof officeWith>) => {
      const none = { findUnique: async () => null }
      const where = (await namedFilesOn(Object.assign(fakeDb() as object, { supplierInvoice: none, purchaseOrder: none }) as ReturnType<typeof fakeDb>, officeWith('money.price', 'sales.measurements.view', ...rights), { type, id: order, companyId: company })).AND as { OR?: { kind?: { notIn: string[] } }[] }[]
      return where.map((part) => part.OR?.[0]?.kind?.notIn)
    }
    expect(await kindsOf('SupplierInvoice', 'payables.view')).toEqual([rest])
    expect(await kindsOf('SupplierInvoice', 'payables.view', 'money.cost')).toEqual([])
    expect(await kindsOf('PurchaseOrder')).toEqual([['FISCAL_ARCHIVE']])
  })
})
