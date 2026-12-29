import { describe, expect, it } from 'vitest'
import type { HealthView, SourceView, ThreadCounts, ThreadRow } from '@nexus/shared/messages'
import { bandWords, chatAfter, closeQuestion, countsWith, drawn, emptyWords, footWords, headClock, nextChat, overlayOf, placeOptions, rowClock, rowName, secondLine, tick, worstChannel, type Overlay } from './listModel'

const NOW = new Date('2026-12-24T09:00:00Z')
const HOUR = 3_600_000
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR).toISOString()
const row = (over: Partial<ThreadRow> = {}): ThreadRow => ({
  id: 'a', channel: 'AMAZON', marketplace: 'IT', market: 'IT', kind: 'BUYER', state: 'TO_ANSWER', buyer: 'Test Buyer', words: 'Buongiorno', wordsEn: 'Hello', lastFrom: 'BUYER', language: 'it', lastAt: at(-1), unread: 1,
  hasFailed: false, hasDraft: false, snoozedUntil: null, assignedTo: null, topic: 'QUESTION', tag: { words: 'Question', tone: 'neutral' }, clock: { answerBy: at(23), kind: 'SCORE', tone: 'neutral', words: '23 h left' },
  order: null, image: null, productName: 'Test jacket', doneAs: null, deleted: false, version: 1, ...over,
})
const counts: ThreadCounts = { answer: 2, waiting: 1, drafts: 0, done: 4, all: 7, notices: 0, deleted: 0, red: 0 }

describe('closing chats', () => {
  const size = row({ id: 's', buyer: 'Anna B.', waits: 'Wants size M' }), cancel = row({ id: 'c', buyer: 'Marco P.', waits: 'Wants to cancel' }), plain = row({ id: 'p' })
  it('🔴 no question when nothing is open, and none for another press', () => {
    expect(closeQuestion([plain], 'done')).toBeNull()
    expect(closeQuestion([size, plain], 'read')).toBeNull()
  })
  it('🔴 many: each chat that still waits is named with what it waits for; the others can be closed without them', () => {
    const question = closeQuestion([plain, size, cancel], 'done')!
    expect(question).toMatchObject({ title: '2 of these 3 chats still wait for something', lines: [{ id: 's', name: 'Anna B.', why: 'Wants size M' }, { id: 'c', name: 'Marco P.', why: 'Wants to cancel' }], yes: 'Take them along' })
    expect(question.rest!.map((r) => r.id)).toEqual(['p'])
  })
  it('🔴 one chat, or all of them wait: there is nobody to leave out', () => {
    expect(closeQuestion([size], 'done')).toMatchObject({ title: 'Close the chat with Anna B.?', rest: null, yes: 'Done' })
    expect(closeQuestion([size, cancel], 'nothing')).toMatchObject({ title: 'These 2 chats still wait for something', rest: null, yes: 'Nothing to do' })
  })
})

describe('the corner of a row', () => {
  it('runs the clock in the browser and turns red by itself', () => {
    expect(rowClock(row(), 'answer', NOW, 4)).toEqual({ words: '23 h left', tone: 'neutral', icon: null })
    expect(rowClock(row(), 'answer', new Date(NOW.getTime() + 20 * HOUR), 4)).toEqual({ words: '3 h left', tone: 'danger', icon: 'clock' })
  })
  it('a goal of our own is never red', () => {
    expect(rowClock(row({ clock: { answerBy: at(1), kind: 'GOAL', tone: 'warning', words: '' } }), 'answer', NOW, 4).tone).toBe('warning')
  })
  it('says what a chat without a clock waits for', () => {
    expect(rowClock(row({ snoozedUntil: at(24) }), 'waiting', NOW, 4)).toEqual({ words: 'Back tomorrow 10:00', tone: 'neutral', icon: 'snooze' })
    expect(rowClock(row({ hasDraft: true, state: 'WAITING', clock: null }), 'drafts', NOW, 4).words).toBe('Ready to send')
    expect(rowClock(row({ state: 'WAITING', clock: null, lastFrom: 'US', lastAt: at(-11) }), 'waiting', NOW, 4).words).toBe('Asked 11 h ago')
    expect(rowClock(row({ state: 'DONE', clock: null, lastAt: at(-24) }), 'done', NOW, 4).words).toBe('Yesterday')
  })
  it('the head says "Answer", and a closing window says so itself', () => {
    expect(headClock(row(), NOW, 4)?.words).toBe('Answer: 23 h left')
    expect(headClock(row({ clock: { answerBy: at(2), kind: 'WINDOW', tone: 'warning', words: '' } }), NOW, 4)?.words).toBe('Window closes in 2 h')
  })
  it('the grey line is the English, else the product; the row has a whole name', () => {
    expect(secondLine(row())).toBe('Hello')
    expect(secondLine(row({ wordsEn: null }))).toBe('Test jacket')
    expect(rowName(row(), { words: '23 h left', tone: 'neutral', icon: null })).toBe('New. Test Buyer, Amazon IT. 23 h left. Question. Buongiorno')
  })
})

describe('a press shows at once', () => {
  const rows = [row(), row({ id: 'b' })]
  const put = (id: string, over: Overlay) => new Map([[id, over]])
  it('done leaves "To answer", and the numbers on the tabs move', () => {
    const over = put('a', overlayOf(rows[0], { change: 'done' }, 'answer', NOW))
    expect(drawn(rows, over).map((r) => r.id)).toEqual(['b'])
    expect(countsWith(counts, rows, over, NOW)).toMatchObject({ answer: 1, done: 5, all: 7 })
  })
  it('done in "All" stays and changes its words', () => {
    const over = put('a', overlayOf(rows[0], { change: 'done' }, 'all', NOW))
    expect(drawn(rows, over)[0]).toMatchObject({ id: 'a', state: 'DONE', unread: 0, clock: null })
  })
  it('snooze moves to Waiting; read and "who answers" move nothing', () => {
    expect(overlayOf(rows[0], { change: 'snooze', until: at(3) }, 'answer', NOW).hidden).toBe(true)
    expect(countsWith(counts, rows, put('a', overlayOf(rows[0], { change: 'snooze', until: at(3) }, 'answer', NOW)), NOW)).toMatchObject({ answer: 1, waiting: 2 })
    expect(overlayOf(rows[0], { change: 'read' }, 'answer', NOW)).toEqual({ patch: { unread: 0 }, hidden: false })
    expect(overlayOf(rows[0], { change: 'assign', userId: 'u1' }, 'answer', NOW, () => 'Test Person').patch).toEqual({ assignedTo: { id: 'u1', name: 'Test Person' } })
  })
})

describe('moving and ticking', () => {
  const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id }))
  it('J and K stop at the ends', () => {
    expect([nextChat(rows, null, 1), nextChat(rows, 'a', 1), nextChat(rows, 'd', 1), nextChat(rows, 'a', -1), nextChat([], 'a', 1)]).toEqual(['a', 'b', null, null, null])
  })
  it('after "done" the next one opens, at the end the one before', () => {
    expect([chatAfter(rows, ['b'], 'b'), chatAfter(rows, ['b', 'c'], 'b'), chatAfter(rows, ['d'], 'd'), chatAfter(rows, ['a'], 'b'), chatAfter([{ id: 'a' }], ['a'], 'a')]).toEqual(['c', 'd', 'c', 'b', null])
  })
  it('Shift ticks the rows between', () => {
    expect(tick(rows, ['a'], 'c', 'a', true)).toEqual(['a', 'b', 'c'])
    expect(tick(rows, ['a', 'b', 'c'], 'b', 'a', false)).toEqual(['a', 'c'])
  })
})

describe('words of the list', () => {
  it('an empty list says why', () => {
    expect(emptyWords('answer', false, { ...counts, all: 9 }).title).toBe('All answered')
    expect(emptyWords('answer', true, counts)).toMatchObject({ title: 'Nothing here', clear: true })
    // Nothing was ever read: "all answered" would not be true.
    expect(emptyWords('answer', false, { ...counts, all: 0 }, true)).toMatchObject({ title: 'No channel is read yet', connect: true })
    expect(emptyWords('answer', false, { ...counts, all: 0 }).title).toBe('All answered')
    expect(emptyWords('answer', false, { ...counts, all: 9 }, true).title).toBe('All answered')
    expect(emptyWords('answer', false, null, true).title).toBe('All answered')
  })
  it('the foot counts the week, or the rows', () => {
    expect(footWords('answer', { answered: 41, middleMinutes: 130 }, 6, 6)).toBe('Answered this week: 41 · middle time 2 h 10 min')
    expect(footWords('done', { answered: 41, middleMinutes: 130 }, 50, 312)).toBe('50 of 312')
  })
  it('the channel filter offers only what the server can filter by', () => {
    const source = (kind: SourceView['kind'], markets: string[]) => ({ kind, markets }) as SourceView
    expect(placeOptions([source('AMAZON_MAIL', ['IT']), source('AMAZON_MAIL', ['DE']), source('EBAY_API', ['IT', 'DE'])], []).map((o) => o.value)).toEqual(['AMAZON', 'AMAZON:DE', 'AMAZON:IT', 'EBAY'])
    // WhatsApp is offered once a chat is there: its row stands in Settings also for a shop that has none.
    expect(placeOptions([source('INSTAGRAM_API', []), source('MESSENGER_API', []), source('WHATSAPP_API', [])], []).map((o) => o.label)).toEqual(['Instagram', 'Messenger'])
    expect(placeOptions([source('WHATSAPP_API', [])], [{ channel: 'WHATSAPP' } as never]).map((o) => o.label)).toEqual(['WhatsApp'])
  })
  it('on a phone the channel that needs a look comes first; none when all is well', () => {
    const line = (id: string, tone: HealthView['tone']): HealthView => ({ id, name: id, tone, words: 'last mail 09:05', steps: [] })
    expect(worstChannel([line('A', 'success'), line('B', 'warning'), line('C', 'danger')])?.id).toBe('C')
    expect(worstChannel([line('A', 'success'), line('E', 'locked')])).toBeNull()
    expect(bandWords('Answer refused 18 min ago')).toBe('answer refused 18 min ago')
  })
})
