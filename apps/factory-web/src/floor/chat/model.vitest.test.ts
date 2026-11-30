import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator } from '../../lib/i18n/messages'
import { dayOf } from '../../lib/record-thread/parts/time'
import { postBodyOf, gateClosed, EVERYBODY, type FloorMessage } from './api'
import { BASKET_ID, chatRow, message, NOW, OTHER_BASKET_ID, ROWS, TALK } from './fixtures'
import {
  baselineOf,
  chatKeyFrom,
  chatOrder,
  chatPath,
  countNew,
  feedItemsOf,
  findChats,
  findHits,
  finding,
  hasNew,
  listRowsOf,
  MANY,
  mentionAsks,
  mergeMessages,
  needsCount,
  NO_FIND,
  previewOf,
  refusalKey,
  REFUSAL_CODES,
  rowModelOf,
  saidAfterSend,
  seenAfter,
  totalUnread,
  unreadOf,
  whoOf,
  writersOf,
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
    expect(listRowsOf(ROWS, {}, {}, words('it'))[0]).toMatchObject({ title: 'Reparto · tutti', sub: 'Caposquadra e operai' })
  })

  it('the list search finds a chat by its title, sub or last line', () => {
    const rows = listRowsOf(ROWS, {}, {}, words())
    expect(findChats(rows, 'moto').map((row) => row.key)).toEqual([OTHER_BASKET_ID])
    expect(findChats(rows, 'lunch').map((row) => row.key)).toEqual([EVERYBODY])
    expect(findChats(rows, '  ')).toHaveLength(3)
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
  const row = chatRow('BASKET', { last: { face: 'WORKER', name: 'Omar Demo', kind: 'TEXT', text: 'Hi', mention: null, erased: false, at: '2026-11-30T10:10:00.000Z' }, lastAt: '2026-11-30T10:10:00.000Z' })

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
    const last = { face: 'WORKER' as const, name: 'Tilde Demo', kind: 'PHOTO' as const, text: 'x', mention: null, erased: false, at: NOW }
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
    const fresh = { ...TALK[1]!, files: [{ id: 'f', kind: 'PHOTO' as const, src: 'https://example.com/new.jpg', expiresAt: NOW }] }
    const merged = mergeMessages(TALK, [fresh, message(20, { at: '2026-11-30T10:29:00.000Z' })])
    expect(merged).toHaveLength(TALK.length + 1)
    expect(merged[1]!.files[0]!.src).toBe('https://example.com/new.jpg')
    expect(merged[merged.length - 1]!.id).toBe(message(20).id)
  })
})

describe('find in this chat: words, Photos / Voice, from whom; never a deleted message', () => {
  const who = (one: FloorMessage) => whoOf(one.face, one.name, false, t)
  it('finds newest first and lists the writers once', () => {
    expect(finding(NO_FIND)).toBe(false)
    expect(findHits(TALK, { q: 'thread', kind: 'ALL', from: null }, who).map((one) => one.id)).toEqual([TALK[3]!.id, TALK[1]!.id])
    expect(findHits(TALK, { q: '', kind: 'ALL', from: 'Omar Demo' }, who).map((one) => one.id)).toEqual([TALK[1]!.id])
    const voice = message(30, { kind: 'VOICE' })
    expect(findHits([...TALK, voice, message(31, { erased: true, text: 'thread' })], { q: '', kind: 'VOICE', from: null }, who).map((one) => one.id)).toEqual([voice.id])
    expect(findHits([message(31, { erased: true, text: 'thread' })], { q: 'thread', kind: 'ALL', from: null }, who)).toEqual([])
    expect(writersOf(TALK, who)).toEqual(['Office', 'Omar Demo', 'You', 'Tilde Demo'])
  })
})

describe('the @: on both chats (walk 29); an ask only from a basket\'s chat', () => {
  it('asks from a basket, the chip alone on everybody; the line after a send says who is asked', () => {
    expect(mentionAsks(BASKET_ID)).toBe(true)
    expect(mentionAsks(EVERYBODY)).toBe(false)
    expect(saidAfterSend(null, null)).toBe('composer.sent')
    expect(saidAfterSend('DESIGNER', null)).toBe('composer.sent')
    expect(saidAfterSend('DESIGNER', { existing: false })).toBe('composer.asked.DESIGNER')
    expect(saidAfterSend('TEAM_LEADER', { existing: true })).toBe('composer.askedAlready')
  })

  it('what a post sends: only the fields given; the message\'s own id', () => {
    expect(postBodyOf({ clientEventId: 'demo-event-0001', text: '  Hi  ', mention: 'DESIGNER' })).toEqual({ clientEventId: 'demo-event-0001', text: 'Hi', mention: 'DESIGNER' })
    expect(postBodyOf({ clientEventId: 'demo-event-0002', text: ' ', fileIds: ['f1'] })).toEqual({ clientEventId: 'demo-event-0002', fileIds: ['f1'] })
  })

  it('a refusal in the floor\'s own words for every code it knows; the gate closed reads as OFF', () => {
    for (const code of REFUSAL_CODES) expect(t(refusalKey(code)!), code).not.toBe(`refusal.${code}`)
    expect(refusalKey('SOMETHING_NEW')).toBeNull()
    expect(gateClosed({ ok: false, problem: { kind: 'conflict', message: null } })).toBe(true)
    expect(gateClosed({ ok: false, problem: { kind: 'offline' } })).toBe(false)
    expect(gateClosed({ ok: true, value: {} })).toBe(false)
  })
})
