import { describe, expect, it } from 'vitest'
import { FLOOR_SHARED_PERMISSIONS, FACTORY_PERMISSIONS } from '../../auth/permissions/catalogue'
import { templateOf } from '../../auth/roles/templates'
import { enteredByOf, handReasonText, isHandEntry, isOfficeDoneFor, isOnBehalfEntry, OFFICE_CHAIN_REASON, officeChainReasonText, officeChainRefusal, onBehalfReasonText, onBehalfRefusal, severalWords, startForUndoRefusal, undoViewer, type OfficeChainFacts, type OnBehalfFacts, type StartForUndoFacts } from './rules'

const facts: OnBehalfFacts = { scanSubject: 'WORKER', leadId: 'lead', workerId: 'person', personHere: true, acknowledged: true, stationHere: true, reasonCode: 'BADGE_MISSING', note: null }

describe('scan on behalf (MES-099)', () => {
  it('takes a person of the site who acknowledged the notice, at a station of the site, with a reason', () => {
    expect(onBehalfRefusal(facts)).toBeNull()
  })

  it('refuses in words that never name the person', () => {
    expect(onBehalfRefusal({ ...facts, stationHere: false })?.code).toBe('BEHALF_STATION_UNKNOWN')
    expect(onBehalfRefusal({ ...facts, workerId: null })?.code).toBe('BEHALF_PERSON_NEEDED')
    expect(onBehalfRefusal({ ...facts, workerId: 'lead' })?.code).toBe('BEHALF_SELF')
    expect(onBehalfRefusal({ ...facts, personHere: false })?.code).toBe('BEHALF_PERSON_UNKNOWN')
    expect(onBehalfRefusal({ ...facts, reasonCode: 'OTHER' })?.code).toBe('BEHALF_NOTE_MISSING')
    expect(onBehalfRefusal({ ...facts, reasonCode: 'OTHER', note: 'A few words' })).toBeNull()
  })

  it('waits for the person to acknowledge the notice: a queued entry may pass later (Statuto art. 4 c.3)', () => {
    expect(onBehalfRefusal({ ...facts, acknowledged: false })).toMatchObject({ code: 'BEHALF_NO_NOTICE', final: false })
  })

  it('a site that records the station names nobody', () => {
    const station = { ...facts, scanSubject: 'STATION', workerId: null, personHere: false, acknowledged: false } as const
    expect(onBehalfRefusal(station)).toBeNull()
    expect(onBehalfRefusal({ ...station, workerId: 'person' })?.code).toBe('BEHALF_NAMES_NOBODY')
  })

  it('marks the record, tile and note', () => {
    expect(onBehalfReasonText('TABLET_DOWN', null)).toBe('Entered by the team leader: The tablet was not working')
    expect(onBehalfReasonText('OTHER', 'Hand bandaged')).toBe('Entered by the team leader: Other (say why) (Hand bandaged)')
    expect(isOnBehalfEntry(onBehalfReasonText('TABLET_DOWN', null))).toBe(true)
    expect(isOnBehalfEntry('Covering for line 2')).toBe(false)
    expect(isOnBehalfEntry(null)).toBe(false)
  })

  it('only a holder of the right stands in for the entry’s person when taking it back; a normal report stays its own', () => {
    const viewer = { scanSubject: 'WORKER', workerId: 'lead', stationId: 'sew-2' } as const
    const entry = { reason: 'Entered by the team leader: Forgot to scan', workerId: 'person', stationId: 'sew-1' }
    expect(undoViewer(viewer, entry, true)).toEqual({ scanSubject: 'WORKER', workerId: 'person', stationId: 'sew-1' })
    expect(undoViewer(viewer, entry, false)).toBe(viewer)
    expect(undoViewer(viewer, { ...entry, reason: null }, true)).toBe(viewer)
  })

  it('the right is the team leader’s on the floor, the production manager’s in the office (the Owner, 2026-12-17) and the owner’s by every(); not an operator’s', () => {
    expect(FACTORY_PERMISSIONS.get('production.scan.behalf')).toMatchObject({ area: 'production', risk: 'write' })
    expect(FLOOR_SHARED_PERMISSIONS).toContain('production.scan.behalf')
    expect(templateOf('team_leader')?.permissions).toContain('production.scan.behalf')
    expect(templateOf('owner')?.permissions).toContain('production.scan.behalf')
    expect(templateOf('production_manager')?.permissions).toContain('production.scan.behalf')
    for (const key of ['operator', 'cutting_operator', 'floor_inspector', 'floor_supervisor']) expect(templateOf(key)?.permissions).not.toContain('production.scan.behalf')
  })
})

describe('owb-fl-lm16 — the office counts at a chain\'s cell on someone\'s behalf', () => {
  const office: OfficeChainFacts = { scanSubject: 'WORKER', selfWorkerId: null, workerId: 'person', personHere: true, acknowledged: true, stationId: null, stationHere: false }

  it('a WORKER site: the person who may be named, no station needed', () => {
    expect(officeChainRefusal(office)).toBeNull()
    expect(officeChainRefusal({ ...office, stationId: 'sew-1', stationHere: true })).toBeNull()
  })

  it('refuses as the floor\'s entry on behalf does, in words that never name the person', () => {
    expect(officeChainRefusal({ ...office, workerId: null })?.code).toBe('BEHALF_PERSON_NEEDED')
    expect(officeChainRefusal({ ...office, personHere: false })?.code).toBe('BEHALF_PERSON_UNKNOWN')
    expect(officeChainRefusal({ ...office, acknowledged: false })).toMatchObject({ code: 'BEHALF_NO_NOTICE', final: false })
    expect(officeChainRefusal({ ...office, selfWorkerId: 'person' })?.code).toBe('BEHALF_SELF')
    expect(officeChainRefusal({ ...office, stationId: 'elsewhere', stationHere: false })?.code).toBe('BEHALF_STATION_UNKNOWN')
  })

  it('a STATION site: a station of the chain, and nobody named', () => {
    const station = { ...office, scanSubject: 'STATION', workerId: null, personHere: false, acknowledged: false, stationId: 'sew-1', stationHere: true } as const
    expect(officeChainRefusal(station)).toBeNull()
    expect(officeChainRefusal({ ...station, stationId: null })?.code).toBe('BEHALF_STATION_UNKNOWN')
    expect(officeChainRefusal({ ...station, stationHere: false })?.code).toBe('BEHALF_STATION_UNKNOWN')
    expect(officeChainRefusal({ ...station, workerId: 'person' })?.code).toBe('BEHALF_NAMES_NOBODY')
  })

  it('marks the record with the office\'s one reason (en on the record, it beside it); never the team leader\'s mark', () => {
    expect(officeChainReasonText()).toBe('Entered in the office: counted on the chain')
    expect(OFFICE_CHAIN_REASON).toMatchObject({ code: 'OTHER', label: { it: 'Inserito in ufficio: contato sulla catena' } })
    expect(isOnBehalfEntry(officeChainReasonText())).toBe(false)
  })

  it('knows who entered a report by its sender, never by its words: the office (no device, no subcontract line), the team leader, nobody', () => {
    const report = { kind: 'REPORT', reason: null, deviceId: 'tablet-1', subcontractReceiptLineId: null }
    expect(enteredByOf({ ...report, deviceId: null, reason: officeChainReasonText() })).toBe('OFFICE')
    // the sender decides, not the words: an office count whose reason says something else is still the office's
    expect(enteredByOf({ ...report, deviceId: null, reason: 'Any words' })).toBe('OFFICE')
    expect(enteredByOf({ ...report, reason: officeChainReasonText() })).toBeNull()
    expect(enteredByOf({ ...report, reason: onBehalfReasonText('FORGOT_TO_SCAN', null) })).toBe('LEAD')
    expect(enteredByOf(report)).toBeNull()
    // an outside operation's report (the workshop did it) and anything not a REPORT are nobody's entry
    expect(enteredByOf({ ...report, deviceId: null, subcontractReceiptLineId: 'line-1' })).toBeNull()
    expect(enteredByOf({ ...report, kind: 'CORRECTION', deviceId: null })).toBeNull()
  })
})

describe('several bundles at once (MES-100)', () => {
  it('says the receipt in words', () => {
    expect(severalWords({ finished: 3, refused: 0, good: 60, scrap: 0, rework: 0 })).toBe('3 bundles finished · 60 good')
    expect(severalWords({ finished: 1, refused: 1, good: 18, scrap: 1, rework: 1 })).toBe('1 bundle finished · 18 good · 1 scrap · 1 rework · 1 refused')
    expect(severalWords({ finished: 0, refused: 2, good: 0, scrap: 0, rework: 0 })).toBe('0 bundles finished · 0 good · 2 refused')
  })
})

describe('the office\'s Undo of a Done for (S5 N25)', () => {
  it('only what was entered by hand in the office: never a person\'s own scan, a team leader\'s entry or a chain\'s count', () => {
    expect(isOfficeDoneFor(handReasonText('OFFICE', 'TABLET_DOWN', null))).toBe(true)
    expect(isOfficeDoneFor(handReasonText('OFFICE', 'OTHER', 'counted on the chain'))).toBe(true)
    for (const reason of [null, 'The seam opened', handReasonText('LEAD', 'TABLET_DOWN', null), officeChainReasonText()]) expect(isOfficeDoneFor(reason), String(reason)).toBe(false)
  })
})

describe('the one Undo of a Start for (S5 N25)', () => {
  const at = new Date('2026-12-17T10:00:00.000Z')
  const target = { id: 'start', kind: 'START', reason: handReasonText('LEAD', 'FORGOT_TO_SCAN', null), createdById: 'lead', deviceId: 'phone', deviceTime: null, serverTime: at }
  const undo: StartForUndoFacts = { target, latestId: 'start', actorId: 'lead', deviceId: 'phone', deviceTime: null, now: new Date(at.getTime() + 60_000) }

  it('the one who entered it, right after it, before anything else was recorded', () => {
    expect(startForUndoRefusal(undo)).toBeNull()
    const office = { ...target, reason: handReasonText('OFFICE', 'TABLET_DOWN', null), deviceId: null }
    expect(startForUndoRefusal({ ...undo, target: office, deviceId: null })).toBeNull()
    expect(isHandEntry(office.reason) && isHandEntry(target.reason)).toBe(true)
  })

  it('refuses a person\'s own start, another one\'s entry, a later record and a late undo', () => {
    expect(startForUndoRefusal({ ...undo, target: null })?.code).toBe('UNKNOWN_SCAN')
    expect(startForUndoRefusal({ ...undo, target: { ...target, reason: null } })?.code).toBe('UNKNOWN_SCAN')
    expect(startForUndoRefusal({ ...undo, target: { ...target, kind: 'RESUME' } })?.code).toBe('UNKNOWN_SCAN')
    expect(startForUndoRefusal({ ...undo, actorId: 'other' })?.code).toBe('NOT_YOURS')
    expect(startForUndoRefusal({ ...undo, deviceId: 'tablet' })?.code).toBe('NOT_YOURS')
    expect(startForUndoRefusal({ ...undo, latestId: 'report' })?.code).toBe('NOT_LAST')
    expect(startForUndoRefusal({ ...undo, now: new Date(at.getTime() + 121_000) })?.code).toBe('UNDO_TOO_LATE')
  })
})
