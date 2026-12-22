import { describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, type Actor, type Grant, type Permission } from '@nexus/factory-domain/core/permissions'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { hideAnswer, paperSideOf, showAnswer, type HideAnswer, type PaperSide, type ShowTo } from '@nexus/factory-domain/threads/chat/floor-bridge'
import { floorKindsOf, mayShowBridgeFile, messagesWithWaitingPaper, paperSidesOf } from './bridge-walls'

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

// The Owner's answer of 2026-12-17: Sales lets a waiting paper through too, only in a chat the office opened with the floor.
describe('mayShowBridgeFile: who presses "Show to the brand" and "Show to the floor"', () => {
  const company = newId()
  const brandA = newId()
  const bridge = { companyId: company, partyId: brandA }
  const paper = { companyId: company, floorSiteId: newId() }
  const office = (permissions: readonly string[], over: Partial<Grant> = {}): Actor => ({ audience: 'office', tenantId: newId(), userId: newId(), grants: [{ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties: 'all', ...over }] })
  const role = (key: string, over: Partial<Grant> = {}) => office(templateOf(key)!.permissions, over)

  it('the owner and Sales; Sales holds no files.manage: every other file\'s sharing stays closed to it', () => {
    expect(mayShowBridgeFile(role('owner'), bridge, paper)).toBe(true)
    expect(mayShowBridgeFile(role('sales'), bridge, paper)).toBe(true)
    expect(can(role('sales'), 'files.manage' as Permission, { companyId: company })).toBe(false)
  })
  it('not by reading alone; a holder of files.manage as before', () => {
    expect(mayShowBridgeFile(role('read_only'), bridge, paper)).toBe(false)
    expect(mayShowBridgeFile(office(['threads.read', 'files.read']), bridge, paper)).toBe(false)
    expect(mayShowBridgeFile(office(['files.manage']), bridge, paper)).toBe(true)
  })
  it('over the chat\'s own company AND customer', () => {
    expect(mayShowBridgeFile(role('sales', { parties: [brandA] }), bridge, paper)).toBe(true)
    expect(mayShowBridgeFile(role('sales', { parties: [newId()] }), bridge, paper)).toBe(false)
    expect(mayShowBridgeFile(role('sales', { companies: [newId()] }), bridge, paper)).toBe(false)
  })
})

// Next round PR-11, item D1 (the Owner's answer D2 = A, 2026-12-18): who may Show may Hide — hiding only takes back the mark Show added.
describe('hideAnswer: "Hide from the brand" · "Hide from the floor", the way back of Show', () => {
  const paper = (visibility: string[], over: Partial<{ kind: string; priced: boolean; status: string; recordType: string }> = {}) => ({ recordType: 'ChatGroup', kind: 'ATTACHMENT', visibility, priced: false, status: 'AVAILABLE', ...over })
  const BOTH = ['OFFICE', 'FLOOR', 'PARTNER']
  const table: readonly [string, ReturnType<typeof paper>, ShowTo, PaperSide, HideAnswer][] = [
    // What Show let through, taken back.
    ['a floor person\'s paper the brand reads', paper(BOTH), 'brand', 'FLOOR', 'HIDE'],
    ['the brand\'s paper the floor reads', paper(BOTH), 'floor', 'BRAND', 'HIDE'],
    ['the office\'s paper shared with the brand, the floor reads', paper(BOTH), 'floor', 'OFFICE', 'HIDE'],
    // Hidden already: nothing to write.
    ['a floor paper that still waits for the office', paper(['OFFICE', 'FLOOR']), 'brand', 'FLOOR', 'HIDDEN'],
    ['the brand\'s paper the floor never got', paper(['OFFICE', 'PARTNER']), 'floor', 'BRAND', 'HIDDEN'],
    ['a priced file never reaches the floor', paper(BOTH, { priced: true }), 'floor', 'BRAND', 'HIDDEN'],
    // Never their own file from them.
    ['the brand\'s own file from the brand', paper(BOTH), 'brand', 'BRAND', 'BRANDS_OWN'],
    ['a floor person\'s own file from the floor', paper(BOTH), 'floor', 'FLOOR', 'FLOORS_OWN'],
    // Not what Show let through here.
    ['a floor photo (it reaches everybody at once)', paper(BOTH, { kind: 'PHOTO' }), 'brand', 'FLOOR', 'NOT_SHOWN_HERE'],
    ['a voice message of the brand', paper(BOTH, { kind: 'AUDIO' }), 'floor', 'BRAND', 'NOT_SHOWN_HERE'],
    ['the office\'s own file shared with the brand', paper(BOTH), 'brand', 'OFFICE', 'NOT_SHOWN_HERE'],
    ['a file on no message', paper(BOTH), 'brand', 'UNKNOWN', 'NOT_SHOWN_HERE'],
    ['a file on no message, from the floor', paper(BOTH), 'floor', 'UNKNOWN', 'NOT_SHOWN_HERE'],
    ['the office\'s paper shared with the floor only (an office note\'s)', paper(['OFFICE', 'FLOOR']), 'floor', 'OFFICE', 'NOT_SHOWN_HERE'],
    ['a file of an order', paper(BOTH, { recordType: 'SalesOrder' }), 'brand', 'FLOOR', 'NOT_SHOWN_HERE'],
    // Not ready: never written.
    ['held by the virus check', paper(BOTH, { status: 'QUARANTINED' }), 'brand', 'FLOOR', 'NOT_READY'],
    ['deleted', paper(BOTH, { status: 'DELETED' }), 'floor', 'BRAND', 'NOT_READY'],
  ]
  it.each(table.map(([name, file, from, side, answer]) => [`${name}, from the ${from}: ${answer}`, file, from, side, answer] as const))('%s', (_name, file, from, side, answer) => {
    expect(hideAnswer(file, from, side)).toBe(answer)
  })

  it('hidden, the paper waits again and Show works again; shown again, it may be hidden again (both ways)', () => {
    for (const [from, side] of [['brand', 'FLOOR'], ['floor', 'BRAND']] as const) {
      const mark = from === 'brand' ? 'PARTNER' : 'FLOOR'
      const shown = paper(BOTH)
      expect(hideAnswer(shown, from, side)).toBe('HIDE')
      const hidden = { ...shown, visibility: shown.visibility.filter((one) => one !== mark) }
      expect(showAnswer(hidden, from)).toBe('SHOW')
      expect(hideAnswer(hidden, from, side)).toBe('HIDDEN')
      expect(hideAnswer({ ...hidden, visibility: [...hidden.visibility, mark] }, from, side)).toBe('HIDE')
    }
  })

  it('it only narrows: whatever it answers, the other side keeps the file', () => {
    for (const [, file, from, side] of table) {
      if (hideAnswer(file, from, side) !== 'HIDE') continue
      const other = from === 'brand' ? 'FLOOR' : 'PARTNER'
      expect(file.visibility).toContain(other)
    }
  })
})

describe('paperSideOf · paperSidesOf: whose a chat paper is, by the messages that carry it or its first version', () => {
  it('the customer\'s before a floor person\'s before the office\'s; on no message: unknown', () => {
    expect(paperSideOf(['USER', 'PARTY'])).toBe('BRAND')
    expect(paperSideOf(['USER', 'WORKER'])).toBe('FLOOR')
    expect(paperSideOf(['USER', 'SYSTEM'])).toBe('OFFICE')
    expect(paperSideOf(['SYSTEM'])).toBe('UNKNOWN')
    expect(paperSideOf([])).toBe('UNKNOWN')
  })

  it('one read for every file: each by its own chat, its id or its first version\'s', async () => {
    const chat = newId()
    const other = newId()
    const floorPaper = { id: newId(), recordId: chat, seriesId: null }
    const newVersion = { id: newId(), recordId: chat, seriesId: newId() }
    const elsewhere = { id: newId(), recordId: chat, seriesId: null }
    const rows = [
      { authorKind: 'WORKER', attachmentFileIds: [floorPaper.id], thread: { recordId: chat } },
      { authorKind: 'PARTY', attachmentFileIds: [newVersion.seriesId!], thread: { recordId: chat } },
      // The same file on a message of ANOTHER chat says nothing here.
      { authorKind: 'PARTY', attachmentFileIds: [elsewhere.id], thread: { recordId: other } },
    ]
    const asked: unknown[] = []
    const db = { message: { findMany: async (query: unknown) => (asked.push(query), rows) } }
    const sides = await paperSidesOf(db as never, [floorPaper, newVersion, elsewhere])
    expect(Object.fromEntries(sides)).toEqual({ [floorPaper.id]: 'FLOOR', [newVersion.id]: 'BRAND', [elsewhere.id]: 'UNKNOWN' })
    expect(asked).toHaveLength(1)
    expect(await paperSidesOf(db as never, [])).toEqual(new Map())
    expect(asked).toHaveLength(1)
  })
})
