import { describe, expect, it } from 'vitest'
import { moveFilesInCommand } from './move-record'

/** s2-lines-tabs (owner round 2026-12-17, session 2 PR 3) with session 3's REMOVED: which files go with a row, and which the move names. Every name is made up. */

interface Row {
  id: string
  recordType: string
  recordId: string
  status: string
  supersededAt: Date | null
  versionNo: number
  version: number
}
const row = (id: string, over: Partial<Row> = {}): Row => ({ id, recordType: 'PortalOrderRequestLine', recordId: 'row-1', status: 'AVAILABLE', supersededAt: null, versionNo: 1, version: 1, ...over })

interface Where {
  readonly recordType: string
  readonly recordId: { readonly in: readonly string[] }
  readonly NOT?: { readonly status: string; readonly versionNo: number }
}

/** A stand-in store that answers the move's own where (record, and an upload on its way left where it is). */
function storeOf(rows: Row[]) {
  const takes = (where: Where) => (one: Row) => one.recordType === where.recordType && where.recordId.in.includes(one.recordId) && !(where.NOT && one.status === where.NOT.status && one.versionNo === where.NOT.versionNo)
  return {
    storedFile: {
      findMany: async ({ where }: { where: Where }) => rows.filter(takes(where)).map((one) => ({ ...one, originalName: `${one.id}.pdf`, category: 'ARTWORK' })),
      updateMany: async ({ where, data }: { where: Where; data: { recordType: string; recordId: string } }) => {
        for (const one of rows.filter(takes(where))) Object.assign(one, { recordType: data.recordType, recordId: data.recordId, version: one.version + 1 })
      },
    },
  } as never
}

describe('the files that go with a row', () => {
  it('a file taken out goes with its row and stays taken out; the move does not name it, nor one deleted or replaced', async () => {
    const rows = [row('there'), row('out', { status: 'REMOVED' }), row('gone', { status: 'DELETED' }), row('old', { supersededAt: new Date() }), row('other', { recordId: 'row-2' })]
    const moved = await moveFilesInCommand({ tx: storeOf(rows), now: new Date() }, [{ from: { recordType: 'PortalOrderRequestLine', recordIds: ['row-1'] }, to: { recordType: 'SalesOrderLine', recordId: 'line-1' } }])
    expect(moved.map((file) => file.fileId)).toEqual(['there'])
    expect(rows.filter((one) => one.recordType === 'SalesOrderLine').map((one) => [one.id, one.status])).toEqual([['there', 'AVAILABLE'], ['out', 'REMOVED'], ['gone', 'DELETED'], ['old', 'AVAILABLE']])
  })

  it('a new file still on its way stays; a new version on its way goes with its file, which is the one named', async () => {
    const rows = [row('logo'), row('logo-v2', { status: 'PENDING_UPLOAD', versionNo: 2 }), row('new', { status: 'PENDING_UPLOAD' }), row('held', { status: 'QUARANTINED', versionNo: 2 })]
    const moved = await moveFilesInCommand({ tx: storeOf(rows), now: new Date() }, [{ from: { recordType: 'PortalOrderRequestLine', recordIds: ['row-1'] }, to: { recordType: 'SalesOrderLine', recordId: 'line-1' }, uploadsStay: true }])
    expect(moved.map((file) => file.fileId)).toEqual(['logo'])
    expect(rows.filter((one) => one.recordType === 'SalesOrderLine').map((one) => one.id)).toEqual(['logo', 'logo-v2', 'held'])
  })
})
