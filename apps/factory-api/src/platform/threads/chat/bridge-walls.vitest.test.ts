import { describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { floorKindsOf, messagesWithWaitingPaper } from './bridge-walls'

/**
 * Session 5 N23 (the brand wall): which messages of a chat with the floor say "A file waits for the office." to the brand — the pure part
 * of messagesWithWaitingPaper over a made-up store (the database part: bridges.pg.vitest.test.ts).
 */

type Row = { id: string; recordType: string; kind: string; visibility: string[]; status: string }
const tenant = (rows: readonly Row[]) => {
  const asked: string[][] = []
  const db = { storedFile: { findMany: async ({ where }: { where: { id: { in: string[] }; recordType: string; status: string } }) => (asked.push([...where.id.in]), rows.filter((row) => where.id.in.includes(row.id) && row.recordType === where.recordType && row.status === where.status)) } }
  return { asked, inTenant: <T>(work: (client: never) => Promise<T>): Promise<T> => work(db as never) }
}
const file = (over: Partial<Row> = {}): Row => ({ id: newId(), recordType: 'ChatGroup', kind: 'ATTACHMENT', visibility: ['OFFICE', 'FLOOR'], status: 'AVAILABLE', ...over })
const message = (authorKind: string, attachmentFileIds: string[]) => ({ id: newId(), authorKind, attachmentFileIds })

describe('messagesWithWaitingPaper', () => {
  it('a floor post with a paper the office has not shared: its message id, and only its', async () => {
    const waiting = file()
    const shared = file({ visibility: ['OFFICE', 'FLOOR', 'PARTNER'] })
    const taken = file({ status: 'DELETED' })
    const posts = [message('WORKER', [waiting.id]), message('WORKER', [shared.id]), message('WORKER', [taken.id]), message('WORKER', [])]
    const { inTenant } = tenant([waiting, shared, taken])
    expect(await messagesWithWaitingPaper(inTenant, posts, new Map([[shared.id, {}]]))).toEqual(new Set([posts[0]!.id]))
  })

  it('nothing is read when the brand sees every file of the floor\'s posts; an office post\'s unseen file is never told', async () => {
    const photo = file({ kind: 'PHOTO', visibility: ['OFFICE', 'FLOOR', 'PARTNER'] })
    const kept = file()
    const { inTenant, asked } = tenant([photo, kept])
    expect(await messagesWithWaitingPaper(inTenant, [message('WORKER', [photo.id]), message('USER', [kept.id])], new Map([[photo.id, {}]]))).toEqual(new Set())
    expect(asked).toEqual([])
  })
})

// Session 5 N24 (screens): what a floor person's post is, on the brand's page (the partner role has no grant on Message.floorKind).
describe('floorKindsOf', () => {
  it('asks only the floor\'s own posts of the page, and says UPDATE or QUESTION by message id', async () => {
    const update = message('WORKER', [])
    const plain = message('WORKER', [])
    const brand = message('PARTY', [])
    const asked: unknown[] = []
    const db = { message: { findMany: async (args: { where: { id: { in: string[] }; audience: string } }) => (asked.push(args.where), [{ id: update.id, floorKind: 'UPDATE' }]) } }
    const kinds = await floorKindsOf((work) => work(db as never), [update, plain, brand])
    expect(kinds).toEqual(new Map([[update.id, 'UPDATE']]))
    expect(asked).toEqual([{ id: { in: [update.id, plain.id] }, audience: 'PARTNER', floorKind: { not: null } }])
  })

  it('a page with no floor post asks nothing', async () => {
    const work = async () => {
      throw new Error('no read')
    }
    expect(await floorKindsOf(work as never, [message('USER', []), message('PARTY', [])])).toEqual(new Map())
  })
})
