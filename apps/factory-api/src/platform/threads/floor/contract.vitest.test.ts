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

  // Pin moved (session 5 N24, to the new truth): the floor chat takes papers now, so "Files" (FILE) is a kind of the search.
  it('the query: words, PHOTO, VOICE or FILE, one chat; all optional (no words and no kind is an empty answer, not a 400)', () => {
    const querystring = floorChatSearchContract.querystring!
    expect(querystring.parse({})).toEqual({})
    expect(querystring.parse({ q: 'patch', kind: 'VOICE', key: 'everybody' })).toEqual({ q: 'patch', kind: 'VOICE', key: 'everybody' })
    expect(querystring.parse({ kind: 'FILE' })).toEqual({ kind: 'FILE' })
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
  // Pin moved (session 5 N24, to the new truth): and a paper's short type (`type`, null for a photo and a voice note).
  it('`file` is the message view\'s file: id, kind, the short link and its end, its length, its type — nothing more (never the uploaded name, never a store key)', () => {
    const file = parse({ file: { id: '00000000-0000-4000-8000-0000000000f1', kind: 'PHOTO', src: 'https://example.com/photo?sig=x', expiresAt: '2026-11-30T08:01:00.000Z', seconds: null, type: null, originalName: 'Made-up Mario.jpg', storageKey: 't/x', durationSeconds: 6 } }).file
    expect(Object.keys(file!).sort()).toEqual(['expiresAt', 'id', 'kind', 'seconds', 'src', 'type'])
    // A photo still checked: no link.
    expect(parse({ file: { id: '00000000-0000-4000-8000-0000000000f2', kind: 'PHOTO', src: null, expiresAt: null, seconds: null, type: null } }).file).toMatchObject({ src: null, expiresAt: null })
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
  // Session 5 N24: + type (null for a voice note).
  const audio = { id: '00000000-0000-4000-8000-0000000000f3', kind: 'AUDIO', src: 'https://example.com/voice?sig=x', expiresAt: '2026-11-30T08:01:00.000Z', type: null }
  // owr-f1-wall (the same one-line fixture fix as owr-f1-s1): `department` (null for an OFFICE face) — a message carries it since
  // owr-s5-20 step 9 (#2431, contract.ts authorDepartment).
  // Session 5 N24: + floorKind (null: a plain message).
  const message = { id: '00000000-0000-4000-8000-0000000000ab', at: '2026-11-30T08:00:00.000Z', face: 'OFFICE', name: null, department: null, kind: 'VOICE', text: '', cut: false, quote: null, mention: null, erased: false, floorKind: null }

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

// ---- session 5 (Owner round 2026-12-17, N24: "a full chat for the team leader") ------------------------------------------------------
describe('session 5 N24 — team rooms, Update / Question, papers, on the contracts', () => {
  const at = '2026-12-17T09:00:00.000Z'
  const base = { id: '00000000-0000-4000-8000-0000000000ac', at, face: 'OFFICE', name: 'Made-up Sam', department: null, kind: 'TEXT', text: 'Made-up: line 2 stops at 16:00', cut: false, files: [], quote: null, mention: null, erased: false }

  it('the list knows TEAM (a team room by its key `team:<teamId>`, its team\'s name)', () => {
    const list = floorChatListContract.response[200]
    const row = { key: 'team:00000000-0000-4000-8000-0000000000a1', kind: 'TEAM', title: 'Made-up Molding', sub: null, basketId: null, picture: null, last: null, lastAt: null }
    expect(list.parse({ chats: [row] }).chats[0]!.kind).toBe('TEAM')
    expect(list.safeParse({ chats: [{ ...row, kind: 'GROUP' }] }).success).toBe(false)
    // A last message says what it is (Update · Question) too.
    const last = { face: 'WORKER', name: 'Made-up Tilde', kind: 'TEXT', text: 'Made-up: is the patch blue?', mention: null, erased: false, at, floorKind: 'QUESTION' }
    expect(list.parse({ chats: [{ ...row, last, lastAt: at }] }).chats[0]!.last!.floorKind).toBe('QUESTION')
  })

  it('a message says what it is: UPDATE, QUESTION or null — always there, nothing else', () => {
    const messages = floorChatMessagesContract.response[200]
    for (const floorKind of ['UPDATE', 'QUESTION', null]) expect(messages.parse({ key: 'everybody', more: false, pinned: null, messages: [{ ...base, floorKind }] }).messages[0]!.floorKind).toBe(floorKind)
    expect(messages.safeParse({ key: 'everybody', more: false, pinned: null, messages: [{ ...base, floorKind: 'ANSWER' }] }).success).toBe(false)
    expect(messages.safeParse({ key: 'everybody', more: false, pinned: null, messages: [base] }).success).toBe(false)
  })

  it('the office writer is a face with at most a first name (no id, no role, no surname field)', () => {
    const keys = propertiesOf(z.toJSONSchema(floorChatMessagesContract.response[200], { io: 'output', unrepresentable: 'any' }))
    expect(keys.filter((key) => /surname|lastName|role|userId|authorId/i.test(key))).toEqual([])
  })

  it('a paper is a FILE with its short type (PDF · DOC · SHEET · TEXT), never its name; a post may carry it', () => {
    const messages = floorChatMessagesContract.response[200]
    const paper = { id: '00000000-0000-4000-8000-0000000000f5', kind: 'FILE', src: 'https://example.com/doc?sig=x', expiresAt: at, seconds: null, type: 'PDF', originalName: 'Made-up order SEED-C1.pdf' }
    const read = messages.parse({ key: 'everybody', more: false, pinned: null, messages: [{ ...base, kind: 'FILE', floorKind: null, files: [paper] }] })
    expect(Object.keys(read.messages[0]!.files[0]!).sort()).toEqual(['expiresAt', 'id', 'kind', 'seconds', 'src', 'type'])
    expect(read.messages[0]!.files[0]!.type).toBe('PDF')
    expect(messages.safeParse({ key: 'everybody', more: false, pinned: null, messages: [{ ...base, kind: 'FILE', floorKind: null, files: [{ ...paper, type: 'ZIP' }] }] }).success).toBe(false)
  })

  // Session 5 N23: a paper of a chat with the brand that waits for the office says so, and only such a paper.
  it('a paper that waits for the office carries `waitsForOffice: true`; no other file has the key', () => {
    const messages = floorChatMessagesContract.response[200]
    const paper = { id: '00000000-0000-4000-8000-0000000000f6', kind: 'FILE', src: null, expiresAt: null, seconds: null, type: 'PDF' }
    const read = (file: Record<string, unknown>) => messages.parse({ key: 'everybody', more: false, pinned: null, messages: [{ ...base, kind: 'FILE', floorKind: null, files: [file] }] }).messages[0]!.files[0]!
    expect(read({ ...paper, waitsForOffice: true })).toEqual({ ...paper, waitsForOffice: true })
    expect(read(paper)).not.toHaveProperty('waitsForOffice')
    expect(() => read({ ...paper, waitsForOffice: false })).toThrow()
  })

  // Session 5 N23 (screens): a paper of the CUSTOMER waits too — the floor is told that one waits, nothing of it; a closed chat says so.
  it('`fileWaits` on a message and on a list row\'s last line, `closed` on a row: only `true`, else absent', () => {
    const messages = floorChatMessagesContract.response[200]
    const read = (more: Record<string, unknown>) => messages.safeParse({ key: 'everybody', more: false, pinned: null, messages: [{ ...base, kind: 'TEXT', floorKind: null, files: [], ...more }] })
    expect(read({ fileWaits: true }).success).toBe(true)
    expect(read({ fileWaits: false }).success).toBe(false)
    const list = floorChatListContract.response[200]
    const last = { face: 'CUSTOMER', name: 'Made-up', kind: 'TEXT', text: '', mention: null, erased: false, at, floorKind: null, fileWaits: true }
    const row = { key: 'bridge:00000000-0000-4000-8000-0000000000f7', kind: 'BRIDGE', title: 'Made-up', sub: 'SEED-C1', basketId: null, picture: null, last, lastAt: at }
    expect(list.parse({ chats: [{ ...row, closed: true }] }).chats[0]).toMatchObject({ closed: true, last: { fileWaits: true } })
    expect(list.parse({ chats: [row] }).chats[0]).not.toHaveProperty('closed')
    expect(list.safeParse({ chats: [{ ...row, closed: false }] }).success).toBe(false)
  })

  it('the post body takes `floorKind` (UPDATE or QUESTION, optional); the upload body is unchanged (a PDF is a content type)', () => {
    const body = floorChatPostContract.body!
    expect(body.parse({ clientEventId: 'made-up-0001', text: 'Made-up', floorKind: 'QUESTION' })).toMatchObject({ floorKind: 'QUESTION' })
    expect(body.parse({ clientEventId: 'made-up-0002', text: 'Made-up' })).not.toHaveProperty('floorKind')
    expect(body.safeParse({ clientEventId: 'made-up-0003', text: 'Made-up', floorKind: 'ANSWER' }).success).toBe(false)
    const upload = floorChatFileContract.body!
    expect(upload.parse({ originalName: 'Made-up.pdf', contentType: 'application/pdf', sizeBytes: 2048, sha256: 'c'.repeat(64) })).toMatchObject({ contentType: 'application/pdf' })
  })

  it('a team room\'s key fits the route\'s key', () => {
    expect(floorChatMessagesContract.params!.parse({ key: 'team:00000000-0000-4000-8000-0000000000a1' })).toEqual({ key: 'team:00000000-0000-4000-8000-0000000000a1' })
  })
})
// ---- end session 5 N24
