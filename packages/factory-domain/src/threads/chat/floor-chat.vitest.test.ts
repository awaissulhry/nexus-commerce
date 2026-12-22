import { describe, expect, it } from 'vitest'
import {
  FLOOR_CHAT_WORDS,
  FLOOR_FILE_TYPE_WORDS,
  FLOOR_FILE_TYPES,
  FLOOR_KIND_WORDS,
  FLOOR_KINDS,
  FLOOR_PAPER_TYPES,
  floorFileTypeOf,
  floorKindAllowed,
  floorFileName,
  floorPaperName,
  inTeamOn,
  isFloorKind,
  isFloorReadRoom,
  noteReachesFloor,
  OFFICE_FIRST_NAME_MAX,
  OFFICE_FLOOR_WORDS,
  officeFirstName,
  officeLabel,
  openQuestions,
  TEAM_ROOM_WORDS,
  teamIdOfTeamKey,
  teamKeyOf,
} from './floor-chat'
import { bridgeKeyOf, groupIdOfBridgeKey } from './floor-bridge'

/**
 * Session 5 of the Owner round 2026-12-17, wish N24 — the pure rules of the floor chat's new parts (floor-chat.ts): the team room's key,
 * the office writer's first name, Update / Question and the questions that wait, the papers the floor takes, the rooms the floor reads,
 * and the words. Made-up ids and names.
 */

const TEAM = '0190f5c2-0000-7000-8000-0000000000a1'

describe('the team room key', () => {
  it('is `team:<teamId>`; only a uuid after it is a team; it never reads as a bridge key (and back)', () => {
    expect(teamKeyOf(TEAM)).toBe(`team:${TEAM}`)
    expect(teamIdOfTeamKey(`team:${TEAM}`)).toBe(TEAM)
    expect(teamIdOfTeamKey(`team:${TEAM.toUpperCase()}`)).toBe(TEAM)
    for (const key of ['team:', 'team:abc', `team:${TEAM}x`, `Team:${TEAM}`, TEAM, 'everybody', bridgeKeyOf(TEAM)]) expect(teamIdOfTeamKey(key), key).toBeNull()
    expect(groupIdOfBridgeKey(teamKeyOf(TEAM))).toBeNull()
    expect(teamKeyOf(TEAM).length).toBeLessThanOrEqual(64)
  })
  it('a member is in the team from the first day to the last one, both counted', () => {
    expect(inTeamOn({ since: '2026-12-01', until: null }, '2026-12-17')).toBe(true)
    expect(inTeamOn({ since: '2026-12-17', until: '2026-12-17' }, '2026-12-17')).toBe(true)
    expect(inTeamOn({ since: '2026-12-18', until: null }, '2026-12-17')).toBe(false)
    expect(inTeamOn({ since: '2026-12-01', until: '2026-12-16' }, '2026-12-17')).toBe(false)
  })
})

describe('the rooms the floor reads (the money wall)', () => {
  it('"Floor · everybody" and a team room are read by the floor; a work order only with "For the floor"; any other record never', () => {
    expect(isFloorReadRoom('FloorRoom')).toBe(true)
    expect(isFloorReadRoom('TeamRoom')).toBe(true)
    for (const type of ['WorkOrder', 'ChatGroup', 'SalesOrder', 'Team']) expect(isFloorReadRoom(type), type).toBe(false)
    expect(noteReachesFloor('FloorRoom', false)).toBe(true)
    expect(noteReachesFloor('TeamRoom', false)).toBe(true)
    expect(noteReachesFloor('WorkOrder', false)).toBe(false)
    expect(noteReachesFloor('WorkOrder', true)).toBe(true)
    expect(noteReachesFloor('SalesOrder', false)).toBe(false)
  })
})

describe('the office writer on the floor', () => {
  it('reads the first word of the display name only, cut to the limit; none → "Office" alone', () => {
    expect(officeFirstName('Made-up Sam Sales')).toBe('Made-up')
    expect(officeFirstName('  Sam   Sales ')).toBe('Sam')
    expect(officeFirstName('Mario')).toBe('Mario')
    expect(officeFirstName('')).toBeNull()
    expect(officeFirstName('   ')).toBeNull()
    expect(officeFirstName(null)).toBeNull()
    const long = officeFirstName('A'.repeat(40) + ' Rossi')!
    expect(long.length).toBe(OFFICE_FIRST_NAME_MAX)
    expect(long.endsWith('…')).toBe(true)
    expect(officeLabel('Sam')).toBe('Office · Sam')
    expect(officeLabel('Sam', 'it')).toBe('Ufficio · Sam')
    expect(officeLabel(null)).toBe('Office')
    expect(officeLabel(null, 'ur')).toBe('دفتر')
  })
})

describe('Update / Question', () => {
  it('two kinds, with words in the floor\'s three languages', () => {
    expect([...FLOOR_KINDS]).toEqual(['UPDATE', 'QUESTION'])
    expect(isFloorKind('UPDATE')).toBe(true)
    expect(isFloorKind('question')).toBe(false)
    expect(isFloorKind(null)).toBe(false)
    for (const kind of FLOOR_KINDS) for (const locale of ['en', 'it', 'ur'] as const) expect(FLOOR_KIND_WORDS[kind][locale].length, `${kind}.${locale}`).toBeGreaterThan(0)
  })
  it('a floor kind only in a conversation of the floor (the database\'s Message_floor_kind)', () => {
    expect(floorKindAllowed({ recordType: 'FloorRoom', forFloor: false, isBridge: false })).toBe(true)
    expect(floorKindAllowed({ recordType: 'TeamRoom', forFloor: false, isBridge: false })).toBe(true)
    expect(floorKindAllowed({ recordType: 'WorkOrder', forFloor: true, isBridge: false })).toBe(true)
    expect(floorKindAllowed({ recordType: 'WorkOrder', forFloor: false, isBridge: false })).toBe(false)
    expect(floorKindAllowed({ recordType: 'ChatGroup', forFloor: false, isBridge: true })).toBe(true)
    expect(floorKindAllowed({ recordType: 'ChatGroup', forFloor: false, isBridge: false })).toBe(false)
    expect(floorKindAllowed({ recordType: 'SalesOrder', forFloor: false, isBridge: true })).toBe(false)
  })
  it('a QUESTION waits until an office person writes in the chat after it; an UPDATE, a plain post and the office\'s own never wait', () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 17, 9, minute))
    const q1 = { id: 'a1', at: at(1), authorKind: 'WORKER', floorKind: 'QUESTION' }
    const u1 = { id: 'a2', at: at(2), authorKind: 'WORKER', floorKind: 'UPDATE' }
    const office = { id: 'a3', at: at(3), authorKind: 'USER', floorKind: null }
    const q2 = { id: 'a4', at: at(4), authorKind: 'SYSTEM', floorKind: 'QUESTION' }
    const worker = { id: 'a5', at: at(5), authorKind: 'WORKER', floorKind: null }
    const officeQuestion = { id: 'a6', at: at(6), authorKind: 'USER', floorKind: 'QUESTION' }
    expect(openQuestions([q1, u1]).map((row) => row.id)).toEqual(['a1'])
    expect(openQuestions([office, q1, u1]).map((row) => row.id)).toEqual([])
    // A floor answer is no answer of the office's: the question still waits.
    expect(openQuestions([worker, q2, q1, u1, office]).map((row) => row.id)).toEqual(['a4'])
    expect(openQuestions([q1, officeQuestion]).map((row) => row.id)).toEqual([])
    // Same moment: the id decides (as the chat's own order).
    const same = { id: 'a0', at: at(1), authorKind: 'USER', floorKind: null }
    expect(openQuestions([q1, same]).map((row) => row.id)).toEqual(['a1'])
    expect(openQuestions([]).length).toBe(0)
  })
})

describe('the papers the floor chat takes', () => {
  it('PDF, Word/Writer, Excel/Calc, CSV and plain text, by their type (any case, parameters dropped); never a design file or a page', () => {
    expect(floorFileTypeOf('application/pdf')).toBe('PDF')
    expect(floorFileTypeOf(' Application/PDF; name=x ')).toBe('PDF')
    expect(floorFileTypeOf('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('DOC')
    expect(floorFileTypeOf('application/vnd.oasis.opendocument.spreadsheet')).toBe('SHEET')
    expect(floorFileTypeOf('text/csv')).toBe('SHEET')
    expect(floorFileTypeOf('text/plain; charset=utf-8')).toBe('TEXT')
    for (const type of ['image/jpeg', 'audio/webm', 'video/mp4', 'text/html', 'image/svg+xml', 'application/postscript', 'application/zip', 'application/javascript']) expect(floorFileTypeOf(type), type).toBeNull()
    for (const type of Object.values(FLOOR_PAPER_TYPES)) expect(FLOOR_FILE_TYPES).toContain(type)
  })
  it('is served under a plain name with its ending, never the uploaded name', () => {
    expect(floorPaperName('application/pdf')).toBe('document.pdf')
    expect(floorPaperName('text/csv')).toBe('sheet.csv')
    expect(floorPaperName('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe('sheet.xlsx')
    expect(floorPaperName('application/unknown')).toBe('document')
    for (const type of Object.keys(FLOOR_PAPER_TYPES)) expect(floorPaperName(type), type).not.toBe('document')
  })
  it('any floor file has a plain name: what it is and its ending (the brand reads only this)', () => {
    expect(floorFileName('image/jpeg')).toBe('photo.jpg')
    expect(floorFileName(' Image/PNG ')).toBe('photo.png')
    expect(floorFileName('audio/webm;codecs=opus')).toBe('voice-message.webm')
    expect(floorFileName('audio/mp4')).toBe('voice-message.m4a')
    expect(floorFileName('application/pdf')).toBe('document.pdf')
    expect(floorFileName('constructor')).toBe('document')
  })
})

describe('the words', () => {
  it('the floor\'s in English, Italian and Urdu; the office\'s in English and Italian; none empty, none names money', () => {
    for (const [code, words] of Object.entries({ ...FLOOR_CHAT_WORDS, ...FLOOR_FILE_TYPE_WORDS, TEAM_ROOM: TEAM_ROOM_WORDS })) {
      for (const locale of ['en', 'it', 'ur'] as const) expect(words[locale].trim().length, `${code}.${locale}`).toBeGreaterThan(0)
    }
    for (const [code, words] of Object.entries(OFFICE_FLOOR_WORDS)) {
      for (const locale of ['en', 'it'] as const) expect(words[locale].trim().length, `${code}.${locale}`).toBeGreaterThan(0)
      expect(words.en).not.toMatch(/[€$£]\s*\d/u)
    }
  })
})
