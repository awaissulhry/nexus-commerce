import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { createHash } from 'node:crypto'
import { callerFor, command } from '../../core/command'
import { sendEmail } from '../email-out/outbound'
import { strictestWord } from '../files/known-content'
import { systemContext } from '../outbox/system'
import { addTenant, addUser, Browser, enrolTotp, startHarness, type Harness, type TestTenant } from '../auth/sessions/testing/harness'
import { rawMail, type RawMailInput } from '../email-in/testing'
import { EICAR, fakeScanner } from '../files/scan/fake'
import { useScanner } from '../files/scan/service'
import { useThreadRecords, type RecordResolver } from './records'

/**
 * "They wrote a mail…" on the local stack, with the app's real routes, sessions and database guards: made-up people, made-up mails. `Quote` is a made-up
 * record type with a party (as in the tests of received mail).
 */

type Json = Record<string, any>
let h: Harness
let tenant: TestTenant
let sara: Browser
let saraId: string
let colleague: Browser
let reader: Browser
let owner: Browser
const one = newId()
const two = newId()
const quoteOne = newId()
const quoteTwo = newId()
const quoteWalk = newId()
const contacts = new Map<string, string>()
const PDF = Buffer.from('%PDF-1.7\n% a made-up order of the brought-mail tests\n')

const admin = async (sql: string, values: unknown[] = []): Promise<Json[]> => (await h.db.admin.query(sql, values)).rows as Json[]
const messages = (quote: string) => admin(`SELECT m.* FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1 ORDER BY m.id`, [quote])
const first = async (sql: string, values: unknown[] = []): Promise<Json> => (await admin(sql, values))[0]!
const codeOf = (answer: { body: unknown }): string | undefined => ((answer.body as Json).error?.issues?.[0]?.path as string | undefined)?.replace('refusal/', '')
const mail = (more: Partial<RawMailInput> = {}): Buffer =>
  Buffer.from(rawMail({ from: '"Anna Esempio" <Anna@Buyer-One.example.com>', to: ['orders@demo.example.com'], subject: 'Order PO-118', text: 'Please make 15 jackets.\nAnna', date: h.clock.now(), ...more }))
const bytes = { headers: { 'content-type': 'message/rfc822' } }
const look = (raw: Buffer, quote = quoteOne, who = sara) => who.send('POST', `/threads/Quote/${quote}/mails/read`, raw, bytes)
const putFile = (raw: Buffer, query = '', quote = quoteOne, who = sara) => who.send('POST', `/threads/Quote/${quote}/mails/file${query}`, raw, bytes)
const putWords = (body: Json, quote = quoteOne, who = sara) => who.post(`/threads/Quote/${quote}/mails`, { contactId: contacts.get('anna'), at: h.clock.now().toISOString(), ...body })

/** A mail of ours that says more than its message in the chat (its sums), as the payment notices are sent. */
async function sentWithSums(thread: Json, inTheChat: string, textWithSums: string): Promise<string> {
  const [account, identity] = [newId(), newId()]
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'SES', 'ses-sums', 'Mail', 'FAKE', 6000, 1000)`, [account, tenant.id])
  await admin(
    `INSERT INTO "EmailIdentity" (id, "tenantId", "companyId", kind, domain, "fromAddress", "displayName", "displayNamePolicy", "replyDomain", "accountId", "verificationStatus", "dkimStatus", "isDefault")
     VALUES ($1, $2, $3, 'CONVERSATION', 'mail.brought.example.com', 'sales@mail.brought.example.com', 'Brought', 'COMPANY', 'reply.brought.example.com', $4, 'SUCCESS', 'SUCCESS', true)`,
    [identity, tenant.id, thread.companyId, account],
  )
  await command(callerFor(h.database, systemContext(tenant.id, newId())), { name: 'threads.testNotice', input: {} }, async (tools) => {
    await sendEmail(tools, { record: { type: 'Party', id: one }, sender: { userId: saraId, name: 'Sara', email: null }, workingIn: thread.companyId, to: ['anna@buyer-one.example.com'], subject: 'Your payment', body: inTheChat, textWithSums })
    return null
  })
  return (await first(`SELECT "emailMessageId" FROM "EmailOutbound" WHERE "tenantId" = $1`, [tenant.id])).emailMessageId as string
}

async function party(id: string, code: string, name: string, people: Record<string, string>): Promise<void> {
  await h.database.withScope({ audience: 'office', tenantId: tenant.id, actorId: newId() }, async (client) => {
    await client.party.create({ data: { id, code, kind: 'ORGANISATION', legalName: name, roles: ['CUSTOMER'] } })
    for (const [key, email] of Object.entries(people)) {
      contacts.set(key, newId())
      await client.partyContact.create({ data: { id: contacts.get(key)!, partyId: id, name: `Contact ${key}`, email } })
    }
  })
}
async function person(name: string, role?: string): Promise<{ browser: Browser; id: string }> {
  const user = await addUser(h, tenant, { email: `${name}@brought.example.com`, ...(role ? { role } : {}) })
  const browser = new Browser(h.app)
  await browser.signIn('brought', user.email, user.password)
  await enrolTotp(h, browser)
  return { browser, id: user.id }
}

beforeAll(async () => {
  h = await startHarness('brought_mail')
  tenant = await addTenant(h, 'brought')
  const companyId = tenant.companies[0]!.id
  const quotes = new Map([
    [quoteOne, one],
    [quoteWalk, one],
    [quoteTwo, two],
  ])
  const resolver: RecordResolver = async (_client, id) => (quotes.has(id) ? { companyId, siteId: null, partyId: quotes.get(id)! } : null)
  const account: RecordResolver = async (_client, id) => (id === one ? { companyId, siteId: null, partyId: one } : null)
  useThreadRecords({ Quote: resolver, Party: account })
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), tenant.id])
  await party(one, 'P1', 'Made-up One S.r.l.', { anna: 'anna@buyer-one.example.com', paolo: 'paolo@at-home-two.example.com' })
  await party(two, 'P2', 'Zephyrine Moto S.r.l.', { luca: 'luca@buyer-two.example.com' })
  ;({ browser: sara, id: saraId } = await person('sara', 'sales'))
  ;({ browser: colleague } = await person('carla', 'sales'))
  ;({ browser: reader } = await person('rita'))
  ;({ browser: owner } = await person('olga', 'owner'))
}, 180_000)
afterEach(() => useScanner(undefined))
afterAll(async () => {
  useThreadRecords(undefined)
  await h?.close()
}, 60_000)

describe('the dropped file', () => {
  const raw = () => mail({ messageId: '<po-118@buyer-one.example.com>', attachments: [{ filename: 'order-118.pdf', contentType: 'application/pdf', content: PDF }, { filename: 'setup.exe', contentType: 'application/x-msdownload', content: Buffer.from('MZ') }] })
  let first: Buffer
  let messageId: string

  it('is read first: who wrote it, when, its words, its files and what cannot be kept; nothing is kept by that', async () => {
    first = raw()
    const answer = await look(first)
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(answer.body).toMatchObject({
      from: { address: 'anna@buyer-one.example.com', name: 'Anna Esempio' },
      contactId: contacts.get('anna'),
      cut: false,
      body: 'Order PO-118\n\nPlease make 15 jackets.\nAnna',
      files: [{ key: expect.stringMatching(/^[0-9a-f]{64}$/), name: 'order-118.pdf', sizeBytes: PDF.length }],
      leftOut: [{ name: 'setup.exe', reason: 'type_not_allowed' }],
    })
    expect(await messages(quoteOne)).toEqual([])
    expect(await admin(`SELECT id FROM "StoredFile" WHERE "recordId" = $1`, [quoteOne])).toEqual([])
  })

  it('stands as the words of the contact, at the time of the mail, shared with the customer; the office reads who put it in', async () => {
    const answer = await putFile(first)
    expect(answer.status, JSON.stringify(answer.body)).toBe(201)
    // An order's draft takes the subject and the words into its own fields.
    expect(answer.body).toMatchObject({ leftOut: [{ name: 'setup.exe', reason: 'type_not_allowed' }], subject: 'Order PO-118', text: 'Please make 15 jackets.\nAnna' })
    messageId = (answer.body as Json).messageId
    // Where it came from stays with the contact it was put down to, for the office alone.
    expect(await admin(`SELECT "actorId", "recordId", after FROM "AuditLog" WHERE action = 'threads.mailPutIn'`)).toEqual([{ actorId: saraId, recordId: contacts.get('anna'), after: { messageId, email: 'anna@buyer-one.example.com', pasted: false, mailId: expect.stringMatching(/^[0-9a-f]{64}$/), content: expect.stringMatching(/^[0-9a-f]{64}$/) } }])
    const [row, ...more] = await messages(quoteOne)
    expect(more).toEqual([])
    expect(row).toMatchObject({ id: messageId, direction: 'INBOUND', channel: 'EMAIL', audience: 'PARTNER', partyId: one, authorKind: 'PARTY', authorId: contacts.get('anna'), authorName: 'Contact anna', broughtById: saraId, bodyHtml: null })
    expect(Math.abs(new Date(row!.at).getTime() - h.clock.now().getTime())).toBeLessThan(120_000)
    expect(await admin(`SELECT "originalName", status::text, "partyId", visibility::text[] FROM "StoredFile" WHERE id = ANY($1::uuid[])`, [row!.attachmentFileIds])).toEqual([{ originalName: 'order-118.pdf', status: 'AVAILABLE', partyId: one, visibility: ['OFFICE', 'PARTNER'] }])
    const page = (await colleague.get(`/threads/Quote/${quoteOne}`)).body as Json
    expect(page.messages[0]).toMatchObject({ id: messageId, author: { kind: 'PARTY', name: 'Contact anna' }, broughtBy: { id: saraId, name: expect.any(String) } })
    expect(page.messages[0]).not.toHaveProperty('mail')
    // Nobody of this customer has a login: the box of the chat begins with an e-mail.
    expect(page.noPortal).toBe(true)
  })

  it('is a message and nothing else: no approval, no price and no order moves by it', async () => {
    const types = (await admin(`SELECT DISTINCT type FROM "OutboxEvent" WHERE "tenantId" = $1 AND subject = $2`, [tenant.id, quoteOne])).map((row) => row.type as string)
    expect(types).toEqual(['thread.message_posted'])
  })

  it('the same mail is put in once; whoever put it in takes it away, nobody else; then it may come again', async () => {
    const again = await putFile(first)
    expect([again.status, codeOf(again)]).toEqual([409, 'ALREADY_HERE'])
    expect((await colleague.post(`/chat/messages/${messageId}/delete`, { for: 'EVERYONE' })).status).toBe(403)
    const undone = await sara.post(`/chat/messages/${messageId}/delete`, { for: 'EVERYONE' })
    expect(undone.status, JSON.stringify(undone.body)).toBe(200)
    const [shown] = ((await sara.get(`/threads/Quote/${quoteOne}`)).body as Json).messages
    expect(shown).toMatchObject({ body: '', attachments: [], deleted: { at: expect.any(String) } })
    // Its files are gone from the record with it: in the wrong order the customer would see them there.
    expect(await admin(`SELECT status::text, "deletedAt" IS NOT NULL AS gone FROM "StoredFile" WHERE "recordId" = $1`, [quoteOne])).toEqual([{ status: 'DELETED', gone: true }])
    expect((await putFile(first)).status).toBe(201)
    expect(await messages(quoteOne)).toHaveLength(2)
  })

  it('a file that lay there before, that another message carries or that somebody filed stays when a mail is taken out', async () => {
    const files = (name: string) => mail({ subject: name, text: name, attachments: [{ filename: 'same.pdf', contentType: 'application/pdf', content: Buffer.concat([PDF, Buffer.from('same')]) }, { filename: `${name}.pdf`, contentType: 'application/pdf', content: Buffer.concat([PDF, Buffer.from(name)]) }] })
    const [one, two] = [((await putFile(files('one'), '', quoteWalk)).body as Json).messageId, ((await putFile(files('two'), '', quoteWalk)).body as Json).messageId]
    const state = async () => Object.fromEntries((await admin(`SELECT "originalName" AS name, status::text FROM "StoredFile" WHERE "recordId" = $1`, [quoteWalk])).map((row) => [row.name, row.status]))
    await admin(`UPDATE "StoredFile" SET category = 'CARRIER_INVOICE' WHERE "originalName" = 'two.pdf'`)
    await sara.post(`/chat/messages/${one}/delete`, { for: 'EVERYONE' })
    expect(await state()).toEqual({ 'same.pdf': 'AVAILABLE', 'one.pdf': 'DELETED', 'two.pdf': 'AVAILABLE' })
    await sara.post(`/chat/messages/${two}/delete`, { for: 'EVERYONE' })
    expect(await state()).toMatchObject({ 'two.pdf': 'AVAILABLE' })
  })

  it('two presses with one key are one mail', async () => {
    const key = { headers: { ...bytes.headers, 'idempotency-key': newId() } }
    const raw = mail({ subject: 'Twice', text: 'Once.' })
    const answers = [await sara.send('POST', `/threads/Quote/${quoteWalk}/mails/file`, raw, key), await sara.send('POST', `/threads/Quote/${quoteWalk}/mails/file`, raw, key)]
    // The words come with every answer, and lie in no receipt.
    expect(answers.map((answer) => (answer.body as Json).text)).toEqual(['Once.', 'Once.'])
    expect(JSON.stringify(await admin(`SELECT response FROM "IdempotencyReceipt" WHERE scope = 'threads.putMailIn'`))).not.toContain('Once.')
    expect(answers.map((answer) => (answer.body as Json).messageId)).toEqual(Array(2).fill((answers[0]!.body as Json).messageId))
    expect((await messages(quoteWalk)).filter((row) => row.bodyText.startsWith('Twice'))).toHaveLength(1)
  })
})

describe('whose mail it is', () => {
  it('another customer’s person, or somebody of their mail domain: refused, and nobody is told whose it is', async () => {
    for (const from of ['Luca <luca@buyer-two.example.com>', 'New person <new@buyer-two.example.com>']) {
      const answers = [await look(mail({ from })), await putFile(mail({ from }), `?contactId=${contacts.get('anna')}`)]
      for (const answer of answers) {
        expect([answer.status, codeOf(answer)], from).toEqual([409, 'OTHER_PARTY'])
        expect(JSON.stringify(answer.body)).not.toContain('Zephyrine')
      }
    }
  })

  it('an address nobody knows: the person says who of the customer it is; never a contact of another customer', async () => {
    const raw = mail({ from: 'Rita <rita@at-home.example.com>', subject: 'Re: jackets', text: 'It is me, from home.' })
    expect((await look(raw)).body).toMatchObject({ contactId: null, from: { address: 'rita@at-home.example.com' }, body: 'It is me, from home.' })
    expect(codeOf(await putFile(raw))).toBe('NO_CONTACT')
    expect(codeOf(await putFile(raw, `?contactId=${contacts.get('luca')}`))).toBe('NOT_THIS_CONTACT')
    expect((await putFile(raw, `?contactId=${contacts.get('anna')}`)).status).toBe(201)
  })

  it('a mail whose clock runs ahead says no time: the person says when', async () => {
    const ahead = mail({ subject: 'Tomorrow', text: 'From tomorrow.', date: new Date(Date.now() + 86_400_000) })
    expect((await look(ahead)).body).toMatchObject({ at: null, contactId: contacts.get('anna') })
    const at = new Date(Date.now() - 3_600_000).toISOString()
    expect((await putFile(ahead, `?at=${encodeURIComponent(at)}`)).status).toBe(201)
    expect(new Date((await messages(quoteOne)).at(-1)!.at).toISOString()).toBe(at)
  })

  it('our own mail is refused; one that somebody forwarded to us is the mail inside it', async () => {
    const ours = 'Sara <sara@brought.example.com>'
    expect(codeOf(await look(mail({ from: ours })))).toBe('OURS')
    const forwarded = await look(mail({ from: ours, subject: 'Fwd: Colours', text: 'Look at this.\n\n---------- Forwarded message ---------\nFrom: Paolo Esempio <paolo@at-home-two.example.com>\nSubject: Colours\n\nRed, please.' }))
    expect(forwarded.body).toMatchObject({ contactId: contacts.get('paolo'), from: { address: 'paolo@at-home-two.example.com' } })
    expect((forwarded.body as Json).body).toContain('Red, please.')
    expect((forwarded.body as Json).body).not.toContain('Look at this.')
  })
})

describe('pasted words', () => {
  it('stand the same way, with who wrote them and when; words that name another customer ask first', async () => {
    const answer = await putWords({ text: ' Make it 12 instead of 10.\r\n' })
    expect(answer.status, JSON.stringify(answer.body)).toBe(201)
    expect((await messages(quoteOne)).at(-1)).toMatchObject({ bodyText: 'Make it 12 instead of 10.', broughtById: saraId, authorId: contacts.get('anna'), channel: 'EMAIL' })
    const other = { text: 'As you did it for Zephyrine Moto last year.' }
    expect(codeOf(await putWords(other))).toBe('NAMES_OTHER_CUSTOMER')
    expect((await look(mail({ text: other.text }))).body).toMatchObject({ asks: ['NAMES_OTHER_CUSTOMER'] })
    const said = await putWords({ ...other, sure: true })
    expect(said.status).toBe(201)
    expect(await admin(`SELECT "actorId", after FROM "AuditLog" WHERE action = 'threads.rightMail' AND "recordId" = $1`, [(said.body as Json).messageId])).toEqual([{ actorId: saraId, after: { asks: ['NAMES_OTHER_CUSTOMER'] } }])
  })

  it('the sums that only our own mail named do not come into the chat with an answer that quotes it: by file, pasted, and for the draft', async () => {
    const ours = await first(`SELECT "companyId" FROM "Thread" WHERE "recordId" = $1`, [quoteOne])
    const OURS = 'We received your payment of 1.250,00 EUR of 12 December.\nThank you.'
    const messageId = await sentWithSums(ours, 'We received your payment. Thank you.', OURS)
    const answer = `Good, thank you.\n\n> We received your payment of 1.250,00 EUR of 12 December.\n> Thank you.`
    const file = mail({ subject: 'Re: Your payment', text: answer, inReplyTo: messageId, messageId: '<paid-answer@buyer-one.example.com>' })
    const at = (way: string, body: unknown, type = 'Party', id = one) => (Buffer.isBuffer(body) ? sara.send('POST', `/threads/${type}/${id}/mails/${way}`, body, bytes) : sara.post(`/threads/${type}/${id}/mails`, body))
    expect(((await at('read', file)).body as Json).body).not.toContain('1.250,00')
    for (const put of [await at('file', file), await at('', { text: answer, contactId: contacts.get('anna'), at: new Date(h.clock.now().getTime() - 60_000).toISOString() })]) {
      expect(put.status, JSON.stringify(put.body)).toBe(201)
      const row = await first(`SELECT "bodyText" FROM "Message" WHERE id = $1`, [(put.body as Json).messageId])
      expect(row.bodyText).toContain('Good, thank you.')
      expect(row.bodyText).toContain('payment of …')
      expect((put.body as Json).text).not.toContain('1.250,00')
    }
    // A quote's own conversation is only for people who read prices: there the sums stay.
    expect(((await at('read', file, 'Quote', quoteOne)).body as Json).body).toContain('1.250,00')
  })

  it('the name of a file is read by the customer too: one that names another customer asks first', async () => {
    const named = mail({ subject: 'Re: file', text: 'See the file.', attachments: [{ filename: 'Zephyrine Moto prices.pdf', contentType: 'application/pdf', content: Buffer.concat([PDF, Buffer.from('named')]) }] })
    expect((await look(named)).body).toMatchObject({ asks: ['NAMES_OTHER_CUSTOMER'] })
    expect(codeOf(await putFile(named))).toBe('NAMES_OTHER_CUSTOMER')
  })

  it('not without words, not by a stranger, not from tomorrow', async () => {
    expect(codeOf(await putWords({ text: '   ' }))).toBe('EMPTY')
    expect(codeOf(await putWords({ text: 'x', contactId: contacts.get('luca') }))).toBe('NOT_THIS_CONTACT')
    expect(codeOf(await putWords({ text: 'x', at: new Date(Date.now() + 86_400_000).toISOString() }))).toBe('FUTURE')
  })

  it('only whoever may answer the customer here, and only in an open conversation', async () => {
    for (const answer of [await putWords({ text: 'x' }, quoteOne, reader), await look(mail(), quoteOne, reader), await putFile(mail(), '', quoteOne, reader)]) expect([403, 404]).toContain(answer.status)
    expect((await putWords({ text: 'x' }, newId())).status).toBe(404)
    await putWords({ text: 'Hello.', contactId: contacts.get('luca') }, quoteTwo)
    await admin(`UPDATE "Thread" SET status = 'CLOSED' WHERE "recordId" = $1`, [quoteTwo])
    expect(codeOf(await putWords({ text: 'Again.', contactId: contacts.get('luca') }, quoteTwo))).toBe('CLOSED')
    await admin(`UPDATE "Thread" SET status = 'OPEN' WHERE "recordId" = $1`, [quoteTwo])
  })
})

describe('its files go the way of every file from outside', () => {
  it('no mail at all, an Outlook file: said in words', async () => {
    expect(codeOf(await look(PDF))).toBe('NOT_A_MAIL')
    expect(codeOf(await look(Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(64)])))).toBe('OUTLOOK_FILE')
  })

  it('a file with a virus is left out and said; the mail stands', async () => {
    useScanner(fakeScanner())
    const answer = await putFile(mail({ subject: 'Sizes', text: 'See the file.', attachments: [{ filename: 'sizes.txt', contentType: 'text/plain', content: Buffer.from(EICAR) }] }))
    expect(answer.status, JSON.stringify(answer.body)).toBe(201)
    expect((answer.body as Json).leftOut).toEqual([{ name: 'sizes.txt', reason: 'virus' }])
    expect((await messages(quoteOne)).at(-1)).toMatchObject({ attachmentFileIds: [] })
  })

  it('its files came from them, whoever put it in; our own paper with prices that comes back is that paper still, and goes with the mail when it is taken out', async () => {
    const [plain, ours] = [Buffer.from('%PDF-1.7\n% their own made-up drawing\n'), Buffer.from('%PDF-1.7\n% our made-up confirmation with prices\n')]
    // Ours lies on another record of theirs, and says that it shows prices.
    expect((await putFile(mail({ subject: 'Zero', text: 'Zero.', attachments: [{ filename: 'confirmation.pdf', contentType: 'application/pdf', content: ours }] }), '', quoteWalk)).status).toBe(201)
    await admin(`UPDATE "StoredFile" SET priced = true WHERE "originalName" = 'confirmation.pdf'`)
    const back = await putFile(mail({ subject: 'Back', text: 'Back.', attachments: [{ filename: 'drawing-of-mine.pdf', contentType: 'application/pdf', content: plain }, { filename: 'see-here.pdf', contentType: 'application/pdf', content: ours }] }))
    expect(back.status, JSON.stringify(back.body)).toBe(201)
    const state = () => admin(`SELECT "originalName" AS name, priced, "createdById" AS by, status::text FROM "StoredFile" WHERE "recordId" = $1 AND "originalName" IN ('drawing-of-mine.pdf', 'see-here.pdf') ORDER BY 1`, [quoteOne])
    expect(await state()).toEqual([
      { name: 'drawing-of-mine.pdf', priced: false, by: null, status: 'AVAILABLE' },
      { name: 'see-here.pdf', priced: true, by: null, status: 'AVAILABLE' },
    ])
    expect((await sara.post(`/chat/messages/${(back.body as Json).messageId}/delete`, { for: 'EVERYONE' })).status).toBe(200)
    expect((await state()).map((row) => row.status)).toEqual(['DELETED', 'DELETED'])
  })

  it('an e-invoice is no file of the chat: who may read invoices in is offered it, and gets it as it lay in the mail; nobody else', async () => {
    const xml = Buffer.from('<?xml version="1.0"?><p:FatturaElettronica>made-up</p:FatturaElettronica>')
    const raw = mail({ subject: 'Invoice', text: 'Here is our invoice.', attachments: [{ filename: 'IT00000000000_00001.xml', contentType: 'text/xml', content: xml }] })
    const invoices = (who: Browser, of = raw) => who.send('POST', `/threads/Quote/${quoteOne}/mails/invoices`, of, bytes)
    expect((await look(raw)).body).toMatchObject({ files: [], invoices: [], leftOut: [{ name: 'IT00000000000_00001.xml', reason: 'type_not_allowed' }] })
    expect((await invoices(sara)).status).toBe(403)
    const seen = await look(raw, quoteOne, owner)
    expect(seen.status, JSON.stringify(seen.body)).toBe(200)
    expect(seen.body).toMatchObject({ invoices: ['IT00000000000_00001.xml'] })
    const given = await invoices(owner)
    expect(given.status, JSON.stringify(given.body)).toBe(200)
    expect(given.body).toEqual({ files: [{ name: 'IT00000000000_00001.xml', content: xml.toString('base64') }] })
    // The mail is not put in by it, and one of another customer's gives nothing away.
    expect((await messages(quoteOne)).filter((row) => row.bodyText.includes('Here is our invoice.'))).toEqual([])
    expect(codeOf(await invoices(owner, mail({ from: 'Luca <luca@buyer-two.example.com>', attachments: [{ filename: 'a.xml', contentType: 'text/xml', content: xml }] })))).toBe('OTHER_PARTY')
    // Only the invoice and not a word: nothing for the chat, and the door all the same.
    const only = mail({ subject: 'Re: invoice', text: '', attachments: [{ filename: 'b.xml.p7m', contentType: 'application/pkcs7-mime', content: xml }] })
    expect((await look(only, quoteOne, owner)).body).toMatchObject({ body: '', invoices: ['b.xml.p7m'] })
    expect(codeOf(await look(only))).toBe('EMPTY')
  })

  it('"This file shows prices": said of one file, only that one is closed for who sees no prices', async () => {
    const [list, photo] = [Buffer.from('%PDF-1.7\n% their made-up order with our prices\n'), Buffer.from('%PDF-1.7\n% their made-up sketch\n')]
    const raw = mail({ subject: 'Priced', text: 'Priced.', attachments: [{ filename: 'their-order.pdf', contentType: 'application/pdf', content: list }, { filename: 'their-sketch.pdf', contentType: 'application/pdf', content: photo }] })
    const files = ((await look(raw)).body as Json).files as Json[]
    const put = await putFile(raw, `?priced=${files.find((file) => file.name === 'their-order.pdf')!.key}`)
    expect(put.status, JSON.stringify(put.body)).toBe(201)
    expect(await admin(`SELECT "originalName" AS name, priced FROM "StoredFile" WHERE "recordId" = $1 AND "originalName" LIKE 'their-%' ORDER BY 1`, [quoteOne])).toEqual([{ name: 'their-order.pdf', priced: true }, { name: 'their-sketch.pdf', priced: false }])
    // The sketch comes once more, with the tick this time: the one that lies there says it too.
    const again = await putFile(mail({ subject: 'Priced again', text: 'Priced again.', attachments: [{ filename: 'their-sketch.pdf', contentType: 'application/pdf', content: photo }] }), `?priced=${files.find((file) => file.name === 'their-sketch.pdf')!.key}`)
    expect(again.status, JSON.stringify(again.body)).toBe(201)
    const sketch = await admin(`SELECT id, priced FROM "StoredFile" WHERE "recordId" = $1 AND "originalName" = 'their-sketch.pdf'`, [quoteOne])
    expect(sketch).toEqual([{ id: expect.any(String), priced: true }])
    expect(await admin(`SELECT "actorId" FROM "AuditLog" WHERE action = 'files.setPriced' AND "recordId" = $1`, [sketch[0]!.id])).toEqual([{ actorId: saraId }])
    expect(await admin(`SELECT payload->>'priced' AS priced FROM "OutboxEvent" WHERE type = 'file.priced_changed' AND subject = $1`, [sketch[0]!.id])).toEqual([{ priced: 'true' }])
    // A tick for a file that is not in the mail is refused, and nothing is put in.
    const lost = await putFile(mail({ subject: 'No such file', text: 'No such file.' }), `?priced=${'a'.repeat(64)}`)
    expect(lost.status).toBe(400)
    expect((await messages(quoteOne)).filter((row) => row.bodyText.startsWith('No such file'))).toEqual([])
  })

  it('a mail put to the wrong customer and taken out again goes to the right one with its files, once somebody says that it is the right mail', async () => {
    const drawing = Buffer.from('%PDF-1.7\n% a made-up drawing that went the wrong way first\n')
    const raw = mail({ from: 'Home <home@at-home-three.example.com>', subject: 'Re: drawing', text: 'Here it is.', attachments: [{ filename: 'wrong-way.pdf', contentType: 'application/pdf', content: drawing }] })
    const wrong = await putFile(raw, `?contactId=${contacts.get('luca')}`, quoteTwo)
    expect(wrong.status, JSON.stringify(wrong.body)).toBe(201)
    // While it stands there it is theirs.
    expect(codeOf(await putFile(raw, `?contactId=${contacts.get('anna')}&sure=true`))).toBe('OTHER_FILE')
    expect((await sara.post(`/chat/messages/${(wrong.body as Json).messageId}/delete`, { for: 'EVERYONE' })).status).toBe(200)
    expect(codeOf(await putFile(raw, `?contactId=${contacts.get('anna')}`))).toBe('SAME_FILE')
    expect((await putFile(raw, `?contactId=${contacts.get('anna')}&sure=true`)).status).toBe(201)
  })

  it('what a customer wrote and we took out again stays theirs at every door where we send', async () => {
    const design = Buffer.from('%PDF-1.7\n% a made-up design of the first buyer\n')
    const put = await putFile(mail({ subject: 'Re: design', text: 'Our design.', attachments: [{ filename: 'our-design.pdf', contentType: 'application/pdf', content: design }] }))
    expect(put.status, JSON.stringify(put.body)).toBe(201)
    expect((await sara.post(`/chat/messages/${(put.body as Json).messageId}/delete`, { for: 'EVERYONE' })).status).toBe(200)
    const files = [{ id: newId(), sha256: createHash('sha256').update(design).digest('hex'), companyId: tenant.companies[0]!.id }]
    const actor = { audience: 'office' as const, tenantId: tenant.id, userId: saraId, grants: [] }
    const word = (theyWrote?: true) => h.database.withScope({ audience: 'office', tenantId: tenant.id, actorId: saraId }, (client) => strictestWord(client, actor, files, { partyId: two, writerId: saraId, ...(theyWrote ? { theyWrote } : {}) }))
    expect([await word(), await word(true)]).toEqual(['STAYS', 'ASK'])
  })

  it('a file whose content is another customer’s is never taken, and nothing of the mail stands', async () => {
    const secret = Buffer.from('%PDF-1.7\n% the drawing of another made-up customer\n')
    const theirs = mail({ from: 'Luca <luca@buyer-two.example.com>', subject: 'Our drawing', attachments: [{ filename: 'drawing.pdf', contentType: 'application/pdf', content: secret }] })
    expect((await putFile(theirs, '', quoteTwo)).status).toBe(201)
    const before = (await messages(quoteOne)).length
    const answer = await putFile(mail({ subject: 'Like this', attachments: [{ filename: 'like-this.pdf', contentType: 'application/pdf', content: secret }] }))
    expect([answer.status, codeOf(answer)]).toEqual([409, 'OTHER_FILE'])
    expect(codeOf(await putFile(mail({ subject: 'Like this', attachments: [{ filename: 'like-this.pdf', contentType: 'application/pdf', content: secret }] }), '?sure=true'))).toBe('OTHER_FILE')
    expect(await messages(quoteOne)).toHaveLength(before)
    expect(await admin(`SELECT id FROM "StoredFile" WHERE "recordId" = $1 AND "originalName" = 'like-this.pdf'`, [quoteOne])).toEqual([])
  })
})

describe('the database', () => {
  it('says "put in by" only of a mail that came in, by a contact of the customer', async () => {
    const thread = (await admin(`SELECT id, "tenantId", "partyId" FROM "Thread" WHERE "recordId" = $1`, [quoteOne]))[0]!
    const insert = (direction: string, channel: string, audience: string, kind: string, author: string | null) =>
      admin(`INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "authorId", "bodyText", at, "broughtById") VALUES ($1, $2, $3, $4, $5::"MessageDirection", $6::"MessageAudience", $7::"MessageChannel", $8::"MessageAuthorKind", $9, 'x', now(), $10)`, [newId(), thread.tenantId, thread.id, audience === 'PARTNER' ? thread.partyId : null, direction, audience, channel, kind, author, saraId])
    for (const [direction, channel, audience, kind, author] of [['OUTBOUND', 'EMAIL', 'PARTNER', 'USER', saraId], ['INBOUND', 'PORTAL', 'PARTNER', 'PARTY', contacts.get('anna')!], ['INBOUND', 'EMAIL', 'PARTNER', 'PARTY', null], ['INTERNAL_NOTE', 'APP', 'OFFICE', 'USER', saraId]] as const)
      await expect(insert(direction, channel, audience, kind, author), `${direction} ${channel}`).rejects.toThrow(/Message_brought_mail_check/)
  })
})
