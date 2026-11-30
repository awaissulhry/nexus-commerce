import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { floorChatFileCompleteContract, floorChatFileContract, floorChatListContract, floorChatMessagesContract, floorChatPostContract, floorChatSearchContract, floorChatStateContract } from './contract'

/**
 * owr-s5-1 — the floor chat's wall, on its contracts (written, not run: Owner rule). Every answer the floor reads is checked by its
 * zod output (the API answers only the declared fields): no field may carry money, a customer's name or a person's id. The PG test
 * checks the same on real answers (floor-chat.pg.vitest.test.ts).
 */

const ANSWERS: Record<string, z.ZodType> = {
  state: floorChatStateContract.response[200],
  list: floorChatListContract.response[200],
  messages: floorChatMessagesContract.response[200],
  post: floorChatPostContract.response[201],
  postAgain: floorChatPostContract.response[200],
  file: floorChatFileContract.response[201],
  fileComplete: floorChatFileCompleteContract.response[200],
  // owr-s5-7 step 3: the search.
  search: floorChatSearchContract.response[200],
}

/** Every property name of a JSON schema, at any depth. */
function propertiesOf(schema: unknown): string[] {
  if (Array.isArray(schema)) return schema.flatMap(propertiesOf)
  if (!schema || typeof schema !== 'object') return []
  const node = schema as Record<string, unknown>
  const own = node.properties && typeof node.properties === 'object' ? Object.keys(node.properties as object) : []
  return [...own, ...Object.values(node).flatMap(propertiesOf)]
}

// The floor chat's own answers: the file parts (fileView, presignedView) are the files platform's, the same for every floor upload.
const CHAT_ANSWERS = ['state', 'list', 'messages', 'post', 'postAgain', 'search']
const MONEY = /price|amount|cost|margin|total|currency/i
const PERSON = /^(userId|workerId|employeeId|authorId|actorId|personId|createdById|deviceId|partyId|customerName|customer|email|phone)$/i

describe('the floor chat answers — the wall', () => {
  it('no money field anywhere', () => {
    for (const [name, schema] of Object.entries(ANSWERS)) {
      const keys = propertiesOf(z.toJSONSchema(schema, { io: 'output', unrepresentable: 'any' }))
      expect(keys.filter((key) => MONEY.test(key)), name).toEqual([])
    }
  })

  it('no person id and no customer name in the chat answers: a face is YOU · OFFICE · WORKER · FLOOR, a basket says its customer CODE', () => {
    for (const name of CHAT_ANSWERS) {
      const keys = propertiesOf(z.toJSONSchema(ANSWERS[name]!, { io: 'output', unrepresentable: 'any' }))
      expect(keys.filter((key) => PERSON.test(key)), name).toEqual([])
    }
  })

  it('a message carries its face and at most a name, never who by id', () => {
    const keys = propertiesOf(z.toJSONSchema(ANSWERS.messages!, { io: 'output', unrepresentable: 'any' }))
    expect(keys).toEqual(expect.arrayContaining(['face', 'name', 'kind', 'text', 'files', 'quote', 'mention', 'erased']))
  })
})

// ---- owr-s5-7 step 3 (prototype chat.js:93-104 search, :204 the pinned line) ----------------------------------------------------
describe('owr-s5-7 — the search and the pinned line, on their contracts', () => {
  // Pin moved (owr-s5-8 step 2, to the new truth): a result carries `file` too (a photo hit's photo; null for words and voice).
  it('a result says its chat, the message, its words, its face and at most a name, its kind and time, its photo; nothing more', () => {
    const answer = floorChatSearchContract.response[200].parse({ results: [{ key: 'everybody', messageId: '00000000-0000-4000-8000-0000000000aa', text: 'Made-up: the patch', face: 'WORKER', name: 'Made-up Tilde', kind: 'TEXT', at: '2026-11-30T08:00:00.000Z', file: null, authorId: 'x' }] })
    expect(Object.keys(answer.results[0]!).sort()).toEqual(['at', 'face', 'file', 'key', 'kind', 'messageId', 'name', 'text'])
  })

  it('the query: words, PHOTO or VOICE, one chat; all optional (no words and no kind is an empty answer, not a 400)', () => {
    const querystring = floorChatSearchContract.querystring!
    expect(querystring.parse({})).toEqual({})
    expect(querystring.parse({ q: 'patch', kind: 'VOICE', key: 'everybody' })).toEqual({ q: 'patch', kind: 'VOICE', key: 'everybody' })
    expect(querystring.safeParse({ kind: 'FILE' }).success).toBe(false)
    expect(querystring.safeParse({ kind: 'MENTIONS' }).success).toBe(false)
  })

  it('the messages answer carries `pinned` (or null): its message, words, face, name and kind — never who pinned it', () => {
    const answer = floorChatMessagesContract.response[200]
    expect(answer.parse({ key: 'everybody', messages: [], more: false, pinned: null }).pinned).toBeNull()
    const pinned = answer.parse({ key: 'everybody', messages: [], more: false, pinned: { messageId: '00000000-0000-4000-8000-0000000000bb', text: 'Made-up: B-0405 first', face: 'OFFICE', name: null, kind: 'TEXT', pinnedById: 'x', pinnedAt: 'x' } }).pinned
    expect(Object.keys(pinned!).sort()).toEqual(['face', 'kind', 'messageId', 'name', 'text'])
    const keys = propertiesOf(z.toJSONSchema(answer, { io: 'output', unrepresentable: 'any' }))
    expect(keys).toEqual(expect.arrayContaining(['pinned']))
    expect(keys.filter((key) => /pinnedBy|pinnedAt/.test(key))).toEqual([])
  })
})
// ---- end owr-s5-7 step 3

// ---- owr-s5-8 step 1 (prototype chat.js chatFind / chatJump: the whole chat, older messages too) --------------------------------
describe('owr-s5-8 — the older page (`before`), on its contract', () => {
  const querystring = floorChatMessagesContract.querystring!
  const message = '00000000-0000-4000-8000-0000000000cc'

  it('`before` is a message id, as `after`; neither is the newest page; anything else is refused (400)', () => {
    expect(querystring.parse({})).toEqual({})
    expect(querystring.parse({ before: message })).toEqual({ before: message })
    expect(querystring.parse({ after: message })).toEqual({ after: message })
    expect(querystring.safeParse({ before: 'B-0405' }).success).toBe(false)
    expect(querystring.safeParse({ before: '' }).success).toBe(false)
    // A strict query: no other key (the route reads no "around" or page size).
    expect(querystring.safeParse({ before: message, size: '500' }).success).toBe(false)
  })

  it('the older page answers in the newest page\'s shape: messages, more, pinned — nothing more', () => {
    const answer = floorChatMessagesContract.response[200].parse({ key: 'everybody', messages: [], more: true, pinned: null, before: message, total: 120 })
    expect(Object.keys(answer).sort()).toEqual(['key', 'messages', 'more', 'pinned'])
  })
})
// ---- end owr-s5-8 step 1

// ---- owr-s5-8 step 2 (prototype chat.js:89-90 hitRow: a photo hit draws the photo) ----------------------------------------------
describe('owr-s5-8 — a photo hit carries its photo, on the contract', () => {
  const result = { key: 'everybody', messageId: '00000000-0000-4000-8000-0000000000aa', text: 'Made-up: the patch', face: 'OFFICE', name: null, kind: 'PHOTO', at: '2026-11-30T08:00:00.000Z' }
  const parse = (extra: Record<string, unknown>) => floorChatSearchContract.response[200].parse({ results: [{ ...result, ...extra }] }).results[0]!

  it('`file` is the message view\'s file: id, kind, the short link and its end — nothing more (never the uploaded name, never a store key)', () => {
    const file = parse({ file: { id: '00000000-0000-4000-8000-0000000000f1', kind: 'PHOTO', src: 'https://example.com/photo?sig=x', expiresAt: '2026-11-30T08:01:00.000Z', originalName: 'Made-up Mario.jpg', storageKey: 't/x' } }).file
    expect(Object.keys(file!).sort()).toEqual(['expiresAt', 'id', 'kind', 'src'])
    // A photo still checked: no link.
    expect(parse({ file: { id: '00000000-0000-4000-8000-0000000000f2', kind: 'PHOTO', src: null, expiresAt: null } }).file).toMatchObject({ src: null, expiresAt: null })
  })

  it('`file` is always there (null for words and voice): the answer never leaves it out', () => {
    expect(parse({ kind: 'VOICE', file: null }).file).toBeNull()
    expect(floorChatSearchContract.response[200].safeParse({ results: [result] }).success).toBe(false)
  })

  it('no voice length is invented: the result has no seconds field (the store keeps no voice length)', () => {
    const keys = propertiesOf(z.toJSONSchema(floorChatSearchContract.response[200], { io: 'output', unrepresentable: 'any' }))
    expect(keys.filter((key) => /second|duration|length/i.test(key))).toEqual([])
  })
})
// ---- end owr-s5-8 step 2
