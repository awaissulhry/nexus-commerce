import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { floorChatFileCompleteContract, floorChatFileContract, floorChatListContract, floorChatMessagesContract, floorChatPostContract, floorChatSearchContract, floorChatStateContract } from './contract'
// owr-s5-9: the voice length's limit.
import { FLOOR_CHAT_LIMITS } from './rules'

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

  // Session 5 N23 (Owner round 2026-12-17, Q1 = A): + CUSTOMER, in a chat with the brand the office opened with the floor only (a person
  // of the brand by the name they post under; the row says the customer's CODE, never its name).
  it('no person id and no customer name in the chat answers: a face is YOU · OFFICE · WORKER · FLOOR (· CUSTOMER in a bridge), a basket says its customer CODE', () => {
    for (const name of CHAT_ANSWERS) {
      const keys = propertiesOf(z.toJSONSchema(ANSWERS[name]!, { io: 'output', unrepresentable: 'any' }))
      expect(keys.filter((key) => PERSON.test(key)), name).toEqual([])
    }
  })

  // Session 5 N23: a chat with the brand is a list row (kind BRIDGE) and its people a face of the same allow-list; nothing else is new.
  it('session 5 N23: the list knows BRIDGE; a face is one of YOU · OFFICE · WORKER · FLOOR · CUSTOMER, never more', () => {
    const list = JSON.stringify(z.toJSONSchema(floorChatListContract.response[200], { io: 'output', unrepresentable: 'any' }))
    expect(list).toContain('"BRIDGE"')
    const messages = JSON.stringify(z.toJSONSchema(floorChatMessagesContract.response[200], { io: 'output', unrepresentable: 'any' }))
    for (const face of ['YOU', 'OFFICE', 'WORKER', 'FLOOR', 'CUSTOMER']) expect(messages).toContain(`"${face}"`)
    expect(messages).not.toMatch(/"(PORTAL|PARTY|USER|SYSTEM)"/)
  })

  it('a message carries its face and at most a name, never who by id', () => {
    const keys = propertiesOf(z.toJSONSchema(ANSWERS.messages!, { io: 'output', unrepresentable: 'any' }))
    expect(keys).toEqual(expect.arrayContaining(['face', 'name', 'kind', 'text', 'files', 'quote', 'mention', 'erased']))
  })
})

// ---- owr-s5-7 step 3 (prototype chat.js:93-104 search, :204 the pinned line) ----------------------------------------------------
describe('owr-s5-7 — the search and the pinned line, on their contracts', () => {
  // Pin moved (owr-s5-8 step 2, to the new truth): a result carries `file` too (a photo hit's photo; null for words and voice).
  // Pin moved (owr-s5-9 step 2, to the new truth): and `seconds` (a voice hit's length; null for words and photos).
  it('a result says its chat, the message, its words, its face and at most a name, its kind and time, its photo, its length; nothing more', () => {
    const answer = floorChatSearchContract.response[200].parse({ results: [{ key: 'everybody', messageId: '00000000-0000-4000-8000-0000000000aa', text: 'Made-up: the patch', face: 'WORKER', name: 'Made-up Tilde', kind: 'TEXT', at: '2026-11-30T08:00:00.000Z', file: null, seconds: null, authorId: 'x' }] })
    expect(Object.keys(answer.results[0]!).sort()).toEqual(['at', 'face', 'file', 'key', 'kind', 'messageId', 'name', 'seconds', 'text'])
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
  // owr-s5-9: every result carries `seconds` (null but for a voice hit).
  const result = { key: 'everybody', messageId: '00000000-0000-4000-8000-0000000000aa', text: 'Made-up: the patch', face: 'OFFICE', name: null, kind: 'PHOTO', at: '2026-11-30T08:00:00.000Z', seconds: null }
  const parse = (extra: Record<string, unknown>) => floorChatSearchContract.response[200].parse({ results: [{ ...result, ...extra }] }).results[0]!

  // Pin moved (owr-s5-9 step 2, to the new truth): the file carries its length too (`seconds`, null for a photo).
  it('`file` is the message view\'s file: id, kind, the short link and its end, its length — nothing more (never the uploaded name, never a store key)', () => {
    const file = parse({ file: { id: '00000000-0000-4000-8000-0000000000f1', kind: 'PHOTO', src: 'https://example.com/photo?sig=x', expiresAt: '2026-11-30T08:01:00.000Z', seconds: null, originalName: 'Made-up Mario.jpg', storageKey: 't/x', durationSeconds: 6 } }).file
    expect(Object.keys(file!).sort()).toEqual(['expiresAt', 'id', 'kind', 'seconds', 'src'])
    // A photo still checked: no link.
    expect(parse({ file: { id: '00000000-0000-4000-8000-0000000000f2', kind: 'PHOTO', src: null, expiresAt: null, seconds: null } }).file).toMatchObject({ src: null, expiresAt: null })
  })

  it('`file` is always there (null for words and voice): the answer never leaves it out', () => {
    expect(parse({ kind: 'VOICE', file: null }).file).toBeNull()
    expect(floorChatSearchContract.response[200].safeParse({ results: [result] }).success).toBe(false)
  })

  // Pin moved (owr-s5-9 step 2, to the new truth): the store keeps a voice note's length now; `seconds` is its ONE field (no duration,
  // no length key), on the result and on its file.
  it('the voice length is `seconds` only (on the result and on its file): no other length field', () => {
    const keys = propertiesOf(z.toJSONSchema(floorChatSearchContract.response[200], { io: 'output', unrepresentable: 'any' }))
    expect([...new Set(keys.filter((key) => /second|duration|length/i.test(key)))]).toEqual(['seconds'])
  })
})
// ---- end owr-s5-8 step 2

// ---- owr-s5-9 step 2 (prototype chat.js:90 hitRow "Voice · 0:06", :56 the bubble's length) ------------------------------------
describe('owr-s5-9 — a voice message keeps its length, on the contracts', () => {
  const voice = { key: 'everybody', messageId: '00000000-0000-4000-8000-0000000000aa', text: '', face: 'WORKER', name: 'Made-up Tilde', kind: 'VOICE', at: '2026-11-30T08:00:00.000Z', file: null }
  const search = floorChatSearchContract.response[200]
  const audio = { id: '00000000-0000-4000-8000-0000000000f3', kind: 'AUDIO', src: 'https://example.com/voice?sig=x', expiresAt: '2026-11-30T08:01:00.000Z' }
  // owr-f1-wall (the same one-line fixture fix as owr-f1-s1): `department` (null for an OFFICE face) — a message carries it since
  // owr-s5-20 step 9 (#2431, contract.ts authorDepartment).
  const message = { id: '00000000-0000-4000-8000-0000000000ab', at: '2026-11-30T08:00:00.000Z', face: 'OFFICE', name: null, department: null, kind: 'VOICE', text: '', cut: false, quote: null, mention: null, erased: false }

  it('a voice hit says its length in whole seconds, 1 to 120; a voice kept before it says none (null); the field is always there', () => {
    expect(search.parse({ results: [{ ...voice, seconds: 6 }] }).results[0]!.seconds).toBe(6)
    expect(search.parse({ results: [{ ...voice, seconds: 120 }] }).results[0]!.seconds).toBe(120)
    expect(search.parse({ results: [{ ...voice, seconds: null }] }).results[0]!.seconds).toBeNull()
    for (const wrong of [0, 121, 6.5, '6']) expect(search.safeParse({ results: [{ ...voice, seconds: wrong }] }).success, String(wrong)).toBe(false)
    expect(search.safeParse({ results: [voice] }).success).toBe(false)
    expect(FLOOR_CHAT_LIMITS.voiceSeconds).toBe(120)
  })

  it('a message\'s voice file carries its length (`seconds`), a photo none; the field is always there', () => {
    const messages = floorChatMessagesContract.response[200]
    const read = messages.parse({ key: 'everybody', more: false, pinned: null, messages: [{ ...message, files: [{ ...audio, seconds: 6 }, { ...audio, id: '00000000-0000-4000-8000-0000000000f4', kind: 'PHOTO', seconds: null }] }] })
    expect(read.messages[0]!.files.map((file) => file.seconds)).toEqual([6, null])
    expect(messages.safeParse({ key: 'everybody', more: false, pinned: null, messages: [{ ...message, files: [audio] }] }).success).toBe(false)
  })

  it('the upload still takes the device\'s length as before (0 to 600 here; the 2-minute rule is the route\'s): nothing new to send', () => {
    const body = floorChatFileContract.body!
    const file = { originalName: 'voice.webm', contentType: 'audio/webm', sizeBytes: 2048, sha256: 'b'.repeat(64) }
    expect(body.parse({ ...file, durationSeconds: 6.4 })).toMatchObject({ durationSeconds: 6.4 })
    expect(body.parse({ ...file, durationSeconds: 0 })).toMatchObject({ durationSeconds: 0 })
    expect(body.safeParse({ ...file, durationSeconds: -1 }).success).toBe(false)
  })
})
// ---- end owr-s5-9 step 2
