import { describe, expect, it } from 'vitest'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { FILE_CHANGE_SEEN_ACTION, ORDER_FILE_ADDED_ACTION, fileChangeAfterPrintOf, filesChangedAfterPrintIn } from './after-print'

/**
 * s3-after-print (owner round 2026-12-17, Session 3, plan § 2 N11 "after Print"): the ONE rule behind the notice (Files, Overview) and the
 * orders list's chip — the customer's newest change to a file of a printed order, until somebody of the office pressed Seen. On a stand-in
 * reader (no database); every name is made up.
 */

const PARTY = 'party-a'
const order = (id: string, partyId = PARTY) => ({ id, companyId: 'company-1', partyId })
const office = (permissions: readonly string[], parties: 'all' | readonly string[] = 'all'): Actor => ({ audience: 'office', tenantId: 'tenant-1', grants: [{ permissions, companies: 'all', sites: 'all', parties }] }) as never
const reads = office([FILES_READ])
const day = (n: number) => new Date(`2026-12-${String(n).padStart(2, '0')}T10:00:00.000Z`)

interface Change { readonly orderId: string; readonly at: Date; readonly recordId: string; readonly action?: string }
/** The audit log as the rule asks it: the newest first, and the newest Seen of each order; `asked` counts the reads. */
const log = (changes: readonly Change[], seen: Readonly<Record<string, Date>> = {}, priced = false, designs: readonly Change[] = []) => {
  const asked = { changes: 0, added: 0, seen: 0, orderIds: [] as string[] }
  const db = {
    auditLog: {
      findMany: async ({ where }: { where: { recordType: string; recordId?: { in: string[] }; action: unknown; AND: [unknown, { OR: { after: { equals: string } }[] }] } }) => {
        if (where.recordType === 'SalesOrder') {
          asked.added += 1
          expect(where.action).toBe(ORDER_FILE_ADDED_ACTION)
          return designs.filter((row) => where.recordId!.in.includes(row.orderId)).sort((a, b) => b.at.getTime() - a.at.getTime()).map((row) => ({ at: row.at, action: ORDER_FILE_ADDED_ACTION, recordId: row.orderId, actorId: 'person-1', after: { fileId: row.recordId, afterPrint: true } }))
        }
        asked.changes += 1
        expect(where.recordType).toBe('StoredFile')
        asked.orderIds = where.AND[1].OR.map((entry) => entry.after.equals)
        return [...changes].filter((row) => asked.orderIds.includes(row.orderId)).sort((a, b) => b.at.getTime() - a.at.getTime()).map((row) => ({ at: row.at, action: row.action ?? 'portal.files.replace', recordId: row.recordId, actorId: 'person-a', after: { orderId: row.orderId, afterPrint: true } }))
      },
      groupBy: async ({ where }: { where: { action: string; recordId: { in: string[] } } }) => {
        asked.seen += 1
        expect(where.action).toBe(FILE_CHANGE_SEEN_ACTION)
        return where.recordId.in.flatMap((id) => (seen[id] ? [{ recordId: id, _max: { at: seen[id] } }] : []))
      },
    },
    storedFile: { findUnique: async () => ({ originalName: 'made-up-listino.pdf', priced }) },
    user: { findUnique: async () => ({ displayName: 'Made-up Anna' }) },
  }
  return { db: db as never, asked }
}

describe('a file changed after the print: one rule for the list and the order', () => {
  it('three reads for the whole page, however many orders; a later Seen ends it, a change after that brings it back', async () => {
    const changes = [{ orderId: 'o-1', at: day(10), recordId: 'f-1' }, { orderId: 'o-2', at: day(10), recordId: 'f-2' }, { orderId: 'o-3', at: day(9), recordId: 'f-3' }, { orderId: 'o-3', at: day(12), recordId: 'f-4' }]
    const { db, asked } = log(changes, { 'o-2': day(11), 'o-3': day(11) })
    expect([...(await filesChangedAfterPrintIn(db, ['o-1', 'o-2', 'o-3', 'o-4'].map((id) => order(id)), reads))].sort()).toEqual(['o-1', 'o-3'])
    expect([asked.changes, asked.added, asked.seen]).toEqual([1, 1, 1])
    expect(await fileChangeAfterPrintOf(db, order('o-3'), reads)).toMatchObject({ fileId: 'f-4', act: 'REPLACED', fileName: 'made-up-listino.pdf', by: 'Made-up Anna' })
    expect(await fileChangeAfterPrintOf(db, order('o-2'), reads)).toBeNull()
  })

  it('a new design on a line is a change too: named by its file, the newest of the two kinds wins, and Seen ends it', async () => {
    const { db } = log([{ orderId: 'o-1', at: day(10), recordId: 'f-1' }, { orderId: 'o-2', at: day(12), recordId: 'f-2' }], { 'o-3': day(13) }, false, [{ orderId: 'o-1', at: day(11), recordId: 'd-1' }, { orderId: 'o-2', at: day(11), recordId: 'd-2' }, { orderId: 'o-3', at: day(12), recordId: 'd-3' }])
    expect(await fileChangeAfterPrintOf(db, order('o-1'), reads)).toMatchObject({ fileId: 'd-1', act: 'ADDED', by: 'Made-up Anna' })
    expect(await fileChangeAfterPrintOf(db, order('o-2'), reads)).toMatchObject({ fileId: 'f-2', act: 'REPLACED' })
    expect(await fileChangeAfterPrintOf(db, order('o-3'), reads)).toBeNull()
  })

  it('no printed order on the page: the log is not read at all', async () => {
    const { db, asked } = log([])
    expect((await filesChangedAfterPrintIn(db, [], reads)).size).toBe(0)
    expect([asked.changes, asked.added, asked.seen]).toEqual([0, 0, 0])
  })

  it('only who may read that order\'s files: no files right, or another customer\'s order, reads nothing, on the list and on the order', async () => {
    const { db, asked } = log([{ orderId: 'o-1', at: day(10), recordId: 'f-1' }, { orderId: 'o-b', at: day(10), recordId: 'f-b' }])
    for (const viewer of [office([]), office([FILES_READ], ['party-c'])]) {
      expect((await filesChangedAfterPrintIn(db, [order('o-1')], viewer)).size).toBe(0)
      expect(await fileChangeAfterPrintOf(db, order('o-1'), viewer)).toBeNull()
    }
    expect(asked.changes).toBe(0)
    expect([...(await filesChangedAfterPrintIn(db, [order('o-1'), order('o-b', 'party-b')], office([FILES_READ], [PARTY])))]).toEqual(['o-1'])
    expect(asked.orderIds).toEqual(['o-1'])
    expect(await fileChangeAfterPrintOf(db, order('o-1'), null)).toBeNull()
  })

  it('a priced file is never named to a reader without the price right', async () => {
    const { db } = log([{ orderId: 'o-1', at: day(10), recordId: 'f-1' }], {}, true)
    expect(await fileChangeAfterPrintOf(db, order('o-1'), reads)).toMatchObject({ fileId: 'f-1', fileName: null })
  })
})
