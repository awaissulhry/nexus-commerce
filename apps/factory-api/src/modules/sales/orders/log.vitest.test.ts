import { describe, expect, it } from 'vitest'
import { filesNamedBy, readLogPage, requestRecordsOf, rowsNamingPriced, type Reader } from './log'

/** The history follows the price right, at both doors: without it no row of a priced file, and the page is cut after that. */

const REQUEST = '0190f0e2-0000-7000-8000-000000000001'
const LINE = '0190f0e2-0000-7000-8000-000000000002'
const PLAIN = '0190f0e2-0000-7000-8000-00000000000a'
const PRICED = '0190f0e2-0000-7000-8000-00000000000b'
const FILES = [
  { id: PLAIN, originalName: 'logo.pdf', priced: false },
  { id: PRICED, originalName: 'price list.pdf', priced: true },
]
const NAMES_PRICED = { id: '0190f0e2-0000-7000-8000-0000000000f1', before: null, after: { what: 'Photos', fileId: PRICED, fileName: 'price list.pdf' } }
const NAMES_PLAIN = { id: '0190f0e2-0000-7000-8000-0000000000f2', before: null, after: { fileId: PLAIN } }

/** A database of these files and rows; the audit reads it was asked. */
function database() {
  const asked: Record<string, any>[] = []
  const db = {
    portalOrderRequest: { findUnique: async () => ({ id: REQUEST, number: 'RQ-1' }) },
    portalOrderRequestLine: { findMany: async () => [{ id: LINE, seq: 1 }] },
    storedFile: { findMany: async ({ where }: any) => (where.id ? FILES.filter((file) => where.id.in.includes(file.id)) : FILES) },
    auditLog: {
      findMany: async (query: any) => {
        asked.push(query)
        return query.take === undefined ? [NAMES_PRICED, NAMES_PLAIN] : []
      },
    },
  }
  return { db: db as unknown as Reader, asked }
}

describe('the history and priced files', () => {
  it('without the price right a priced file is not among the records: no id, no name; with it both are', async () => {
    const { db } = database()
    const without = await requestRecordsOf(db, REQUEST, false)
    expect(without.ids.get('StoredFile')).toEqual([PLAIN])
    expect(without.fileIds).toEqual([PLAIN])
    expect([...without.labels.values()]).toEqual(['RQ-1', 'Line 1', 'logo.pdf'])
    const sees = await requestRecordsOf(db, REQUEST, true)
    expect(sees.fileIds).toEqual([PLAIN, PRICED])
    expect(sees.labels.get(PRICED)).toBe('price list.pdf')
  })

  it('a row of the order that names one is left out in the read itself, so the page is not short; with the right nothing is asked', async () => {
    const without = database()
    await readLogPage(without.db, await requestRecordsOf(without.db, REQUEST, false), { limit: 2 })
    expect(without.asked).toHaveLength(2)
    expect(without.asked[1]).toMatchObject({ take: 3 })
    expect(without.asked[1]!.where.AND).toContainEqual({ id: { notIn: [NAMES_PRICED.id] } })
    const sees = database()
    await readLogPage(sees.db, await requestRecordsOf(sees.db, REQUEST, true), { limit: 2 })
    expect(sees.asked).toHaveLength(1)
    // No row is left out by its id; the steps of the machine are left out for everybody, by what they are.
    expect(sees.asked[0]!.where.AND.filter((part: any) => part.id)).toEqual([])
    expect(without.asked[1]!.where.AND.filter((part: any) => part.id)).toHaveLength(1)
  })

  it('a row names a file by its id, before or after, as the file it is about or as the picture; anything else names none', async () => {
    expect(filesNamedBy({ before: { pictureFileId: PLAIN }, after: { pictureFileId: PRICED } })).toEqual([PLAIN, PRICED])
    expect(filesNamedBy({ before: null, after: { fileId: 'x', files: [{ fileId: PRICED }], fileName: 'price list.pdf' } })).toEqual([])
    expect([...(await rowsNamingPriced(database().db, [NAMES_PRICED, NAMES_PLAIN, { id: LINE, before: { pictureFileId: PRICED }, after: { pictureFileId: null } }]))]).toEqual([NAMES_PRICED.id, LINE])
  })
})
