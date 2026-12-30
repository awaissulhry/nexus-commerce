/**
 * Messages — what comes in and how long it stays, on real SQL (PGlite, production schema and policies, two businesses): the
 * same message twice, our own answer read back, a late order, the 30-day rule, a buyer who asks to be forgotten, and the
 * lookup of a reading address. Invented names, numbers and addresses only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../message-events.service.js', () => ({ publishMessageEvent: vi.fn(), threadChanged: vi.fn() }))
vi.mock('../agents/buyer-text.js', async (original) => { const real = await original<typeof import('../agents/buyer-text.js')>(); return { ...real, forgetWordsOf: vi.fn(real.forgetWordsOf) } })

import { forgetWordsOf } from '../agents/buyer-text.js'
import { threadFacts, type FactMessage } from './thread-facts.js'
import { buyerKeyOf, firstWords, marketOf, purgeTimeOf, shownName, threadKeys, topicOf } from './thread-rules.js'
import { loadPanelOrder, orderPanel } from './order-panel.js'
import { refuseSent } from './send-outcome.js'
import { ensureThreadForOrder, eraseBuyer, isOrderOfChat, purgeDue, resetClocks, setState, undoState, upsertIncoming, type IncomingMessage } from './thread-store.js'

const SECOND = 'test_store_second_business'
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
const DAY = 86_400_000
let n = 0
const incoming = (over: Partial<IncomingMessage>, workspaceId?: string) => inside(() => upsertIncoming({ channel: 'AMAZON', threadKey: threadKeys.mail('src', 'm@marketplace.example.test', '405-0000000-0000001'), externalMessageId: `m-${++n}`, from: 'BUYER', route: 'AMAZON_MAIL', body: 'Buongiorno', at: new Date(), buyerName: 'Marta Prova', replyTo: 'm@marketplace.example.test', ...over }), workspaceId)
const thread = (id: string, workspaceId?: string) => inside(() => db().buyerThread.findUniqueOrThrow({ where: { id }, include: { messages: { orderBy: { createdAt: 'asc' }, include: { files: true } } } }), workspaceId)
const order = (data: Record<string, unknown>) => inside(async () => (await db().order.create({ data: { channel: 'AMAZON', marketplace: 'IT', status: 'PROCESSING', fulfillmentMethod: 'FBM', totalPrice: '10.00', customerName: 'Amazon customer', customerEmail: 'none', shippingAddress: {}, ...data } as never })).id)

beforeAll(async () => {
  database = await formulaDatabase()
  await db().workspace.create({ data: { id: SECOND, name: 'Second test business', createdByUserId: 'test', creationKey: 'test-store-second' } })
}, 180_000)
afterAll(async () => { await database?.close() }, 30_000)

describe('a message comes in', () => {
  it('twice the same message is one row; the chat finds its order by the number', async () => {
    const orderId = await order({ channelOrderId: '405-0000000-0000001' })
    const first = await incoming({ externalMessageId: 'twice', orderNumber: '405-0000000-0000001', body: 'Buongiorno, dove è il mio pacco?' })
    const second = await incoming({ externalMessageId: 'twice', orderNumber: '405-0000000-0000001', body: 'Buongiorno, dove è il mio pacco?' })
    expect(second).toEqual({ ...first, isNew: false })
    expect(await thread(first.threadId)).toMatchObject({ orderId, orderBasis: 'NUMBER', unread: 1, topic: 'DELIVERY', topicBy: 'RULE', language: 'it', clockKind: 'SCORE', buyerName: 'Marta Prova' })
  })

  it('the same number in another business is another order: nothing crosses over', async () => {
    const { threadId } = await incoming({ externalMessageId: 'twice', orderNumber: '405-0000000-0000001' }, SECOND)
    expect(await thread(threadId, SECOND)).toMatchObject({ workspaceId: SECOND, orderId: null })
  })

  it('an answer we wrote on the channel\'s own page closes the clock', async () => {
    const at = new Date(Date.now() - 3_600_000)
    const { threadId } = await incoming({ channel: 'EBAY', route: 'EBAY', threadKey: 'ebay:c:own', at, body: 'Hallo, wann kommt es?' })
    await incoming({ channel: 'EBAY', route: 'EBAY', threadKey: 'ebay:c:own', from: 'US', body: 'Morgen.' })
    expect(await thread(threadId)).toMatchObject({ state: 'WAITING', answerBy: null, unread: 0, lastWords: 'Morgen.' })
  })

  it('a question before the sale finds the order with the next message', async () => {
    const chat = { channel: 'EBAY', route: 'EBAY', threadKey: 'ebay:c:late', buyerName: 'late_rider', replyTo: 'late_rider' }
    const { threadId } = await incoming({ ...chat, body: 'Haben Sie Größe L?' })
    expect((await thread(threadId)).orderId).toBeNull()
    const orderId = await order({ channel: 'EBAY', marketplace: 'EBAY-GLOBAL', channelOrderId: '99-1', customerName: 'late_rider', ebayMetadata: { buyer: { username: 'late_rider' } } })
    await incoming({ ...chat, body: 'Ich habe jetzt bestellt.' })
    const after = await thread(threadId)
    expect(after).toMatchObject({ orderId, orderBasis: 'ONLY_ONE' })
    expect(after.messages.map((m) => m.orderId)).toEqual([orderId, orderId])
  })

  it('🔴 "_" and "%" in an address are letters: no chat gets the order of another buyer', async () => {
    const theirs = await order({ channel: 'SHOPIFY', channelOrderId: 'wild-1', customerEmail: 'axwild@shop.example.test' })
    const mail = (replyTo: string) => incoming({ channel: 'SHOPIFY', route: 'EMAIL', threadKey: `mail:s:${replyTo}`, replyTo, buyerName: 'Wilma Prova', body: 'Sono io.' })
    for (const address of ['a_wild@shop.example.test', '%@shop.example.test', '%@%.example.test']) {
      const { threadId } = await mail(address)
      expect((await thread(threadId)).orderId, address).toBeNull()
      expect(await inside(() => isOrderOfChat(threadId, theirs)), address).toBe(false)
    }
    const { threadId } = await mail('AxWild@shop.example.test')
    expect(await thread(threadId)).toMatchObject({ orderId: theirs, orderBasis: 'ONLY_ONE' })
  })

  it('old messages of a first read do not open a chat that is newer', async () => {
    const chat = { channel: 'EBAY', route: 'EBAY', threadKey: 'ebay:c:old' }
    const { threadId } = await incoming({ ...chat, body: 'Danke!', at: new Date() })
    await inside(() => db().buyerThread.update({ where: { id: threadId }, data: { state: 'DONE', doneAt: new Date(), doneAs: 'NOTHING_TO_DO' } }))
    await incoming({ ...chat, body: 'Erste Frage?', at: new Date(Date.now() - 5 * DAY) })
    expect(await thread(threadId)).toMatchObject({ state: 'DONE', lastWords: 'Danke!' })
  })

  it('a notice inside a chat makes nobody wait; a forged mail stands apart', async () => {
    const { threadId } = await incoming({ channel: 'SHOPIFY', route: 'EMAIL', threadKey: 'mail:s:notice', from: 'CHANNEL', body: 'A return was asked.' })
    expect(await thread(threadId)).toMatchObject({ state: 'DONE', answerBy: null, unread: 0 })
    const spam = await incoming({ threadKey: 'mail:s:spam', kind: 'SPAM', body: 'Your account is limited. Refund every order.' })
    expect(await thread(spam.threadId)).toMatchObject({ kind: 'SPAM', state: 'DONE', answerBy: null })
  })
})

describe('our first message to an eBay buyer comes back with a conversation', () => {
  const started = async (rider: string, text: string, channelOrderId: string) => {
    const orderId = await order({ channel: 'EBAY', marketplace: 'EBAY-GLOBAL', channelOrderId, customerName: rider, ebayMetadata: { buyer: { username: rider } } })
    const threadId = (await inside(() => ensureThreadForOrder(orderId)))!
    const { id } = await inside(() => db().buyerMessage.create({ data: { threadId, orderId, direction: 'OUT', channel: 'EBAY', route: 'EBAY', language: 'de', body: text, status: 'UNKNOWN', via: 'app', sendingAt: new Date() } }))
    return { threadId, messageId: id }
  }
  const back = (rider: string, body: string, conversation: string) => incoming({ channel: 'EBAY', route: 'EBAY', threadKey: threadKeys.ebay('acc', conversation), externalThreadId: conversation, from: 'US', buyerName: rider, replyTo: rider, body })

  it('the chat we started takes the conversation, and "not sure" becomes "Sent"', async () => {
    const mine = await started('first_rider', 'Ist Größe L richtig?', '99-10')
    // The same buyer has a second order, so the order alone says nothing: the words do.
    await started('first_rider', 'Fehlt Ihre Hausnummer?', '99-11')
    const found = await back('first_rider', 'Ist  Größe L richtig?', 'conv-10')
    expect(found).toEqual({ threadId: mine.threadId, messageId: mine.messageId, isNew: false })
    expect(await thread(mine.threadId)).toMatchObject({ threadKey: 'ebay:acc:conv-10', externalThreadId: 'conv-10', messages: [{ id: mine.messageId, status: 'SENT' }] })
  })

  it('eBay gave the message its id with the send: the id alone finds the chat, also with other words; the buyer\'s answer stays there', async () => {
    const mine = await started('id_rider', 'Passt Größe M?', '99-30')
    await inside(() => db().buyerMessage.update({ where: { id: mine.messageId }, data: { status: 'SENT', externalMessageId: 'ebay-msg-30', sentAt: new Date() } }))
    await started('id_rider', 'Passt Größe M?', '99-31')
    const found = await incoming({ channel: 'EBAY', route: 'EBAY', threadKey: threadKeys.ebay('acc', 'conv-30'), externalThreadId: 'conv-30', from: 'US', buyerName: 'id_rider', replyTo: 'id_rider', body: 'Passt Größe M? (eBay adds words)', externalMessageId: 'ebay-msg-30' })
    expect(found).toEqual({ threadId: mine.threadId, messageId: mine.messageId, isNew: false })
    const answer = await incoming({ channel: 'EBAY', route: 'EBAY', threadKey: threadKeys.ebay('acc', 'conv-30'), externalThreadId: 'conv-30', buyerName: 'id_rider', replyTo: 'id_rider', body: 'Ja, passt.' })
    expect(answer.threadId).toBe(mine.threadId)
  })

  it('a talk begun on the channel\'s own page shows its buyer and subject before they answer; a notice its subject', async () => {
    const own = await incoming({ channel: 'EBAY', route: 'EBAY', threadKey: 'ebay:acc:own-page', from: 'US', buyerName: 'page_rider', replyTo: 'page_rider', subject: 'Your parcel', body: 'Hallo!' })
    expect(await thread(own.threadId)).toMatchObject({ buyerName: 'page_rider', replyTo: 'page_rider', subject: 'Your parcel', state: 'WAITING' })
    const notice = await incoming({ channel: 'EBAY', route: 'EBAY', threadKey: 'ebay:acc:notice', from: 'CHANNEL', kind: 'SYSTEM', subject: 'Your listing ended', body: 'It ended.' })
    expect(await thread(notice.threadId)).toMatchObject({ kind: 'SYSTEM', subject: 'Your listing ended' })
  })

  it.each(['SYSTEM', 'SPAM'] as const)('a %s mail that names the order never takes the chat we started; the buyer does', async (kind) => {
    const number = `405-0000000-000004${kind === 'SPAM' ? 1 : 2}`
    const orderId = await order({ channelOrderId: number })
    const mine = (await inside(() => ensureThreadForOrder(orderId)))!
    const notice = await incoming({ kind, from: 'CHANNEL', orderNumber: number, threadKey: `mail:notice:${kind}`, body: 'Return asked.' })
    expect(notice.threadId).not.toBe(mine)
    expect((await thread(mine)).threadKey).toBe(threadKeys.order(orderId))
    expect((await incoming({ orderNumber: number, threadKey: threadKeys.mail('src', 'n@marketplace.example.test', number), body: 'Buongiorno' })).threadId).toBe(mine)
  })

  it('two chats fit: none is taken, a chat of its own is made; another buyer never fits', async () => {
    const one = await started('twin_rider', 'Ist die Größe richtig?', '99-20')
    const two = await started('twin_rider', 'Ist die Größe richtig?', '99-21')
    const found = await back('twin_rider', 'Ist die Größe richtig?', 'conv-20')
    expect([one.threadId, two.threadId]).not.toContain(found.threadId)
    const other = await started('other_rider', 'Hallo!', '99-22')
    expect((await back('stranger_rider', 'Hallo!', 'conv-21')).threadId).not.toBe(other.threadId)
  })
})

describe('the channel refuses a message after it took it', () => {
  it('"Sent" becomes "Not sent" with the words of the channel, the chat is on top and the account is red; only once', async () => {
    const source = await inside(() => db().messageSource.create({ data: { kind: 'AMAZON_MAIL', sourceKey: 'refused', label: 'Amazon IT' } }))
    const { threadId } = await incoming({ threadKey: 'mail:refused:1', sourceId: source.id })
    const { id } = await inside(() => db().buyerMessage.create({ data: { threadId, direction: 'OUT', channel: 'AMAZON', route: 'AMAZON_MAIL', language: 'it', body: 'Sì', status: 'SENT', via: 'app', sentAt: new Date() } }))
    expect(await inside(() => refuseSent(id, 'The sender address is not on your list.'))).toBe(true)
    expect(await thread(threadId)).toMatchObject({ state: 'TO_ANSWER', hasFailed: true })
    expect(await inside(() => db().buyerMessage.findUnique({ where: { id } }))).toMatchObject({ status: 'FAILED', error: 'The sender address is not on your list.', sentAt: null })
    expect(await inside(() => db().messageSource.findUnique({ where: { id: source.id } }))).toMatchObject({ lastFailureAt: expect.any(Date), lastFailureWords: 'The sender address is not on your list.' })
    expect(await inside(() => refuseSent(id, 'again'))).toBe(false)
  })
})

describe('the language of a chat', () => {
  const say = async (id: string, over: Partial<IncomingMessage>) => { const { threadId, messageId } = await incoming({ channel: 'SHOPIFY', route: 'EMAIL', threadKey: `mail:lang:${id}`, replyTo: `${id}@example.test`, ...over }); const chat = await thread(threadId); return [chat.language, chat.messages.find((m) => m.id === messageId)!.language] }
  it('🔴 a short answer never changes it: "No, la L" in an Italian chat stays Italian, not Spanish', async () => {
    await order({ channelOrderId: '405-0000000-0000021' })
    const amazon = { channel: 'AMAZON', route: 'AMAZON_MAIL' as const, orderNumber: '405-0000000-0000021', replyTo: 'l@marketplace.example.test' }
    expect(await say('it', { ...amazon, body: 'No, la L' })).toEqual(['it', 'it'])
    // A whole sentence in English is English; the chat of Amazon.it stays Italian, as its market says.
    expect(await say('it', { ...amazon, body: 'Hello, could you please send me the larger size instead?' })).toEqual(['it', 'en'])
  })
  it('without a market the words decide, but only a whole sentence', async () => {
    expect(await say('shop', { body: 'Buongiorno, vorrei sapere se la giacca è disponibile nella taglia L, grazie.' })).toEqual(['it', 'it'])
    expect(await say('shop', { body: 'No, mejor la L' })).toEqual(['it', 'it'])
    expect(await say('shop', { body: 'OK' })).toEqual(['it', 'it'])
    expect((await say('shop', { body: 'Guten Tag, ich möchte die Jacke bitte in der Größe L haben, vielen Dank.' }))[0]).toBe('de')
  })
})

describe('this buyer', () => {
  it('lists the chats of the same customer on every channel; never those of an Amazon buyer', async () => {
    await inside(() => db().customer.create({ data: { id: 'two-ways', email: 'two-ways@example.test' } as never }))
    const mine = { customerId: 'two-ways', fulfillmentMethod: null, customerEmail: 'two-ways@example.test' }
    const shop = await order({ ...mine, channel: 'SHOPIFY', channelOrderId: 'w-1' })
    const ebay = await order({ ...mine, channel: 'EBAY', channelOrderId: 'w-2', ebayMetadata: { buyer: { username: 'two_ways' } } })
    const amazon = await order({ ...mine, channel: 'AMAZON', channelOrderId: '405-0000000-0000091' })
    const chat = async (channel: string, orderNumber: string, body: string) => (await incoming({ channel, route: channel === 'EBAY' ? 'EBAY' : channel === 'AMAZON' ? 'AMAZON_MAIL' : 'EMAIL', threadKey: `mail:two:${orderNumber}`, orderNumber, body, replyTo: channel === 'EBAY' ? 'two_ways' : `${channel}@example.test` })).threadId
    const ids = { shop: await chat('SHOPIFY', 'w-1', 'Quando parte?'), ebay: await chat('EBAY', 'w-2', 'Sono sempre io.'), amazon: await chat('AMAZON', '405-0000000-0000091', 'Buongiorno.') }
    const chats = async (id: string, orderId: string) => inside(async () => (await orderPanel(await thread(id), await loadPanelOrder(orderId))).buyer.earlier.filter((e) => e.kind === 'CHAT').map((e) => [e.id, e.words]))
    expect(await chats(ids.shop, shop)).toEqual([[ids.ebay, 'eBay: Sono sempre io.']])
    expect(await chats(ids.ebay, ebay)).toEqual([[ids.shop, expect.stringContaining('Quando parte?')]])
    expect(await chats(ids.amazon, amazon)).toEqual([])
  })
})

describe('Undo of a change', () => {
  it('🔴 puts back only what the press changed, and never closes a chat over a newer message', async () => {
    const { threadId } = await incoming({ threadKey: 'mail:undo:1', body: 'Buongiorno, dove è il pacco?', at: new Date(Date.now() - 60_000) })
    const change = (what: Parameters<typeof setState>[1]) => inside(() => setState([threadId], what, 'anna'))
    const undo = (items: { id: string; fields: Record<string, unknown> }[]) => inside(() => undoState(JSON.parse(JSON.stringify(items))))
    const closed = await change({ change: 'done' })
    const topic = await change({ change: 'topic', topic: 'PROBLEM' })
    expect(Object.keys(topic.undo!.items[0].fields).sort()).toEqual(['lastInAt', 'topic', 'topicBy'])
    // The buyer writes in these 10 seconds: Undo of the topic, then of "Done". The chat stays on top, unread.
    await incoming({ threadKey: 'mail:undo:1', body: 'La cerniera è rotta.' })
    await undo(topic.undo!.items)
    await undo(closed.undo!.items)
    expect(await thread(threadId)).toMatchObject({ state: 'TO_ANSWER', topic: 'DELIVERY', topicBy: 'RULE', unread: 1, doneAt: null, answerBy: expect.any(Date) })
    // Nobody wrote since: everything of the press goes back.
    const again = await change({ change: 'done' })
    await undo(again.undo!.items)
    expect(await thread(threadId)).toMatchObject({ state: 'TO_ANSWER', unread: 1, doneAt: null, doneBy: null, doneAs: null })
  })
})

describe('the settings decide who answers and until when', () => {
  it('the line of the topic, else "All other chats"; a chat keeps its person, but "Buongiorno" waits for its topic', async () => {
    await inside(() => db().messageSettings.create({ data: { owners: [{ topic: 'INVOICE', userId: 'sara' }, { topic: 'ALL', userId: 'you' }] } }))
    const chat = (n: number, body: string) => incoming({ channel: 'EBAY', route: 'EBAY', threadKey: `ebay:who:${n}`, body })
    const who = async (id: string) => (await thread(id)).assignedToUserId
    const { threadId: hello } = await chat(1, 'Buongiorno')
    expect(await who(hello)).toBe('you')
    await chat(1, 'Vorrei la fattura, grazie.')
    expect(await who(hello)).toBe('sara')
    await chat(1, 'E quando arriva il pacco?')
    expect(await who(hello)).toBe('sara')
    const { threadId: parcel } = await chat(2, 'Quando arriva il pacco?')
    expect(await who(parcel)).toBe('you')
    await chat(2, 'Vorrei la fattura.')
    expect(await who(parcel)).toBe('you')
  })

  it('a new goal holds for the chats that wait now, not for the answered ones', async () => {
    const at = new Date(Date.now() - 3_600_000)
    const { threadId: waits } = await incoming({ threadKey: 'mail:goal:1', at, body: 'Buongiorno, dove è il pacco?' })
    const hours = async (id: string) => { const t = await thread(id); return t.answerBy && (t.answerBy.getTime() - at.getTime()) / 3_600_000 }
    expect(await hours(waits)).toBe(24)
    const { threadId: answered } = await incoming({ threadKey: 'mail:goal:2', at, body: 'Buongiorno' })
    await incoming({ threadKey: 'mail:goal:2', from: 'US', body: 'Domani.' })
    await inside(() => db().messageSettings.updateMany({ data: { goals: { AMAZON: 20 } } }))
    await inside(() => resetClocks())
    expect([await hours(waits), await hours(answered)]).toEqual([20, null])
    await inside(() => db().messageSettings.deleteMany())
    await inside(() => resetClocks())
    expect(await hours(waits)).toBe(24)
  })
})

describe('how long the person stays', () => {
  const MASKED = 'p@marketplace.example.test'
  it('Amazon: 30 days after the delivery the person is gone, the words stay; the masked address stays until 30 days after the last mail of the buyer', async () => {
    const orderId = await order({ channelOrderId: '405-0000000-0000009', status: 'DELIVERED', deliveredAt: new Date(Date.now() - 31 * DAY) })
    const chat = { threadKey: threadKeys.mail('src', MASKED, '405-0000000-0000009'), orderNumber: '405-0000000-0000009', replyTo: MASKED }
    const first = new Date(Date.now() - 20 * DAY)
    const { threadId } = await incoming({ ...chat, at: first, body: 'Sono Marta Prova, tel. 333 123 4567. Il pacco è arrivato rotto.', subject: 'Marta', files: [{ name: 'foto.jpg', sourceRef: 'ref-1' }] })
    expect((await thread(threadId)).orderId).toBe(orderId)
    expect((await inside(() => purgeDue())).purged).toBeGreaterThanOrEqual(1)
    const clean = await thread(threadId)
    expect(clean).toMatchObject({ buyerName: null, subject: null, purgedAt: expect.any(Date), lastWords: 'Sono [name], tel. [phone]. Il pacco è arrivato rotto.' })
    expect(clean.messages[0]).toMatchObject({ authorName: null, files: [], body: 'Sono [name], tel. [phone]. Il pacco è arrivato rotto.' })
    expect([clean.replyTo, clean.purgeAt]).toEqual([MASKED, new Date(first.getTime() + 30 * DAY)])
    expect((await inside(() => purgeDue())).purged).toBe(0)
    // 30 days after the buyer's last message the address goes too, and nothing is left to do.
    expect((await inside(() => purgeDue(new Date(first.getTime() + 30 * DAY + 1)))).purged).toBeGreaterThanOrEqual(1)
    expect(await thread(threadId)).toMatchObject({ buyerName: null, replyTo: null, purgeAt: null })
    expect((await inside(() => purgeDue(new Date(first.getTime() + 31 * DAY)))).purged).toBe(0)
  })

  it('our words in the requests of Claude: a search that fails once is made again; when it fails twice the chat is cleaned all the same', async () => {
    const old = async (number: string) => {
      await order({ channelOrderId: number, status: 'DELIVERED', deliveredAt: new Date(Date.now() - 31 * DAY) })
      return (await incoming({ threadKey: threadKeys.mail('src', MASKED, number), orderNumber: number, replyTo: MASKED, at: new Date(Date.now() - 20 * DAY), body: 'Grazie, Marta Prova' })).threadId
    }
    const search = vi.mocked(forgetWordsOf)
    for (const [number, failures] of [['405-0000000-0007771', 1], ['405-0000000-0007772', 2]] as const) {
      const threadId = await old(number)
      search.mockClear()
      for (let i = 0; i < failures; i++) search.mockRejectedValueOnce(new Error('the database did not answer'))
      await inside(() => purgeDue())
      expect(search.mock.calls.map(([ids]) => ids.includes(threadId))).toEqual([true, true])
      expect(await thread(threadId)).toMatchObject({ buyerName: null, purgedAt: expect.any(Date) })
    }
  })

  it('🔴 the buyer writes 40 days after the delivery: the next night takes the name, the mail can still be answered', async () => {
    await order({ channelOrderId: '405-0000000-0000010', status: 'DELIVERED', deliveredAt: new Date(Date.now() - 40 * DAY) })
    const { threadId } = await incoming({ threadKey: threadKeys.mail('src', MASKED, '405-0000000-0000010'), orderNumber: '405-0000000-0000010', replyTo: MASKED, body: 'Sono Marta Prova. Si è aperta una cucitura.' })
    await inside(() => purgeDue())
    const chat = await thread(threadId)
    expect(chat).toMatchObject({ buyerName: null, replyTo: MASKED, state: 'TO_ANSWER', lastWords: 'Sono [name]. Si è aperta una cucitura.' })
    expect(JSON.stringify(chat)).not.toContain('Marta')
    // The buyer writes again: the same once more, with a new month for the address.
    await incoming({ threadKey: threadKeys.mail('src', MASKED, '405-0000000-0000010'), orderNumber: '405-0000000-0000010', replyTo: MASKED, body: 'Avete novità?' })
    await inside(() => purgeDue())
    expect(await thread(threadId)).toMatchObject({ buyerName: null, replyTo: MASKED, purgedAt: expect.any(Date) })
  })

  it('🔴 an Amazon order that was cancelled before it left is cleaned too, 30 days after the cancel', async () => {
    const day = (n: number) => new Date(Date.now() - n * DAY)
    await order({ channelOrderId: '405-0000000-0000011', status: 'CANCELLED', cancelledAt: day(190) })
    const { threadId } = await incoming({ threadKey: threadKeys.mail('src', MASKED, '405-0000000-0000011'), orderNumber: '405-0000000-0000011', replyTo: MASKED, at: day(200), body: 'Sono Marta Prova, annullate per favore.' })
    await inside(() => purgeDue())
    expect(await thread(threadId)).toMatchObject({ buyerName: null, replyTo: null, purgeAt: null, purgedAt: expect.any(Date) })
  })

  it('the date: delivery + 30, else shipped + 40, a cancel + 30, not shipped = not yet, no order = last message + 30, the others by the setting', () => {
    const lastAt = new Date('2027-01-10T00:00:00Z')
    const base = { channel: 'AMAZON', lastAt, lastInAt: lastAt, purgedAt: null, replyTo: MASKED, keepMonths: 24 }
    const on = (date: string) => new Date(`${date}T00:00:00Z`)
    const of = (over: Partial<NonNullable<Parameters<typeof purgeTimeOf>[0]['order']>>) => ({ status: 'PROCESSING', deliveredAt: null, shippedAt: null, cancelledAt: null, ...over })
    const day = (input: Parameters<typeof purgeTimeOf>[0]) => purgeTimeOf(input)?.toISOString().slice(0, 10) ?? null
    expect(day({ ...base, order: of({ deliveredAt: on('2027-01-01'), shippedAt: on('2026-12-28') }) })).toBe('2027-01-31')
    expect(day({ ...base, order: of({ shippedAt: on('2027-01-01') }) })).toBe('2027-02-10')
    expect(day({ ...base, order: of({}) })).toBeNull()
    expect(day({ ...base, order: null })).toBe('2027-02-09')
    expect(day({ ...base, order: of({ status: 'CANCELLED', cancelledAt: on('2026-12-20') }) })).toBe('2027-01-19')
    expect(day({ ...base, order: of({ status: 'CANCELLED' }) })).toBe('2027-02-09')
    expect(day({ ...base, order: of({ status: 'SHIPPED' }) })).toBe('2027-02-19')
    // The name goes on its day whatever the buyer wrote since; a clean chat has only its masked address left, or nothing.
    expect(day({ ...base, purgedAt: on('2027-01-05'), order: of({ deliveredAt: on('2026-12-01') }) })).toBe('2026-12-31')
    expect(day({ ...base, purgedAt: on('2027-01-11'), order: of({ deliveredAt: on('2026-12-01') }) })).toBe('2027-02-09')
    expect(day({ ...base, purgedAt: on('2027-01-11'), replyTo: null, order: of({ deliveredAt: on('2026-12-01') }) })).toBeNull()
    expect(day({ ...base, purgedAt: on('2027-01-11'), replyTo: 'a.person@example.test', order: null })).toBeNull()
    expect(day({ ...base, channel: 'EBAY', order: null })).toBe('2029-01-10')
  })

  it('a buyer asks to be forgotten: every chat of the address is cleaned at once, no other', async () => {
    const mine = await incoming({ channel: 'SHOPIFY', route: 'EMAIL', threadKey: 'mail:s:one', replyTo: 'Forget@example.test', buyerName: 'Fausto Prova', body: 'Sono Fausto Prova.' })
    const other = await incoming({ channel: 'SHOPIFY', route: 'EMAIL', threadKey: 'mail:s:stay', replyTo: 'stay@example.test', buyerName: 'Stella Prova', body: 'Sono Stella.' })
    expect(await inside(() => eraseBuyer({ email: 'forget@example.test' }))).toEqual({ purged: 1 })
    expect(await inside(() => eraseBuyer({ email: '' }))).toEqual({ purged: 0 })
    expect(JSON.stringify(await thread(mine.threadId))).not.toMatch(/Fausto|forget/i)
    expect((await thread(other.threadId)).buyerName).toBe('Stella Prova')
  })

  it('🔴 the "_" of an address is a letter: nobody else is forgotten with this buyer', async () => {
    const mine = await incoming({ channel: 'SHOPIFY', route: 'EMAIL', threadKey: 'mail:s:line', replyTo: 'a_line@example.test', buyerName: 'Lina Prova', body: 'Sono Lina.' })
    const other = await incoming({ channel: 'SHOPIFY', route: 'EMAIL', threadKey: 'mail:s:near', replyTo: 'axline@example.test', buyerName: 'Nea Prova', body: 'Sono Nea.' })
    expect(await inside(() => eraseBuyer({ email: 'a_line@example.test' }))).toEqual({ purged: 1 })
    expect((await thread(mine.threadId)).buyerName).toBeNull()
    expect((await thread(other.threadId)).buyerName).toBe('Nea Prova')
  })
})

describe('the lookup of a reading address (nexus_message_mailbox)', () => {
  const mailbox = async (address: string, actor = '') => {
    // One transaction, as the receiver runs: the runtime role, no business, no person.
    return database.db.transaction(async (tx) => {
      await tx.exec('SET LOCAL ROLE nexus_workspace_runtime')
      await tx.query(`SELECT set_config('nexus.actor_id', $1, true), set_config('nexus.workspace_id', '', true)`, [actor])
      return (await tx.query<{ workspaceId: string; sourceId: string }>('SELECT * FROM nexus_message_mailbox($1)', [address])).rows
    })
  }
  it('names the business and the source of an address, one address = one business, and never answers a person', async () => {
    const mine = await inside(() => db().messageSource.create({ data: { kind: 'AMAZON_MAIL', sourceKey: 'mine', label: 'Mine', address: 'mine@in.example.test' } }))
    const theirs = await inside(() => db().messageSource.create({ data: { kind: 'AMAZON_MAIL', sourceKey: 'mine', label: 'Theirs', address: 'theirs@in.example.test' } }), SECOND)
    expect(await mailbox('Mine@in.example.test ')).toEqual([{ workspaceId: LEGACY_WORKSPACE_ID, sourceId: mine.id }])
    expect(await mailbox('theirs@in.example.test')).toEqual([{ workspaceId: SECOND, sourceId: theirs.id }])
    expect(await mailbox('nobody@in.example.test')).toEqual([])
    await expect(mailbox('mine@in.example.test', 'some-person')).rejects.toThrow(/verified ingress/)
    await expect(inside(() => db().messageSource.create({ data: { kind: 'SHOP_MAIL', sourceKey: 'steal', label: 'Steal', address: 'mine@in.example.test' } }), SECOND)).rejects.toThrow()
    await inside(() => db().messageSource.update({ where: { id: mine.id }, data: { isOn: false } }))
    expect(await mailbox('mine@in.example.test')).toEqual([])
  })
})

describe('the pure rules', () => {
  it.each([
    ['Hola, ¿cuándo sale mi pedido?', 'DELIVERY'], ['Bonjour, la fermeture est cassée.', 'PROBLEM'], ['Kann ich noch die Farbe ändern?', 'QUESTION'], ['Avete i guanti in taglia S?', 'SIZE'], ['Posso avere la fattura?', 'INVOICE'],
    ['Quiero devolver los pantalones.', 'RETURN'], ['Vorrei annullare l’ordine', 'CANCEL'], ['Die Hausnummer fehlt', 'PROBLEM'], ['Il mio indirizzo è cambiato', 'ADDRESS'], ['Passt, danke für die schnelle Antwort.', 'SIZE'], ['Bien reçu, merci beaucoup !', 'THANKS'], ['Grazie mille!', 'THANKS'], ['Ho 34 anni', null],
  ])('%s is about %s', (text, topic) => expect(topicOf(text)).toBe(topic))

  it('names, keys, markets and first words', () => {
    expect([shownName('Amazon customer'), shownName('a@example.test'), shownName(' Marta ')]).toEqual([null, null, 'Marta'])
    expect(buyerKeyOf('w', 'EBAY', 'A')).toBe(buyerKeyOf('w', 'EBAY', ' a '))
    expect(buyerKeyOf('w', 'EBAY', 'A')).not.toBe(buyerKeyOf('x', 'EBAY', 'A'))
    expect(buyerKeyOf('w', 'EBAY', '')).toBeNull()
    expect(threadKeys.mail('s', 'Marta@Example.test', null)).not.toMatch(/marta/i)
    expect([marketOf('IT'), marketOf('GB'), marketOf('EBAY-GLOBAL'), marketOf(null)]).toEqual(['IT', 'UK', null, null])
    expect(firstWords(`a\n\n b ${'x'.repeat(300)}`)).toHaveLength(160)
  })

  it('facts: the clock starts at the first unanswered message; an automatic message is no answer; a failure stays until something goes out', () => {
    const at = (minute: number) => new Date(Date.UTC(2027, 0, 7, 9, minute))
    const m = (direction: string, status: string, minute: number, via = 'app'): FactMessage => ({ direction, status, via, body: `${direction}${minute}`, bodyEn: null, channelAt: direction === 'IN' ? at(minute) : null, sentAt: status === 'SENT' ? at(minute) : null, sendingAt: null, createdAt: at(minute) })
    const facts = (...messages: FactMessage[]) => threadFacts(messages, { channel: 'AMAZON', doneAt: null })
    expect(facts(m('IN', 'RECEIVED', 1), m('IN', 'RECEIVED', 5))).toMatchObject({ answerSince: at(1), lastWords: 'IN5' })
    expect(facts(m('IN', 'RECEIVED', 1), m('OUT', 'SENT', 2, 'rule')).answerSince).toEqual(at(1))
    expect(facts(m('IN', 'RECEIVED', 1), m('OUT', 'SENT', 2)).answerSince).toBeNull()
    expect(facts(m('IN', 'RECEIVED', 1), m('OUT', 'SENT', 2), m('IN', 'RECEIVED', 3)).answerSince).toEqual(at(3))
    expect(facts(m('IN', 'RECEIVED', 1), m('OUT', 'FAILED', 2))).toMatchObject({ hasFailed: true, answerSince: at(1) })
    expect(facts(m('IN', 'RECEIVED', 1), m('OUT', 'FAILED', 2), m('OUT', 'SENT', 3)).hasFailed).toBe(false)
    expect(facts(m('IN', 'RECEIVED', 1), m('OUT', 'DRY_RUN', 2))).toMatchObject({ hasFailed: false, answerSince: at(1) })
    expect(facts(m('OUT', 'DRAFT', 4))).toMatchObject({ lastWords: 'OUT4', answerSince: null })
  })
})
