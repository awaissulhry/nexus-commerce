import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { HOLD_MS } from '@nexus/factory-domain/approvals-out/hold'
import { command, type CommandCaller } from '../../../core/command'
import { useServerClock } from '../../../core/time'
import { OFFICE_REQUEST_COLUMNS } from '../../../modules/sales/change-requests/store'
import { counterInCommand } from '../../../modules/sales/change-requests/counter'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { giveHeld } from '../../approvals-out/hold-give'
import { officeRequest } from '../../approvals-out/office'
import { startHarness, type Browser, type Harness } from '../../auth/sessions/testing/harness'
import { partnerCallers } from '../../outbox/dispatch'
import { systemContext } from '../../outbox/system'
import { messageOf } from '../../local/mailbox'
import { partnerFanOut } from '../../portal/notifications/fan-out'
import { unsubscribeKeyOf } from '../../portal/notifications/mail'
import { deleteFile, requestUpload, setVisibility, storeGeneratedFile } from '../../files/files'
import { processFiles } from '../../files/service'
import { renameFile } from '../../files/versions/document'
import { requestNewVersion } from '../../files/versions/versions'
import { inTenant } from '../../search/partner/testing/world'
import { readThread } from '../threads'
import { adminOf, everywhere, idOf, officeAs, OWNER, planted, portalAs, s3World, type S3World } from './testing/s3-world'
import { readableText } from '../../../testing/readable'

/**
 * The cards of the customer's chat: what the factory asked, answered where it stands. The money wall first: a person of the customer who sees no prices
 * reads that there is one and who of theirs answers it, and no sum, word, picture or button of it — in the chat, its list line, its search, the bell and
 * the mail. Then the one tap: checked at once, ten seconds with Undo on the server, given once, in that person's own name.
 */

let h: Harness
let world: S3World
let buyer: Browser
let designer: Browser
let order = ''
let priced = ''
const designs: string[] = []
/** The extra the factory asks for the change: 480.00 euro, and the words it wrote about it. */
const FEE = 48_000
const NOTE = 'Made-up: four hundred and eighty more for the second suit.'

const owner = () => officeAs(h, world, world.office.owner, everywhere(OWNER))
const system = (): CommandCaller => ({ ...owner(), factoryContext: systemContext(world.tenantId, newId()) })
const later = (ms: number) => h.clock.set(new Date(h.clock.now().getTime() + ms))
/** An hour ago, by the test's clock. */
const before = () => new Date(h.clock.now().getTime() - 3_600_000)
const at = () => `/portal/chat/threads/SalesOrder/${order}/cards`
type Card = { id: string; kind: string; requests: { id: string; version: number; files?: string[] }[]; about: unknown; question: string | null; facts: { label: string; value: string }[]; pictures: unknown[]; files: number; priced: boolean; money?: unknown; answers: string; who: string[]; oneTap: boolean }
const cardsOf = async (browser: Browser): Promise<Card[]> => {
  const answer = await browser.get(at())
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return answer.body.cards
}
/** One tap: the portal's one way to answer, for this chat's card. */
const yes = async (browser: Browser, requests: { id: string; version: number }[]) => {
  const answer = await browser.post('/portal/approvals/hold', { answers: requests.map((one) => ({ requestId: one.id, version: one.version, decision: 'APPROVED' })) }, { headers: { 'idempotency-key': `yes-${newId()}` } })
  return { status: answer.status, body: answer.body, rows: (answer.body.rows ?? []) as { requestId: string; holdId: string | null; held: boolean; refusal: { code: string; message: string } | null }[] }
}
const saidIn = async (browser: Browser) => (await browser.get(at())).body.said as { holdIds: string[]; yes: number; change: number; inMs: number } | null
const statusOf = async (id: string) => (await adminOf(h)<{ status: string; typedName: string | null; answeredByUserId: string | null }>(`SELECT status::text AS status, "typedName", "answeredByUserId"::text AS "answeredByUserId" FROM "ApprovalRequest" WHERE id = $1`, [id]))[0]!
const byWorker = (holdId: string) =>
  giveHeld({ system: system(), asPartner: partnerCallers(h.database, { tenantId: world.tenantId, correlationId: newId() }) }, holdId, h.clock)
async function askDesign(name: string): Promise<string> {
  const id = newId()
  await planted(h, [{ sql: `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", "createdById", "createdAt", "updatedAt") VALUES ($1, $2, $3, 'SalesOrder', $4, $5, 'ARTWORK', $6, $8::timestamptz + interval '5 days', $7, $8, $8)`, values: [id, world.tenantId, world.companyA, order, world.p1, `Made-up: ${name}, is it right?`, world.office.owner, before()] }])
  return id
}

/** A file of a question, shared with the customer it is for. */
const fileOf = (requestId: string, contentType = 'image/png', name = 'Made-up design.png') =>
  storeGeneratedFile(processFiles(), owner(), { companyId: world.companyA, recordType: 'ApprovalRequest', recordId: requestId, kind: contentType.startsWith('image/') ? 'PHOTO' : 'DOCUMENT', originalName: name, contentType, body: Buffer.from(`made-up ${newId()}`), visibility: ['OFFICE', 'PARTNER'], partyId: world.p1 })
const gone = (requestId: string) => planted(h, [{ sql: `UPDATE "ApprovalRequest" SET status = 'WITHDRAWN' WHERE id = $1`, values: [requestId] }])

beforeAll(async () => {
  h = await startHarness('chat_cards')
  h.clock.set(new Date())
  useServerClock(h.clock)
  freshGuard(h)
  world = await s3World(h, 'cards')
  order = await idOf(h, world, 'SalesOrder', 'SEED-SO-0001')
  // Both may answer for the customer; only the buyer sees prices.
  await inTenant(h, world, async (client) => {
    const role = await client.role.findFirstOrThrow({ where: { audience: 'PARTNER', key: 'partner-approve' }, select: { id: true } })
    for (const person of [world.people.buyer, world.p1Designer]) await client.roleAssignment.create({ data: { id: newId(), userId: person.id, roleId: role.id, allCompanies: true, partyIds: [world.p1], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
  })
  designs.push(await askDesign('the front'), await askDesign('the back'))
  for (const id of designs) await fileOf(id)
  // The customer asked for one more suit; the factory answers with a new day and a price, on its own real way.
  const asked = newId()
  await planted(h, [{ sql: `INSERT INTO "OrderChangeRequest" (id, "tenantId", "companyId", "partyId", "orderId", kind, reason, "createdById", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, 'CHANGE', 'Made-up: one more suit', $6, $7, $7)`, values: [asked, world.tenantId, world.companyA, world.p1, order, world.people.buyer.id, before()] }])
  priced = newId()
  await command(owner(), { name: 'test.cards.counter', input: { asked } }, async (tools) => {
    const row = await tools.tx.orderChangeRequest.findUniqueOrThrow({ where: { id: asked }, select: OFFICE_REQUEST_COLUMNS })
    await counterInCommand(tools, { row, orderNumber: 'SEED-SO-0001', counter: { date: null, fee: FEE, note: NOTE } as never, approvalRequestId: priced, linkId: newId(), tokenHash: `made-up-${newId()}`, dueAt: new Date(tools.now.getTime() + 5 * 86_400_000), locale: 'en', actorId: world.office.owner, askedBy: { id: world.office.owner, name: 'Olga Owner' } })
    return { countered: true }
  })
  buyer = await portalAs(h, world, world.people.buyer)
  designer = await portalAs(h, world, world.p1Designer)
}, 900_000)

beforeEach(() => freshGuard(h))

afterAll(async () => {
  useServerClock(undefined)
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('the cards of the customer’s chat', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('who sees prices: the designs as one card with one yes, and the factory’s answer with its sum', async () => {
    const cards = await cardsOf(buyer)
    expect(cards).toHaveLength(2)
    expect(cards.find((card) => card.kind === 'DESIGN')).toMatchObject({ answers: 'YOU', oneTap: true, priced: false, requests: expect.arrayContaining(designs.map((id) => expect.objectContaining({ id }))) })
    expect(cards.find((card) => card.kind === 'CHANGE')).toMatchObject({ answers: 'YOU', oneTap: true, priced: true, requests: [{ id: priced }], money: { currency: 'EUR', now: FEE, before: null, extra: true } })
  })

  it('one tap only for what stands on the card: a PDF, a photo no browser shows, a design without a file or a fifth picture opens its window instead', async () => {
    const design = async () => (await cardsOf(buyer)).find((card) => card.kind === 'DESIGN')! as Card & { oneTap: boolean }
    expect(await design()).toMatchObject({ oneTap: true, files: 2, pictures: [expect.anything(), expect.anything()] })
    for (const [type, name] of [['application/pdf', 'Made-up design.pdf'], ['image/heic', 'Made-up design.heic'], [null, '']] as const) {
      const id = await askDesign(`one as ${type}`)
      if (type) await fileOf(id, type, name)
      // Still one card for all of them — with a look before the yes.
      const card = await design()
      expect(card.requests.map((request) => request.id), String(type)).toContain(id)
      expect(card, String(type)).toMatchObject({ oneTap: false, answers: 'YOU' })
      expect(card.requests).toHaveLength(3)
      await gone(id)
    }
    const many = await askDesign('five pictures')
    for (let n = 0; n < 3; n += 1) await fileOf(many)
    expect(await design()).toMatchObject({ oneTap: false, files: 5 })
    await gone(many)
    expect(await design()).toMatchObject({ oneTap: true, files: 2 })
  })

  it('the yes is for the picture on the screen: another file by then is no yes; the file of a question never gets a new version', async () => {
    const id = await askDesign('the collar')
    const first = await fileOf(id)
    const card = (await cardsOf(buyer)).find((one) => one.requests.some((request) => request.id === id))!
    const request = card.requests.find((one) => one.id === id)! as { id: string; version: number; files: string[] }
    expect(request.files).toEqual([first.id])
    const press = async (files: string[]) => (await buyer.post('/portal/approvals/hold', { answers: [{ requestId: id, version: request.version, decision: 'APPROVED', files }] }, { headers: { 'idempotency-key': `yes-${newId()}` } })).body.rows[0] as { held: boolean; holdId: string | null; refusal: { message: string } | null }
    // The office may not put another one behind it ...
    await expect(requestNewVersion(processFiles(), owner(), first.id, { originalName: 'Made-up other.png', contentType: 'image/png', sizeBytes: 10, sha256: 'a'.repeat(64) })).rejects.toThrow('ask again')
    // ... and where one stands beside it all the same, the yes of who saw the first alone does not count.
    const second = await fileOf(id)
    expect(await press([first.id])).toMatchObject({ held: false, refusal: { message: expect.stringContaining('cambiata mentre guardavate') } })
    const yesNow = await press([first.id, second.id])
    expect(yesNow.held).toBe(true)
    const kept = await adminOf(h)<{ files: string[] }>(`SELECT (after->'files') AS files FROM "AuditLog" WHERE action = 'approvalsOut.hold' AND "recordId" = $1`, [id])
    expect(kept).toEqual([{ files: [first.id, second.id] }])
    await buyer.post('/portal/approvals/holds/undo', { holdIds: [yesNow.holdId] })
    // The same on the question's own page.
    const alone = await buyer.post(`/portal/approvals/${id}/answer`, { decision: 'APPROVED', typedName: 'Made-up Buyer', version: request.version, files: [first.id] }, { headers: { 'idempotency-key': `yes-${newId()}` } })
    expect(alone.status, JSON.stringify(alone.body)).toBe(409)
    expect(alone.body.error.message).toContain('cambiata mentre guardavate')
    // And at the end of the ten seconds: another file came meanwhile, so the yes is none and the question waits again.
    const held = await press([first.id, second.id])
    await fileOf(id)
    later(HOLD_MS + 1)
    expect(await byWorker(held.holdId!)).toBe('REFUSED')
    expect((await statusOf(id)).status).toBe('OPEN')
    await gone(id)
  })

  it('the office puts nothing beside a question’s files, and takes, renames or hides none of them; a paper only the office reads comes as any other', async () => {
    const id = await askDesign('the zip')
    const shown = await fileOf(id)
    const files = officeAs(h, world, world.office.owner, everywhere([...OWNER, 'files.upload', 'files.manage', 'files.delete', 'files.read', 'partners.approvals.view']))
    const paper = (visibility: ('OFFICE' | 'PARTNER')[]) => requestUpload(processFiles(), files, { companyId: world.companyA, recordType: 'ApprovalRequest', recordId: id, kind: 'ATTACHMENT', originalName: 'Made-up mail.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'a'.repeat(64), visibility, partyId: visibility.includes('PARTNER') ? world.p1 : null })
    await expect(paper(['OFFICE', 'PARTNER'])).rejects.toThrow('ask again')
    await expect(deleteFile(processFiles(), files, shown.id, {})).rejects.toThrow('ask again')
    await expect(renameFile(processFiles(), files, shown.id, { version: 1, name: 'Another name.png' })).rejects.toThrow('ask again')
    expect(await paper(['OFFICE'])).toBeTruthy()
    // A wrong picture is the office's again at once; it is never shown anew.
    const { version } = await setVisibility(files, shown.id, { visibility: ['OFFICE'], version: 1 })
    await expect(setVisibility(files, shown.id, { visibility: ['OFFICE', 'PARTNER'], partyId: world.p1, version })).rejects.toThrow('ask again')
    await gone(id)
  })

  it('the order got another picture while the question was open: the customer can not say yes to it any more, and the office reads why', async () => {
    const picture = (name: string) => storeGeneratedFile(processFiles(), owner(), { companyId: world.companyA, recordType: 'SalesOrder', recordId: order, kind: 'PHOTO', originalName: name, contentType: 'image/png', body: Buffer.from(`made-up ${newId()}`), visibility: ['OFFICE'] })
    const [asked, other] = [await picture('Made-up first.png'), await picture('Made-up second.png')]
    const show = (id: string) => planted(h, [{ sql: `UPDATE "SalesOrder" SET "pictureFileId" = $2, "pictureSetAt" = $3 WHERE id = $1`, values: [order, id, h.clock.now()] }])
    const id = await askDesign('the picture')
    const copy = await fileOf(id)
    await planted(h, [{ sql: `UPDATE "StoredFile" SET "sourceFileId" = $2 WHERE id = $1`, values: [copy.id, asked.id] }])
    const before = async () => (await officeRequest(officeAs(h, world, world.office.owner, everywhere([...OWNER, 'partners.approvals.view', 'orders.view'])) as never, id)).request.pictureBefore
    const mine = async () => {
      const [list, page] = [await buyer.get('/portal/approvals'), await buyer.get(`/portal/approvals/${id}`)]
      const row = (list.body.items as { id: string; version: number; changed: boolean; may: { answer: boolean } }[]).find((one) => one.id === id)!
      return { version: row.version, row: [row.changed, row.may.answer], page: [page.body.changed, page.body.may.answer, page.body.may.held], card: (await cardsOf(buyer)).some((card) => card.requests.some((request) => request.id === id)) }
    }
    await show(asked.id)
    expect(await before()).toBe(false)
    expect(await mine()).toMatchObject({ row: [false, true], page: [false, true, null], card: true })
    await show(other.id)
    expect(await before()).toBe(true)
    const now = await mine()
    expect(now).toMatchObject({ row: [true, false], page: [true, false, expect.stringMatching(/This design was changed since|Questa grafica è cambiata/)], card: false })
    // A page that was open before the change: the yes is refused in the same words, and nothing waits.
    const late = await yes(buyer, [{ id, version: now.version }])
    expect(late.rows).toEqual([expect.objectContaining({ held: false, refusal: expect.objectContaining({ message: now.page[2] }) })])
    expect((await statusOf(id)).status).toBe('OPEN')
    // The first picture again: it is the one they were asked about, and they can say yes.
    await show(asked.id)
    expect(await mine()).toMatchObject({ row: [false, true], page: [false, true, null], card: true })
    await show(other.id)
    await planted(h, [{ sql: `UPDATE "SalesOrder" SET "pictureFileId" = NULL, "pictureSetAt" = NULL WHERE id = $1`, values: [order] }])
    await gone(id)
  })

  it('who sees none: "a new price", who answers it, and nothing else — no sum, no words, no button; their yes is refused and nothing waits', async () => {
    const cards = await cardsOf(designer)
    const card = cards.find((one) => one.requests.some((request) => request.id === priced))!
    expect(card).toMatchObject({ kind: 'PRICE', about: null, question: null, facts: [], pictures: [], files: 0, priced: true, answers: 'COLLEAGUE', oneTap: false })
    expect(card.who).toContain(world.people.buyer.name)
    expect(card).not.toHaveProperty('money')
    // The designs are theirs to answer.
    expect(cards.find((one) => one.kind === 'DESIGN')).toMatchObject({ answers: 'YOU', oneTap: true })
    const refused = await yes(designer, card.requests)
    expect(refused.rows.filter((row) => row.held)).toEqual([])
    expect((await adminOf(h)<{ n: number }>(`SELECT count(*)::int AS n FROM "ApprovalAnswerHold" WHERE "requestId" = $1`, [priced]))[0]!.n).toBe(0)
    expect((await statusOf(priced)).status).toBe('OPEN')
    expect(readableText([refused.body, cards])).not.toMatch(/480|48[.,]?000|four hundred/)
  })

  it('a design with one more file that shows prices: who sees none reads the design and that there is a file more, never its name; no yes in one tap; their yes for what they saw counts', async () => {
    const id = await askDesign('one with a cost sheet')
    const drawn = await fileOf(id, 'image/png', 'Made-up seen.png')
    const sheet = await fileOf(id, 'application/pdf', 'Made-up cost sheet.pdf')
    await planted(h, [{ sql: `UPDATE "StoredFile" SET priced = true WHERE "recordId" = $1 AND "originalName" = 'Made-up cost sheet.pdf'`, values: [id] }])
    expect([drawn, sheet].every(Boolean)).toBe(true)
    const files = await adminOf(h)<{ id: string; priced: boolean }>(`SELECT id::text AS id, priced FROM "StoredFile" WHERE "recordId" = $1`, [id])
    const [hidden, seen] = [files.find((file) => file.priced)!.id, files.find((file) => !file.priced)!.id]
    const card = (await cardsOf(designer)).find((one) => one.requests.some((request) => request.id === id))!
    expect(card.requests.find((request) => request.id === id)).toMatchObject({ files: [seen] })
    expect(card).toMatchObject({ kind: 'DESIGN', answers: 'YOU', oneTap: false })
    // No door of theirs names it: the chat's card, the page, the list.
    const page = (await designer.get(`/portal/approvals/${id}`)).body
    const list = (await designer.get('/portal/approvals?state=OPEN')).body
    expect(page).toMatchObject({ moreFiles: 1, moreFilesSeen: true, files: [{ id: seen }] })
    expect((list.items as { request?: { id: string }; id: string; moreFiles: number }[]).find((item) => item.id === id)).toMatchObject({ moreFiles: 1, moreFilesSeen: true, files: [{ id: seen }] })
    // With nobody of theirs who sees prices, no buyer is promised.
    const others = `UPDATE "User" SET status = $3::"UserStatus" WHERE "tenantId" = $1 AND "partyId" = $2 AND id <> $4 AND status = $5::"UserStatus"`
    await planted(h, [{ sql: others, values: [world.tenantId, world.p1, 'SUSPENDED', world.p1Designer.id, 'ACTIVE'] }])
    expect((await designer.get(`/portal/approvals/${id}`)).body).toMatchObject({ moreFiles: 1, moreFilesSeen: false })
    await planted(h, [{ sql: others, values: [world.tenantId, world.p1, 'ACTIVE', world.p1Designer.id, 'SUSPENDED'] }])
    for (const [door, body] of Object.entries({ card, page, list })) {
      expect(JSON.stringify(body), door).not.toContain('cost sheet.pdf')
      expect(JSON.stringify(body), door).not.toContain(hidden)
    }
    // The buyer sees both, and nothing is said to be missing.
    expect((await buyer.get(`/portal/approvals/${id}`)).body).toMatchObject({ moreFiles: 0, files: expect.arrayContaining([expect.objectContaining({ id: hidden }), expect.objectContaining({ id: seen })]) })
    // The yes for what stood on their screen is taken; then taken back, so the question is open for the next test.
    const version = card.requests.find((request) => request.id === id)!.version
    const held = await designer.post('/portal/approvals/hold', { answers: [{ requestId: id, version, decision: 'APPROVED', files: [seen] }] }, { headers: { 'idempotency-key': `yes-${newId()}` } })
    const rows = held.body.rows as { held: boolean; holdId: string }[]
    expect(rows[0]!.held).toBe(true)
    expect((await designer.post('/portal/approvals/holds/undo', { holdIds: [rows[0]!.holdId] }, { headers: { 'idempotency-key': `undo-${newId()}` } })).status).toBe(200)
    await gone(id)
  })

  it('nor anywhere else around the chat: its page, its list line, its search, the bell, the mail', async () => {
    const events = await adminOf(h)<{ id: string; type: string; payload: unknown; companyId: string | null; subject: string }>(`SELECT id, type, payload, "companyId"::text AS "companyId", subject FROM "OutboxEvent" WHERE payload->>'requestId' = $1 OR payload->>'approvalRequestId' = $1`, [priced])
    expect(events.map((event) => event.type)).toContain('approval_request.asked')
    const before = h.ses.mails.length
    for (const event of events) await partnerFanOut(system(), { eventId: event.id, type: event.type, tenantId: world.tenantId, companyId: event.companyId, subject: event.subject, payload: event.payload, correlationId: newId(), occurredAt: h.clock.now().toISOString() } as never, { clock: h.clock, unsubscribeKey: unsubscribeKeyOf(h.auth.secrets) })
    const read = async (path: string) => {
      const answer = await designer.get(path)
      expect(answer.status, `${path} ${JSON.stringify(answer.body).slice(0, 200)}`).toBe(200)
      return JSON.stringify(answer.body)
    }
    const all = [
      await read(`/portal/threads/SalesOrder/${order}?limit=200`),
      await read('/portal/chat/conversations?tab=ALL'),
      await read('/portal/chat/search?q=suit'),
      await read('/portal/notifications'),
      await read('/portal/tasks'),
    ]
    for (const text of all) expect(readableText(text)).not.toMatch(/48000|480[.,]00|€ ?480/)
    const designerMail = h.ses.mails.slice(before).filter((mail) => mail.to.includes(world.p1Designer.email))
    // The words of the mail, unpacked: in the raw one a text is base64, and its ids hold any figure by chance.
    for (const mail of designerMail) {
      const { subject, text } = messageOf(mail, h.clock.now())
      expect(readableText([subject, text])).not.toMatch(/480|48[.,]?000|four hundred/)
    }
  })

  it('one tap: checked now, ten seconds with Undo, nothing answered before; taken back, the card is still there', async () => {
    const card = (await cardsOf(designer)).find((one) => one.kind === 'DESIGN')!
    const pressed = await yes(designer, card.requests)
    expect(pressed.rows, JSON.stringify(pressed.body)).toEqual(designs.map(() => expect.objectContaining({ held: true, refusal: null })))
    expect((await statusOf(designs[0]!)).status).toBe('OPEN')
    // The chat says it to who pressed, with Undo, and asks no more; to a colleague it asks nothing either, and offers no Undo; the office reads nothing.
    const said = await saidIn(designer)
    expect(said).toMatchObject({ yes: 2, change: 0, holdIds: expect.arrayContaining(pressed.rows.map((row) => row.holdId)) })
    expect(said!.inMs).toBeGreaterThan(8_000)
    expect(said!.inMs).toBeLessThanOrEqual(10_000)
    expect((await cardsOf(designer)).some((one) => one.kind === 'DESIGN')).toBe(false)
    expect((await cardsOf(buyer)).some((one) => one.kind === 'DESIGN')).toBe(false)
    expect(await saidIn(buyer)).toBeNull()
    expect(JSON.stringify(await readThread(owner(), { type: 'SalesOrder', id: order }, { limit: 50 }))).not.toContain(said!.holdIds[0]!)
    const back = await designer.post('/portal/approvals/holds/undo', { holdIds: said!.holdIds }, { headers: { 'idempotency-key': `undo-${newId()}` } })
    expect(back.body.rows.every((row: { takenBack: boolean }) => row.takenBack), JSON.stringify(back.body)).toBe(true)
    later(HOLD_MS + 1)
    for (const holdId of said!.holdIds) expect(await byWorker(holdId)).toBe('NOTHING')
    expect((await statusOf(designs[0]!)).status).toBe('OPEN')
    expect(await saidIn(designer)).toBeNull()
    expect((await cardsOf(designer)).some((one) => one.kind === 'DESIGN')).toBe(true)
  })

  it('it goes by the worker with the page closed: every design answered once, in that person’s name; a colleague cannot answer beside it', async () => {
    const card = (await cardsOf(designer)).find((one) => one.kind === 'DESIGN')!
    const mine = (await yes(designer, card.requests)).rows
    expect((await yes(buyer, card.requests)).rows.map((row) => row.held)).toEqual([false, false])
    later(HOLD_MS + 1)
    for (const row of mine) expect(await byWorker(row.holdId!)).toBe('GIVEN')
    for (const id of designs) expect(await statusOf(id)).toEqual({ status: 'APPROVED', typedName: world.p1Designer.name, answeredByUserId: world.p1Designer.id })
    expect(await saidIn(designer)).toBeNull()
    expect((await cardsOf(buyer)).map((one) => one.kind)).toEqual(['CHANGE'])
    // Answered: no card, and a yes again goes nowhere, in words.
    expect((await yes(buyer, card.requests)).rows.every((row) => !row.held && (row.refusal?.message ?? '') !== '')).toBe(true)
  })

  it('the priced change is the buyer’s yes; another customer finds no chat and no card', async () => {
    const card = (await cardsOf(buyer))[0]!
    const [row] = (await yes(buyer, card.requests)).rows
    later(HOLD_MS + 1)
    expect(await byWorker(row!.holdId!)).toBe('GIVEN')
    expect((await statusOf(priced))).toMatchObject({ status: 'APPROVED', typedName: world.people.buyer.name })
    const other = await portalAs(h, world, world.p3Buyer)
    expect((await other.get(at())).status).toBe(404)
    // This buyer's role says no yes at all: refused before anything is read, whatever the id.
    expect((await yes(other, card.requests)).status).toBe(403)
  })
})
