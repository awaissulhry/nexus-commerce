import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../lib/api/client'
import { catalogueFor, createTranslator } from '../../lib/i18n/messages'
import { dayOf } from '../../lib/record-thread/parts/time'
import { EVERYBODY, searchChats, searchParamsOf } from './api'
import { BASKET_ID, FOUND, FOUND_VOICE, HIT_PHOTO, NOW, OTHER_BASKET_ID, result, ROWS } from './fixtures'
import { listRowsOf, NO_FIND, type ChatWords } from './model'
import { asksServer, chatsNamed, listHitsOf, pinOf, searchKeyOf, searchWritersOf } from './search'

/**
 * owr-s5-3 (the rest; written, not run — Owner rule) — the floor chat's search and pinned line without a screen (prototype chat.js:81
 * chatHits, :87 hitRow, :98 chatResults, :198 the list's bar over every chat, :204 one chat's bar and `cd-pin`), on owr-s5-7's contract
 * (`build/notes/owr-s5-7-contract.md`): what is asked, the chats named (the title only, prototype `info.plain`), the messages found with
 * "From anybody" on the device, who in the floor's ONE allow-list, the pinned line as S1's bar takes it.
 */

const words: ChatWords = { t: createTranslator('en', catalogueFor('en', 'floor-chat', 'office')), locale: 'en', today: dayOf(NOW) }
const rows = listRowsOf(ROWS, {}, {}, words)
const none = new Set<string>()

describe('what the search asks (owr-s5-7: GET /floor/chat/search?q=&kind=&key=)', () => {
  it('words or a kind ask the server; "From anybody" alone does not (it filters on the device)', () => {
    expect(asksServer(NO_FIND)).toBe(false)
    expect(asksServer({ ...NO_FIND, q: '  ' })).toBe(false)
    expect(asksServer({ ...NO_FIND, q: 'zips' })).toBe(true)
    expect(asksServer({ ...NO_FIND, kind: 'PHOTO' })).toBe(true)
    expect(asksServer({ ...NO_FIND, from: 'Office' })).toBe(false)
  })

  it('the query: q trimmed (left out when empty), kind unless All, key only for one chat', () => {
    expect(searchParamsOf({ q: '  zips ', kind: 'ALL', key: null })).toEqual({ q: 'zips' })
    expect(searchParamsOf({ q: '', kind: 'VOICE', key: null })).toEqual({ kind: 'VOICE' })
    expect(searchParamsOf({ q: 'thread', kind: 'PHOTO', key: BASKET_ID })).toEqual({ q: 'thread', kind: 'PHOTO', key: BASKET_ID })
    expect(searchParamsOf({ q: 'hi', kind: 'ALL', key: EVERYBODY })).toEqual({ q: 'hi', key: EVERYBODY })
  })

  it('one GET to the search route with that query; nothing else (no person, no "From anybody")', async () => {
    const calls: { path: string; query: unknown }[] = []
    const api = {
      get: async (path: string, options: { query?: unknown; schema: { parse: (value: unknown) => unknown } }) => {
        calls.push({ path, query: options.query })
        return options.schema.parse({ results: FOUND })
      },
    } as unknown as ApiClient
    const answer = await searchChats(api, { q: ' B-04 ', kind: 'ALL', key: null })
    expect(answer).toEqual({ ok: true, value: { results: FOUND } })
    expect(calls).toEqual([{ path: '/floor/chat/search', query: { q: 'B-04' } }])
  })

  it('an answer is for one chat, one kind and the words (any case): another drops it', () => {
    expect(searchKeyOf({ q: ' Zips ', kind: 'ALL' }, null)).toBe(searchKeyOf({ q: 'zips', kind: 'ALL' }, null))
    expect(searchKeyOf({ q: 'zips', kind: 'ALL' }, null)).not.toBe(searchKeyOf({ q: 'zips', kind: 'ALL' }, BASKET_ID))
    expect(searchKeyOf({ q: 'zips', kind: 'ALL' }, null)).not.toBe(searchKeyOf({ q: 'zips', kind: 'VOICE' }, null))
  })
})

describe('what the list draws while searching (prototype chatResults with the chats)', () => {
  it('"Chats · n": the chats whose name holds the words (the title only, as the prototype); no words: none', () => {
    expect(chatsNamed(rows, 'b-04').map((row) => row.key)).toEqual([BASKET_ID, OTHER_BASKET_ID])
    expect(chatsNamed(rows, 'everybody').map((row) => row.key)).toEqual([EVERYBODY])
    expect(chatsNamed(rows, 'moto')).toEqual([])
    expect(chatsNamed(rows, '  ')).toEqual([])
  })

  it('"Messages · n": newest first, the chat\'s row by its key, who in the floor\'s words, a worker\'s first name to start the line', () => {
    const hits = listHitsOf([FOUND[1]!, FOUND[0]!], NO_FIND, rows, none, words)
    expect(hits.map((hit) => hit.messageId)).toEqual([FOUND[0]!.messageId, FOUND[1]!.messageId])
    expect(hits[0]).toMatchObject({ key: BASKET_ID, kind: 'PHOTO', who: 'Omar Demo', first: 'Omar', own: false })
    expect(hits[0]!.row?.title).toBe('B-0405')
    expect(hits[1]).toMatchObject({ key: EVERYBODY, who: 'Office', first: 'Office' })
    expect(hits[1]!.row?.title).toBe('Floor · everybody')
    expect(hits[0]!.time).toMatch(/^\d{2}:\d{2}$/)
  })

  it('a chat not in the list now still opens (no row); the reader\'s own says "You"; the nameless floor "The floor"', () => {
    const gone = result(30, { key: '00000000-0000-4000-8000-00000000dead', text: 'old' })
    expect(listHitsOf([gone], NO_FIND, rows, none, words)[0]!.row).toBeNull()
    const sent = result(31, { face: 'FLOOR', text: 'mine' })
    expect(listHitsOf([sent], NO_FIND, rows, new Set([sent.messageId]), words)[0]).toMatchObject({ who: 'You', own: true })
    expect(listHitsOf([result(32, { face: 'YOU' })], NO_FIND, rows, none, words)[0]).toMatchObject({ who: 'You', own: true })
    expect(listHitsOf([result(33, { face: 'WORKER', name: null })], NO_FIND, rows, none, words)[0]!.who).toBe('The floor')
  })

  it('Find in and "From anybody" filter here too; the writers each once, in their order', () => {
    expect(listHitsOf(FOUND, { ...NO_FIND, kind: 'PHOTO' }, rows, none, words).map((hit) => hit.kind)).toEqual(['PHOTO'])
    expect(listHitsOf(FOUND, { ...NO_FIND, kind: 'VOICE' }, rows, none, words)).toEqual([])
    expect(listHitsOf(FOUND, { ...NO_FIND, from: 'Office' }, rows, none, words).map((hit) => hit.key)).toEqual([EVERYBODY])
    expect(searchWritersOf([...FOUND, result(34, { face: 'OFFICE' })], none, words.t)).toEqual(['Omar Demo', 'Office'])
  })
})

describe('the pinned line as S1\'s pinned bar takes it', () => {
  it('who in the floor\'s words, its words; a voice message or a photo by its kind; never a lock, never "removed"', () => {
    expect(pinOf({ messageId: 'm1', text: 'Use the red thread.', face: 'OFFICE', name: null, kind: 'TEXT' }, none, words.t)).toEqual({
      messageId: 'm1',
      pinnedAt: '',
      author: 'Office',
      hidden: false,
      excerpt: 'Use the red thread.',
      office: false,
      files: 0,
      removed: false,
    })
    expect(pinOf({ messageId: 'm2', text: '', face: 'WORKER', name: 'Omar Demo', kind: 'VOICE' }, none, words.t)).toMatchObject({ author: 'Omar Demo', excerpt: 'Voice message' })
    expect(pinOf({ messageId: 'm3', text: ' ', face: 'FLOOR', name: null, kind: 'PHOTO' }, new Set(['m3']), words.t)).toMatchObject({ author: 'You', excerpt: 'Photo' })
  })
})

// ---- owr-s5-8 step 3 (prototype chat.js:89 hitRow: a photo hit draws the photo) -------------------------------------------------------
describe('owr-s5-8 — a photo hit carries its photo to the row', () => {
  it('the photo hit keeps the search\'s file; words carry none; a file on a voice or text result (never sent) is not drawn', () => {
    const hits = listHitsOf(FOUND, NO_FIND, rows, none, words)
    expect(hits[0]).toMatchObject({ kind: 'PHOTO', file: HIT_PHOTO })
    expect(hits[1]!.file).toBeNull()
    expect(listHitsOf([result(40, { kind: 'VOICE', file: HIT_PHOTO })], NO_FIND, rows, none, words)[0]!.file).toBeNull()
    expect(listHitsOf([result(41, { kind: 'TEXT', file: HIT_PHOTO })], NO_FIND, rows, none, words)[0]!.file).toBeNull()
    // A photo the server gave no file for (a server before owr-s5-8): none, the row shows the camera mark.
    expect(listHitsOf([result(42, { kind: 'PHOTO' })], NO_FIND, rows, none, words)[0]!.file).toBeNull()
  })

  it('the search answer reads the file as the server gives it (one GET; the fixtures\' photo hit round-trips)', async () => {
    const api = { get: async (_path: string, options: { schema: { parse: (value: unknown) => unknown } }) => options.schema.parse({ results: FOUND }) } as unknown as ApiClient
    const answer = await searchChats(api, { q: 'B-04', kind: 'ALL', key: null })
    expect(answer.ok && answer.value.results[0]!.file).toEqual(HIT_PHOTO)
    expect(answer.ok && answer.value.results[1]!.file).toBeNull()
  })
})
// ---- end owr-s5-8

// ---- owr-s5-9 step 3 (prototype chat.js:90 hitRow "Voice · 0:06") ------------------------------------------------------------------
describe('owr-s5-9 — a voice hit carries its length to the row', () => {
  it('a voice hit keeps the search\'s `seconds`; a voice kept before owr-s5-9 none; words and photos never one (a stray length is not drawn)', () => {
    const hits = listHitsOf(FOUND_VOICE, NO_FIND, rows, none, words)
    expect(hits.map((hit) => [hit.kind, hit.seconds])).toEqual([
      ['VOICE', 6],
      ['VOICE', null],
    ])
    expect(listHitsOf([result(50, { kind: 'PHOTO', file: HIT_PHOTO, seconds: 6 })], NO_FIND, rows, none, words)[0]!.seconds).toBeNull()
    expect(listHitsOf([result(51, { kind: 'TEXT', text: 'Made-up words', seconds: 6 })], NO_FIND, rows, none, words)[0]!.seconds).toBeNull()
    expect(listHitsOf(FOUND, NO_FIND, rows, none, words).every((hit) => hit.seconds === null)).toBe(true)
  })

  it('the search answer reads `seconds` as the server gives it; a server before owr-s5-9 (no field) reads as none', async () => {
    const api = { get: async (_path: string, options: { schema: { parse: (value: unknown) => unknown } }) => options.schema.parse({ results: FOUND_VOICE }) } as unknown as ApiClient
    const answer = await searchChats(api, { q: '', kind: 'VOICE', key: BASKET_ID })
    expect(answer.ok && answer.value.results.map((one) => one.seconds)).toEqual([6, null])
    const old = { get: async (_path: string, options: { schema: { parse: (value: unknown) => unknown } }) => options.schema.parse({ results: FOUND_VOICE.map(({ seconds: _gone, ...rest }) => rest) }) } as unknown as ApiClient
    const before = await searchChats(old, { q: '', kind: 'VOICE', key: BASKET_ID })
    expect(before.ok && before.value.results.map((one) => one.seconds)).toEqual([null, null])
  })
})
// ---- end owr-s5-9 step 3
