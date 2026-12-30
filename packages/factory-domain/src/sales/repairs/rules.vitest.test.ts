import { describe, expect, it } from 'vitest'
import {
  cancelProblems,
  cancelWarning,
  canMoveRepair,
  makeWorkOrderHeld,
  reworkAllowed,
  reworkRoundOf,
  moveRefusal,
  noteNeeded,
  receiveHeld,
  REPAIR_MOVES,
  REPAIR_STAGES,
  repairActions,
  safeToShip,
  safetyChecklistProblems,
  safetyCheckHeld,
  safetyFailures,
  safetyRequiredFor,
  safetyResultOf,
  safetyStateOf,
  SCRAP_WARNING,
  scrapProblems,
  scrapReasonOf,
  isScrappedRepair,
  shipProblems,
  stageMoveProblems,
  statusWords,
  stepsOf,
  storedChecklist,
  unrepairedWarning,
  unsafeWords,
  type SafetyChecklist,
} from './rules'

const at = (iso: string) => new Date(iso)
const passed: SafetyChecklist = { seams: 'PASS', abrasionZones: 'PASS', closures: 'NOT_APPLICABLE', protectors: { result: 'PASS', replaced: false, lot: null, level: null }, certificateCovers: true, note: null }
const repairedAt = at('2026-12-02T10:00:00.000Z')
const after = at('2026-12-02T11:00:00.000Z')
const before = at('2026-12-02T09:00:00.000Z')

describe('the stages (SAL-390): the …_sales_w2a_guards moves, said in words', () => {
  it('moves as the database does; SHIPPED and CANCELLED never change', () => {
    expect(canMoveRepair('RECEIVED', 'IN_REPAIR')).toBe(true)
    expect(canMoveRepair('APPROVED', 'SHIPPED')).toBe(false)
    expect(canMoveRepair('REPAIRED', 'IN_REPAIR')).toBe(true)
    expect(canMoveRepair('REPAIRED', 'CANCELLED')).toBe(false)
    for (const stage of REPAIR_STAGES) for (const to of REPAIR_MOVES[stage]) expect(to).not.toBe(stage)
    expect(REPAIR_MOVES.SHIPPED).toEqual([])
    expect(moveRefusal('REP-1', 'APPROVED', 'SHIPPED')).toBe('Repair REP-1 is approved by the customer: it cannot be shipped back from there (it goes on to in repair or cancelled).')
    expect(moveRefusal('REP-1', 'SHIPPED', 'IN_REPAIR')).toBe('Repair REP-1 is shipped back: it changes no more.')
  })

  it('in repair needs its repair work order released; repaired needs it completed', () => {
    const facts = (stage: 'RECEIVED' | 'IN_REPAIR', status: string | null) => ({ number: 'REP-1', stage, workOrder: status ? { number: 'WO-00009', status } : null })
    expect(stageMoveProblems('IN_REPAIR', facts('RECEIVED', null))).toEqual(['Make the repair work order of REP-1 first and release it: the repair is done on it (Work › Make repair work order).'])
    expect(stageMoveProblems('IN_REPAIR', facts('RECEIVED', 'DRAFT'))).toEqual(['Release repair work order WO-00009 first: the floor works only on a released work order.'])
    expect(stageMoveProblems('IN_REPAIR', facts('RECEIVED', 'ON_HOLD'))).toEqual(['Repair work order WO-00009 is on hold: lift its hold first.'])
    expect(stageMoveProblems('IN_REPAIR', facts('RECEIVED', 'RELEASED'))).toEqual([])
    expect(stageMoveProblems('REPAIRED', facts('IN_REPAIR', 'IN_PROGRESS'))).toEqual(['Repair work order WO-00009 is in progress: complete it first (the repair is done when its work order is).'])
    expect(stageMoveProblems('REPAIRED', facts('IN_REPAIR', 'COMPLETED'))).toEqual([])
    expect(stageMoveProblems('REPAIRED', facts('RECEIVED', 'COMPLETED'))[0]).toContain('cannot be repaired from there')
  })

  it('asks a note where the move needs words', () => {
    expect(noteNeeded('RECEIVED', 'ESTIMATED')).toContain('what was estimated')
    expect(noteNeeded('ESTIMATED', 'APPROVED')).toContain('approved the work')
    expect(noteNeeded('REPAIRED', 'IN_REPAIR')).toContain('still needs doing')
    expect(noteNeeded('RECEIVED', 'SHIPPED')).toContain('unrepaired')
    expect(noteNeeded('REPAIRED', 'SHIPPED')).toBeNull()
    expect(noteNeeded('APPROVED', 'IN_REPAIR')).toBeNull()
  })

  it('one live repair work order per repair, before the repair is done', () => {
    expect(makeWorkOrderHeld('REP-1', 'RECEIVED', null)).toBeNull()
    expect(makeWorkOrderHeld('REP-1', 'RECEIVED', { number: 'WO-00009', status: 'IN_PROGRESS' })).toBe('Repair work order WO-00009 is in progress: one live work order per repair.')
    expect(makeWorkOrderHeld('REP-1', 'REPAIRED', null)).toContain('back into repair first')
  })
})

describe('the safety check of a protective garment (design repair.safety)', () => {
  it('passes when no point fails and the certificate still covers the garment', () => {
    expect(safetyResultOf(passed)).toBe('PASS')
    expect(safetyFailures({ ...passed, seams: 'FAIL', certificateCovers: false })).toEqual(['the seams', 'the certificate no longer covers the garment'])
    expect(safetyResultOf({ ...passed, protectors: { ...passed.protectors, result: 'FAIL' } })).toBe('FAIL')
  })

  it('a replaced protector names its lot and level (SAL-400); seams are always checked', () => {
    expect(safetyChecklistProblems(passed)).toEqual([])
    expect(safetyChecklistProblems({ ...passed, seams: 'NOT_APPLICABLE' })).toMatchObject([{ path: 'body/checklist/seams', message: 'Every garment has seams: PASS or FAIL.' }])
    expect(safetyChecklistProblems({ ...passed, protectors: { result: 'PASS', replaced: true, lot: null, level: '3' } }).map((issue) => issue.path)).toEqual(['body/checklist/protectors/lot', 'body/checklist/protectors/level'])
    expect(safetyChecklistProblems({ ...passed, protectors: { result: 'PASS', replaced: true, lot: 'LOT-7', level: '2' } })).toEqual([])
    expect(safetyChecklistProblems({ ...passed, protectors: { result: 'PASS', replaced: false, lot: 'LOT-7', level: null } }).map((issue) => issue.path)).toEqual(['body/checklist/protectors/replaced'])
    expect(storedChecklist({ ...passed, protectors: { result: 'PASS', replaced: true, lot: ' LOT-7 ', level: '2' }, note: '  ' })).toMatchObject({ protectors: { lot: 'LOT-7', level: '2' }, note: null })
  })

  it('counts only a check made at or after the last repair', () => {
    const facts = { required: true, result: 'PASS' as const, checkedAt: after, repairedAt }
    expect(safetyStateOf(facts)).toBe('PASSED')
    expect(safeToShip(facts)).toBe(true)
    expect(safetyStateOf({ ...facts, checkedAt: before })).toBe('OUTDATED')
    expect(safeToShip({ ...facts, checkedAt: before })).toBe(false)
    expect(safetyStateOf({ ...facts, result: 'FAIL' })).toBe('FAILED')
    expect(safetyStateOf({ required: true, result: null, checkedAt: null, repairedAt })).toBe('NOT_CHECKED')
    expect(safetyStateOf({ required: false, result: null, checkedAt: null, repairedAt })).toBe('NOT_REQUIRED')
    // Unrepaired (no repair made): nothing to check after.
    expect(safeToShip({ required: true, result: null, checkedAt: null, repairedAt: null })).toBe(true)
    expect(unsafeWords('REP-1', { ...facts, result: 'FAIL' })).toBe('Repair REP-1 is a protective garment: it goes back only after a passed safety check made after the repair (its last check failed: repair it again (back into repair) and check it again, or scrap it).')
  })

  it('is signed only for a repaired protective garment', () => {
    expect(safetyCheckHeld('REP-1', 'REPAIRED', true)).toBeNull()
    expect(safetyCheckHeld('REP-1', 'IN_REPAIR', true)).toBe('The safety check is made after the repair: repair REP-1 is in repair.')
    expect(safetyCheckHeld('REP-1', 'REPAIRED', false)).toBe('Repair REP-1 is not a protective garment: it needs no safety check.')
  })

  it('treats a garment of unknown style as protective', () => {
    expect(safetyRequiredFor(null)).toBe(true)
    expect(safetyRequiredFor({ ppeCategory: 'CATEGORY_II', protectionSaid: true })).toBe(true)
    expect(safetyRequiredFor({ ppeCategory: 'NOT_PPE', protectionSaid: true })).toBe(false)
    // Nobody said yet if its product protects anybody: checked.
    for (const ppeCategory of ['CATEGORY_II', 'NOT_PPE']) expect(safetyRequiredFor({ ppeCategory, protectionSaid: false }), ppeCategory).toBe(true)
  })
})

describe('the way back (LOG-116)', () => {
  const base = { number: 'REP-1', stage: 'REPAIRED' as const, workOrder: { number: 'WO-00009', status: 'COMPLETED' }, required: true, result: 'PASS' as const, checkedAt: after, repairedAt, liveDdt: null, ddtAsked: true }

  it('a passed PPE garment goes back with the DDT the step issues', () => {
    expect(shipProblems(base)).toEqual({ state: [], fields: [] })
    expect(shipProblems({ ...base, checkedAt: before }).state[0]).toContain('made before the last repair')
  })

  it('needs one live DDT: none asks for the transport, a second one is refused', () => {
    expect(shipProblems({ ...base, ddtAsked: false }).fields.map((issue) => issue.path)).toEqual(['body/ddt'])
    expect(shipProblems({ ...base, ddtAsked: false, liveDdt: { number: '146/2026' } })).toEqual({ state: [], fields: [] })
    expect(shipProblems({ ...base, liveDdt: { number: '146/2026' } }).state).toEqual(['DDT 146/2026 is live for this repair: send the garment back without a new DDT, or cancel that DDT first.'])
  })

  it('goes back unrepaired from received or estimated, once its work order is cancelled', () => {
    expect(shipProblems({ ...base, stage: 'RECEIVED', repairedAt: null, workOrder: { number: 'WO-00009', status: 'RELEASED' } }).state).toEqual(['Cancel repair work order WO-00009 first: the garment goes back unrepaired.'])
    expect(shipProblems({ ...base, stage: 'ESTIMATED', repairedAt: null, workOrder: null }).state).toEqual([])
    expect(shipProblems({ ...base, stage: 'IN_REPAIR' }).state).toEqual(['Repair REP-1 is in repair: finish the repair first (repaired), or cancel the repair.'])
    expect(unrepairedWarning({ stage: 'RECEIVED', required: true })).toContain('may no longer protect')
    expect(unrepairedWarning({ stage: 'REPAIRED', required: true })).toBeNull()
  })
})

describe('cancel and arrival', () => {
  it('cancels only what has no garment to send back, no live work order and no live DDT', () => {
    const facts = { number: 'REP-1', workOrder: null, liveDdt: null }
    expect(cancelProblems({ ...facts, stage: 'AWAITING_GOODS' })).toEqual([])
    expect(cancelProblems({ ...facts, stage: 'RECEIVED' })).toEqual(['The garment of repair REP-1 is here: send it back unrepaired instead of cancelling.'])
    expect(cancelProblems({ ...facts, stage: 'REPAIRED' })[0]).toContain('goes back to the customer')
    expect(cancelProblems({ ...facts, stage: 'IN_REPAIR', workOrder: { number: 'WO-00009', status: 'IN_PROGRESS' } })).toEqual(['Cancel repair work order WO-00009 first (Production › Work orders).'])
    expect(cancelProblems({ ...facts, stage: 'APPROVED', liveDdt: { number: '146/2026' } })).toEqual(['DDT 146/2026 is live for this repair: cancel it first.'])
    expect(cancelWarning(at('2026-12-01T08:15:00.000Z'), 'A1')).toBe('The garment arrived on 2026-12-01: it stays at A1 until the customer collects it (a cancelled repair takes no DDT).')
    expect(receiveHeld('REP-1', 'AWAITING_GOODS')).toBeNull()
    expect(receiveHeld('REP-1', 'RECEIVED')).toBe('The garment of repair REP-1 is here already (received).')
  })
})

describe('the record: stepper, actions, words', () => {
  it('marks the steps done, current, skipped or waiting', () => {
    const events = [
      { stage: 'RECEIVED' as const, at: at('2026-12-01T08:15:00.000Z') },
      { stage: 'IN_REPAIR' as const, at: at('2026-12-02T08:00:00.000Z') },
      { stage: 'REPAIRED' as const, at: repairedAt },
    ]
    expect(stepsOf('REPAIRED', events).map((step) => [step.stage, step.state])).toEqual([
      ['RECEIVED', 'DONE'],
      ['ESTIMATED', 'SKIPPED'],
      ['APPROVED', 'SKIPPED'],
      ['IN_REPAIR', 'DONE'],
      ['REPAIRED', 'CURRENT'],
      ['SHIPPED', 'WAITING'],
    ])
    expect(stepsOf('REPAIRED', events)[4]!.at).toBe('2026-12-02T10:00:00.000Z')
    expect(stepsOf('CANCELLED', events.slice(0, 2)).map((step) => step.state)).toEqual(['DONE', 'SKIPPED', 'SKIPPED', 'DONE', 'SKIPPED', 'SKIPPED'])
    expect(stepsOf('AWAITING_GOODS', []).every((step) => step.state === 'WAITING')).toBe(true)
  })

  it('offers each action or says why not', () => {
    const actions = repairActions({ number: 'REP-1', stage: 'REPAIRED', workOrder: { number: 'WO-00009', status: 'COMPLETED' }, liveDdt: null, required: true, result: null, checkedAt: null, repairedAt })
    const byName = Object.fromEntries(actions.map((entry) => [entry.action, entry.held]))
    expect(byName.safetyCheck).toBeNull()
    expect(byName.reopenRepair).toBeNull()
    expect(byName.ship).toContain('it is not checked yet')
    expect(byName.cancel).toContain('goes back to the customer')
    expect(byName.makeWorkOrder).toContain('one live work order per repair')
    // B-W2b-GF5 (G513): only a failed check opens the scrap.
    expect(byName.scrap).toBe('Repair REP-1 has no safety check after its repair yet: check it first; it is scrapped only when the check fails.')
    expect(statusWords({ stage: 'REPAIRED', required: true, result: 'PASS', checkedAt: after, repairedAt })).toBe('Repaired: ready to go back')
    expect(statusWords({ stage: 'SHIPPED', required: false, result: null, checkedAt: null, repairedAt: null })).toBe('Shipped back unrepaired')
    expect(statusWords({ stage: 'AWAITING_GOODS', required: false, result: null, checkedAt: null, repairedAt: null })).toBe('Waiting for the garment')
  })
})

describe('a rework round (B-W2b-16: a second repair work order after the first is done)', () => {
  it('is the repair back IN_REPAIR from REPAIRED', () => {
    expect(reworkRoundOf('IN_REPAIR', [{ from: null, to: 'RECEIVED' }, { from: 'RECEIVED', to: 'IN_REPAIR' }])).toBe(false)
    expect(reworkRoundOf('IN_REPAIR', [{ from: 'IN_REPAIR', to: 'REPAIRED' }, { from: 'REPAIRED', to: 'IN_REPAIR' }])).toBe(true)
    expect(reworkRoundOf('REPAIRED', [{ from: 'REPAIRED', to: 'IN_REPAIR' }, { from: 'IN_REPAIR', to: 'REPAIRED' }])).toBe(false)
    expect(reworkRoundOf('IN_REPAIR', [])).toBe(false)
  })
  it('lets a new work order follow a done one, never a live one', () => {
    expect(reworkAllowed('IN_REPAIR', { number: 'WO-1', status: 'COMPLETED' }, true)).toBe(true)
    expect(reworkAllowed('IN_REPAIR', { number: 'WO-1', status: 'CLOSED' }, true)).toBe(true)
    expect(reworkAllowed('IN_REPAIR', { number: 'WO-1', status: 'IN_PROGRESS' }, true)).toBe(false)
    expect(reworkAllowed('IN_REPAIR', { number: 'WO-1', status: 'COMPLETED' }, false)).toBe(false)
    expect(makeWorkOrderHeld('REP-1', 'IN_REPAIR', { number: 'WO-1', status: 'COMPLETED' }, true)).toBeNull()
    expect(makeWorkOrderHeld('REP-1', 'IN_REPAIR', { number: 'WO-1', status: 'COMPLETED' })).toBe('Repair work order WO-1 is completed: one live work order per repair.')
  })
})

// B-W2b-GF5 (G513, Owner 11-15 A): a protective garment that fails its check after the repair is scrapped, never returned unsafe.
describe('a protective garment that fails its check after the repair is scrapped (G513)', () => {
  const failed = { number: 'REP-7', stage: 'REPAIRED' as const, required: true, result: 'FAIL' as const, checkedAt: after, repairedAt, liveDdt: null }

  it('is scrapped only when repaired, protective and its last check after the repair failed, with no live DDT', () => {
    expect(scrapProblems(failed)).toEqual([])
    expect(scrapProblems({ ...failed, result: 'PASS' })).toEqual(['Repair REP-7 passed its safety check after the repair: it goes back to the customer.'])
    expect(scrapProblems({ ...failed, checkedAt: before })[0]).toContain('no safety check after its repair yet')
    expect(scrapProblems({ ...failed, result: null, checkedAt: null })[0]).toContain('no safety check after its repair yet')
    expect(scrapProblems({ ...failed, required: false })).toEqual(['Repair REP-7 is not a protective garment: it goes back to the customer.'])
    expect(scrapProblems({ ...failed, stage: 'IN_REPAIR', repairedAt: null })).toEqual(['Only a repaired protective garment whose safety check failed is scrapped: repair REP-7 is in repair.'])
    expect(scrapProblems({ ...failed, stage: 'CANCELLED' })).toEqual(['Repair REP-7 is cancelled.'])
    expect(scrapProblems({ ...failed, liveDdt: { number: '146/2026' } })).toEqual(['DDT 146/2026 is live for this repair: cancel it first (a scrapped garment does not travel).'])
    // The ship step says the way out too.
    expect(unsafeWords('REP-7', failed)).toContain('or scrap it')
  })

  it('keeps what failed and why; the record and the list say it was scrapped', () => {
    expect(scrapReasonOf(['the seams', 'the protectors'], ' Seam split again at the shoulder (made up). ')).toBe('Scrapped: the safety check after the repair failed (the seams, the protectors). Seam split again at the shoulder (made up).')
    expect(scrapReasonOf([], 'x'.repeat(600)).length).toBe(500)
    expect(SCRAP_WARNING).toMatch(/in writing/)
    const scrapped = { ...failed, stage: 'CANCELLED' as const }
    expect(isScrappedRepair(scrapped)).toBe(true)
    expect(isScrappedRepair({ ...scrapped, repairedAt: null })).toBe(false)
    expect(isScrappedRepair({ ...scrapped, result: 'PASS' })).toBe(false)
    expect(statusWords(scrapped)).toBe('Scrapped: its safety check after the repair failed')
    expect(statusWords({ ...scrapped, repairedAt: null })).toBe('Cancelled')
    // The stepper: repaired was reached; the scrap's pass through IN_REPAIR (same instant as the cancel) is no step.
    const scrapAt = at('2026-12-03T09:00:00.000Z')
    const events = [
      { stage: 'RECEIVED' as const, at: at('2026-12-01T08:15:00.000Z') },
      { stage: 'IN_REPAIR' as const, at: at('2026-12-02T08:00:00.000Z') },
      { stage: 'REPAIRED' as const, at: repairedAt },
      { stage: 'IN_REPAIR' as const, at: scrapAt },
      { stage: 'CANCELLED' as const, at: scrapAt },
    ]
    expect(stepsOf('CANCELLED', events).map((step) => [step.stage, step.state, step.at])).toEqual([
      ['RECEIVED', 'DONE', '2026-12-01T08:15:00.000Z'],
      ['ESTIMATED', 'SKIPPED', null],
      ['APPROVED', 'SKIPPED', null],
      ['IN_REPAIR', 'DONE', '2026-12-02T08:00:00.000Z'],
      ['REPAIRED', 'DONE', '2026-12-02T10:00:00.000Z'],
      ['SHIPPED', 'SKIPPED', null],
    ])
    const actions = Object.fromEntries(repairActions({ ...failed, workOrder: { number: 'WO-00009', status: 'COMPLETED' } }).map((entry) => [entry.action, entry.held]))
    expect(actions.scrap).toBeNull()
    expect(actions.ship).toContain('or scrap it')
  })
})
