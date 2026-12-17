import { describe, expect, it } from 'vitest'
import { kindOfChat, lastLineKindOf, tabShows } from './conversations'
import { faceOf, FACE_TONES, hiddenFace, lettersOf, toneOf, type FacePerson, type FaceReader } from './faces'
import { FACTORY_ROLE } from './words'

/** owr-s1-1 step 2: THE one face rule (office names · portal "The factory" · never the floor) and the chat list's pure rules. Made-up ids. */

const BRAND_A = '0190f5c2-0000-7000-8000-0000000000a1'
const BRAND_B = '0190f5c2-0000-7000-8000-0000000000b1'
const ANNA = '0190f5c2-0000-7000-8000-00000000a001'
const MARCO = '0190f5c2-0000-7000-8000-00000000b002'
const GIULIA = '0190f5c2-0000-7000-8000-00000000c003'
const PIA = '0190f5c2-0000-7000-8000-00000000d004'

const office: FaceReader = { door: 'OFFICE', userId: MARCO, partyId: null, companyName: null, customerNames: new Map([[BRAND_A, 'Brand Alpha']]) }
const portalA: FaceReader = { door: 'PORTAL', userId: ANNA, partyId: BRAND_A, companyName: 'Made-up Factory', customerNames: new Map([[BRAND_A, 'Brand Alpha']]) }
const factoryPerson = (userId: string, name: string, pooled: boolean): FacePerson => ({ userId, name, audience: 'OFFICE', partyId: null, role: null, pooled })
const portalPerson = (userId: string, name: string, partyId: string): FacePerson => ({ userId, name, audience: 'PARTNER', partyId, role: { en: 'Buyer', it: 'Buyer' }, pooled: false })
let counter = 0
const next = () => ++counter

describe('the face rule', () => {
  it('a factory person not in the pool is hidden on the portal', () => {
    const face = faceOf(factoryPerson(MARCO, 'Marco Rossi', false), portalA, next)!
    expect(face).toMatchObject({ userId: null, name: null, side: 'FACTORY', hidden: true, tone: 'slate', letters: 'F', company: 'Made-up Factory' })
    expect(face.key).toMatch(/^factory:\d+$/)
    expect(JSON.stringify(face)).not.toContain(MARCO)
    expect(JSON.stringify(face)).not.toContain('Marco')
    // Given to the customer: the name, the factory's company.
    expect(faceOf(factoryPerson(GIULIA, 'Giulia Verdi', true), portalA, next)).toMatchObject({ key: `u:${GIULIA}`, userId: GIULIA, name: 'Giulia Verdi', hidden: false, company: 'Made-up Factory', role: FACTORY_ROLE })
  })

  it('a SYSTEM author is hidden on the portal', () => {
    expect(hiddenFace(0, portalA)).toMatchObject({ key: 'factory:0', userId: null, name: null, hidden: true, role: FACTORY_ROLE })
  })

  it('an office reader sees every name', () => {
    expect(faceOf(factoryPerson(GIULIA, 'Giulia Verdi', false), office, next)).toMatchObject({ name: 'Giulia Verdi', hidden: false, side: 'FACTORY', company: null })
    expect(faceOf(portalPerson(ANNA, 'Anna Bianchi', BRAND_A), office, next)).toMatchObject({ name: 'Anna Bianchi', side: 'CUSTOMER', company: 'Brand Alpha', hidden: false })
    expect(faceOf(factoryPerson(MARCO, 'Marco Rossi', false), office, next)!.you).toBe(true)
  })

  // Session 5 N23 (Owner round 2026-12-17, Q1 = A): still true for every account; the floor people the office chose for a chat with the
  // floor reach that chat only as a bridge member, by their shown name (floor-bridge.ts floorMemberFace; floor-bridge.vitest.test.ts).
  it('a floor user never gets a face', () => {
    expect(faceOf({ ...factoryPerson(PIA, 'Pia Floor', true), floor: true }, office, next)).toBeNull()
    expect(faceOf({ ...factoryPerson(PIA, 'Pia Floor', true), floor: true }, portalA, next)).toBeNull()
  })

  it('BRAND WALL: the portal never gets a face of another customer\'s person', () => {
    expect(faceOf(portalPerson(PIA, 'Pia Other', BRAND_B), portalA, next)).toBeNull()
    // owr-s1-11 (look r16 r19 r22 r27 cv-C4 b; prototype core.js:79 "Buyer · Seed Racing"): the portal's own person names its own customer.
    expect(faceOf(portalPerson(ANNA, 'Anna Bianchi', BRAND_A), portalA, next)).toMatchObject({ name: 'Anna Bianchi', you: true, company: 'Brand Alpha' })
    const noName: FaceReader = { door: 'PORTAL', userId: ANNA, partyId: BRAND_A, companyName: 'Made-up Factory' }
    expect(faceOf(portalPerson(ANNA, 'Anna Bianchi', BRAND_A), noName, next)).toMatchObject({ company: null })
  })

  it('the tone is stable per id', () => {
    expect(toneOf(ANNA)).toBe(toneOf(ANNA))
    expect(FACE_TONES).toContain(toneOf(MARCO))
    expect(lettersOf('Anna Maria Bianchi')).toBe('AB')
    expect(lettersOf('Anna')).toBe('A')
    expect(lettersOf('  ')).toBe('?')
  })
})

describe('the chat list rules', () => {
  it('names the kind of a chat and the tab that shows it', () => {
    expect(kindOfChat('SalesOrder')).toBe('ORDER')
    expect(kindOfChat('PortalOrderRequest')).toBe('ORDER')
    expect(kindOfChat('Party')).toBe('GENERAL')
    expect(kindOfChat('ChatGroup')).toBe('GROUP')
    expect(tabShows('ORDERS', 'ChatGroup')).toBe(false)
    expect(tabShows('GROUPS', 'Party')).toBe(true)
    expect(tabShows('GROUPS', 'SalesOrder')).toBe(false)
    expect(tabShows('ALL', 'PortalOrderRequest')).toBe(true)
  })

  it('says the last line: deleted first, then the first file, then the factory, else words', () => {
    expect(lastLineKindOf({ deleted: true, fileKind: 'PHOTO', authorKind: 'USER' })).toBe('DELETED')
    expect(lastLineKindOf({ deleted: false, fileKind: 'AUDIO', authorKind: 'USER' })).toBe('VOICE')
    expect(lastLineKindOf({ deleted: false, fileKind: 'DOCUMENT', authorKind: 'SYSTEM' })).toBe('FILE')
    expect(lastLineKindOf({ deleted: false, fileKind: null, authorKind: 'SYSTEM' })).toBe('SYSTEM')
    expect(lastLineKindOf({ deleted: false, fileKind: null, authorKind: 'PARTY' })).toBe('TEXT')
  })
})
