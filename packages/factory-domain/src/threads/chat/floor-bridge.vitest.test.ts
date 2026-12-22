import { describe, expect, it } from 'vitest'
import { faceOf, type FacePerson, type FaceReader } from './faces'
import {
  brandPaperWaits,
  bridgeFileReachesFloor,
  bridgeKeyOf,
  cleanShownName,
  FLOOR_BRIDGE_LIMITS,
  FLOOR_MEMBER_ROLE,
  floorFaceKey,
  floorMemberFace,
  floorPaperWaits,
  floorUploadAudiences,
  groupIdOfBridgeKey,
  isFloorFaceKey,
  PAPER_WAITS_WORDS,
  sentByTheFloor,
  showAnswer,
  shownNameProblem,
  suggestedShownName,
} from './floor-bridge'
import { CHAT_REFUSALS } from './words'

/**
 * Session 5 of the Owner round 2026-12-17, wish N23 (Q1 = A: ONE chat the office opens WITH the floor) — the pure rules of a "floor
 * bridge" (floor-bridge.ts): the keys, the shown name, a floor person's face, what of a bridge's files reaches the floor, and the
 * refusal words. Made-up ids and names.
 */

const GROUP = '0190f5c2-0000-7000-8000-0000000000c1'
const MEMBER = '0190f5c2-0000-7000-8000-0000000000d1'
const WORKER = '0190f5c2-0000-7000-8000-0000000000e1'

describe('keys', () => {
  it('a bridge\'s floor chat key is `bridge:<groupId>`; only a uuid after it is a group', () => {
    expect(bridgeKeyOf(GROUP)).toBe(`bridge:${GROUP}`)
    expect(groupIdOfBridgeKey(bridgeKeyOf(GROUP))).toBe(GROUP)
    expect(groupIdOfBridgeKey(`bridge:${GROUP.toUpperCase()}`)).toBe(GROUP)
    for (const raw of ['', 'bridge:', 'bridge:x', GROUP, `bridge:${GROUP} `, `floor:${GROUP}`, 'everybody']) expect(groupIdOfBridgeKey(raw), raw).toBeNull()
  })

  it('a floor person\'s face key is `floor:<member row id>` (never the worker\'s id)', () => {
    expect(floorFaceKey(MEMBER)).toBe(`floor:${MEMBER}`)
    expect(isFloorFaceKey(floorFaceKey(MEMBER))).toBe(true)
    for (const raw of [`u:${MEMBER}`, 'floor:', 'floor:x', `factory:1`, MEMBER]) expect(isFloorFaceKey(raw), raw).toBe(false)
  })
})

describe('the shown name (the only name the brand reads)', () => {
  it('one line, inner spaces as one, no space at either end', () => {
    expect(cleanShownName('  Team   leader ·\n Cutting  ')).toBe('Team leader · Cutting')
    expect(cleanShownName('   ')).toBe('')
  })

  it('1 to 40 characters (the database holds the same)', () => {
    expect(shownNameProblem('')).toMatch(/Say the name/)
    expect(shownNameProblem('x'.repeat(FLOOR_BRIDGE_LIMITS.shownName))).toBeNull()
    expect(shownNameProblem('x'.repeat(FLOOR_BRIDGE_LIMITS.shownName + 1))).toMatch(/at most 40/)
    expect(FLOOR_BRIDGE_LIMITS.shownName).toBe(40)
  })

  it('the suggestion: role words + the department; no department: the role words; never longer than the limit; Italian too', () => {
    const leader = (department: string | null, locale?: 'en' | 'it') => suggestedShownName({ leads: true, department }, locale)
    expect(leader('Cutting')).toBe('Team leader · Cutting')
    expect(leader('  Sewing  line ')).toBe('Team leader · Sewing line')
    expect(leader(null)).toBe('Team leader')
    expect(leader('   ')).toBe('Team leader')
    expect(leader('Taglio', 'it')).toBe('Capo squadra · Taglio')
    const long = leader('A department with a very, very long name indeed')
    expect(long.length).toBe(FLOOR_BRIDGE_LIMITS.shownName)
    expect(long.endsWith('…')).toBe(true)
    expect(shownNameProblem(long)).toBeNull()
  })

  it('a floor person who leads no team is "Floor · <department>" ("Reparto · …"), never "Team leader"', () => {
    expect(suggestedShownName({ leads: false, department: 'Cutting' })).toBe('Floor · Cutting')
    expect(suggestedShownName({ leads: false, department: 'Taglio' }, 'it')).toBe('Reparto · Taglio')
    expect(suggestedShownName({ leads: false, department: null })).toBe('Floor')
    expect(shownNameProblem(suggestedShownName({ leads: false, department: 'A department with a very, very long name indeed' }))).toBeNull()
  })
})

describe('a floor person\'s face (office and portal)', () => {
  it('the shown name, side FACTORY, "Factory floor"; no account: no user id, never hidden, never "you"', () => {
    const face = floorMemberFace({ id: MEMBER, shownName: 'Team leader · Cutting' })
    expect(face).toMatchObject({ key: `floor:${MEMBER}`, userId: null, name: 'Team leader · Cutting', side: 'FACTORY', role: FLOOR_MEMBER_ROLE, company: null, letters: 'TC', hidden: false, you: false })
    expect(FLOOR_MEMBER_ROLE).toEqual({ en: 'Factory floor', it: 'Reparto' })
  })

  it('never the worker\'s id, real name or department — only what the member row gives (its id and the shown name)', () => {
    const text = JSON.stringify(floorMemberFace({ id: MEMBER, shownName: 'Team leader · Cutting' }))
    expect(text).not.toContain(WORKER)
    expect(text).not.toContain('Made-up Omar')
  })

  it('the ONE face rule still gives a floor ACCOUNT no face (a floor person reaches a customer chat only as a bridge member)', () => {
    const office: FaceReader = { door: 'OFFICE', userId: GROUP, partyId: null, companyName: null }
    const floorUser: FacePerson = { userId: WORKER, name: 'Made-up Omar', audience: 'OFFICE', partyId: null, role: null, pooled: false, floor: true }
    expect(faceOf(floorUser, office, () => 1)).toBeNull()
  })
})

describe('what of a bridge\'s files reaches the floor', () => {
  it('a photo or a voice message at once; any other file only with its FLOOR mark; a priced file never', () => {
    expect(bridgeFileReachesFloor({ kind: 'PHOTO', visibility: ['OFFICE', 'PARTNER'], priced: false })).toBe(true)
    expect(bridgeFileReachesFloor({ kind: 'AUDIO', visibility: ['OFFICE', 'PARTNER'], priced: false })).toBe(true)
    expect(bridgeFileReachesFloor({ kind: 'DOCUMENT', visibility: ['OFFICE', 'PARTNER'], priced: false })).toBe(false)
    expect(bridgeFileReachesFloor({ kind: 'DOCUMENT', visibility: ['OFFICE', 'PARTNER', 'FLOOR'], priced: false })).toBe(true)
    expect(bridgeFileReachesFloor({ kind: 'PHOTO', visibility: ['OFFICE', 'PARTNER', 'FLOOR'], priced: true })).toBe(false)
    expect(bridgeFileReachesFloor({ kind: 'DOCUMENT', visibility: ['OFFICE', 'FLOOR'], priced: true })).toBe(false)
    // Session 5 (lead's review, small a): the mark decides, never the ONE site a file can name — floor people of a second site read it too.
    expect(bridgeFileReachesFloor({ kind: 'DOCUMENT', visibility: ['OFFICE', 'PARTNER', 'FLOOR'], priced: false, ...{ floorSiteId: GROUP } })).toBe(true)
  })
})

describe('what of a floor person\'s files reaches the brand (the mirror)', () => {
  it('a photo and a voice message go at once; every other kind is the office\'s and the floor\'s only', () => {
    expect(floorUploadAudiences('PHOTO')).toEqual(['OFFICE', 'FLOOR', 'PARTNER'])
    expect(floorUploadAudiences('AUDIO')).toEqual(['OFFICE', 'FLOOR', 'PARTNER'])
    for (const kind of ['ATTACHMENT', 'DOCUMENT', 'DESIGN', 'a kind of tomorrow']) expect(floorUploadAudiences(kind), kind).toEqual(['OFFICE', 'FLOOR'])
  })

  it('a paper waits while the floor reads it and the brand does not; the office\'s share ends it', () => {
    const paper = { recordType: 'ChatGroup', kind: 'ATTACHMENT' }
    expect(floorPaperWaits({ ...paper, visibility: floorUploadAudiences('ATTACHMENT') })).toBe(true)
    expect(floorPaperWaits({ ...paper, visibility: ['OFFICE', 'FLOOR', 'PARTNER'] })).toBe(false)
    expect(floorPaperWaits({ ...paper, visibility: ['OFFICE', 'PARTNER'] })).toBe(false)
    // The office's own file (no FLOOR mark) waits for nobody.
    expect(floorPaperWaits({ ...paper, visibility: ['OFFICE'] })).toBe(false)
  })

  it('a photo or a voice message never waits, nor a paper of a chat the brand is not in (a basket\'s, a room\'s)', () => {
    expect(floorPaperWaits({ recordType: 'ChatGroup', kind: 'PHOTO', visibility: ['OFFICE', 'FLOOR'] })).toBe(false)
    expect(floorPaperWaits({ recordType: 'ChatGroup', kind: 'AUDIO', visibility: ['OFFICE', 'FLOOR'] })).toBe(false)
    for (const recordType of ['WorkOrder', 'FloorRoom', 'TeamRoom']) expect(floorPaperWaits({ recordType, kind: 'ATTACHMENT', visibility: ['OFFICE', 'FLOOR'] }), recordType).toBe(false)
  })

  it('the mirror: a paper the brand reads waits for the office until it has the FLOOR mark; a priced one, a photo and a voice message never say so', () => {
    const paper = { recordType: 'ChatGroup', kind: 'ATTACHMENT', priced: false }
    expect(brandPaperWaits({ ...paper, visibility: ['OFFICE', 'PARTNER'] })).toBe(true)
    expect(brandPaperWaits({ ...paper, visibility: ['OFFICE', 'PARTNER', 'FLOOR'] })).toBe(false)
    expect(brandPaperWaits({ ...paper, visibility: ['OFFICE'] })).toBe(false)
    expect(brandPaperWaits({ ...paper, visibility: ['OFFICE', 'PARTNER'], priced: true })).toBe(false)
    expect(brandPaperWaits({ ...paper, recordType: 'SalesOrder', visibility: ['OFFICE', 'PARTNER'] })).toBe(false)
    for (const kind of ['PHOTO', 'AUDIO']) expect(brandPaperWaits({ ...paper, kind, visibility: ['OFFICE', 'PARTNER'] }), kind).toBe(false)
  })

  it('the words at each door: the floor in three languages, the office and the brand in two; the brand\'s say nothing of the file', () => {
    for (const locale of ['en', 'it', 'ur'] as const) expect(PAPER_WAITS_WORDS.floor[locale].length, locale).toBeGreaterThan(10)
    for (const locale of ['en', 'it'] as const) {
      expect(PAPER_WAITS_WORDS.office[locale].length, locale).toBeGreaterThan(10)
      expect(PAPER_WAITS_WORDS.portal[locale].length, locale).toBeGreaterThan(10)
      expect(PAPER_WAITS_WORDS.portal[locale]).not.toMatch(/pdf|word|excel|floor|reparto|customer|cliente/i)
    }
  })
})

describe('"Show to the brand" · "Show to the floor": one step on a paper that waits', () => {
  const paper = { recordType: 'ChatGroup', kind: 'ATTACHMENT', priced: false, status: 'AVAILABLE' }
  const FLOORS = { ...paper, visibility: ['OFFICE', 'FLOOR'] }
  const BRANDS = { ...paper, visibility: ['OFFICE', 'PARTNER'] }

  it('a floor paper goes to the brand, the brand\'s to the floor; the other way it is there already', () => {
    expect(showAnswer(FLOORS, 'brand')).toBe('SHOW')
    expect(showAnswer(BRANDS, 'floor')).toBe('SHOW')
    expect(showAnswer(FLOORS, 'floor')).toBe('SHOWN')
    expect(showAnswer(BRANDS, 'brand')).toBe('SHOWN')
    const both = { ...paper, visibility: ['OFFICE', 'PARTNER', 'FLOOR'] }
    expect([showAnswer(both, 'brand'), showAnswer(both, 'floor')]).toEqual(['SHOWN', 'SHOWN'])
  })

  it('a priced file never goes to the floor (the money wall), also when its mark says so already', () => {
    expect(showAnswer({ ...BRANDS, priced: true }, 'floor')).toBe('PRICED')
    expect(showAnswer({ ...FLOORS, priced: true }, 'floor')).toBe('PRICED')
  })

  it('a file that is not ready goes nowhere: uploading, held by the check, deleted, taken out', () => {
    for (const status of ['PENDING_UPLOAD', 'QUARANTINED', 'DELETED', 'REMOVED']) for (const to of ['brand', 'floor'] as const) expect(showAnswer({ ...(to === 'brand' ? FLOORS : BRANDS), status }, to), `${status} ${to}`).toBe('NOT_READY')
  })

  it('the office\'s own file (an office note\'s) and a file of another record do not wait: nothing goes out by this step', () => {
    for (const to of ['brand', 'floor'] as const) expect(showAnswer({ ...paper, visibility: ['OFFICE'] }, to), to).toBe('NOT_WAITING')
    expect(showAnswer({ ...FLOORS, recordType: 'SalesOrder' }, 'brand')).toBe('NOT_WAITING')
    expect(showAnswer({ ...BRANDS, recordType: 'SalesOrder' }, 'floor')).toBe('NOT_WAITING')
  })

  it('a photo and a voice message of the brand are on the floor at once', () => {
    for (const kind of ['PHOTO', 'AUDIO']) expect(showAnswer({ ...BRANDS, kind }, 'floor'), kind).toBe('SHOWN')
  })
})

describe('whose file it is (the brand reads a floor person\'s file under a plain name)', () => {
  const bridge = (visibility: string[]) => ({ recordType: 'ChatGroup', visibility })
  it('a floor person\'s post carries it: the floor\'s, also when the office let it out or took the floor\'s mark off', () => {
    for (const visibility of [['OFFICE', 'FLOOR'], ['OFFICE', 'FLOOR', 'PARTNER'], ['OFFICE', 'PARTNER']]) expect(sentByTheFloor(bridge(visibility), ['WORKER']), visibility.join()).toBe(true)
    expect(sentByTheFloor(bridge(['OFFICE', 'PARTNER']), ['USER', 'WORKER'])).toBe(true)
  })
  it('the brand\'s or the office\'s file keeps its own name, also when the office showed it to the floor', () => {
    expect(sentByTheFloor(bridge(['OFFICE', 'PARTNER', 'FLOOR']), ['PARTY'])).toBe(false)
    expect(sentByTheFloor(bridge(['OFFICE', 'PARTNER']), ['USER'])).toBe(false)
  })
  it('on no message yet: the floor\'s mark says it; a file of no chat group is never one', () => {
    expect(sentByTheFloor(bridge(['OFFICE', 'FLOOR', 'PARTNER']), [])).toBe(true)
    expect(sentByTheFloor(bridge(['OFFICE', 'PARTNER']), [])).toBe(false)
    expect(sentByTheFloor({ recordType: 'SalesOrder', visibility: ['OFFICE', 'FLOOR', 'PARTNER'] }, ['WORKER'])).toBe(false)
  })
})

describe('the refusal words of a bridge (both doors, EN and IT)', () => {
  it('the office keeps who is in it; a customer\'s price words stay out', () => {
    for (const code of ['BRIDGE_OFFICE_PICKS', 'BRIDGE_PRICE', 'BRIDGE_NO_MAIL', 'BRIDGE_FILE_NOT_READY', 'BRIDGE_FILE_NOT_WAITING', 'BRIDGE_FILE_OTHERS'] as const) {
      const words = CHAT_REFUSALS[code]
      for (const door of ['office', 'portal'] as const) {
        expect(words[door].en.length, `${code} ${door}`).toBeGreaterThan(10)
        expect(words[door].it.length, `${code} ${door}`).toBeGreaterThan(10)
      }
    }
    expect(CHAT_REFUSALS.BRIDGE_PRICE.portal.en).toMatch(/prices go in the order chat/)
  })
})
