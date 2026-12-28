import { describe, expect, it } from 'vitest'
import { REFUSAL_WORDS } from '@nexus/shared/messages'
import { failure } from './api'
import { KEY_HINTS, keyAction } from './keys'
import { readLive, reopenAfter } from './liveEvents'
import { MESSAGES_AREA, messagesCommands } from './messagesRoutes'
import { cancelCost, hideUntil, lateAtAmazon, lineFacts, money, noParcel, waitLine } from './orderPanelModel'
import { chatOfOrderHref, listQuery, readAddress, writeAddress } from './params'
import { dayLine, minutesWords, momentWords, rowTime, shopMoment, snoozeChoices } from './timeWords'

const NOW = new Date('2026-12-24T09:00:00Z') // Thursday, 10:00 in Italy

describe('the address', () => {
  const read = (query: string) => readAddress(new URLSearchParams(query))
  it('reads and writes the same, and is empty on a first visit', () => {
    for (const query of ['', 'view=waiting', 'channel=AMAZON&market=IT&q=jacket&sort=newest&chat=c1', 'chat=c1&step=order']) expect(writeAddress(read(query))).toBe(query)
    expect(read('view=nonsense&step=order')).toMatchObject({ view: 'answer', step: 'list', chat: null })
    expect(read('chat=c1').step).toBe('chat')
  })
  it('asks the server for the place and its own order', () => {
    expect(listQuery(read(''))).toMatchObject({ view: 'answer', sort: 'urgent', channel: null })
    expect(listQuery(read('view=done&channel=amazon&market=it'))).toMatchObject({ sort: 'newest', channel: 'AMAZON', market: 'IT' })
    expect(chatOfOrderHref('o 1')).toBe('/messages?order=o%201')
  })
})

describe('times in words', () => {
  it('by the clock of the shop', () => {
    expect([dayLine('2026-12-23T23:30:00Z', NOW), dayLine('2026-12-22T10:00:00Z', NOW), dayLine('2025-12-22T10:00:00Z', NOW)]).toEqual(['Today', 'Tuesday 22 December', 'Monday 22 December 2025'])
    expect([rowTime('2026-12-24T07:40:00Z', NOW), rowTime('2026-12-21T07:40:00Z', NOW), rowTime('2026-11-03T07:40:00Z', NOW)]).toEqual(['08:40', 'Mon', '3 Nov'])
    expect([momentWords('2026-12-24T16:00:00Z', NOW), momentWords('2026-12-25T09:00:00Z', NOW), momentWords('2026-12-28T08:00:00Z', NOW)]).toEqual(['today 17:00', 'tomorrow 10:00', 'Mon 28 Dec 09:00'])
    expect([minutesWords(130), minutesWords(180), minutesWords(12), minutesWords(4400)]).toEqual(['2 h 10 min', '3 h', '12 min', '3 days'])
  })
  it('an hour of the shop in summer and in winter', () => {
    expect(shopMoment(NOW, 1, 9).toISOString()).toBe('2026-12-25T08:00:00.000Z')
    expect(shopMoment(new Date('2026-07-01T09:00:00Z'), 0, 18).toISOString()).toBe('2026-07-01T16:00:00.000Z')
    // The night the clocks change: Sunday 09:00 is counted with Sunday's own clock.
    expect(shopMoment(new Date('2026-03-28T12:00:00Z'), 1, 9).toISOString()).toBe('2026-03-29T07:00:00.000Z')
  })
  it('snooze offers only what lies ahead', () => {
    expect(snoozeChoices(NOW).map((c) => c.label)).toEqual(['In 3 hours (13:00)', 'This evening 18:00', 'Tomorrow 09:00', 'Monday 09:00'])
    expect(snoozeChoices(new Date('2026-12-27T17:00:00Z')).map((c) => c.id)).toEqual(['three', 'tomorrow'])
  })
})

describe('the order beside the chat', () => {
  const order = (over: object) => ({ shipBy: { at: '2026-12-25T11:00:00Z', tone: 'warning' }, wait: null, notes: [], ...over }) as never
  it('says why the parcel waits, and never more than is true', () => {
    expect(waitLine(order({ wait: { reason: 'On hold: Wait for stock', until: null, stopsParcel: true } }), NOW), 'a late order without a parcel').toBe('On hold: Wait for stock. It has no end: release it when it can go.')
    expect(waitLine(order({ wait: { reason: 'On hold for the size.', until: '2026-12-25T09:00:00Z', stopsParcel: true } }), NOW)).toBe('On hold for the size. Ends by itself tomorrow 10:00.')
    expect(waitLine(order({ wait: { reason: 'We asked the buyer if the size is right', until: '2026-12-25T09:00:00Z', stopsParcel: true } }), NOW)).toMatch(/^We asked the buyer if the size is right\. Ends by itself /)
    expect(waitLine(order({ wait: { reason: null, until: '2026-12-25T09:00:00Z', stopsParcel: false } }), NOW)).toBe('Hidden from the Ship queue until tomorrow 10:00. A label can still be bought.')
    expect(waitLine(order({ notes: [{ words: 'On hold: Held from the Ship queue', tone: 'warning' }] }), NOW)).toBe('On hold: Held from the Ship queue')
    expect(waitLine(order({}), NOW)).toBeNull()
  })
  it('🔴 the hold of a late Amazon order says what it costs there, and no other hold does', () => {
    const late = { shipBy: { at: '2026-12-23T11:00:00Z', tone: 'danger' } }
    expect(lateAtAmazon(order({ channel: 'AMAZON', ...late }), NOW)).toContain('late shipment rate at Amazon')
    expect([lateAtAmazon(order({ channel: 'AMAZON' }), NOW), lateAtAmazon(order({ channel: 'EBAY', ...late }), NOW), lateAtAmazon(order({ channel: 'AMAZON', shipBy: null }), NOW)]).toEqual(['', '', ''])
  })
  it('hides an order without a parcel until 2 hours before its time, or not at all', () => {
    expect(hideUntil(order({}), NOW)).toBe('2026-12-25T09:00:00.000Z')
    expect([hideUntil(order({ shipBy: null }), NOW), hideUntil(order({ shipBy: { at: '2026-12-24T10:30:00Z' } }), NOW)]).toEqual([null, null])
    expect([noParcel([{ reason: 'NO_SHIPMENT' }]), noParcel([{ reason: 'REFUSED' }]), noParcel(undefined)]).toEqual([true, false, false])
  })
  it('money, pieces and the price of a cancel', () => {
    expect([money({ amount: '169.90', currency: 'EUR' }), money({ amount: 'x', currency: 'EUR' })]).toEqual(['€169.90', 'Not known'])
    expect([lineFacts([{ quantity: 1 }] as never).count, lineFacts([{ quantity: 2 }] as never).count, lineFacts([{ quantity: 1 }, {}, {}] as never).count]).toEqual(['1 piece', '2 pieces', '+2 more'])
    expect([cancelCost('AMAZON').tone, cancelCost('SHOPIFY').tone]).toEqual(['warning', 'info'])
  })
})

describe('keys, live hints and refusals', () => {
  const key = (k: string, over = {}) => keyAction({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...over })
  it('one key, one thing; never with Ctrl', () => {
    expect(['j', 'K', 'Enter', 'r', 'e', 'z', '/', 'c', 'q'].map((k) => key(k))).toEqual(['next', 'previous', 'write', 'write', 'done', 'undo', 'search', 'copy', null])
    expect(key('c', { ctrlKey: true })).toBeNull()
    expect(new Set(KEY_HINTS.map((hint) => hint.keyLabel)).size).toBe(KEY_HINTS.length)
  })
  it('takes only hints it knows, with a chat in them', () => {
    expect(readLive('message.received', '{"threadId":"c1","channel":"EBAY","ts":5}')).toMatchObject({ type: 'message.received', threadId: 'c1', ts: 5 })
    expect([readLive('ping', '{"ts":5}'), readLive('message.received', '{"ts":5}'), readLive('message.writing', 'no')]).toEqual([null, null, null])
    expect([0, 1, 2, 9].map(reopenAfter)).toEqual([2_000, 4_000, 8_000, 60_000])
  })
  it('a refusal is the server’s sentence with its code; else plain words', () => {
    expect(failure(409, { error: REFUSAL_WORDS.NEW_MESSAGE, code: 'NEW_MESSAGE' })).toMatchObject({ error: REFUSAL_WORDS.NEW_MESSAGE, code: 'NEW_MESSAGE', status: 409 })
    expect(failure(500, null).error).toBe('Nexus could not do this. Try again.')
    expect(failure(403, { error: 'forbidden' }).error).toMatch(/^You do not have the right/)
  })
  it('the four pages stand in the band and in the search of commands', () => {
    expect(MESSAGES_AREA.routes.map((route) => route.label)).toEqual(['Chats', 'Automatic', 'Templates', 'Settings'])
    expect(messagesCommands().map((command) => command.href)).toContain('/messages?view=drafts')
  })
})
