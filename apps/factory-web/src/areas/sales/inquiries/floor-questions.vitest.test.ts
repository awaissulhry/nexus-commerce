import { describe, expect, it } from 'vitest'
import type { FloorQuestion } from '../../../lib/chat-panel/bridge/schemas'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { repliesOf } from './demo/fixtures'
import { askedFor, floorQuestionsIn, opensInPanel, replyRowId, replyRowsOf } from './floor-questions'
import { replyTypeKey } from './model'

/** Session 5 of the Owner round 2026-12-17 (N24): the floor's questions stand in the office's waiting list, before the customers' conversations. */
const t = createTranslator('en', CATALOGUE.en['chat-bridge'] ?? {})
const ask = (over: Partial<FloorQuestion> = {}): FloorQuestion => ({
  messageId: 'q1',
  recordType: 'TeamRoom',
  recordId: 'r1',
  label: 'Team Tilde',
  companyId: 'c1',
  siteId: 's1',
  basketCode: null,
  authorName: 'Tilde Demo',
  authorHidden: false,
  excerpt: 'Which thread for the red panel?',
  at: '2027-01-12T09:10:00.000Z',
  minutes: 25,
  ...over,
})

describe('the waiting list', () => {
  it('questions first, then the conversations; a chat with two questions is two rows', () => {
    const waiting = repliesOf()
    const rows = replyRowsOf(waiting, { rows: [ask(), ask({ messageId: 'q2', recordType: 'WorkOrder', basketCode: 'B-0405', authorName: null, authorHidden: true })], count: 2, complete: true }, t) ?? []
    expect(rows).toHaveLength(waiting.rows.length + 2)
    expect(rows[0]).toMatchObject({ question: true, label: 'Team Tilde', lastMessage: { authorName: 'Tilde Demo', excerpt: 'Which thread for the red panel?' }, party: { name: '' } })
    expect(rows[1]).toMatchObject({ label: 'Basket B-0405', lastMessage: { authorName: 'Floor' } })
    expect(new Set(rows.map(replyRowId)).size).toBe(rows.length)
  })
  it('nothing while the conversations are read; without the questions the list is the conversations', () => {
    expect(replyRowsOf(null, null, t)).toBeNull()
    expect(replyRowsOf(repliesOf(), null, t)).toEqual(repliesOf().rows)
  })
  it('a narrowed list has no floor question: a customer’s tab, one or several customers, any term of the bar', () => {
    const all = { partyId: null, partyIds: [], bar: '' }
    expect(floorQuestionsIn(all, false)).toBe(true)
    expect(floorQuestionsIn(all, true)).toBe(false)
    expect(floorQuestionsIn({ ...all, partyId: 'p1', bar: 'customer:p1' }, false)).toBe(false)
    expect(floorQuestionsIn({ ...all, partyIds: ['p1', 'p2'] }, false)).toBe(false)
    expect(floorQuestionsIn({ ...all, bar: 'state:NEW' }, false)).toBe(false)
  })
  it('the chats without a page open in the chat panel; every kind has its word', () => {
    expect(['ChatGroup', 'FloorRoom', 'TeamRoom'].every(opensInPanel)).toBe(true)
    expect(opensInPanel('SalesOrder') || opensInPanel('WorkOrder')).toBe(false)
    for (const locale of ['en', 'it'] as const) {
      const words = createTranslator(locale, CATALOGUE[locale]['sales-inquiries'] ?? {})
      for (const type of ['ChatGroup', 'FloorRoom', 'TeamRoom', 'WorkOrder']) expect(words(replyTypeKey(type) ?? ''), `${locale} ${type}`).not.toContain('recordType.')
    }
  })
  it('how long it waits, on the clock', () => {
    expect(askedFor(25)).toEqual({ key: 'time.minutes', params: { n: 25 } })
    expect(askedFor(200)).toEqual({ key: 'replies.askedHours', params: { n: 3 } })
    expect(askedFor(60 * 50)).toEqual({ key: 'replies.askedDays', params: { n: 2 } })
  })
})
