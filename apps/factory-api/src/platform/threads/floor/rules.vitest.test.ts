import { describe, expect, it } from 'vitest'
import { ASK_TO } from '@nexus/factory-domain/production/baskets/signals'
import { CHAT_ASK_CODE, chatFileKindOf, EVERYBODY_KEY, excerptAround, excerptOf, FLOOR_CHAT_LIMITS, FLOOR_MENTIONS, FLOOR_SEARCH_KINDS, floorChatKeyOf, floorChatOrder, floorFaceOf, keyTextOf, messageKindOf, searchHit, searchWordsOf, voiceSecondsKept } from './rules'
// Session 5 (Owner round 2026-12-17, N23): a chat with the brand the office opened with the floor (`bridge:<groupId>`).
import { bridgeFaceOf, FLOOR_CHAT_REFUSALS, FLOOR_FACES } from './rules'
// Session 5 (Owner round 2026-12-17, N24): team rooms and papers.
import { bridgeTitleOnFloor, CHAT_FILE_KINDS, holdsName, keptFileName } from './rules'
import { FLOOR_PAPER_TYPES } from '@nexus/factory-domain/threads/chat/floor-chat'
import { FILE_KINDS, KIND_RULES } from '../../files/rules'

/**
 * owr-s5-1 — the floor chat's pure rules (written, not run: Owner rule, checks at the end). The list order is the prototype's
 * floorThreads; the faces are the ONE allow-list ("You" / "Office" / a name only where the site names workers / nameless).
 */

const reader = { actorId: '00000000-0000-4000-8000-000000000001', namesWorkers: true }

describe('keys', () => {
  it('"everybody" is the room; a uuid is a basket; anything else is no chat', () => {
    expect(floorChatKeyOf(EVERYBODY_KEY)).toEqual({ kind: 'EVERYBODY' })
    expect(floorChatKeyOf('00000000-0000-4000-8000-0000000000aa')).toEqual({ kind: 'BASKET', bundleId: '00000000-0000-4000-8000-0000000000aa' })
    for (const raw of ['', 'Everybody', 'B-0405', 'everybody ', '../x']) expect(floorChatKeyOf(raw), raw).toBeNull()
    expect(keyTextOf({ kind: 'EVERYBODY' })).toBe('everybody')
    expect(keyTextOf({ kind: 'BASKET', bundleId: 'b1' })).toBe('b1')
  })

  it('session 5 N23: `bridge:<groupId>` is a chat with the brand; any other `bridge:` is no chat; the key goes back as it came', () => {
    const group = '00000000-0000-4000-8000-0000000000bb'
    expect(floorChatKeyOf(`bridge:${group}`)).toEqual({ kind: 'BRIDGE', groupId: group })
    expect(floorChatKeyOf(`bridge:${group.toUpperCase()}`)).toEqual({ kind: 'BRIDGE', groupId: group })
    for (const raw of ['bridge:', 'bridge:x', `bridge:${group}x`, `Bridge:${group}`, `bridge: ${group}`, `bridge:${group}/..`]) expect(floorChatKeyOf(raw), raw).toBeNull()
    expect(keyTextOf({ kind: 'BRIDGE', groupId: group })).toBe(`bridge:${group}`)
    // The key fits the route's 64 characters.
    expect(keyTextOf({ kind: 'BRIDGE', groupId: group }).length).toBeLessThanOrEqual(64)
  })

  it('session 5 N24: `team:<teamId>` is a team\'s room; any other `team:` is no chat; the key goes back as it came', () => {
    const team = '00000000-0000-4000-8000-0000000000cc'
    expect(floorChatKeyOf(`team:${team}`)).toEqual({ kind: 'TEAM', teamId: team })
    expect(floorChatKeyOf(`team:${team.toUpperCase()}`)).toEqual({ kind: 'TEAM', teamId: team })
    for (const raw of ['team:', 'team:x', `team:${team}x`, `Team:${team}`, `team: ${team}`]) expect(floorChatKeyOf(raw), raw).toBeNull()
    expect(keyTextOf({ kind: 'TEAM', teamId: team })).toBe(`team:${team}`)
    expect(keyTextOf({ kind: 'TEAM', teamId: team }).length).toBeLessThanOrEqual(64)
    // A bare uuid stays a basket's key.
    expect(floorChatKeyOf(team)).toEqual({ kind: 'BASKET', bundleId: team })
  })

  it('session 5 N24: the @ is refused in a team room, in words (the team reads it already)', () => {
    expect(FLOOR_CHAT_REFUSALS.NO_MENTION_TEAM.code).toBe('NO_MENTION_TEAM')
    expect(FLOOR_CHAT_REFUSALS.NO_MENTION_TEAM.message.length).toBeGreaterThan(0)
    expect(FLOOR_CHAT_REFUSALS.NOT_A_CHAT_FILE.message).toMatch(/PDF/)
  })
})

describe('faces — the floor allow-list', () => {
  it('the reader\'s own is "You", without a name', () => {
    expect(floorFaceOf({ authorKind: 'WORKER', authorId: reader.actorId, authorName: 'Made-up Omar' }, reader)).toEqual({ face: 'YOU', name: null })
  })

  // Pin moved (session 5 N24, to the new truth: "Office · <first name>"): an office person is "Office" with their FIRST name only.
  it('an office person is "Office" with the first word of their name only; the system\'s own note is "Office", nameless', () => {
    expect(floorFaceOf({ authorKind: 'USER', authorId: 'u1', authorName: 'Made-up Sam Sales' }, reader)).toEqual({ face: 'OFFICE', name: 'Made-up' })
    expect(floorFaceOf({ authorKind: 'USER', authorId: 'u1', authorName: 'Sam Sales' }, reader)).toEqual({ face: 'OFFICE', name: 'Sam' })
    expect(floorFaceOf({ authorKind: 'USER', authorId: 'u1', authorName: null }, reader)).toEqual({ face: 'OFFICE', name: null })
    expect(floorFaceOf({ authorKind: 'USER', authorId: 'u1', authorName: '   ' }, reader)).toEqual({ face: 'OFFICE', name: null })
    expect(floorFaceOf({ authorKind: 'SYSTEM', authorId: null, authorName: null }, reader)).toEqual({ face: 'OFFICE', name: null })
  })

  it('another worker: the name only where the site names workers; else nameless', () => {
    expect(floorFaceOf({ authorKind: 'WORKER', authorId: 'w2', authorName: 'Made-up Tilde' }, reader)).toEqual({ face: 'WORKER', name: 'Made-up Tilde' })
    expect(floorFaceOf({ authorKind: 'WORKER', authorId: 'w2', authorName: 'Made-up Tilde' }, { ...reader, namesWorkers: false })).toEqual({ face: 'FLOOR', name: null })
    expect(floorFaceOf({ authorKind: 'WORKER', authorId: 'w2', authorName: null }, reader)).toEqual({ face: 'FLOOR', name: null })
  })

  it('a station\'s message is nameless: never its code', () => {
    expect(floorFaceOf({ authorKind: 'SYSTEM', authorId: null, authorName: 'SEW-01' }, reader)).toEqual({ face: 'FLOOR', name: null })
  })

  it('no face ever carries an id', () => {
    for (const author of [
      { authorKind: 'WORKER', authorId: reader.actorId, authorName: 'x' },
      { authorKind: 'WORKER', authorId: 'w2', authorName: 'y' },
      { authorKind: 'USER', authorId: 'u1', authorName: 'z' },
      { authorKind: 'SYSTEM', authorId: null, authorName: 'SEW-01' },
    ]) expect(Object.keys(floorFaceOf(author, reader)).sort()).toEqual(['face', 'name'])
  })
})

// ---- session 5 (Owner round 2026-12-17, N23; Q1 = A): a chat with the brand (a bridge) ------------------------------------------------
describe('session 5 N23 — the faces of a chat with the brand', () => {
  const me = { actorId: reader.actorId }

  it('the reader\'s own post is "You"; another floor person of the chat reads by the name the brand reads too (written on the post)', () => {
    expect(bridgeFaceOf({ authorKind: 'WORKER', authorId: reader.actorId, authorName: 'Team leader · Cutting' }, me)).toEqual({ face: 'YOU', name: null })
    expect(bridgeFaceOf({ authorKind: 'WORKER', authorId: 'w2', authorName: 'Team leader · Sewing' }, me)).toEqual({ face: 'WORKER', name: 'Team leader · Sewing' })
    expect(bridgeFaceOf({ authorKind: 'WORKER', authorId: 'w2', authorName: null }, me)).toEqual({ face: 'FLOOR', name: null })
  })

  // Pin moved (session 5 N24, to the new truth): the office writer is "Office · <first name>" in a chat with the brand too.
  it('a person of the brand is CUSTOMER by the name they post under; the office is "Office" with a first name, the system nameless', () => {
    expect(bridgeFaceOf({ authorKind: 'PARTY', authorId: null, authorName: 'Made-up Bea Buyer' }, me)).toEqual({ face: 'CUSTOMER', name: 'Made-up Bea Buyer' })
    expect(bridgeFaceOf({ authorKind: 'USER', authorId: 'u1', authorName: 'Sam Sales' }, me)).toEqual({ face: 'OFFICE', name: 'Sam' })
    expect(bridgeFaceOf({ authorKind: 'SYSTEM', authorId: null, authorName: null }, me)).toEqual({ face: 'OFFICE', name: null })
  })

  it('no face ever carries an id; CUSTOMER is a face of the contract', () => {
    for (const author of [
      { authorKind: 'WORKER', authorId: reader.actorId, authorName: 'x' },
      { authorKind: 'WORKER', authorId: 'w2', authorName: 'y' },
      { authorKind: 'PARTY', authorId: null, authorName: 'z' },
      { authorKind: 'USER', authorId: 'u1', authorName: 'q' },
    ]) {
      const face = bridgeFaceOf(author, me)
      expect(Object.keys(face).sort()).toEqual(['face', 'name'])
      expect(FLOOR_FACES).toContain(face.face)
    }
  })

  it('the refusals of a chat with the brand say what to do, in words', () => {
    expect(FLOOR_CHAT_REFUSALS.NAMES_OTHER_CUSTOMER.code).toBe('NAMES_OTHER_CUSTOMER')
    expect(FLOOR_CHAT_REFUSALS.NO_MENTION_HERE.code).toBe('NO_MENTION_HERE')
    for (const refusal of [FLOOR_CHAT_REFUSALS.NAMES_OTHER_CUSTOMER, FLOOR_CHAT_REFUSALS.NO_MENTION_HERE]) expect(JSON.stringify(refusal)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/)
  })
})

describe('the list order (prototype floorThreads)', () => {
  it('"Floor · everybody" first, then the newest talk; a chat with no message after every chat with one; equal ones keep their order', () => {
    const rows = [
      { key: 'b-quiet-1', kind: 'BASKET' as const, lastAt: null },
      { key: 'b-old', kind: 'BASKET' as const, lastAt: '2026-11-30T08:00:00.000Z' },
      { key: 'everybody', kind: 'EVERYBODY' as const, lastAt: null },
      { key: 'b-new', kind: 'BASKET' as const, lastAt: '2026-11-30T09:30:00.000Z' },
      { key: 'b-quiet-2', kind: 'BASKET' as const, lastAt: null },
    ]
    expect(floorChatOrder(rows).map((row) => row.key)).toEqual(['everybody', 'b-new', 'b-old', 'b-quiet-1', 'b-quiet-2'])
  })

  it('"Floor · everybody" stays first even when a basket talked later', () => {
    const rows = [
      { key: 'b1', kind: 'BASKET' as const, lastAt: '2026-11-30T10:00:00.000Z' },
      { key: 'everybody', kind: 'EVERYBODY' as const, lastAt: '2026-11-29T10:00:00.000Z' },
    ]
    expect(floorChatOrder(rows)[0]!.key).toBe('everybody')
  })

  // Session 5 N24 (the design's floor-chats list: "My team" under the brand chats, the factory's after): the team rooms come right after
  // "Floor · everybody", newest talk first among them, whatever the baskets and bridges say.
  it('session 5 N24: the team rooms right after "Floor · everybody", then the rest by their last message', () => {
    const rows = [
      { key: 'b1', kind: 'BASKET' as const, lastAt: '2026-12-17T10:00:00.000Z' },
      { key: 'team:b', kind: 'TEAM' as const, lastAt: null },
      { key: 'bridge:x', kind: 'BRIDGE' as const, lastAt: '2026-12-17T11:00:00.000Z' },
      { key: 'everybody', kind: 'EVERYBODY' as const, lastAt: null },
      { key: 'team:a', kind: 'TEAM' as const, lastAt: '2026-12-17T08:00:00.000Z' },
    ]
    expect(floorChatOrder(rows).map((row) => row.key)).toEqual(['everybody', 'team:a', 'team:b', 'bridge:x', 'b1'])
  })
})

describe('what a message is', () => {
  // Session 5 N24: + a paper (FILE) after a photo.
  it('voice before photo before a paper before words', () => {
    expect(messageKindOf(['PHOTO', 'AUDIO'])).toBe('VOICE')
    expect(messageKindOf(['PHOTO'])).toBe('PHOTO')
    expect(messageKindOf(['FILE', 'PHOTO'])).toBe('PHOTO')
    expect(messageKindOf(['FILE'])).toBe('FILE')
    expect(messageKindOf([])).toBe('TEXT')
  })

  // Pin moved (session 5 N24, to the new truth: "PDF and other files are allowed in floor chats"): a paper is an ATTACHMENT.
  it('the chat takes a picture, a sound or a paper (PDF, Word/Excel, CSV, text) — never a video, a design file or a page', () => {
    expect(chatFileKindOf('image/jpeg')).toBe('PHOTO')
    expect(chatFileKindOf(' Audio/WebM ')).toBe('AUDIO')
    for (const type of ['application/pdf', 'text/plain', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']) expect(chatFileKindOf(type), type).toBe('ATTACHMENT')
    for (const type of ['video/mp4', 'text/html', 'application/postscript', 'application/zip', 'application/javascript']) expect(chatFileKindOf(type), type).toBeNull()
  })

  it('session 5 N24: every paper the chat takes is one the files platform takes as an ATTACHMENT (its KIND_RULES)', () => {
    for (const type of Object.keys(FLOOR_PAPER_TYPES)) expect(KIND_RULES.ATTACHMENT.contentTypes, type).toContain(type)
    for (const kind of CHAT_FILE_KINDS) expect(FILE_KINDS).toContain(kind)
  })

  it('an excerpt is one line, cut with "…" at its length', () => {
    expect(excerptOf('a\n b   c')).toBe('a b c')
    const long = 'x'.repeat(FLOOR_CHAT_LIMITS.excerpt + 10)
    expect(excerptOf(long)).toHaveLength(FLOOR_CHAT_LIMITS.excerpt)
    expect(excerptOf(long).endsWith('…')).toBe(true)
  })
})

describe('the @ — two roles, each sends an ask its role answers', () => {
  it('Designer · Team leader, never a person; the ask code is answered by that role (signals ASK_TO)', () => {
    expect([...FLOOR_MENTIONS]).toEqual(['DESIGNER', 'TEAM_LEADER'])
    for (const role of FLOOR_MENTIONS) expect(ASK_TO[CHAT_ASK_CODE[role]], role).toBe(role)
  })

  it('a voice message runs at most two minutes (the floor call rule)', () => {
    expect(FLOOR_CHAT_LIMITS.voiceSeconds).toBe(120)
  })
})

// ---- owr-s5-7 step 3 (prototype chat.js:80-104: chatSearching, chatHits, markQ; :93 the floor's "Find in" chips) ------------------
describe('owr-s5-7 — search, pure', () => {
  it('the words: trimmed, cut at the search length; spaces alone are no words', () => {
    expect(searchWordsOf('  patch  ')).toBe('patch')
    expect(searchWordsOf('   ')).toBeNull()
    expect(searchWordsOf(undefined)).toBeNull()
    expect(searchWordsOf(null)).toBeNull()
    expect(searchWordsOf('x'.repeat(300))).toHaveLength(FLOOR_CHAT_LIMITS.searchWords)
  })

  // Pin moved (session 5 N24, to the new truth): the floor chat carries papers now, so "Files" (FILE) is a search kind.
  it('the floor filters on PHOTO, VOICE and FILE (KIND_F without "@ You")', () => {
    expect([...FLOOR_SEARCH_KINDS]).toEqual(['PHOTO', 'VOICE', 'FILE'])
  })

  it('a hit: the words in the text in any case, and the kind when one is picked (chatHits)', () => {
    const photo = { text: 'Made-up: the LEFT sleeve patch', kind: 'PHOTO' as const }
    expect(searchHit(photo, { q: 'left sleeve', kind: null })).toBe(true)
    expect(searchHit(photo, { q: 'right', kind: null })).toBe(false)
    expect(searchHit(photo, { q: null, kind: 'PHOTO' })).toBe(true)
    expect(searchHit(photo, { q: null, kind: 'VOICE' })).toBe(false)
    expect(searchHit(photo, { q: 'patch', kind: 'PHOTO' })).toBe(true)
    expect(searchHit({ text: '', kind: 'VOICE' }, { q: null, kind: 'VOICE' })).toBe(true)
    // % and _ are plain letters here (the database's ILIKE may take them loosely: this is the exact check).
    expect(searchHit({ text: 'Made-up: 50% done', kind: 'TEXT' }, { q: '50%', kind: null })).toBe(true)
    expect(searchHit({ text: 'Made-up: 50 done', kind: 'TEXT' }, { q: '50%', kind: null })).toBe(false)
    expect(searchHit({ text: 'Made-up: axb', kind: 'TEXT' }, { q: 'a_b', kind: null })).toBe(false)
  })

  it('the words around the hit (markQ): from 22 characters before it with "…", cut at the excerpt length; no words: the start', () => {
    expect(excerptAround('Made-up: the patch is late', 'patch')).toBe('Made-up: the patch is late')
    const long = `${'a'.repeat(60)} the patch ${'b'.repeat(200)}`
    const around = excerptAround(long, 'patch')
    expect(around.startsWith('…')).toBe(true)
    expect(around.length).toBe(FLOOR_CHAT_LIMITS.excerpt)
    expect(around.endsWith('…')).toBe(true)
    expect(around).toContain('the patch')
    expect(around.indexOf('patch')).toBe(23)
    expect(excerptAround('Made-up:   two\n lines', null)).toBe('Made-up: two lines')
    expect(excerptAround('x'.repeat(200), null)).toHaveLength(FLOOR_CHAT_LIMITS.excerpt)
  })
})
// ---- end owr-s5-7 step 3

// ---- owr-s5-9 step 2 (prototype chat.js:90 hitRow: "Voice · 0:06") --------------------------------------------------------------
describe('owr-s5-9 — the length a voice note keeps', () => {
  it('whole seconds, 1 to 120 (the CHECK StoredFile_durationSeconds_voice): a part of a second counts as one, the rest rounds', () => {
    expect(voiceSecondsKept(6)).toBe(6)
    expect(voiceSecondsKept(6.4)).toBe(6)
    expect(voiceSecondsKept(6.5)).toBe(7)
    expect(voiceSecondsKept(0.2)).toBe(1)
    expect(voiceSecondsKept(1)).toBe(1)
    expect(voiceSecondsKept(119.6)).toBe(120)
    expect(voiceSecondsKept(120)).toBe(120)
    expect(FLOOR_CHAT_LIMITS.voiceSeconds).toBe(120)
  })

  it('a length the device did not say keeps none (never made up); one past the limit is kept at the limit (the uploads refuse it first)', () => {
    for (const none of [undefined, 0, -3, Number.NaN, Number.POSITIVE_INFINITY]) expect(voiceSecondsKept(none), String(none)).toBeNull()
    expect(voiceSecondsKept(121)).toBe(120)
    expect(voiceSecondsKept(600)).toBe(120)
  })
})
// ---- end owr-s5-9 step 2

describe('session 5 N23, lead\'s review — the name a floor upload is kept under', () => {
  it('in a chat with the brand the server names a photo and a voice message; a paper keeps its own for the office', () => {
    const sent = 'Made-up Other Brand.x'
    expect(keptFileName({ kind: 'PHOTO', contentType: 'image/jpeg', originalName: sent }, true)).toBe('photo.jpg')
    expect(keptFileName({ kind: 'AUDIO', contentType: 'audio/webm', originalName: sent }, true)).toBe('voice-message.webm')
    expect(keptFileName({ kind: 'ATTACHMENT', contentType: 'application/pdf', originalName: sent }, true)).toBe(sent)
  })
  it('in a room or a basket\'s chat every file keeps the sent name (no brand reads there)', () => {
    for (const kind of CHAT_FILE_KINDS) expect(keptFileName({ kind, contentType: 'image/jpeg', originalName: 'bench.jpg' }, false), kind).toBe('bench.jpg')
  })
})

describe('session 5 N23, lead\'s review — the title of a chat with the brand on the floor', () => {
  const brand = { legalName: 'Made-up Racing S.r.l.', tradeName: 'Café Moto' }
  it('the customer\'s legal or trade name in it: no title (the floor\'s page writes the CODE and the order, or "All orders")', () => {
    for (const name of ['Made-up Racing — floor', 'Made-up Racing S.r.l. — reparto', 'made up RACING 2027', 'MADEUP-RACING', 'Suits for Cafe  Moto — floor', 'cafémoto', 'Tutti gli ordini Café Moto — reparto']) expect(bridgeTitleOnFloor(name, brand), name).toBeNull()
  })
  it('any other name is read as the office typed it', () => {
    for (const name of ['All orders — floor', 'Tutti gli ordini — reparto', 'Knee sliders 2027 — floor', 'Racing suits — floor', 'Moto gloves — floor']) expect(bridgeTitleOnFloor(name, brand), name).toBe(name)
    expect(bridgeTitleOnFloor('Gloves — floor', { legalName: 'Made-up Racing S.r.l.', tradeName: null })).toBe('Gloves — floor')
  })
  it('a short name counts only as whole words; a name in another script too; nobody\'s name is never found', () => {
    expect(holdsName('AGV gloves', 'AGV')).toBe(true)
    expect(holdsName('a.g.v. gloves', 'AGV')).toBe(true)
    expect(holdsName('Bagvest 2027', 'AGV')).toBe(false)
    expect(holdsName('دستانے لاہور موٹو', 'لاہور موٹو')).toBe(true)
    expect(holdsName('Gloves', '')).toBe(false)
    expect(holdsName('Gloves', null)).toBe(false)
  })
  it('a customer that cannot be read: no title at all (fails closed)', () => {
    expect(bridgeTitleOnFloor('Knee sliders 2027 — floor', undefined)).toBeNull()
  })
})
