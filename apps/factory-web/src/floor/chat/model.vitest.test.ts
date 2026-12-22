import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator, messagesFor } from '../../lib/i18n/messages'
import { baseLocaleOf } from '../../lib/i18n/locales'
import { dayOf } from '../../lib/record-thread/parts/time'
import { postBodyOf, gateClosed, EVERYBODY, type FloorMessage } from './api'
import { ALL_ROWS, BASKET_ID, BRIDGE_KEY, chatRow, message, NOW, OTHER_BASKET_ID, ROWS, TALK, TEAM_KEY } from './fixtures'
import {
  baselineOf,
  chatKeyFrom,
  chatKindOf,
  chatOrder,
  chatPath,
  chatTitleOf,
  countNew,
  feedItemsOf,
  finding,
  handIn,
  hasNew,
  listRowsOf,
  MANY,
  mergeMessages,
  needsCount,
  NO_FIND,
  previewOf,
  refusalKey,
  REFUSAL_CODES,
  rowModelOf,
  saidAfterSend,
  sectionsOf,
  seenAfter,
  toAnswer,
  totalUnread,
  unreadOf,
  whoOf,
  type ChatWords,
} from './model'

/**
 * owr-s5-3 step 1 (written, not run — Owner rule) — the floor chat's pure rules: the list's order (everybody first, then the newest
 * talk), a row in words, the DEVICE's unread (seen marks stay on the phone; the first list counts as seen; the reader's own never new),
 * the feed (day lines, "n unread messages", runs), the faces' ONE allow-list, find in a chat, the @ (an ask only from a basket's chat).
 */

const words = (locale: 'en' | 'it' = 'en'): ChatWords => ({ t: createTranslator(locale, catalogueFor(locale, 'floor-chat', 'office')), locale, today: dayOf(NOW) })
const t = words().t

describe('the list: Floor · everybody first, then the newest talk; no message last', () => {
  it('orders as the prototype floorThreads, keeping equal ones in their order', () => {
    expect(chatOrder(ROWS).map((row) => row.key)).toEqual([EVERYBODY, BASKET_ID, OTHER_BASKET_ID])
    const quiet = [chatRow('BASKET', { key: 'a' }), chatRow('BASKET', { key: 'b' }), chatRow('EVERYBODY')]
    expect(chatOrder(quiet).map((row) => row.key)).toEqual([EVERYBODY, 'a', 'b'])
  })

  it('a row in words: the title, the sub (shown while no message), the time, the preview, the picture of the basket', () => {
    const rows = listRowsOf(ROWS, {}, {}, words())
    expect(rows[0]).toMatchObject({ key: EVERYBODY, title: 'Floor · everybody', sub: 'Team leader and workers', basket: null, picture: null })
    expect(rows[0]!.preview).toEqual({ who: 'Office', icon: null, text: 'Lunch is at half past twelve today.' })
    expect(rows[1]).toMatchObject({ title: 'B-0405', sub: 'SEED · Race suit, front', basket: { id: BASKET_ID, code: 'B-0405', src: null } })
    expect(rows[1]!.preview).toEqual({ who: 'Omar', icon: 'mic', text: 'Voice message' })
    expect(rows[2]).toMatchObject({ preview: null, time: null, basket: { src: 'https://example.com/floor-chat/b-0412.png' } })
    expect(rows[0]!.time).toMatch(/^\d{2}:\d{2}$/)
    expect(listRowsOf(ROWS, {}, {}, words('it'))[0]).toMatchObject({ title: 'Reparto · tutti', sub: 'Capo squadra e operai' })
  })

  it('keys and the page: everybody or an id; anything else opens no chat', () => {
    expect(chatKeyFrom('everybody')).toBe('everybody')
    expect(chatKeyFrom(BASKET_ID)).toBe(BASKET_ID)
    expect(chatKeyFrom('../me')).toBeNull()
    expect(chatKeyFrom(null)).toBeNull()
    expect(chatPath(BASKET_ID)).toBe(`/floor/chat?key=${BASKET_ID}`)
    expect(chatPath(null)).toBe('/floor/chat')
  })
})

describe('unread lives on the device: what the phone saw, never a read record', () => {
  const seen = { at: '2026-11-30T10:00:00.000Z', id: null }
  const row = chatRow('BASKET', { last: { face: 'WORKER', name: 'Omar Demo', kind: 'TEXT', text: 'Hi', mention: null, erased: false, floorKind: null, at: '2026-11-30T10:10:00.000Z' }, lastAt: '2026-11-30T10:10:00.000Z' })

  it('new talk after the seen mark is counted once per last message; until then no number is made up', () => {
    expect(hasNew(row, seen)).toBe(true)
    expect(needsCount(row, seen, undefined)).toBe(true)
    expect(unreadOf(row, seen, undefined)).toBe(0)
    expect(unreadOf(row, seen, { lastAt: row.lastAt!, count: 3 })).toBe(3)
    expect(needsCount(row, seen, { lastAt: row.lastAt!, count: 3 })).toBe(false)
    expect(unreadOf(row, seen, { lastAt: '2026-11-30T09:00:00.000Z', count: 3 })).toBe(0)
    expect(unreadOf(row, { at: row.lastAt!, id: 'm' }, { lastAt: row.lastAt!, count: 3 })).toBe(0)
  })

  it('the reader\'s own last message is never new; a chat with no message has nothing to count', () => {
    expect(hasNew({ ...row, last: { ...row.last!, face: 'YOU' } }, seen)).toBe(false)
    expect(hasNew(chatRow('BASKET'), undefined)).toBe(false)
  })

  it('counting: others\' messages after the mark, never the phone\'s own sent ids; more than a page = 99+', () => {
    const read: FloorMessage[] = [message(1, { at: '2026-11-30T09:59:00.000Z' }), message(2, { at: '2026-11-30T10:01:00.000Z' }), message(3, { at: '2026-11-30T10:02:00.000Z', face: 'YOU' }), message(4, { at: '2026-11-30T10:03:00.000Z', face: 'FLOOR' })]
    expect(countNew(read, false, seen, new Set())).toBe(2)
    expect(countNew(read, false, seen, new Set([read[3]!.id]))).toBe(1)
    expect(countNew(read, true, seen, new Set())).toBe(MANY)
    expect(countNew(read, false, undefined, new Set())).toBe(3)
  })

  it('the first list counts as seen; a chat on the screen moves the mark forward, never back', () => {
    expect(baselineOf(ROWS)).toEqual({ [BASKET_ID]: { at: ROWS[0]!.lastAt, id: null }, everybody: { at: ROWS[1]!.lastAt, id: null } })
    expect(seenAfter(undefined, { id: 'm1', at: '2026-11-30T10:00:00.000Z' })).toEqual({ id: 'm1', at: '2026-11-30T10:00:00.000Z' })
    expect(seenAfter({ at: '2026-11-30T11:00:00.000Z', id: 'later' }, { id: 'm1', at: '2026-11-30T10:00:00.000Z' })).toEqual({ at: '2026-11-30T11:00:00.000Z', id: 'later' })
    expect(seenAfter(seen, null)).toBe(seen)
  })

  it('the tab\'s number is the rows\' sum (prototype floorChatUnread)', () => {
    const marks = { everybody: { at: '2026-11-30T09:00:00.000Z', id: null }, [BASKET_ID]: { at: '2026-11-30T09:00:00.000Z', id: null } }
    const counted = { everybody: { lastAt: ROWS[1]!.lastAt!, count: 2 }, [BASKET_ID]: { lastAt: ROWS[0]!.lastAt!, count: 1 } }
    expect(totalUnread(ROWS, marks, counted)).toBe(3)
    expect(totalUnread(ROWS, baselineOf(ROWS), counted)).toBe(0)
  })
})

describe('faces: ONE allow-list (You · Office · a worker\'s name · The floor), never an id', () => {
  it('words for each face', () => {
    expect(whoOf('YOU', null, false, t)).toBe('You')
    expect(whoOf('FLOOR', null, true, t)).toBe('You')
    expect(whoOf('OFFICE', null, false, t)).toBe('Office')
    expect(whoOf('WORKER', 'Omar Demo', false, t)).toBe('Omar Demo')
    expect(whoOf('WORKER', null, false, t)).toBe('The floor')
    expect(whoOf('FLOOR', null, false, t)).toBe('The floor')
  })

  it('a preview: the first name of a worker, Photo / Voice message, a deleted line', () => {
    const last = { face: 'WORKER' as const, name: 'Tilde Demo', kind: 'PHOTO' as const, text: 'x', mention: null, erased: false, floorKind: null, at: NOW }
    expect(previewOf(last, t)).toEqual({ who: 'Tilde', icon: 'camera', text: 'Photo' })
    expect(previewOf({ ...last, erased: true }, t)).toEqual({ who: 'Tilde', icon: null, text: 'This message was deleted' })
  })

  it('a bubble: the nameless floor has the "?" tile in slate; an erased message has no words and no quote', () => {
    const nameless = rowModelOf(message(1, { face: 'FLOOR', text: 'Hi' }), false, words())
    expect(nameless).toMatchObject({ who: 'The floor', face: null, tone: 'slate', words: { text: 'Hi', quoted: null } })
    const erased = rowModelOf(message(2, { erased: true, text: '', quote: TALK[3]!.quote }), false, words())
    expect(erased.words).toBe('erased')
    expect(erased.replyTo).toBeNull()
    const reply = rowModelOf(TALK[3]!, false, words(), { quotedAt: TALK[1]!.at })
    expect(reply.replyTo).toMatchObject({ id: TALK[3]!.quote!.id, author: 'Omar Demo', excerpt: 'The red thread is almost out.', at: TALK[1]!.at })
    expect(JSON.stringify([nameless, erased, reply])).not.toMatch(/userId|workerId|personId|customerName|price|amount/i)
  })
})

describe('session 5 (N23 N24): the new chats, who writes in them, the parts of the list', () => {
  it('the keys: a chat with the brand and a team\'s room open; a broken one opens nothing', () => {
    expect(chatKeyFrom(BRIDGE_KEY)).toBe(BRIDGE_KEY)
    expect(chatKeyFrom(TEAM_KEY)).toBe(TEAM_KEY)
    expect(chatKeyFrom('bridge:../me')).toBeNull()
    expect([EVERYBODY, BRIDGE_KEY, TEAM_KEY, BASKET_ID].map(chatKindOf)).toEqual(['EVERYBODY', 'BRIDGE', 'TEAM', 'BASKET'])
    expect([EVERYBODY, BRIDGE_KEY, TEAM_KEY, BASKET_ID].map(handIn)).toEqual([true, false, false, true])
  })

  it('the parts in the design\'s order; the factory\'s alone: no heading', () => {
    const { heads, parts } = sectionsOf(listRowsOf(ALL_ROWS, {}, {}, words()))
    expect(heads).toBe(true)
    expect(parts.map((part) => [part.section, part.rows.length])).toEqual([
      ['BRAND', 2],
      ['TEAM', 1],
      ['FACTORY', 3],
    ])
    expect(parts[2]!.rows[0]!.key).toBe(EVERYBODY)
    expect(sectionsOf(listRowsOf(ROWS, {}, {}, words())).heads).toBe(false)
  })

  it('names: the customer\'s CODE and what the chat is about (never "— floor", never the customer\'s name); the team\'s own', () => {
    const rows = listRowsOf(ALL_ROWS, {}, {}, words())
    expect(rows.find((row) => row.key === BRIDGE_KEY)).toMatchObject({ title: 'SEED-C1 · Knee sliders 2027', sub: 'Customer · Office · you', basket: null, closed: false })
    expect(rows.find((row) => row.key === TEAM_KEY)).toMatchObject({ title: 'Team Tilde', sub: 'Your team and the office' })
    expect(rows.filter((row) => row.closed).map((row) => row.title)).toEqual(['SEED-C1 · all orders'])
  })

  it('the office\'s name holds the customer\'s name (the server gives no title): the CODE and the order\'s number, or the CODE and "All orders", in the floor\'s language', () => {
    const title = (sub: string | null, locale: 'en' | 'it' | 'ur') => chatTitleOf({ kind: 'BRIDGE', title: null, sub }, createTranslator(baseLocaleOf(locale), messagesFor(locale, ['floor-chat'])['floor-chat']!))
    expect(title('SEED-C1 · SEED-SO-0100', 'en')).toBe('SEED-C1 · SEED-SO-0100')
    expect(title('SEED-C1', 'en')).toBe('SEED-C1 · All orders')
    expect(title('SEED-C1', 'it')).toBe('SEED-C1 · Tutti gli ordini')
    expect(title('SEED-C1', 'ur')).toBe('SEED-C1 · تمام آرڈر')
    expect(title(null, 'en')).toBe('Chat')
  })

  it('who: "Office · Sam", "Bianca · Customer"; two office people never share one run', () => {
    expect(whoOf('OFFICE', 'Sam', false, t)).toBe('Office · Sam')
    expect(whoOf('CUSTOMER', 'Bianca Demo', false, t)).toBe('Bianca · Customer')
    expect(whoOf('CUSTOMER', null, false, t)).toBe('Customer')
    const items = feedItemsOf([message(1, { name: 'Sam', text: 'a' }), message(2, { name: 'Mario', text: 'b' }), message(3, { name: 'Mario', text: 'c' })], [], new Set(), null, words())
    expect(items.flatMap((item) => (item.kind === 'message' ? [item.place.first] : []))).toEqual([true, true, false])
  })

  it('a last line is never empty: a paper says "File", the customer\'s waiting one that it waits for the office', () => {
    const last = { face: 'CUSTOMER' as const, name: 'Bianca Demo', kind: 'TEXT' as const, text: '', mention: null, erased: false, floorKind: null, at: NOW }
    expect(previewOf({ ...last, fileWaits: true }, t)).toEqual({ who: 'Customer', icon: 'paperclip', text: 'A file waits for the office' })
    expect(previewOf({ ...last, kind: 'FILE' }, t)).toEqual({ who: 'Customer', icon: 'paperclip', text: 'File' })
    const reply = rowModelOf(message(1, { text: 'Yes', quote: { id: 'q', face: 'CUSTOMER', name: 'Bianca Demo', kind: 'TEXT', text: '', erased: false } }), false, words())
    expect(reply.replyTo).toMatchObject({ author: 'Bianca · Customer', excerpt: 'File' })
  })

  it('a post says what it is and what it answers; a paper in a chat with the brand: the line says it waits', () => {
    expect(postBodyOf({ clientEventId: 'demo-event-0003', text: 'Hi', floorKind: 'UPDATE', replyToMessageId: 'm-1' })).toEqual({ clientEventId: 'demo-event-0003', text: 'Hi', floorKind: 'UPDATE', replyToMessageId: 'm-1' })
    expect(t(saidAfterSend(true))).toBe('This paper waits for the office. The customer gets it after the office checks it.')
  })
})

describe('the feed: day lines, "n unread messages", runs; waiting texts last', () => {
  it('draws the prototype chatFeed', () => {
    const items = feedItemsOf(TALK, [], new Set(), { at: TALK[2]!.at, id: null }, words())
    expect(items.filter((item) => item.kind === 'day').map((item) => (item.kind === 'day' ? item.text : ''))).toEqual(['Yesterday', 'Today'])
    const unread = items.findIndex((item) => item.kind === 'unread')
    expect(items[unread]).toMatchObject({ count: 2 })
    expect(items[unread + 1]).toMatchObject({ kind: 'message', key: TALK[3]!.id })
    const mine = items.find((item) => item.kind === 'message' && item.key === TALK[2]!.id)
    expect(mine).toMatchObject({ mine: true, place: { side: 'mine' } })
  })

  it('a message this phone sent is "mine" at a site that names nobody; a waiting text comes last, as mine, waiting', () => {
    const sent = message(9, { face: 'FLOOR', text: 'Mine' })
    const items = feedItemsOf([sent], [{ clientEventId: 'demo-waiting-0001', key: BASKET_ID, text: 'Later', mention: null, at: NOW }], new Set([sent.id]), null, words())
    const messages = items.filter((item) => item.kind === 'message')
    expect(messages.map((item) => (item.kind === 'message' ? [item.mine, item.waiting] : null))).toEqual([
      [true, false],
      [true, true],
    ])
    expect(items.some((item) => item.kind === 'unread')).toBe(false)
  })

  it('reads again merge by id (fresh short links) in time order', () => {
    const fresh = { ...TALK[1]!, files: [{ id: 'f', kind: 'PHOTO' as const, src: 'https://example.com/new.jpg', expiresAt: NOW, seconds: null, type: null }] }
    const merged = mergeMessages(TALK, [fresh, message(20, { at: '2026-11-30T10:29:00.000Z' })])
    expect(merged).toHaveLength(TALK.length + 1)
    expect(merged[1]!.files[0]!.src).toBe('https://example.com/new.jpg')
    expect(merged[merged.length - 1]!.id).toBe(message(20).id)
  })
})

describe('the search bars\' query (what it finds: search.vitest.test.ts, the server since owr-s5-7)', () => {
  it('searching = words, a kind or a person', () => {
    expect(finding(NO_FIND)).toBe(false)
    expect(finding({ ...NO_FIND, q: ' thread ' })).toBe(true)
    expect(finding({ ...NO_FIND, kind: 'VOICE' })).toBe(true)
    expect(finding({ ...NO_FIND, from: 'Office' })).toBe(true)
  })
})

describe('after a send, and what is still to answer', () => {
  it('the line after a send; nobody is chosen before a message any more', () => {
    expect(saidAfterSend()).toBe('composer.sent')
  })

  it('OK · Later · Problem: only while the newest message is somebody else’s and I said nothing under it', () => {
    const mine = new Set(['m-mine'])
    const theirs = message(90, { face: 'WORKER', name: 'Omar Demo', text: 'Finish it first' })
    expect(toAnswer([...TALK, theirs], mine)?.id).toBe(theirs.id)
    expect(toAnswer([], mine)).toBeNull()
    expect(toAnswer([theirs, { ...theirs, id: 'm-mine' }], mine)).toBeNull()
    expect(toAnswer([theirs, { ...theirs, id: 'm-2', face: 'YOU' }], mine)).toBeNull()
    expect(toAnswer([{ ...theirs, erased: true }], mine)).toBeNull()
    expect(toAnswer([{ ...theirs, oks: { ok: 1, later: 0, mine: 'OK' } }], mine)).toBeNull()
    expect(toAnswer([{ ...theirs, oks: { ok: 1, later: 0, mine: null } }], mine)?.id).toBe(theirs.id)
  })

  it('what a post sends: only the fields given; the message\'s own id', () => {
    expect(postBodyOf({ clientEventId: 'demo-event-0001', text: '  Hi  ', mention: 'DESIGNER' })).toEqual({ clientEventId: 'demo-event-0001', text: 'Hi', mention: 'DESIGNER' })
    expect(postBodyOf({ clientEventId: 'demo-event-0002', text: ' ', fileIds: ['f1'] })).toEqual({ clientEventId: 'demo-event-0002', fileIds: ['f1'] })
  })

  it('a refusal in the floor\'s own words for every code it knows; the gate closed reads as OFF', () => {
    for (const code of REFUSAL_CODES) expect(t(refusalKey(code)!), code).not.toBe(`refusal.${code}`)
    expect(refusalKey('SOMETHING_NEW')).toBeNull()
    // Session 5: a closed chat with the brand never speaks of a basket
    expect(refusalKey('CHAT_CLOSED', BASKET_ID)).toBe('refusal.CHAT_CLOSED')
    expect(t(refusalKey('CHAT_CLOSED', BRIDGE_KEY)!)).toBe('The office closed this chat.')
    expect(gateClosed({ ok: false, problem: { kind: 'conflict', message: null } })).toBe(true)
    expect(gateClosed({ ok: false, problem: { kind: 'offline' } })).toBe(false)
    expect(gateClosed({ ok: true, value: {} })).toBe(false)
  })
})
