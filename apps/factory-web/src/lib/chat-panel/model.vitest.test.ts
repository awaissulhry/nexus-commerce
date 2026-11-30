import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator } from '../i18n/messages'
import { dayOf } from '../record-thread/parts/time'
import { OFFICE_ROWS, PORTAL_ROWS } from './fixtures'
import { chatCountOf, chatKeyOf, generalFirst, keyOf, listRowsOf, mergeRows, previewOf, rowsForTab, rowTimeOf, subOf, titleOf, unreadMessagesOf, type ChatWords, type LastLine } from './model'

/**
 * owr-s1-4 step 4.1 — the chat list without a screen (prototype chat.js chatThreads / chatList / previewOf / threadInfo): the Show tabs
 * (Groups = General + groups), the portal's General first, the preview per kind (TEXT · PHOTO · FILE · VOICE · SYSTEM · DELETED), "The
 * factory" from the server's face (C1), the time words, the top bar's count (null = no number, never a made-up 0).
 */
const wordsOf = (locale: 'en' | 'it'): ChatWords => ({
  t: createTranslator(locale, CATALOGUE[locale]['chat-panel'] ?? {}),
  life: createTranslator(locale, CATALOGUE[locale]['order-life'] ?? {}),
  locale,
  today: dayOf(new Date()),
})
const EN = wordsOf('en')
const IT = wordsOf('it')
const last = (over: Partial<LastLine>): LastLine => ({ messageId: 'm', at: new Date().toISOString(), author: { name: 'Bianca Brand', you: false, hidden: false }, kind: 'TEXT', excerpt: 'Hello', fileName: null, ...over })

describe('the Show tabs', () => {
  it('All · Unread · Orders · Groups (Groups = General + groups, contract § 2)', () => {
    expect(rowsForTab(OFFICE_ROWS, 'ALL')).toHaveLength(OFFICE_ROWS.length)
    expect(rowsForTab(OFFICE_ROWS, 'UNREAD').every((row) => row.unread > 0)).toBe(true)
    expect(rowsForTab(OFFICE_ROWS, 'ORDERS').every((row) => row.kind === 'ORDER')).toBe(true)
    expect(rowsForTab(OFFICE_ROWS, 'GROUPS').map((row) => row.kind).sort()).toEqual(['GENERAL', 'GROUP'])
  })
})

describe('the portal lists General first, always; the office keeps the server\'s order', () => {
  it('General first on the portal, even when it has no message', () => {
    expect(generalFirst(PORTAL_ROWS, 'portal')[0]!.kind).toBe('GENERAL')
    const empty = PORTAL_ROWS.map((row) => (row.kind === 'GENERAL' ? { ...row, last: null, unread: 0 } : row))
    expect(listRowsOf(empty, 'ALL', 'portal', EN)[0]!.title).toBe('Seed Factory A · General')
  })
  it('the office: as the server sorted (newest first)', () => {
    expect(generalFirst(OFFICE_ROWS, 'office').map((row) => keyOf(row.key))).toEqual(OFFICE_ROWS.map((row) => keyOf(row.key)))
  })
  it('a next page never lists a row twice', () => {
    expect(mergeRows(OFFICE_ROWS.slice(0, 2), OFFICE_ROWS.slice(1))).toHaveLength(OFFICE_ROWS.length)
  })
})

describe('a row in words (en + it)', () => {
  it('titles: office SO number · subject; portal "Your order 14 · …"; "Your order" before Confirm (D7); General; a group', () => {
    expect(titleOf(OFFICE_ROWS[1]!, 'office', EN.t)).toBe('SEED-SO-0107 · Race suits 2027')
    expect(titleOf(OFFICE_ROWS[4]!, 'office', EN.t)).toBe('SEED-SO-0101 · New order')
    expect(titleOf(PORTAL_ROWS[0]!, 'portal', EN.t)).toBe('Your order 14 · Race suits 2027')
    expect(titleOf(PORTAL_ROWS[0]!, 'portal', IT.t)).toBe('Il vostro ordine 14 · Race suits 2027')
    expect(titleOf(PORTAL_ROWS[3]!, 'portal', EN.t)).toBe('Your order · New order')
    expect(titleOf(OFFICE_ROWS[3]!, 'office', EN.t)).toBe('Seed Racing · General')
    expect(titleOf(OFFICE_ROWS[2]!, 'office', EN.t)).toBe('Leather samples for 2027')
  })
  it('the head\'s sub line: office customer · life; portal life; General; a group with its people', () => {
    expect(subOf(OFFICE_ROWS[0]!, 'office', EN)).toBe('Seed Racing · In production')
    expect(subOf(PORTAL_ROWS[0]!, 'portal', EN)).toBe('Confirmed')
    expect(subOf(OFFICE_ROWS[3]!, 'office', EN)).toBe('Anything that is not one order')
    expect(subOf(OFFICE_ROWS[2]!, 'office', EN)).toBe('Group · 4 people · Seed Racing')
    expect(subOf(PORTAL_ROWS[2]!, 'portal', IT)).toBe('Gruppo · 4 persone')
  })
  it('the preview per kind: "Bianca: …", "You: …", voice / photo / file with icons, a quiet line, a deleted one; "The factory" (C1)', () => {
    expect(previewOf(last({}), EN.t)).toEqual({ who: 'Bianca', icon: null, text: 'Hello' })
    expect(previewOf(last({ author: { name: 'Sam Sales', you: true, hidden: false } }), EN.t).who).toBe('You')
    expect(previewOf(last({ author: { name: 'Sam Sales', you: true, hidden: false } }), IT.t).who).toBe('Tu')
    expect(previewOf(last({ kind: 'VOICE' }), EN.t)).toEqual({ who: 'Bianca', icon: 'mic', text: 'Voice message' })
    expect(previewOf(last({ kind: 'PHOTO' }), EN.t)).toEqual({ who: 'Bianca', icon: 'camera', text: 'Photo' })
    expect(previewOf(last({ kind: 'FILE', fileName: 'size-chart.xlsx' }), EN.t)).toEqual({ who: 'Bianca', icon: 'paperclip', text: 'size-chart.xlsx' })
    expect(previewOf(last({ kind: 'SYSTEM', excerpt: 'Bianca added Sam' }), EN.t)).toEqual({ who: null, icon: 'history', text: 'Bianca added Sam' })
    expect(previewOf(last({ kind: 'DELETED' }), EN.t).text).toBe('This message was deleted')
    expect(previewOf(last({ kind: 'DELETED' }), IT.t).text).toBe('Questo messaggio è stato eliminato')
    expect(previewOf(last({ author: { name: null, you: false, hidden: true } }), EN.t).who).toBe('The factory')
    expect(previewOf(last({ author: { name: 'Otto Owner', you: false, hidden: true } }), EN.t).who).toBe('The factory') // the server hid it: never a name of our own
  })
  it('the time: hh:mm today, Yesterday, else the day', () => {
    expect(rowTimeOf(new Date().toISOString(), EN)).toMatch(/^\d\d:\d\d$/)
    expect(rowTimeOf(new Date(Date.now() - 86_400_000).toISOString(), { ...EN, today: dayOf(new Date()) })).toBe('Yesterday')
    expect(rowTimeOf(null, EN)).toBeNull()
  })
  it('a row with no message says "No message yet" (C5: drafts and empty chats are listed)', () => {
    const rows = listRowsOf(PORTAL_ROWS, 'ALL', 'portal', EN)
    expect(rows.find((row) => row.chat.recordType === 'PortalOrderRequest')!.preview).toBeNull()
    expect(EN.t('row.noMessage')).toBe('No message yet')
    expect(IT.t('row.noMessage')).toBe('Ancora nessun messaggio')
  })
})

describe('the counts', () => {
  it('the top bar: null = not read (no number, never 0); capped = "99+"', () => {
    expect(chatCountOf(null)).toBeNull()
    expect(chatCountOf({ unread: 0, mentions: 0, capped: false })).toBe(0)
    expect(chatCountOf({ unread: 7, mentions: 1, capped: false })).toBe(7)
    expect(chatCountOf({ unread: 7, mentions: 1, capped: true })).toBeGreaterThan(99)
  })
  it('the Unread tab: the new messages (the count read, else the rows\' sum)', () => {
    expect(unreadMessagesOf(OFFICE_ROWS, null)).toBe(2)
    expect(unreadMessagesOf(OFFICE_ROWS, { unread: 5, mentions: 0, capped: false })).toBe(5)
  })
  it('a record is a chat of the list only for the four contract kinds', () => {
    expect(chatKeyOf({ type: 'SalesOrder', id: 'a' })).toEqual({ recordType: 'SalesOrder', recordId: 'a' })
    expect(chatKeyOf({ type: 'WorkOrder', id: 'a' })).toBeNull()
  })
})
