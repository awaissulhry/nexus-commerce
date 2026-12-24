import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { CHAT_SWITCHES, CHAT_WAIT_GIVE_UP_MS, CHAT_WAIT_MS } from '@nexus/factory-domain/threads/chat/waiting'
import { command, type CommandCaller } from '../../../core/command'
import { readOfficeOrderFiles } from '../../../modules/sales/orders/order-files'
import { useServerClock } from '../../../core/time'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { getFile, listFiles, storeGeneratedFile, setVisibility } from '../../files/files'
import { processFiles } from '../../files/service'
import { systemContext } from '../../outbox/system'
import { fanOut } from '../../notifications/fan-out'
import { partnerFanOut } from '../../portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../portal/notifications/mail'
import { unsentMessages } from '../../privacy/erasure/sources/shared'
import type { PersonFacts } from '../../privacy/erasure/sources/type'
import { lookAtFiles } from '../replies'
import { knownContentOf } from '../../files/known-content'
import { postNote, readThread } from '../threads'
import type { OfficeContext } from '../../../core/context'
import { discardUpload } from './unused-upload'
import { showFiles } from '../designer/show-files'
import { chatWaitHandler, sendDue, sendWaiting, undoWaiting, writeToCustomer } from './waiting'
import { sweepChatWaits } from './waiting-sweep'
import { adminOf, DESIGNER, everywhere, idOf, officeAs, onlyParty, OWNER, planted, portalAs, SALES, s3World, written, type S3World } from './testing/s3-world'

/**
 * Ten seconds on the server before a message goes to the customer: nobody of the customer reads anything of it before, its writer takes it back, it goes
 * once and only once whoever comes first (the worker, the open page), in its writer's name with their rights at that moment, and its files are shown to
 * the customer with it and never before. The walls hold in the wait, in the list of what waits and when it goes.
 */

let h: Harness
let world: S3World
let buyer: Browser
let order = ''

const owner = () => officeAs(h, world, world.office.owner, everywhere(OWNER))
const ORDER = () => ({ type: 'SalesOrder', id: order })
/** The tenant's system, as the worker calls it. */
const system = (): CommandCaller => ({ ...owner(), factoryContext: systemContext(world.tenantId, newId()) })
const later = (ms: number) => h.clock.set(new Date(h.clock.now().getTime() + ms))
const portalPage = async () => JSON.stringify((await buyer.get(`/portal/threads/SalesOrder/${order}`)).body) + JSON.stringify((await buyer.get('/portal/chat/conversations?tab=ALL')).body)
const own = async (caller: CommandCaller = owner()) => (await readThread(caller, ORDER(), { limit: 50 })).waiting ?? []
const photo = (visibility: ('OFFICE' | 'PARTNER')[] = ['OFFICE']) =>
  storeGeneratedFile(processFiles(), owner(), { companyId: world.companyA, recordType: 'SalesOrder', recordId: order, kind: 'PHOTO', originalName: `Made-up ${newId().slice(-6)}.jpg`, contentType: 'image/jpeg', body: Buffer.from(`made-up ${newId()}`), visibility, partyId: visibility.includes('PARTNER') ? world.p1 : null })

beforeAll(async () => {
  h = await startHarness('chat_waiting')
  h.clock.set(new Date())
  useServerClock(h.clock) // one clock for the office's calls and the portal's requests
  freshGuard(h)
  world = await s3World(h, 'waiting')
  buyer = await portalAs(h, world, world.people.buyer)
  order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useServerClock(undefined)
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('ten seconds before the customer reads it', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('it waits: its writer sees it with the seconds left, no colleague and nobody of the customer; then it goes, once, whoever comes first', async () => {
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: the suits leave on Friday.' }, `wait-${newId()}`)
    expect(waiting).toMatchObject({ state: 'WAITS', body: 'Made-up: the suits leave on Friday.', problem: null, messageId: null })
    expect(waiting.inMs).toBeGreaterThan(0)
    expect(waiting.inMs).toBeLessThanOrEqual(CHAT_WAIT_MS)
    expect((await own()).map((item) => item.id)).toEqual([waiting.id])
    expect(await own(officeAs(h, world, world.office.sales, everywhere(SALES)))).toEqual([])
    expect(await portalPage()).not.toContain('the suits leave on Friday')
    // Too early: nobody sends it.
    expect(await sendDue(system(), waiting.id)).toBe('WAITS')
    later(CHAT_WAIT_MS + 1)
    const both = await Promise.all([sendDue(system(), waiting.id), sendDue(system(), waiting.id)])
    expect(both.filter((outcome) => outcome === 'SENT')).toHaveLength(1)
    expect(await sendDue(system(), waiting.id)).toBe('SETTLED')
    const rows = await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" WHERE "bodyText" = 'Made-up: the suits leave on Friday.'`)
    expect(rows[0]!.n).toBe(1)
    expect(await own()).toEqual([])
    expect(await portalPage()).toContain('the suits leave on Friday')
    const sent = (await readThread(owner(), ORDER(), { limit: 50 })).messages.find((message) => message.body === 'Made-up: the suits leave on Friday.')
    expect(sent).toMatchObject({ direction: 'OUTBOUND', channel: 'PORTAL', author: { id: world.office.owner } })
  })

  it('taken back: it never goes; what it said is answered for the box; pressed twice is the same; after it went: said in words', async () => {
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: wrong price list.' }, `wait-${newId()}`)
    const back = await undoWaiting(owner(), waiting.id)
    expect(back.waiting).toMatchObject({ state: 'UNDONE', body: 'Made-up: wrong price list.' })
    expect((await undoWaiting(owner(), waiting.id)).waiting.state).toBe('UNDONE')
    later(CHAT_WAIT_MS + 1)
    expect(await sendDue(system(), waiting.id)).toBe('SETTLED')
    expect(await portalPage()).not.toContain('wrong price list')
    const next = (await writeToCustomer(owner(), ORDER(), { body: 'Made-up: it goes.' }, `wait-${newId()}`)).waiting
    later(CHAT_WAIT_MS + 1)
    expect((await sendWaiting(owner(), next.id)).waiting).toMatchObject({ state: 'SENT', messageId: expect.any(String) })
    await expect(undoWaiting(owner(), next.id)).rejects.toMatchObject({ code: 'conflict', issues: [{ path: 'refusal/ALREADY_WENT' }] })
  })

  it('its writer’s alone: a colleague who tries its id, to take it back or to send it: not found', async () => {
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: mine.' }, `wait-${newId()}`)
    const sales = officeAs(h, world, world.office.sales, everywhere(SALES))
    await expect(undoWaiting(sales, waiting.id)).rejects.toMatchObject({ code: 'not_found' })
    await expect(sendWaiting(sales, waiting.id)).rejects.toMatchObject({ code: 'not_found' })
    await undoWaiting(owner(), waiting.id)
  })

  it('pressed twice after a lost answer (the same key): one message waits', async () => {
    const key = `wait-${newId()}`
    const one = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: once.' }, key)
    const two = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: once.' }, key)
    expect(two.waiting.id).toBe(one.waiting.id)
    await undoWaiting(owner(), one.waiting.id)
  })

  it('its pictures are the office’s until it goes, the customer’s with it; taken back they stay the office’s', async () => {
    const [first, second] = [await photo(), await photo()]
    const visible = async (id: string) => (await adminOf(h)<{ visibility: string[]; partyId: string | null }>(`SELECT visibility::text[] AS visibility, "partyId"::text AS "partyId" FROM "StoredFile" WHERE id = $1`, [id]))[0]!
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: '', attachments: [first.id, second.id] }, `wait-${newId()}`)
    expect(waiting.attachments).toHaveLength(2)
    expect(await visible(first.id)).toEqual({ visibility: ['OFFICE'], partyId: null })
    expect((await buyer.get(`/files/${first.id}/download`)).status).toBeGreaterThanOrEqual(400)
    later(CHAT_WAIT_MS + 1)
    expect(await sendDue(system(), waiting.id)).toBe('SENT')
    for (const id of [first.id, second.id]) expect(await visible(id)).toEqual({ visibility: ['OFFICE', 'PARTNER'], partyId: world.p1 })
    expect(await portalPage()).toContain(first.id)
    const third = await photo()
    const back = (await writeToCustomer(owner(), ORDER(), { body: 'Made-up: look', attachments: [third.id] }, `wait-${newId()}`)).waiting
    await undoWaiting(owner(), back.id)
    expect(await visible(third.id)).toEqual({ visibility: ['OFFICE'], partyId: null })
  })

  it('"remind me if nobody answers" goes with the message, also with the page closed: one reminder at it, for its writer; taken back, none', async () => {
    const reminders = () => adminOf(h)<{ userId: string; messageId: string; at: Date }>(`SELECT "userId"::text AS "userId", "messageId"::text AS "messageId", "remindAt" AS at FROM "Reminder" WHERE "recordId" = $1 ORDER BY "createdAt"`, [order])
    const before = (await reminders()).length
    const gone = (await writeToCustomer(owner(), ORDER(), { body: 'Made-up: taken back', remindInDays: 3 }, `wait-${newId()}`)).waiting
    expect(gone.remindInDays).toBe(3)
    expect((await undoWaiting(owner(), gone.id)).waiting.remindInDays).toBe(3) // the box has its tick again
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: which leather?', remindInDays: 3 }, `wait-${newId()}`)
    expect(await reminders()).toHaveLength(before)
    later(CHAT_WAIT_MS + 1)
    expect(await sendDue(system(), waiting.id)).toBe('SENT') // the worker's: nobody's page is open
    expect(await sendDue(system(), waiting.id)).toBe('SETTLED')
    const [set, ...more] = (await reminders()).slice(before)
    expect(more).toEqual([])
    const sent = (await adminOf(h)<{ messageId: string }>(`SELECT "messageId"::text AS "messageId" FROM "ChatWait" WHERE id = $1`, [waiting.id]))[0]!
    expect(set).toMatchObject({ userId: world.office.owner, messageId: sent.messageId })
    expect(set!.at.getTime() - h.clock.now().getTime()).toBe(3 * 86_400_000)
    expect(JSON.stringify((await buyer.get(`/portal/threads/SalesOrder/${order}`)).body)).not.toContain('remind')
  })

  it('no right to share files: said at the press in words, nothing waits; a file the customer has already goes', async () => {
    const plain = officeAs(h, world, world.office.sales, everywhere(SALES.filter((permission) => permission !== 'files.manage')))
    const mine = await photo()
    await expect(writeToCustomer(plain, ORDER(), { body: 'Made-up: see', attachments: [mine.id] })).rejects.toMatchObject({ code: 'validation_failed', issues: expect.arrayContaining([expect.objectContaining({ path: 'refusal/NO_SHARE_RIGHT' })]) })
    expect(await own(plain)).toEqual([])
    const shared = await photo(['OFFICE', 'PARTNER'])
    const { waiting } = await writeToCustomer(plain, ORDER(), { body: 'Made-up: see', attachments: [shared.id] }, `wait-${newId()}`)
    expect(waiting.state).toBe('WAITS')
    await undoWaiting(plain, waiting.id)
  })

  it('who may write to the customer sends the file they just put into the box: audited, with its message; never another one', async () => {
    const plain = officeAs(h, world, world.office.sales, everywhere(SALES.filter((permission) => permission !== 'files.manage')))
    const made = (caller: CommandCaller, bytes: string, over: { recordId?: string } = {}) =>
      storeGeneratedFile(processFiles(), caller, { companyId: world.companyA, recordType: 'SalesOrder', recordId: over.recordId ?? order, kind: 'PHOTO', originalName: `Made-up ${newId().slice(-6)}.jpg`, contentType: 'image/jpeg', body: Buffer.from(bytes), visibility: ['OFFICE'] })
    const refused = (fileId: string, code = 'NO_SHARE_RIGHT') =>
      expect(writeToCustomer(plain, ORDER(), { body: 'Made-up: see', attachments: [fileId] })).rejects.toMatchObject({ issues: expect.arrayContaining([expect.objectContaining({ path: `refusal/${code}` })]) })
    const [mine, theirs, second, priced] = [await made(plain, `mine ${newId()}`), await made(owner(), `theirs ${newId()}`), await made(plain, `second ${newId()}`), await made(plain, `priced ${newId()}`)]
    await adminOf(h)(`UPDATE "StoredFile" SET priced = true WHERE id = $1`, [priced.id])
    // The bytes of a file on another customer's order, put into the box again from the device.
    const [other] = await adminOf(h)<{ id: string }>(`SELECT o.id FROM "SalesOrder" o WHERE o."partyId" <> $1 AND o."companyId" = $2 LIMIT 1`, [world.p1, world.companyA])
    const words = `another customer's ${newId()}`
    expect(other).toBeDefined()
    await made(owner(), words, { recordId: other!.id })
    const again = await made(plain, words)
    CHAT_SWITCHES.writerSendsOwnFiles = false
    await refused(mine.id)
    CHAT_SWITCHES.writerSendsOwnFiles = true
    try {
      await refused(theirs.id)
      await refused(again.id, 'SAME_FILE_HERE')
      // A paper that lies in the factory already, taken down, renamed and put into the box: one with prices, a body's measures, or any file of the order.
      const lies = async (set: string | null) => {
        const bytes = `lies here ${newId()}`
        const paper = await made(owner(), bytes)
        if (set) await planted(h, [{ sql: `UPDATE "StoredFile" SET ${set} WHERE id = $1`, values: [paper.id] }])
        return (await made(plain, bytes)).id
      }
      const theCustomers = `visibility = ARRAY['OFFICE', 'PARTNER']::"FileAudience"[], "partyId" = '${world.p1}'`
      await refused(await lies(null), 'SAME_FILE_ASK')
      for (const set of [`priced = true, ${theCustomers}`, `category = 'MEASUREMENTS', ${theCustomers}`]) await refused(await lies(set), 'SAME_FILE_HERE')
      // What this customer has already goes, and so does the same photo put into the box a second time.
      const twice = `twice ${newId()}`
      await made(plain, twice)
      for (const id of [await lies(theCustomers), (await made(plain, twice)).id]) await undoWaiting(plain, (await writeToCustomer(plain, ORDER(), { body: 'Made-up: see', attachments: [id] }, `wait-${newId()}`)).waiting.id)
      const goes = async (fileId: string) => undoWaiting(plain, (await writeToCustomer(plain, ORDER(), { body: 'Made-up: see', attachments: [fileId] }, `wait-${newId()}`)).waiting.id)
      const saysInside = async (caller: CommandCaller, bytes: string, recordId = order) => postNote(caller, { type: 'SalesOrder', id: recordId }, { body: 'Made-up: is this good?', mentions: [], attachments: [(await made(caller, bytes, { recordId })).id], forFloor: false })
      // Our own people's photo in another customer's chat can show that customer's goods, whoever took it; a colleague's paper on an internal note is no new
      // file: the writer says once that it is right for this customer, before the press (the look) or at it (409), and the history keeps who said it.
      for (const [caller, where] of [[owner(), other!.id], [plain, other!.id], [owner(), order], [plain, order]] as const) {
        const bytes = `known already ${newId()}`
        await saysInside(caller, bytes, where)
        const file = await made(plain, bytes)
        expect((await lookAtFiles(plain, ORDER(), [file.id])).files).toEqual([{ fileId: file.id, word: 'ASK' }])
        await expect(writeToCustomer(plain, ORDER(), { body: 'Made-up: see', attachments: [file.id] })).rejects.toMatchObject({ code: 'conflict', issues: expect.arrayContaining([expect.objectContaining({ path: 'refusal/SAME_FILE_ASK' })]) })
        const said = (await writeToCustomer(plain, ORDER(), { body: 'Made-up: see', attachments: [file.id], sameFileOk: true }, `wait-${newId()}`)).waiting
        later(CHAT_WAIT_MS + 1)
        expect(await sendDue(system(), said.id)).toBe('SENT')
        expect(await adminOf(h)(`SELECT "actorId"::text AS by, after->>'sameFileOk' AS said FROM "AuditLog" WHERE action = 'files.setVisibility' AND "recordId" = $1`, [file.id])).toEqual([{ by: world.office.sales, said: 'true' }])
      }
      // Whoever may share every file is asked as well, also about another customer's own design: never in silence.
      const theirDesign = `another customer's design, by the owner ${newId()}`
      const drawnThere = await made(owner(), theirDesign, { recordId: other!.id })
      await planted(h, [{ sql: `UPDATE "StoredFile" SET category = 'ARTWORK' WHERE id = $1`, values: [drawnThere.id] }])
      const again2 = await made(owner(), theirDesign)
      expect((await lookAtFiles(owner(), ORDER(), [again2.id])).files[0]!.word).toBe('ASK')
      expect((await lookAtFiles(plain, ORDER(), [(await made(plain, theirDesign)).id])).files[0]!.word).toBe('STAYS')
      await expect(writeToCustomer(owner(), ORDER(), { body: 'Made-up: see', attachments: [again2.id] })).rejects.toMatchObject({ issues: expect.arrayContaining([expect.objectContaining({ path: 'refusal/SAME_FILE_ASK' })]) })
      // The one step every file passes on its way to a customer: a designer's own, and what the office passes on for them.
      const drawing = `a designer's picture ${newId()}`
      await saysInside(owner(), drawing, other!.id)
      const passed = await made(plain, drawing)
      const show = (caller: CommandCaller, fileId: string, sameFileOk = false) => showFiles(caller, caller.factoryContext as OfficeContext, { shownFor: newId(), record: ORDER(), partyId: world.p1, fileIds: [fileId], sameFileOk })
      await expect(show(plain, passed.id)).rejects.toMatchObject({ code: 'conflict', issues: expect.arrayContaining([expect.objectContaining({ path: 'refusal/SAME_FILE_ASK' })]) })
      await expect(show(plain, (await made(plain, theirDesign)).id, true)).rejects.toMatchObject({ issues: expect.arrayContaining([expect.objectContaining({ path: 'refusal/SAME_FILE_HERE' })]) })
      await show(plain, passed.id, true)
      // Dropped into the other customer's box by mistake and taken out again: off that record, and it says nothing any more.
      const dropped = `dropped by mistake ${newId()}`
      const wrong = await made(plain, dropped, { recordId: other!.id })
      expect((await lookAtFiles(plain, ORDER(), [(await made(plain, dropped)).id])).files[0]!.word).toBe('ASK')
      await expect(discardUpload(processFiles(), owner(), wrong.id)).rejects.toMatchObject({ code: 'not_found' }) // a colleague's
      expect(await discardUpload(processFiles(), plain, wrong.id)).toEqual({ discarded: true })
      await goes((await made(plain, dropped)).id)
      // One that is still on its way is taken off as well: it would come to the record by itself later.
      const onItsWay = await made(plain, `on its way ${newId()}`)
      await planted(h, [{ sql: `UPDATE "StoredFile" SET status = 'PENDING_UPLOAD', "availableAt" = NULL WHERE id = $1`, values: [onItsWay.id] }])
      expect(await discardUpload(processFiles(), plain, onItsWay.id)).toEqual({ discarded: true })
      // One that stood on the other customer's record for weeks, and was deleted only today, was no slip of the hand.
      const stood = `stood there for weeks ${newId()}`
      const long = await made(plain, stood, { recordId: other!.id })
      await planted(h, [{ sql: `UPDATE "StoredFile" SET "createdAt" = now() - interval '21 days', status = 'DELETED', "deletedAt" = now() WHERE id = $1`, values: [long.id] }])
      expect((await lookAtFiles(plain, ORDER(), [(await made(plain, stood)).id])).files[0]!.word).toBe('ASK')
      // Our own colour card: it went onto the other customer's order, and from there to them with a question. Asking this one too is daily work.
      const card = `our colour card ${newId()}`
      const [colour] = await adminOf(h)<{ id: string }>(`SELECT id::text AS id FROM "Colour" LIMIT 1`)
      const [ours, onTheirOrder, wentThere] = [await made(owner(), card), await made(owner(), card, { recordId: other!.id }), await made(owner(), card, { recordId: other!.id })]
      const theirQuestion = newId()
      await planted(h, [
        { sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", "createdAt", "updatedAt") SELECT $1, "tenantId", "companyId", 'SalesOrder', id, "partyId", 'COLOUR', 'Made-up: this red?', now() + interval '3 days', now(), now() FROM "SalesOrder" WHERE id = $2`, values: [theirQuestion, other!.id] },
        { sql: `UPDATE "StoredFile" SET "recordType" = 'Colour', "recordId" = $2 WHERE id = $1`, values: [ours.id, colour!.id] },
        { sql: `UPDATE "StoredFile" SET "sourceFileId" = $2 WHERE id = $1`, values: [onTheirOrder.id, ours.id] },
        { sql: `UPDATE "StoredFile" SET "recordType" = 'ApprovalRequest', "recordId" = $2, "sourceFileId" = $3 WHERE id = $1`, values: [wentThere.id, theirQuestion, onTheirOrder.id] },
      ])
      expect((await lookAtFiles(plain, ORDER(), [(await made(plain, card)).id])).files[0]!.word).toBe('ASK')
      // The same chain, but nobody of our office put its first file there: it came with a mail of somebody we do not know yet.
      const [{ by }] = (await adminOf(h)<{ by: string }>(`SELECT "createdById"::text AS by FROM "StoredFile" WHERE id = $1`, [ours.id])) as [{ by: string }]
      await planted(h, [{ sql: `UPDATE "StoredFile" SET "createdById" = NULL WHERE id = $1`, values: [ours.id] }])
      expect((await lookAtFiles(plain, ORDER(), [(await made(plain, card)).id])).files[0]!.word).toBe('STAYS')
      await planted(h, [{ sql: `UPDATE "StoredFile" SET "createdById" = $2 WHERE id = $1`, values: [ours.id, by] }])
      // Nor when one of us put it by hand on the request of somebody we do not know yet: it is that stranger's design.
      const stranger = newId()
      await planted(h, [
        { sql: `INSERT INTO "Inquiry" SELECT * FROM jsonb_populate_record(NULL::"Inquiry", (SELECT to_jsonb(i) || jsonb_build_object('id', $1::text, 'number', 'SEED-INQ-9099', 'partyId', NULL) FROM "Inquiry" i LIMIT 1))`, values: [stranger] },
        { sql: `UPDATE "StoredFile" SET "recordType" = 'Inquiry', "recordId" = $2 WHERE id = $1`, values: [ours.id, stranger] },
      ])
      expect(await adminOf(h)(`SELECT id FROM "Inquiry" WHERE id = $1`, [stranger])).toHaveLength(1)
      expect((await lookAtFiles(plain, ORDER(), [(await made(plain, card)).id])).files[0]!.word).toBe('STAYS')
      await planted(h, [{ sql: `UPDATE "StoredFile" SET "recordType" = 'Colour', "recordId" = $2 WHERE id = $1`, values: [ours.id, colour!.id] }])
      // The same chain, but it began on their order: a design of theirs, wherever its copies went.
      await planted(h, [{ sql: `UPDATE "StoredFile" SET "sourceFileId" = NULL WHERE id = $1`, values: [onTheirOrder.id] }])
      expect((await lookAtFiles(plain, ORDER(), [(await made(plain, card)).id])).files[0]!.word).toBe('STAYS')
      // A maker works with our customers' designs every day: nobody is asked whether it is right for them.
      const [maker] = await adminOf(h)<{ id: string }>(`SELECT id::text AS id FROM "Party" WHERE NOT (roles && ARRAY['CUSTOMER', 'BRAND']::"PartyRole"[]) AND cardinality(roles) > 0 LIMIT 1`)
      const [toMaker] = await adminOf(h)<{ id: string; sha256: string }>(`SELECT id::text AS id, sha256 FROM "StoredFile" WHERE id = $1`, [(await made(plain, card)).id])
      expect(await owner().withClient((client) => knownContentOf(client, [toMaker!], { partyId: maker!.id, writerId: world.office.sales }))).toEqual(new Map([[toMaker!.id, { asNew: 'GOES', anothers: 'GOES' }]]))
      // The share by hand and "Use on another record" ask the same, inside the write: refused in words, passed by a tick that the history keeps.
      const shared = `shared by hand ${newId()}`
      await saysInside(owner(), shared, other!.id)
      const byHand = await made(owner(), shared)
      const sharing = { visibility: ['OFFICE', 'PARTNER'] as const, partyId: world.p1, version: 1 }
      const TICK = { reason: '', codes: ['SAME_FILE_KNOWN'], ticked: ['SAME_FILE_KNOWN'] }
      await expect(setVisibility(owner(), byHand.id, sharing)).rejects.toMatchObject({ issues: [expect.objectContaining({ path: 'override/SAME_FILE_KNOWN' })] })
      expect((await setVisibility(owner(), byHand.id, { ...sharing, override: TICK })).visibility).toEqual(['OFFICE', 'PARTNER'])
      expect(await adminOf(h)(`SELECT "actorId"::text AS by, after->'overridden'->'ticked' AS ticked FROM "AuditLog" WHERE action = 'files.setVisibility' AND "recordId" = $1`, [byHand.id])).toEqual([{ by: world.office.owner, ticked: ['SAME_FILE_KNOWN'] }])
      // Taken back it asks nothing.
      await setVisibility(owner(), byHand.id, { visibility: ['OFFICE'], version: 2 })
      // One that a message carries stays.
      const onANote = await made(plain, `on a note ${newId()}`)
      await postNote(plain, ORDER(), { body: 'Made-up: this one', mentions: [], attachments: [onANote.id], forFloor: false })
      await expect(discardUpload(processFiles(), plain, onANote.id)).rejects.toMatchObject({ code: 'not_found' })
      // The same photo twice to this same customer, and a picture they have from a question.
      const twiceSent = `sent before ${newId()}`
      const first = (await writeToCustomer(plain, ORDER(), { body: 'Made-up: see', attachments: [(await made(plain, twiceSent)).id] }, `wait-${newId()}`)).waiting
      later(CHAT_WAIT_MS + 1)
      expect(await sendDue(system(), first.id)).toBe('SENT')
      await goes((await made(plain, twiceSent)).id)
      const fromAQuestion = `from a question ${newId()}`
      const [, copy] = [await made(owner(), fromAQuestion), await made(owner(), fromAQuestion)]
      await planted(h, [{ sql: `UPDATE "StoredFile" SET ${theCustomers} WHERE id = $1`, values: [copy.id] }])
      await goes((await made(plain, fromAQuestion)).id)
      // Another customer's design stays theirs, also when somebody puts it into a note first.
      const design = `another customer's design ${newId()}`
      const drawn = await made(owner(), design, { recordId: other!.id })
      await planted(h, [{ sql: `UPDATE "StoredFile" SET category = 'ARTWORK' WHERE id = $1`, values: [drawn.id] }])
      await saysInside(plain, design)
      await refused((await made(plain, design)).id, 'SAME_FILE_HERE')
      // Who writes to the customer but manages no orders (the money desk, the planner, the warehouse) writes words.
      const speaker = officeAs(h, world, world.office.sales, everywhere(SALES.filter((permission) => permission !== 'files.manage' && permission !== 'orders.manage')))
      const theirOwn = await made(speaker, `theirs alone ${newId()}`)
      await expect(writeToCustomer(speaker, ORDER(), { body: 'Made-up: see', attachments: [theirOwn.id] })).rejects.toMatchObject({ issues: expect.arrayContaining([expect.objectContaining({ path: 'refusal/NO_SHARE_RIGHT' })]) })
      await undoWaiting(speaker, (await writeToCustomer(speaker, ORDER(), { body: 'Made-up: words alone' }, `wait-${newId()}`)).waiting.id)
      await expect(writeToCustomer(plain, ORDER(), { body: 'Made-up: see', attachments: [priced.id] })).rejects.toMatchObject({ code: 'validation_failed' })
      const { waiting } = await writeToCustomer(plain, ORDER(), { body: 'Made-up: see', attachments: [mine.id] }, `wait-${newId()}`)
      const sight = async () => (await adminOf(h)<{ visibility: string[] }>(`SELECT visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1`, [mine.id]))[0]!.visibility
      expect(await sight()).toEqual(['OFFICE'])
      later(CHAT_WAIT_MS + 1)
      expect(await sendDue(system(), waiting.id)).toBe('SENT')
      expect(await sight()).toEqual(['OFFICE', 'PARTNER'])
      expect(await adminOf(h)(`SELECT "actorId"::text AS by FROM "AuditLog" WHERE action = 'files.setVisibility' AND "recordId" = $1`, [mine.id])).toEqual([{ by: world.office.sales }])
      await refused((await made(owner(), `theirs ${newId()}`)).id)
      const back = (await writeToCustomer(plain, ORDER(), { body: 'Made-up: look', attachments: [second.id] }, `wait-${newId()}`)).waiting
      await undoWaiting(plain, back.id)
      CHAT_SWITCHES.writerSendsOwnFiles = false
      await refused(second.id)
    } finally {
      CHAT_SWITCHES.writerSendsOwnFiles = true
    }
  })

  it('every refusal of a reply comes at the press: another customer named, words that look like a price, a designer who may not write to the customer, another customer’s order', async () => {
    await expect(writeToCustomer(owner(), ORDER(), { body: 'Made-up: that costs 480 euro.' })).rejects.toMatchObject({ code: 'conflict', issues: [{ path: 'refusal/NAMES_A_PRICE' }] })
    // A picture no copy without its place can be made of: the customer could never open it, so the office hears it at the press.
    const heic = await storeGeneratedFile(processFiles(), owner(), { companyId: world.companyA, recordType: 'SalesOrder', recordId: order, kind: 'PHOTO', originalName: 'Made-up.heic', contentType: 'image/heic', body: Buffer.from(`made-up ${newId()}`), visibility: ['OFFICE'] })
    await expect(writeToCustomer(owner(), ORDER(), { body: 'Made-up: see', attachments: [heic.id] })).rejects.toMatchObject({ code: 'validation_failed', issues: expect.arrayContaining([expect.objectContaining({ path: 'refusal/PICTURE_STAYS' })]) })
    await expect(writeToCustomer(officeAs(h, world, world.office.designer, everywhere(DESIGNER)), ORDER(), { body: 'Made-up: hello' })).rejects.toThrow()
    await expect(writeToCustomer(officeAs(h, world, world.office.salesB, onlyParty(SALES, world.p3)), ORDER(), { body: 'Made-up: hello' })).rejects.toMatchObject({ code: 'not_found' })
    expect(await own()).toEqual([])
  })

  it('the chat was closed meanwhile, or its writer left: it does not go; its writer reads why and takes the words back', async () => {
    const { threadId } = await written(h, world, ORDER(), { bodyText: 'Made-up: a note.' })
    const seen = await photo()
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: too late', attachments: [seen.id] }, `wait-${newId()}`)
    await planted(h, [{ sql: `UPDATE "Thread" SET status = 'CLOSED' WHERE id = $1`, values: [threadId] }])
    later(CHAT_WAIT_MS + 1)
    expect(await sendDue(system(), waiting.id)).toBe('FAILED')
    await planted(h, [{ sql: `UPDATE "Thread" SET status = 'OPEN' WHERE id = $1`, values: [threadId] }])
    expect(await own()).toEqual([expect.objectContaining({ id: waiting.id, state: 'FAILED', problem: 'CLOSED', body: 'Made-up: too late' })])
    // What it would have shown is the office's again.
    expect((await adminOf(h)<{ visibility: string[] }>(`SELECT visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1`, [seen.id]))[0]!.visibility).toEqual(['OFFICE'])
    expect((await undoWaiting(owner(), waiting.id)).waiting.state).toBe('UNDONE')
    expect(await own()).toEqual([])
    // Its writer has no rights any more when it goes.
    const next = (await writeToCustomer(owner(), ORDER(), { body: 'Made-up: from who left' }, `wait-${newId()}`)).waiting
    await planted(h, [{ sql: `UPDATE "User" SET status = 'DEACTIVATED' WHERE id = $1`, values: [world.office.owner] }])
    later(CHAT_WAIT_MS + 1)
    try {
      expect(await sendDue(system(), next.id)).toBe('FAILED')
    } finally {
      await planted(h, [{ sql: `UPDATE "User" SET status = 'ACTIVE' WHERE id = $1`, values: [world.office.owner] }])
    }
    expect(await portalPage()).not.toContain('from who left')
    await undoWaiting(owner(), next.id)
  })

  it('the worker holds the job back until its time, and waits the rest itself when it runs early', async () => {
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: by the worker.' }, `wait-${newId()}`)
    const [event] = await adminOf(h)<{ payload: { waitId: string; goesAt: string } }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'thread.message_waits' AND payload->>'waitId' = $1`, [waiting.id])
    const handler = chatWaitHandler({ sleep: async (ms) => later(ms) })
    const envelope = { type: 'thread.message_waits', payload: event!.payload } as never
    expect(handler.delayMs!(envelope, h.clock.now())).toBeGreaterThan(CHAT_WAIT_MS - 2_000)
    await handler.handle(envelope, { caller: system(), attempt: 1 })
    expect((await sendWaiting(owner(), waiting.id)).waiting.state).toBe('SENT')
    expect(await portalPage()).toContain('by the worker')
  })

  it('one that was taken up and never finished is taken up again; never two messages', async () => {
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: after a crash.' }, `wait-${newId()}`)
    await planted(h, [{ sql: `UPDATE "ChatWait" SET state = 'GOING', version = version + 1, "updatedAt" = $2 WHERE id = $1`, values: [waiting.id, h.clock.now()] }])
    expect(await sendDue(system(), waiting.id)).toBe('GOING') // somebody has it: nobody may call that done
    later(61_000)
    expect(await sendDue(system(), waiting.id)).toBe('SENT')
    expect((await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" WHERE "bodyText" = 'Made-up: after a crash.'`))[0]!.n).toBe(1)
  })
})

/** The tenant's system as the worker calls it, over a database that is away while `away` says so. */
const shaky = (away: () => boolean): CommandCaller => {
  const base = system()
  return { factoryContext: base.factoryContext, withClient: (work) => (away() ? Promise.reject(new Error('the database is away')) : base.withClient(work)) }
}
const log = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined } as never
const howMany = async (body: string) => (await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" WHERE "bodyText" = $1`, [body]))[0]!.n
const rowOf = async (id: string) => (await adminOf(h)<{ state: string; bodyText: string; extra: unknown }>(`SELECT state::text AS state, "bodyText", extra FROM "ChatWait" WHERE id = $1`, [id]))[0]!

describe('no message is lost without a word', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const jobOf = async (id: string) => {
    const [event] = await adminOf(h)<{ payload: { waitId: string; goesAt: string } }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'thread.message_waits' AND payload->>'waitId' = $1`, [id])
    const handler = chatWaitHandler({ sleep: async () => undefined })
    return (caller: CommandCaller) => handler.handle({ type: 'thread.message_waits', tenantId: world.tenantId, payload: event!.payload } as never, { caller, attempt: 1, database: h.database })
  }

  it('the database is away while it goes, for longer than the job tries: no try ends as done, and the sweep sends it, once', async () => {
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: through the storm.' }, `wait-${newId()}`)
    const job = await jobOf(waiting.id)
    later(CHAT_WAIT_MS + 1)
    // Away from the moment it was taken up: the post fails, and letting it go fails too.
    let asked = 0
    await expect(job(shaky(() => ++asked > 2))).rejects.toThrow('the database is away')
    expect((await rowOf(waiting.id)).state).toBe('GOING')
    // The next tries come within the minute: not over, so the job says so instead of ending.
    for (let n = 0; n < 3; n += 1) await expect(job(system())).rejects.toThrow('is not over yet (GOING)')
    expect(await sweepChatWaits({ database: h.database, log })).toEqual({ sent: 0, failed: 0 }) // a moment ago: somebody may have it
    later(61_000)
    // Nobody opened the chat.
    expect(await sweepChatWaits({ database: h.database, log })).toEqual({ sent: 1, failed: 0 })
    expect(await sweepChatWaits({ database: h.database, log })).toEqual({ sent: 0, failed: 0 })
    await job(system()) // a late try of the job: over
    expect(await howMany('Made-up: through the storm.')).toBe(1)
    expect(await portalPage()).toContain('through the storm')
  })

  it('one failure of ours: it is let go, so the job’s next try sends it at once; the message was written already: still one', async () => {
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: one hiccup.' }, `wait-${newId()}`)
    const job = await jobOf(waiting.id)
    later(CHAT_WAIT_MS + 1)
    let failed = false
    // It fails once, right after the message was written and before the row says so.
    const once = shaky(() => false)
    const hiccup: CommandCaller = {
      factoryContext: once.factoryContext,
      withClient: async (work) => {
        if (!failed && (await howMany('Made-up: one hiccup.')) === 1) {
          failed = true
          throw new Error('the database is away')
        }
        return once.withClient(work)
      },
    }
    await expect(job(hiccup)).rejects.toThrow('the database is away')
    await job(system())
    expect((await rowOf(waiting.id)).state).toBe('SENT')
    expect(await howMany('Made-up: one hiccup.')).toBe(1)
  })

  it('it went, the server went down before the row said so, and the chat was closed meanwhile: it counts as gone, never as "not sent"', async () => {
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: gone already.' }, `wait-${newId()}`)
    later(CHAT_WAIT_MS + 1)
    let failed = false
    const once = shaky(() => false)
    const down: CommandCaller = {
      factoryContext: once.factoryContext,
      withClient: async (work) => {
        if (failed || (await howMany('Made-up: gone already.')) === 1) {
          failed = true
          throw new Error('the server is down')
        }
        return once.withClient(work)
      },
    }
    await expect(sendDue(down, waiting.id)).rejects.toThrow('the server is down')
    await planted(h, [{ sql: `UPDATE "Thread" SET status = 'CLOSED' WHERE "recordId" = $1`, values: [order] }])
    later(61_000)
    try {
      expect(await sendDue(system(), waiting.id)).toBe('SENT')
    } finally {
      await planted(h, [{ sql: `UPDATE "Thread" SET status = 'OPEN' WHERE "recordId" = $1`, values: [order] }])
    }
    expect(await howMany('Made-up: gone already.')).toBe(1)
  })

  it('the worker was away for long, it goes at the first try and the word that it went fails once: it is not called "not sent" either', async () => {
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: late, but there.' }, `wait-${newId()}`)
    later(CHAT_WAIT_MS + CHAT_WAIT_GIVE_UP_MS + 1)
    let failed = false
    const once = shaky(() => false)
    const caller: CommandCaller = {
      factoryContext: once.factoryContext,
      withClient: async (work) => {
        if (!failed && (await howMany('Made-up: late, but there.')) === 1) {
          failed = true
          throw new Error('the database is away')
        }
        return once.withClient(work)
      },
    }
    expect(await sendDue(caller, waiting.id)).toBe('SENT')
    expect(failed).toBe(true)
    expect((await rowOf(waiting.id))?.state).toBe('SENT')
    expect(await howMany('Made-up: late, but there.')).toBe(1)
  })

  it('a customer’s message the same: the sweep sends it as their own post', async () => {
    const pressed = await buyer.post(`/portal/threads/SalesOrder/${order}/messages/waiting`, { body: 'Made-up: from our side.' }, { headers: { 'idempotency-key': `portal-wait-${newId()}` } })
    const { waiting } = pressed.body as { waiting: { id: string } }
    later(31_000 + CHAT_WAIT_MS) // its job is gone: nothing took it up
    expect(await sweepChatWaits({ database: h.database, log })).toEqual({ sent: 1, failed: 0 })
    expect((await rowOf(waiting.id)).state).toBe('SENT')
    expect(await howMany('Made-up: from our side.')).toBe(1)
  })

  it('its words are kept once: sent or taken back, they leave the table — both answers still say them', async () => {
    const link = await written(h, world, ORDER(), { bodyText: 'Made-up: asked first', direction: 'INBOUND', channel: 'PORTAL' })
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: kept once', replyToMessageId: link.messageId }, `wait-${newId()}`)
    expect(await rowOf(waiting.id)).toMatchObject({ state: 'WAITS', bodyText: 'Made-up: kept once' })
    later(CHAT_WAIT_MS + 1)
    expect((await sendWaiting(owner(), waiting.id)).waiting).toMatchObject({ state: 'SENT', body: 'Made-up: kept once', replyToMessageId: link.messageId })
    expect(await rowOf(waiting.id)).toEqual({ state: 'SENT', bodyText: '', extra: {} })
    const line = (await adminOf(h)<{ id: string }>(`SELECT id::text AS id FROM "SalesOrderLine" WHERE "orderId" = $1 LIMIT 1`, [order]))[0]!.id
    const back = (await writeToCustomer(owner(), ORDER(), { body: 'Made-up: taken back whole', replyToMessageId: link.messageId, about: { kind: 'SalesOrderLine', id: line } }, `wait-${newId()}`)).waiting
    expect((await own()).find((one) => one.id === back.id)).toMatchObject({ about: { kind: 'SalesOrderLine', id: line } })
    expect((await undoWaiting(owner(), back.id)).waiting).toMatchObject({ state: 'UNDONE', body: 'Made-up: taken back whole', replyToMessageId: link.messageId, about: { kind: 'SalesOrderLine', id: line } })
    expect(await rowOf(back.id)).toEqual({ state: 'UNDONE', bodyText: '', extra: {} })
    expect((await undoWaiting(owner(), back.id)).waiting.state).toBe('UNDONE')
    // The database itself refuses a second copy, and a change of what a waiting one says.
    const refused = (sql: string, id: string) => expect(adminOf(h)(sql, [id])).rejects.toMatchObject({ code: '23514' })
    await refused(`UPDATE "ChatWait" SET "bodyText" = 'again' WHERE id = $1`, back.id)
    const third = (await writeToCustomer(owner(), ORDER(), { body: 'Made-up: as it was written' }, `wait-${newId()}`)).waiting
    await refused(`UPDATE "ChatWait" SET "bodyText" = 'other words', version = version + 1, state = 'GOING' WHERE id = $1`, third.id)
    await refused(`UPDATE "ChatWait" SET version = version + 1, state = 'UNDONE' WHERE id = $1`, third.id)
    await undoWaiting(owner(), third.id)
  })
})

describe('the name of a file that goes to the customer', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the uploaded name names another brand: no door of the portal says it — the chat, its list, search and media, the file and its download; the customer’s own file keeps its name', async () => {
    const seq = (await adminOf(h)<{ seq: number }>(`SELECT "customerSeq" AS seq FROM "SalesOrder" WHERE id = $1`, [order]))[0]!.seq
    const BAD = 'Seed Brand Beta jacket'
    // Real pictures: outside the office one goes as its copy without place and camera data only.
    const picture = () => sharp({ create: { width: 8, height: 8, channels: 3, background: { r: Math.floor(Math.random() * 255), g: 90, b: 120 } } }).jpeg().toBuffer()
    const named = async (name: string, contentType = 'image/jpeg') =>
      storeGeneratedFile(processFiles(), owner(), { companyId: world.companyA, recordType: 'SalesOrder', recordId: order, kind: contentType.startsWith('image/') ? 'PHOTO' : 'ATTACHMENT', originalName: name, contentType, body: contentType.startsWith('image/') ? await picture() : Buffer.from(`made-up ${newId()}`), visibility: ['OFFICE'] })
    const [first, second, paper] = [await named(`${BAD} 1.jpg`), await named(`${BAD} 2.JPG`), await named(`${BAD}.pdf`, 'application/pdf')]
    // The customer's own photo stands before them: it keeps its name and takes no number.
    const own = await storeGeneratedFile(processFiles(), owner(), { companyId: world.companyA, recordType: 'SalesOrder', recordId: order, kind: 'PHOTO', originalName: 'Made-up own photo.jpg', contentType: 'image/jpeg', body: Buffer.from(`made-up ${newId()}`), visibility: ['OFFICE', 'PARTNER'], partyId: world.p1 })
    const pressed = (await buyer.post(`/portal/threads/SalesOrder/${order}/messages/waiting`, { body: 'Made-up: ours', attachments: [own.id] }, { headers: { 'idempotency-key': `portal-wait-${newId()}` } })).body as { waiting: { id: string } }
    later(CHAT_WAIT_MS + 1)
    await buyer.post(`/portal/threads/waiting/${pressed.waiting.id}/send`, {})
    const shared = (await adminOf(h)<{ n: number }>(`SELECT count(DISTINCT f.id)::int AS n FROM "Message" m JOIN "StoredFile" f ON f.id = ANY(m."attachmentFileIds") WHERE f."recordId" = $1 AND f.kind = 'PHOTO' AND f.status = 'AVAILABLE' AND 'PARTNER' = ANY(f.visibility::text[]) AND m.direction = 'OUTBOUND' AND m.audience = 'PARTNER'`, [order]))[0]!.n
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: three for you', attachments: [first.id, second.id, paper.id] }, `wait-${newId()}`)
    later(CHAT_WAIT_MS + 1)
    expect(await sendDue(system(), waiting.id)).toBe('SENT')

    const of = `del vostro ordine ${seq}` // in the person's language
    const page = (await buyer.get(`/portal/threads/SalesOrder/${order}?limit=50`)).body as { messages: { body: string; attachments: { id: string; originalName: string }[] }[] }
    const names = Object.fromEntries(page.messages.flatMap((message) => message.attachments.map((file) => [file.id, file.originalName])))
    expect(names).toMatchObject({ [first.id]: `Foto ${shared + 1} ${of}.jpg`, [second.id]: `Foto ${shared + 2} ${of}.jpg`, [own.id]: 'Made-up own photo.jpg' })
    expect(names[paper.id]).toMatch(new RegExp(`^Documento \\d+ ${of}\\.pdf$`))
    // The same name behind every other door.
    for (const [file, name] of [[first, names[first.id]!], [paper, names[paper.id]!]] as const) {
      expect((await buyer.get(`/files/${file.id}`)).body.originalName ?? (await buyer.get(`/files/${file.id}`)).body.file?.originalName).toBe(name)
      const download = await buyer.get(`/files/${file.id}/download`)
      expect(download.status).toBe(200)
      // The name it is saved under stands in the link's own token (the local store's).
      const token = new URL((download.body as { download: { url: string } }).download.url, 'http://local').searchParams.get('token')!
      const saved = Buffer.from(token.split('.')[0]!, 'base64url').toString('utf8')
      expect(saved).toContain(name)
      expect(saved).not.toContain('Beta')
    }
    for (const path of ['/portal/chat/conversations?tab=ALL', '/portal/chat/search?q=Beta', `/portal/chat/threads/SalesOrder/${order}/media?kind=PHOTO`, `/files?recordType=SalesOrder&recordId=${order}`, '/portal/customer-documents', '/portal/notifications']) {
      const answer = await buyer.get(path)
      expect([200, 403, 404], path).toContain(answer.status)
      expect(JSON.stringify(answer.body), path).not.toContain('Beta')
    }
    // The other ways out: a design we uploaded, on the order's Files tab, in a question about it, on the Documents page and its search, in the zip.
    const design = await named(`${BAD} front.png`, 'image/png')
    const sheet = await named(`${BAD} sheet.pdf`, 'application/pdf')
    const ask = newId()
    await planted(h, [
      { sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", "createdById", "createdAt", "updatedAt") VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', 'Made-up: is it right?', $7::timestamptz + interval '5 days', $6, $7, $7)`, values: [ask, world.tenantId, world.companyA, order, world.p1, world.office.owner, h.clock.now()] },
      // Uploaded by hand: confirmed a moment after it was announced; shown to the customer on the Files tab.
      { sql: `UPDATE "StoredFile" SET "createdAt" = "createdAt" - interval '5 seconds', visibility = '{OFFICE,PARTNER}', "partyId" = $2 WHERE id = ANY($1::uuid[])`, values: [[design.id, sheet.id], world.p1] },
    ])
    const asked = await storeGeneratedFile(processFiles(), owner(), { companyId: world.companyA, recordType: 'ApprovalRequest', recordId: ask, kind: 'PHOTO', originalName: `${BAD} front.png`, contentType: 'image/png', body: await picture(), visibility: ['OFFICE', 'PARTNER'], partyId: world.p1 })
    await planted(h, [{ sql: `UPDATE "StoredFile" SET "sourceFileId" = $2 WHERE id = $1`, values: [asked.id, design.id] }])
    const says = async (path: string, name: string | null) => {
      const answer = await buyer.get(path)
      expect(answer.status, `${path} ${JSON.stringify(answer.body).slice(0, 200)}`).toBe(200)
      expect(JSON.stringify(answer.body), path).not.toContain('Beta')
      if (name) expect(JSON.stringify(answer.body), path).toContain(name)
    }
    await says(`/portal/sales-orders/${order}/files`, `Documento 2 ${of}.pdf`)
    await says(`/portal/chat/threads/SalesOrder/${order}/cards`, `Design 1 ${of}.png`)
    await says(`/portal/approvals/${ask}`, `Design 1 ${of}.png`)
    await says('/portal/customer-documents', null)
    await says('/portal/customer-documents?q=Beta', null)
    const zip = await buyer.post(`/portal/sales-orders/${order}/files/zip`, {}, { headers: { 'idempotency-key': `zip-${newId()}` } })
    expect(zip.status).toBeLessThan(300)
    expect(String(zip.body)).not.toContain('Beta')
    // The office reads the name it was given.
    expect(JSON.stringify(await readThread(owner(), ORDER(), { limit: 50 }))).toContain(`${BAD} 1.jpg`)
  })
})

describe('one that could not go tells its writer', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const eventOf = async (waitId: string) => {
    const [row] = await adminOf(h)<{ id: string; companyId: string | null; subject: string; payload: unknown }>(`SELECT id, "companyId"::text AS "companyId", subject, payload FROM "OutboxEvent" WHERE type = 'thread.message_not_sent' AND payload->>'waitId' = $1`, [waitId])
    return { eventId: row!.id, type: 'thread.message_not_sent', tenantId: world.tenantId, companyId: row!.companyId, subject: row!.subject, payload: row!.payload, correlationId: newId(), occurredAt: h.clock.now().toISOString() } as never
  }
  const bells = (key: string) => adminOf(h)<{ userId: string; anchor: string | null }>(`SELECT "userId"::text AS "userId", anchor FROM "Notification" WHERE "messageKey" = $1`, [key])
  const whileClosed = async (work: () => Promise<void>) => {
    await planted(h, [{ sql: `UPDATE "Thread" SET status = 'CLOSED' WHERE "recordId" = $1`, values: [order] }])
    try {
      await work()
    } finally {
      await planted(h, [{ sql: `UPDATE "Thread" SET status = 'OPEN' WHERE "recordId" = $1`, values: [order] }])
    }
  }

  it('the office person by the bell, at their words; a customer’s person by their notices; never a colleague, never when it was taken back before', async () => {
    const ours = (await writeToCustomer(owner(), ORDER(), { body: 'Made-up: bell one' }, `wait-${newId()}`)).waiting
    const back = (await writeToCustomer(owner(), ORDER(), { body: 'Made-up: bell two' }, `wait-${newId()}`)).waiting
    const theirs = ((await buyer.post(`/portal/threads/SalesOrder/${order}/messages/waiting`, { body: 'Made-up: bell three' }, { headers: { 'idempotency-key': `portal-wait-${newId()}` } })).body as { waiting: { id: string } }).waiting
    later(31_000 + CHAT_WAIT_MS)
    await whileClosed(async () => void (await sweepChatWaits({ database: h.database, log })))
    await undoWaiting(owner(), back.id)
    for (const id of [ours.id, back.id, theirs.id]) {
      await fanOut(system(), await eventOf(id))
      await partnerFanOut(system(), await eventOf(id), { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    }
    expect(await bells('notifications.chatNotSent')).toEqual([{ userId: world.office.owner, anchor: `message:wait:${ours.id}` }])
    expect(await bells('portal.message.not_sent')).toEqual([{ userId: world.people.buyer.id, anchor: 'messages' }])
    const notices = JSON.stringify((await buyer.get('/portal/notifications')).body)
    expect(notices).toContain('non è partito')
    expect(notices).not.toContain('bell three') // which chat, never the words
    await undoWaiting(owner(), ours.id)
    await buyer.post(`/portal/threads/waiting/${theirs.id}/undo`, {})
  })

  it('a newer version of its file came in the seconds since: it does not go, and says it; an old one is refused at the press', async () => {
    const old = await photo()
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: the old one', attachments: [old.id] }, `wait-${newId()}`)
    await planted(h, [{ sql: `UPDATE "StoredFile" SET "supersededAt" = now() WHERE id = $1`, values: [old.id] }])
    later(CHAT_WAIT_MS + 1)
    expect(await sendDue(system(), waiting.id)).toBe('FAILED')
    expect((await own())[0]).toMatchObject({ id: waiting.id, state: 'FAILED', problem: 'FILES' })
    await undoWaiting(owner(), waiting.id)
    await expect(writeToCustomer(owner(), ORDER(), { body: 'Made-up: the old one again', attachments: [old.id] })).rejects.toMatchObject({ code: 'validation_failed', issues: [expect.objectContaining({ path: 'body/attachments/0' })] })
  })

  it('one that never can go does not hang for ever: ten minutes after its time it counts as not sent, and its writer is told', async () => {
    const { waiting } = await writeToCustomer(owner(), ORDER(), { body: 'Made-up: never' }, `wait-${newId()}`)
    // The post fails every time, by no rule of ours: whatever it is, it is no refusal.
    const base = system()
    const broken: CommandCaller = {
      factoryContext: base.factoryContext,
      withClient: (work) => base.withClient((client) => work(new Proxy(client, { get: (at, key) => (key === 'user' ? { findUnique: () => Promise.reject(new Error('it breaks here')) } : Reflect.get(at, key)) }))),
    }
    later(CHAT_WAIT_MS + 1)
    await expect(sendDue(broken, waiting.id)).rejects.toThrow('it breaks here')
    expect((await rowOf(waiting.id)).state).toBe('GOING')
    later(10 * 60_000)
    expect(await sendDue(broken, waiting.id)).toBe('FAILED')
    expect((await own())[0]).toMatchObject({ id: waiting.id, state: 'FAILED', problem: 'OTHER' })
    expect((await eventOf(waiting.id)) as unknown).toMatchObject({ type: 'thread.message_not_sent' })
    await undoWaiting(owner(), waiting.id)
  })

  it('the right to share files, taken away in the seconds since: it does not go, and the customer never sees the file', async () => {
    const seen = await photo()
    const seller = () => officeAs(h, world, world.office.sales, everywhere(SALES))
    const { waiting } = await writeToCustomer(seller(), ORDER(), { body: 'Made-up: look at this', attachments: [seen.id] }, `wait-${newId()}`)
    const roles = await adminOf(h)<{ id: string }>(`SELECT "roleId"::text AS id FROM "RoleAssignment" WHERE "userId" = $1`, [world.office.sales])
    const ids = roles.map((role) => role.id)
    await planted(h, [{ sql: `UPDATE "Role" SET permissions = array_remove(permissions, 'files.manage') WHERE id = ANY($1::uuid[])`, values: [ids] }])
    later(CHAT_WAIT_MS + 1)
    try {
      expect(await sendDue(system(), waiting.id)).toBe('FAILED')
      expect((await own(seller()))[0]).toMatchObject({ id: waiting.id, state: 'FAILED' })
      expect((await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'files.setVisibility' AND "recordId" = $1`, [seen.id]))[0]!.n).toBe(0)
    } finally {
      await planted(h, [{ sql: `UPDATE "Role" SET permissions = ARRAY(SELECT unnest(array_append(permissions, 'files.manage')) ORDER BY 1) WHERE id = ANY($1::uuid[])`, values: [ids] }])
    }
    await undoWaiting(seller(), waiting.id)
  })
})

describe('a person who asks for their data, or to be forgotten', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('what they wrote and that could not go is in their package, and its words go with the erasure; another person’s stay', async () => {
    const pressed = (await buyer.post(`/portal/threads/SalesOrder/${order}/messages/waiting`, { body: 'Made-up: never went' }, { headers: { 'idempotency-key': `portal-wait-${newId()}` } })).body as { waiting: { id: string } }
    const others = (await writeToCustomer(owner(), ORDER(), { body: 'Made-up: the office’s own' }, `wait-${newId()}`)).waiting
    await planted(h, [{ sql: `UPDATE "ChatWait" SET state = 'FAILED', problem = 'CLOSED', version = version + 2 WHERE id = ANY($1::uuid[])`, values: [[pressed.waiting.id, others.id]] }])
    const [login] = await adminOf(h)<{ email: string }>(`SELECT email FROM "User" WHERE id = $1`, [world.people.buyer.id])
    const contact: PersonFacts = { kind: 'CONTACT', recordType: 'PartyContact', recordId: newId(), name: 'Seed', erased: false, companyId: null, email: login!.email.toUpperCase(), partyId: world.p1, partyIsPerson: false, employeeId: null, workerIds: [], userId: null, blocked: null }
    const [pack, plan] = await system().withClient(async (client) => [await unsentMessages.collect(client, contact), await unsentMessages.plan(client, contact, h.clock.now())] as const)
    expect(pack.sections[0]!.rows).toEqual([expect.objectContaining({ id: pressed.waiting.id, bodyText: 'Made-up: never went', state: 'FAILED' })])
    expect(plan.map((row) => [row.recordType, row.recordId, row.method, row.erasedFields])).toEqual([['ChatWait', pressed.waiting.id, 'ANONYMISED', ['bodyText']]])
    await command(system(), { name: 'test.erase', input: {} }, async (tools) => {
      for (const row of plan) await row.apply!({ tx: tools.tx, now: tools.now, actorId: newId(), erasureId: newId(), emit: () => undefined })
      tools.audit({ recordType: 'ChatWait', recordId: pressed.waiting.id, after: { erased: true } })
      return null
    })
    expect(await rowOf(pressed.waiting.id)).toEqual({ state: 'UNDONE', bodyText: '', extra: {} })
    expect((await rowOf(others.id)).bodyText).toBe('Made-up: the office’s own')
    // The office person's own request finds theirs.
    const mine = await system().withClient((client) => unsentMessages.plan(client, { ...contact, kind: 'USER', email: null, partyId: null, userId: world.office.owner }, h.clock.now()))
    expect(mine.map((row) => row.recordId)).toEqual([others.id])
    await undoWaiting(owner(), others.id)
  })
})

describe('the customer’s own message waits the same ten seconds', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const at = () => `/portal/threads/SalesOrder/${order}`
  const press = (body: Record<string, unknown>, key = `portal-wait-${newId()}`) => buyer.post(`${at()}/messages/waiting`, body, { headers: { 'idempotency-key': key } })
  const act = (id: string, what: 'undo' | 'send') => buyer.post(`/portal/threads/waiting/${id}/${what}`, {})
  const officeReads = async () => JSON.stringify(await readThread(owner(), ORDER(), { limit: 50 }))
  const waits = async (browser = buyer) => ((await browser.get(at())).body as { waiting?: { id: string; body: string; state: string }[] }).waiting ?? []
  const byWorker = async (id: string) => {
    const [event] = await adminOf(h)<{ payload: { waitId: string; goesAt: string } }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'thread.message_waits' AND payload->>'waitId' = $1`, [id])
    await chatWaitHandler({ sleep: async (ms) => later(ms) }).handle({ type: 'thread.message_waits', tenantId: world.tenantId, payload: event!.payload } as never, { caller: system(), attempt: 1, database: h.database })
  }

  it('its writer sees it with the seconds left; the office and a colleague read nothing; Undo: it never goes; pressed twice is the same', async () => {
    const answer = await press({ body: 'Made-up: please hurry up!' })
    expect(answer.status).toBe(201)
    const { waiting } = answer.body as { waiting: { id: string; inMs: number; state: string } }
    expect(waiting).toMatchObject({ state: 'WAITS' })
    expect(waiting.inMs).toBeGreaterThan(0)
    expect((await waits()).map((item) => item.id)).toEqual([waiting.id])
    expect(await officeReads()).not.toContain('please hurry up')
    const colleague = await portalAs(h, world, world.p1Designer)
    expect(await waits(colleague)).toEqual([])
    expect((await colleague.post(`/portal/threads/waiting/${waiting.id}/undo`, {})).status).toBe(404)
    expect((await act(waiting.id, 'undo')).body).toMatchObject({ waiting: { state: 'UNDONE', body: 'Made-up: please hurry up!' } })
    expect((await act(waiting.id, 'undo')).status).toBe(200)
    later(CHAT_WAIT_MS + 1)
    await byWorker(waiting.id)
    expect(await officeReads()).not.toContain('please hurry up')
    expect(await waits()).toEqual([])
  })

  it('it goes by the worker with the page closed: the person’s own post, once, also when the page asks in the same moment; then it is too late to take back', async () => {
    const { waiting } = (await press({ body: 'Made-up: rider 8 goes first.' })).body as { waiting: { id: string } }
    later(CHAT_WAIT_MS + 1)
    await Promise.all([byWorker(waiting.id), act(waiting.id, 'send')])
    expect((await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" WHERE "bodyText" = 'Made-up: rider 8 goes first.'`))[0]!.n).toBe(1)
    const message = (await readThread(owner(), ORDER(), { limit: 50 })).messages.find((row) => row.body === 'Made-up: rider 8 goes first.')
    expect(message).toMatchObject({ direction: 'INBOUND', channel: 'PORTAL' })
    const late = await act(waiting.id, 'undo')
    expect(late.status).toBe(409)
    expect(JSON.stringify(late.body)).toContain('refusal/ALREADY_WENT')
  })

  it('somebody else’s is not found: a person of another customer, the office; the refusals of a post come at the press', async () => {
    const { waiting } = (await press({ body: 'Made-up: mine alone.' })).body as { waiting: { id: string } }
    await expect(undoWaiting(owner(), waiting.id)).rejects.toMatchObject({ code: 'not_found' })
    const other = await portalAs(h, world, world.p3Buyer)
    expect((await other.post(`/portal/threads/waiting/${waiting.id}/undo`, {})).status).toBe(404)
    expect((await other.post(`${at()}/messages/waiting`, { body: 'Made-up: hello' })).status).toBe(404)
    expect((await press({ body: ' ' })).status).toBe(400)
    await act(waiting.id, 'undo')
  })

  it('a person whose portal was closed in those seconds: it does not go, and it is not lost for them', async () => {
    const { waiting } = (await press({ body: 'Made-up: from a closed door.' })).body as { waiting: { id: string } }
    await planted(h, [{ sql: `UPDATE "User" SET status = 'SUSPENDED' WHERE id = $1`, values: [world.people.buyer.id] }])
    later(CHAT_WAIT_MS + 1)
    try {
      await byWorker(waiting.id)
    } finally {
      await planted(h, [{ sql: `UPDATE "User" SET status = 'ACTIVE' WHERE id = $1`, values: [world.people.buyer.id] }])
    }
    expect(await officeReads()).not.toContain('from a closed door')
    expect(await waits()).toEqual([expect.objectContaining({ id: waiting.id, state: 'FAILED', problem: 'NO_RIGHT', body: 'Made-up: from a closed door.' })])
    await act(waiting.id, 'undo')
  })

  it('its files are not in the office’s list before it goes; taken back, they are gone', async () => {
    const mine = await photo(['OFFICE', 'PARTNER'])
    const inList = async () => (await listFiles(owner(), { recordType: 'SalesOrder', recordId: order })).some((file) => file.id === mine.id)
    const { waiting } = (await press({ body: '', attachments: [mine.id] })).body as { waiting: { id: string; attachments: unknown[] } }
    expect(waiting.attachments).toHaveLength(1)
    expect(await inList()).toBe(false)
    // Nor on the order's Files tab: now, and when it could not go.
    const onTab = async () => JSON.stringify(await readOfficeOrderFiles(owner(), order)).includes(mine.id)
    expect(await onTab()).toBe(false)
    await planted(h, [{ sql: `UPDATE "ChatWait" SET state = 'FAILED', problem = 'CLOSED', version = version + 2 WHERE id = $1`, values: [waiting.id] }])
    expect(await onTab()).toBe(false)
    // Nor for a colleague of the same customer, on any of their lists.
    const colleague = await portalAs(h, world, world.p1Designer)
    for (const path of [`/files?recordType=SalesOrder&recordId=${order}`, `/portal/sales-orders/${order}/files`]) {
      const answer = await colleague.get(path)
      expect(answer.status, path).toBe(200)
      expect(JSON.stringify(answer.body), path).not.toContain(mine.id)
    }
    // By its id it opens for its writer alone: not for the colleague, not for the office.
    for (const path of [`/files/${mine.id}`, `/files/${mine.id}/preview`]) expect((await colleague.get(path)).status, path).toBe(404)
    await expect(getFile(owner(), mine.id)).rejects.toMatchObject({ code: 'not_found' })
    expect((await buyer.get(`/files/${mine.id}`)).status).toBe(200)
    await act(waiting.id, 'undo')
    expect(await inList()).toBe(false)
    expect((await adminOf(h)<{ status: string }>(`SELECT status::text AS status FROM "StoredFile" WHERE id = $1`, [mine.id]))[0]!.status).toBe('DELETED')
    const kept = await photo(['OFFICE', 'PARTNER'])
    const second = (await press({ body: '', attachments: [kept.id] })).body as { waiting: { id: string } }
    later(CHAT_WAIT_MS + 1)
    await byWorker(second.waiting.id)
    expect((await listFiles(owner(), { recordType: 'SalesOrder', recordId: order })).some((file) => file.id === kept.id)).toBe(true)
    expect(JSON.stringify(await readOfficeOrderFiles(owner(), order))).toContain(kept.id)
  })
})
