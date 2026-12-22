import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator } from '../i18n/messages'
import { dayOf } from '../record-thread/parts/time'
import { OFFICE_ROWS, PORTAL_ROWS } from './fixtures'
import { chatCountOf, chatKeyOf, generalFirst, keyOf, listRowsOf, mergeRows, previewOf, refOf, rowsForTab, rowTimeOf, subOf, tabsFor, titleOf, unreadMessagesOf, withRooms, type ChatWords, type ConversationRow, type LastLine, type ListRow } from './model'
import { heroOf } from './profile/model'
import { hitTitle } from './search/view/HitRow'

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
  it('the name first: an order by what it is about, its number and brand beside it; no name: the number; General; a group', () => {
    expect(titleOf(OFFICE_ROWS[1]!, 'office', EN.t)).toBe('Race suits 2027')
    expect(refOf(OFFICE_ROWS[1]!, 'office', EN.t)).toBe('SEED-SO-0107 · Seed Racing')
    expect(refOf(PORTAL_ROWS[0]!, 'portal', EN.t)).toBe('Your order 14') // the customer reads no brand: it is theirs
    expect(refOf(OFFICE_ROWS[4]!, 'office', EN.t)).not.toContain('SEED-SO-0101') // the number is the name there: never said twice
    expect(refOf(OFFICE_ROWS[3]!, 'office', EN.t)).toBe('')
    expect(refOf(OFFICE_ROWS[2]!, 'office', EN.t)).toBe('Seed Racing')
    expect(titleOf(OFFICE_ROWS[4]!, 'office', EN.t)).toBe('SEED-SO-0101')
    expect(titleOf(PORTAL_ROWS[0]!, 'portal', EN.t)).toBe('Race suits 2027')
    expect(refOf(PORTAL_ROWS[0]!, 'portal', IT.t)).toBe('Il vostro ordine 14')
    expect(titleOf(PORTAL_ROWS[3]!, 'portal', EN.t)).toBe('Your order')
    expect(titleOf(OFFICE_ROWS[3]!, 'office', EN.t)).toBe('Seed Racing · General')
    expect(titleOf(OFFICE_ROWS[2]!, 'office', EN.t)).toBe('Leather samples for 2027')
  })
  it('the head\'s second line: number · brand · life; the portal its number · life; General; a group with its people', () => {
    expect(subOf(OFFICE_ROWS[0]!, 'office', EN)).toBe('SEED-SO-0104 · Seed Racing · In production')
    expect(subOf(PORTAL_ROWS[0]!, 'portal', EN)).toBe('Your order 14 · Confirmed')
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
    expect(previewOf(last({ kind: 'PHOTO', files: 3 }), EN.t).text).toBe('3 photos')
    expect(previewOf(last({ kind: 'PHOTO', files: 3 }), IT.t).text).toBe('3 foto')
    expect(previewOf(last({ kind: 'VOICE', seconds: 21 }), EN.t)).toEqual({ who: 'Bianca', icon: 'mic', text: '0:21' })
    expect(previewOf(last({ kind: 'VOICE', seconds: 75 }), EN.t).text).toBe('1:15')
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

describe('the floor’s rooms stand among the chats', () => {
  const row = (id: string, at: string | null) => ({ key: id, row: { last: at ? { at } : null } }) as unknown as ListRow
  const room = (id: string, at: string | null) => ({ id, at })
  it('by their last message, the newest first; a room nobody wrote in after the talk', () => {
    const rows = [row('a', '2026-12-10T10:00:00Z'), row('b', '2026-12-09T10:00:00Z'), row('c', null)]
    const said = withRooms(rows, [room('newest', '2026-12-10T11:00:00Z'), room('middle', '2026-12-09T12:00:00Z'), room('quiet', null)]).map((one) => ('row' in one ? one.key : (one as { id: string }).id))
    expect(said).toEqual(['newest', 'a', 'middle', 'b', 'quiet', 'c'])
    expect(withRooms([], [room('only', null)])).toHaveLength(1)
  })
  it('one row of filters; Floor only where the office reaches the floor', () => {
    expect(tabsFor(true)).toEqual(['ALL', 'UNREAD', 'ORDERS', 'GROUPS', 'FLOOR'])
    expect(tabsFor(false)).not.toContain('FLOOR')
  })
})

// ---- FR-12 (R2 #8): an order chat with no subject is named by the ONE order title rule (lib/order-cells/order-title.ts, PR-22) ----------
describe('FR-12 — an order chat with no subject: its number alone; "New order" only with no number and no subject (en + it)', () => {
  const blank = (over: Partial<ConversationRow['title']>): ConversationRow['title'] => ({ ref: null, customerSeq: null, subject: null, groupName: null, customerName: null, companyName: null, ...over })
  const order = (over: Partial<ConversationRow['title']>): Pick<ConversationRow, 'kind' | 'title' | 'party'> => ({ kind: 'ORDER', title: blank(over), party: null })

  it('office "SEED-SO-0002", portal "Your order 3" / "Il vostro ordine 3"; a subject of spaces is no subject; a subject is the name', () => {
    for (const words of [EN, IT]) expect(titleOf(order({ ref: 'SEED-SO-0002' }), 'office', words.t), words.locale).toBe('SEED-SO-0002')
    expect(titleOf(order({ ref: 'SEED-SO-0002', subject: '   ' }), 'office', EN.t)).toBe('SEED-SO-0002')
    expect(titleOf(order({ customerSeq: 3 }), 'portal', EN.t)).toBe('Your order 3')
    expect(titleOf(order({ customerSeq: 3, subject: ' ' }), 'portal', IT.t)).toBe('Il vostro ordine 3')
    expect(titleOf(order({ ref: 'SEED-SO-0002', subject: ' Spring kit ' }), 'office', EN.t)).toBe('Spring kit')
    expect(titleOf(order({ customerSeq: 3, subject: 'Spring kit' }), 'portal', IT.t)).toBe('Spring kit')
    // before Confirm the portal has no number of its own (D7): "Your order" alone, as the portal's order page names it
    expect(titleOf(order({}), 'portal', EN.t)).toBe('Your order')
  })

  it('no number and no subject: "New order" / "Nuovo ordine"; a subject with no number is the title alone', () => {
    expect(titleOf(order({}), 'office', EN.t)).toBe('New order')
    expect(titleOf(order({}), 'office', IT.t)).toBe('Nuovo ordine')
    expect(titleOf(order({ subject: ' Spring kit ' }), 'office', EN.t)).toBe('Spring kit')
  })

  it('the same title in the panel\'s head, the chat list, search and the chat\'s info — on the office and the portal; never "· New order"', () => {
    const office: ConversationRow = { ...OFFICE_ROWS[4]!, title: blank({ ref: 'SEED-SO-0002', customerName: 'Brand Alpha' }) }
    const portal: ConversationRow = { ...PORTAL_ROWS[0]!, title: blank({ customerSeq: 3 }) }
    for (const [row, door, said] of [[office, 'office', 'SEED-SO-0002'], [portal, 'portal', 'Your order 3']] as const) {
      for (const words of [EN, IT]) {
        const want = words === IT && door === 'portal' ? 'Il vostro ordine 3' : said
        expect(titleOf(row, door, words.t), `${door} ${words.locale} head`).toBe(want)
        expect(listRowsOf([row], 'ALL', door, words)[0]!.title, `${door} ${words.locale} list`).toBe(want)
        expect(listRowsOf([row], 'ALL', door, words)[0]!.target.label, `${door} ${words.locale} list target`).toBe(want)
        expect(hitTitle({ key: row.key, title: row.title }, door, words.t), `${door} ${words.locale} search`).toBe(want)
        expect(heroOf({ kind: row.kind, title: row.title, life: row.life, memberCount: row.memberCount }, door, null, words).title, `${door} ${words.locale} info`).toBe(want)
      }
    }
  })

  it('the panel\'s heads read titleOf (office and the shared panel); never a number and a name in one string', () => {
    const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(read('./model.ts')).toContain("return row.title.subject?.trim() || numberOf(row, door, t) || t('order.untitled')")
    expect(read('./model.ts')).not.toContain('`${number} · ${subject}`')
    expect(read('../../areas/_shared/chat-panel/OfficeChatPanel.tsx')).toContain("const title = row ? titleOf(row, 'office', t) : (target?.label ?? '')")
    expect(read('./view/ChatPanel.tsx')).toContain('const title = raw ? titleOf(raw, door, t) : target.label')
  })
})
