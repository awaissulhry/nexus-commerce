import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { overrideWarningsOf } from '../../../lib/window-shell/override'
import { qualityCan } from '../_shared/model'
import type { FinalState, Inspection } from './api'
import { ANSWERED, CANCELLED, FAILED, FAILING_BY_COUNTS, FAILING_HARD, FINAL, PASSED } from './demo/fixtures'
import { designScreen as recordScreen } from './record/fixtures'
import {
  holdingChecks,
  lotRoomOf,
  oversAsked,
  passOverAllowed,
  releaseDraftOf,
  releaseFromThis,
  releaseHeld,
  releaseMax,
  releaseProblems,
  releaseSecondKeys,
  releasesUnpassed,
  resultNow,
  signDraftOf,
  signProblems,
  softPassOf,
  unpassedRoom,
} from './model'

/**
 * owr-ov-d (design/finish-audit-2026-12-03 BLOCKS D8, D9, D11; the override kit — "in manufacturing, everything should be able to be
 * overridden"): the office web of the quality inspection record. D8 a PASS signed over failed SOFT checklist items with the sign's own
 * reason (quality.inspections.override); D9 garments released from an OPEN or FAILED inspection, each cell's room worked out on the
 * page (quality.garments.release.override); D11 overs above a cell's planned pieces within the lot (quality.garments.overs.override).
 * Who lacks a right keeps today's words and holds; the server stays the judge (its 409 opens the "Do it anyway…" window).
 */
const BASE = ['quality.inspections.view', 'quality.inspections.record', 'quality.garments.release']
const PLAIN = qualityCan(BASE)
const ALL = qualityCan([...BASE, 'quality.inspections.override', 'quality.garments.release.override', 'quality.garments.overs.override'])
const CHECKLIST = qualityCan([...BASE, 'quality.inspections.override'])
const UNPASSED = qualityCan([...BASE, 'quality.garments.release.override'])
const OVERS = qualityCan([...BASE, 'quality.garments.overs.override'])

const failing = (codes: readonly string[]) => ANSWERED.checklist.map((answer) => (codes.includes(answer.code) ? { ...answer, ok: false, note: 'Zip pull missing on 1 garment.' } : answer))
/** An answered inspection whose only fault is two SOFT checks: zips and hangtags. */
const SOFT: Inspection = { ...ANSWERED, checklist: failing(['ZIPS', 'HANGTAGS']), computed: { result: 'FAIL', words: 'x' } }
const PLAN = { id: 'plan-version-1', planId: 'plan-1', code: 'DEMO-PLAN', name: 'Demo plan', number: 1 }

describe('D8: a PASS over failed SOFT checklist items (quality.inspections.override)', () => {
  it('the rights read from the session: the three override rights, each on its own', () => {
    expect([PLAIN.overrideChecklist, PLAIN.releaseUnpassed, PLAIN.releaseOvers]).toEqual([false, false, false])
    expect([ALL.overrideChecklist, ALL.releaseUnpassed, ALL.releaseOvers]).toEqual([true, true, true])
    expect([CHECKLIST.overrideChecklist, UNPASSED.releaseUnpassed, OVERS.releaseOvers]).toEqual([true, true, true])
    expect([CHECKLIST.releaseUnpassed, UNPASSED.releaseOvers, OVERS.overrideChecklist]).toEqual([false, false, false])
  })

  it('with the right, the PASS over soft items is no longer held: only the reason (3 characters) is asked', () => {
    const pass = { ...signDraftOf(SOFT), result: 'PASS' as const }
    expect(resultNow(SOFT)).toMatchObject({ result: 'FAIL', byCountsOnly: false, passable: true, softChecks: ['ZIPS', 'HANGTAGS'] })
    expect(signProblems(pass, SOFT, false, CHECKLIST)).toEqual(['sign.problem.reason'])
    expect(signProblems({ ...pass, overrideReason: 'ok' }, SOFT, false, CHECKLIST)).toEqual(['sign.problem.reason'])
    expect(signProblems({ ...pass, overrideReason: 'Zips replaced at packing' }, SOFT, false, CHECKLIST)).toEqual([])
    expect(passOverAllowed(resultNow(SOFT), CHECKLIST)).toBe(true)
    expect(softPassOf(resultNow(SOFT), CHECKLIST)).toEqual(['ZIPS', 'HANGTAGS'])
  })

  it('without the right: today’s hold (passOverHard), with or without a reason', () => {
    const pass = { ...signDraftOf(SOFT), result: 'PASS' as const, overrideReason: 'Zips replaced at packing' }
    expect(signProblems(pass, SOFT, false)).toEqual(['sign.problem.passOverHard'])
    expect(signProblems(pass, SOFT, false, PLAIN)).toEqual(['sign.problem.passOverHard'])
    expect(passOverAllowed(resultNow(SOFT), PLAIN)).toBe(false)
    expect(softPassOf(resultNow(SOFT), PLAIN)).toEqual([])
  })

  it('a HARD item, a critical defect, or an inspection on a plan stays held even with the right', () => {
    const reason = { overrideReason: 'Fine by the customer' }
    // The law's fibre label alone, and beside a soft one.
    expect(signProblems({ ...signDraftOf(FAILING_HARD), result: 'PASS', ...reason }, FAILING_HARD, false, CHECKLIST)).toEqual(['sign.problem.passOverHard'])
    const mixed: Inspection = { ...SOFT, checklist: failing(['ZIPS', 'FIBRE_COMPOSITION']) }
    expect(signProblems({ ...signDraftOf(mixed), result: 'PASS', ...reason }, mixed, false, CHECKLIST)).toEqual(['sign.problem.passOverHard'])
    const critical: Inspection = { ...SOFT, counts: { critical: 1, major: 0, minor: 0 } }
    expect(signProblems({ ...signDraftOf(critical), result: 'PASS', ...reason }, critical, false, CHECKLIST)).toEqual(['sign.problem.passOverHard'])
    // On a plan no checklist item is soft (the server's onPlan).
    const onPlan: Inspection = { ...SOFT, planVersion: PLAN }
    expect(resultNow(onPlan)).toMatchObject({ result: 'FAIL', passable: false, softChecks: [] })
    expect(signProblems({ ...signDraftOf(onPlan), result: 'PASS', ...reason }, onPlan, false, CHECKLIST)).toEqual(['sign.problem.passOverHard'])
    expect(softPassOf(resultNow(onPlan), CHECKLIST)).toEqual([])
  })

  it('the acceptance numbers alone still pass for everyone (W2a’s Conditional), never named as a soft pass', () => {
    const pass = { ...signDraftOf(FAILING_BY_COUNTS), result: 'PASS' as const, overrideReason: 'Counted twice' }
    expect(signProblems(pass, FAILING_BY_COUNTS, false, PLAIN)).toEqual([])
    expect(softPassOf(resultNow(FAILING_BY_COUNTS), CHECKLIST)).toEqual([])
  })
})

// ---- D9 + D11: the release ----------------------------------------------------------------------------------------------------

/** FINAL's work order before any inspection passed: the read judges the cells against none (INSPECTION and QUANTITY open). */
const openEntry = (inspection: Inspection, lotSize: number, released = 0): FinalState['inspections'][number] => ({ id: inspection.id, inspectionNumber: inspection.inspectionNumber, label: inspection.label, status: inspection.status, lotSize, released, overridden: inspection.overridden, decidedAt: inspection.decidedAt })
const OPEN_ONE: Inspection = { ...ANSWERED, workOrderId: FINAL.workOrder.id }
const NONE_PASSED: FinalState = {
  ...FINAL,
  inspectionId: null,
  inspections: [openEntry(OPEN_ONE, 12)],
  cells: FINAL.cells.map((cell) => ({
    ...cell,
    releasable: 0,
    secondPersonReasons: ['OVERRIDE', 'CUSTOMER'] as FinalState['cells'][number]['secondPersonReasons'],
    checks: cell.checks.map((check) =>
      check.code === 'INSPECTION'
        ? { ...check, state: 'OPEN' as const, message: 'No final inspection is named.', fix: 'Inspect the garments first, then release from that inspection.' }
        : check.code === 'QUANTITY'
          ? { ...check, state: 'OPEN' as const, message: `${cell.colourwayCode} ${cell.size} has 0 garment(s) left to release.` }
          : check,
    ),
  })),
}

describe('D9: release before the inspection passes (quality.garments.release.override)', () => {
  it('the room per cell: the cell’s room and the lot’s, the smaller, never below 0', () => {
    expect(unpassedRoom({ pieces: 16, released: 8 }, { lotSize: 12, released: 5 })).toBe(7)
    expect(unpassedRoom({ pieces: 16, released: 8 }, { lotSize: 12, released: 0 })).toBe(8)
    expect(unpassedRoom({ pieces: 16, released: 16 }, { lotSize: 12, released: 0 })).toBe(0)
    expect(unpassedRoom({ pieces: 10, released: 2 }, { lotSize: 5, released: 7 })).toBe(0)
    expect(lotRoomOf({ lotSize: 48, released: 30 })).toBe(18)
  })

  it('only an OPEN or FAILED inspection, only for who holds the right', () => {
    expect([OPEN_ONE, FAILED].map((inspection) => releasesUnpassed(inspection, ALL))).toEqual([true, true])
    expect([PASSED, CANCELLED].map((inspection) => releasesUnpassed(inspection, ALL))).toEqual([false, false])
    expect([OPEN_ONE, FAILED].map((inspection) => releasesUnpassed(inspection, PLAIN))).toEqual([false, false])
  })

  it('with the right: the cells, their room worked out here, the INSPECTION check no longer holding', () => {
    const release = releaseFromThis(NONE_PASSED, OPEN_ONE, UNPASSED)!
    expect(release.from).toEqual({ label: 'DEMO-INS-0012', status: 'OPEN', lotRoom: 12, unpassed: true })
    expect(release.cells.map((cell) => cell.releasable)).toEqual([0, 8, 10])
    // The read's INSPECTION and QUANTITY checks speak of the newest passed inspection (none here): not this release's.
    expect(release.cells.flatMap((cell) => cell.checks.map((check) => check.code)).filter((code) => code === 'INSPECTION' || code === 'QUANTITY')).toEqual([])
    expect(releaseHeld(release.cells[1]!, UNPASSED, release.from)).toBeNull()
    expect(releaseHeld(release.cells[0]!, UNPASSED, release.from)).toEqual({ key: 'held.nothingToRelease' })
    // Every other open check holds as before (the papers here, for who may not pass them).
    expect(releaseHeld(release.cells[2]!, UNPASSED, release.from)).toEqual({ key: 'held.gateOpen', params: { count: 1, check: 'DOCUMENTS' } })
    expect(releaseDraftOf(release.cells[1]!)).toEqual({ quantity: '8', serialIds: [], note: '' })
    // A second person always releases it; the newest passed inspection's OVERRIDE is not this one's.
    expect(release.cells[1]!.secondPersonReasons).toEqual(['CUSTOMER'])
    expect(releaseSecondKeys(release.cells[1]!, false, true)).toEqual(['release.secondUnpassed', 'secondPerson.CUSTOMER'])
  })

  it('a FAILED inspection too, with its own lot (what was released from it counts)', () => {
    const final: FinalState = { ...NONE_PASSED, inspections: [openEntry(FAILED, 10, 4)] }
    const release = releaseFromThis(final, FAILED, ALL)!
    expect(release.from).toMatchObject({ status: 'FAILED', lotRoom: 6, unpassed: true })
    expect(release.cells.map((cell) => cell.releasable)).toEqual([0, 6, 6])
  })

  it('without the right: today’s words (nothing from this inspection) and today’s hold (the INSPECTION check)', () => {
    expect(releaseFromThis(NONE_PASSED, OPEN_ONE, PLAIN)).toBeNull()
    expect(releaseFromThis(NONE_PASSED, OPEN_ONE, OVERS)).toBeNull()
    expect(releaseFromThis({ ...NONE_PASSED, inspections: [openEntry(FAILED, 10)] }, FAILED, CHECKLIST)).toBeNull()
    expect(holdingChecks(NONE_PASSED.cells[1]!, PLAIN).map((check) => check.code)).toEqual(['INSPECTION'])
    expect(releaseHeld({ ...NONE_PASSED.cells[1]!, releasable: 8 }, PLAIN)).toEqual({ key: 'held.gateOpen', params: { count: 1, check: 'INSPECTION' } })
    expect(releaseSecondKeys(NONE_PASSED.cells[1]!, false)).toEqual(['secondPerson.OVERRIDE', 'secondPerson.CUSTOMER'])
  })

  it('the record draws the door only for who holds the right (the design case "failed", both languages)', () => {
    const failed = recordScreen.cases.find((item) => item.id === 'failed')!.model as { kind: 'record'; model: { can: ReturnType<typeof qualityCan> } }
    const View = recordScreen.view as ComponentType<{ model: unknown }>
    const draw = (model: unknown, locale: 'en' | 'it') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model })))
    const without = { ...failed, model: { ...failed.model, can: { ...failed.model.can, releaseUnpassed: false } } }
    const holder = { ...failed, model: { ...failed.model, can: { ...failed.model.can, releaseUnpassed: true } } }
    expect(draw(holder, 'en')).toContain('Release before it passes…')
    expect(draw(holder, 'en')).toContain('It has not passed: a cell may still be released, with your reason; a second person releases it.')
    expect(draw(holder, 'it')).toContain('Rilascia prima che sia superata…')
    expect(draw(without, 'en')).not.toContain('Release before it passes')
    expect(draw(without, 'en')).toContain('A failed inspection releases nothing: rework, then inspect again.')
  })

  it('a CANCELLED inspection never releases; the newest passed one releases as read', () => {
    expect(releaseFromThis({ ...NONE_PASSED, inspections: [openEntry(CANCELLED, 12)] }, CANCELLED, ALL)).toBeNull()
    const passed = releaseFromThis(FINAL, PASSED, ALL)!
    expect(passed.cells).toEqual(FINAL.cells)
    expect(passed.from).toEqual({ label: 'DEMO-INS-0010', status: 'PASSED', lotRoom: 18, unpassed: false })
    // A passed inspection that is not the newest releases nothing (today's "Releases come from the newest passed inspection").
    expect(releaseFromThis({ ...FINAL, inspectionId: 'another' }, PASSED, ALL)).toBeNull()
  })
})

describe('D11: overs above the cell’s planned pieces, within the lot (quality.garments.overs.override)', () => {
  const from = releaseFromThis(FINAL, PASSED, ALL)!.from
  const cell = FINAL.cells[1]! // BLK 52: 16 pieces, 8 released, 8 releasable; the lot: 48, 30 released (18 left)

  it('with the right, the quantity may go above the cell’s room up to the lot’s; above the lot stays tooMany', () => {
    expect(releaseMax(cell, OVERS, from)).toBe(18)
    expect(releaseProblems({ quantity: '12', serialIds: [], note: '' }, cell, releaseMax(cell, OVERS, from))).toEqual([])
    expect(releaseProblems({ quantity: '18', serialIds: [], note: '' }, cell, releaseMax(cell, OVERS, from))).toEqual([])
    expect(releaseProblems({ quantity: '19', serialIds: [], note: '' }, cell, releaseMax(cell, OVERS, from))).toEqual(['release.problem.tooMany'])
    // The part above the planned pieces is named (it needs a reason); within them, nothing.
    expect(oversAsked({ quantity: '12' }, cell)).toBe(4)
    expect(oversAsked({ quantity: '8' }, cell)).toBe(0)
    expect(oversAsked({ quantity: 'x' }, cell)).toBe(0)
  })

  it('a cell whose planned pieces are all released may still release overs within the lot; a full lot holds', () => {
    expect(releaseHeld(FINAL.cells[0]!, OVERS, from)).toBeNull()
    expect(releaseHeld(FINAL.cells[0]!, OVERS, { lotRoom: 0 })).toEqual({ key: 'held.nothingToRelease' })
  })

  it('without the right: the cell’s room is the cap (today’s tooMany and nothing-to-release)', () => {
    expect(releaseMax(cell, PLAIN, from)).toBe(8)
    expect(releaseProblems({ quantity: '12', serialIds: [], note: '' }, cell, releaseMax(cell, PLAIN, from))).toEqual(['release.problem.tooMany'])
    expect(releaseProblems({ quantity: '12', serialIds: [], note: '' }, cell)).toEqual(['release.problem.tooMany'])
    expect(releaseHeld(FINAL.cells[0]!, PLAIN, from)).toEqual({ key: 'held.nothingToRelease' })
    expect(releaseHeld(FINAL.cells[0]!, PLAIN)).toEqual({ key: 'held.nothingToRelease' })
  })
})

describe('the server’s refusal: the kit’s 409 opens "Do it anyway…", a hard stop stays a refusal', () => {
  const refusal = (issues: { path: string; message: string }[]) => new ApiError('conflict', 409, 'conflict', issues[0]?.message ?? 'Refused.', 'req-1', issues)

  it('override/RELEASE_WITHOUT_PASSED_INSPECTION and override/RELEASE_OVER_CELL give the warnings to pass with a reason', () => {
    const unpassed = { path: 'override/RELEASE_WITHOUT_PASSED_INSPECTION', message: 'DEMO-INS-0012 is OPEN: only a PASSED inspection releases garments (QHS-058).' }
    const overs = { path: 'override/RELEASE_OVER_CELL', message: 'BLK 52 has 8 garment(s) left to release. 12 asked: 4 above the planned pieces (overproduction).' }
    expect(overrideWarningsOf(refusal([unpassed]))).toEqual([{ code: 'RELEASE_WITHOUT_PASSED_INSPECTION', words: unpassed.message }])
    expect(overrideWarningsOf(refusal([overs]))).toEqual([{ code: 'RELEASE_OVER_CELL', words: overs.message }])
    expect(overrideWarningsOf(refusal([unpassed, overs]))?.map((warning) => warning.code)).toEqual(['RELEASE_WITHOUT_PASSED_INSPECTION', 'RELEASE_OVER_CELL'])
  })

  it('checks/QUANTITY (no overs right, or above the lot) and any hard stop beside a warning: no window', () => {
    expect(overrideWarningsOf(refusal([{ path: 'checks/QUANTITY', message: 'BLK 52 has 8 garment(s) left to release.' }, { path: 'checks/QUANTITY/fix', message: 'Release fewer garments.' }]))).toBeNull()
    expect(overrideWarningsOf(refusal([{ path: 'override/RELEASE_OVER_CELL', message: 'x' }, { path: 'checks/SECOND_PERSON', message: 'You signed the result.' }]))).toBeNull()
    // D8's refused PASS is a 400 at body/result, never the kit's 409.
    expect(overrideWarningsOf(new ApiError('invalid', 400, 'invalid', 'A PASS over this FAIL is never signed.', 'req-1', [{ path: 'body/result', message: 'A PASS over this FAIL is never signed.' }]))).toBeNull()
  })
})
