import { describe, expect, it } from 'vitest'
import { CHECKLIST_CODES, checklistProblems, planProblems } from '@nexus/factory-domain/quality/final/rules'
import { designScreen } from './fixtures'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { allTaken, assigneeKey, benchAssignee, checklistComplete, FAIL_REASONS, failItem, groupsAsked, groupsDone, groupState, labelsToPrint, mainAction, nextGroup, noteOf, passGroup, passItem, pickSerial, reasonOfNote, releaseHeld, releaseStart, serialsHeld, suggestedLot, suggestedPlan, withDefect, withoutDefect, withPlanValue, type Answer, type Check, holdHeld, holdQuantity, firstPicked, lotOfPicks, lotPicksOf, PAST, pickTapped } from './model'

/** SCR-097's rules without a screen: the checklist taps, the suggested plan, the defect of a failed check, the release's holds. */

describe('the checklist in four groups (QHS-050)', () => {
  it('"Group passes" answers the rest of the group; a failed check stays failed', () => {
    const failed = failItem([], 'SIZE_LABEL', 'Wrong label (LABEL-WRONG)')
    const passed = passGroup(failed, 'LABELS')
    expect(passed.filter((answer) => answer.ok === true).map((answer) => answer.code)).toEqual(['EN17092_CLASS_LABEL', 'CE_MARK', 'CARE_LABEL', 'FIBRE_COMPOSITION', 'ANIMAL_ORIGIN_PHRASE'])
    expect(passed.find((answer) => answer.code === 'SIZE_LABEL')).toEqual({ code: 'SIZE_LABEL', ok: false, note: 'Wrong label (LABEL-WRONG)' })
    expect(groupState(passed, 'LABELS')).toBe('failed')
    expect(groupState(passed, 'GARMENT')).toBe('open')
    expect(groupState(passGroup(passed, 'GARMENT'), 'GARMENT')).toBe('passed')
    expect(groupState(passItem([], 'ZIPS'), 'GARMENT')).toBe('partly')
  })

  it('counts the groups done, finds the next one, and is complete only with every check answered', () => {
    let list = passGroup([], 'LABELS')
    expect(groupsDone(list)).toBe(1)
    expect(nextGroup(list)).toBe('GARMENT')
    for (const group of ['GARMENT', 'ARMOUR', 'PACKAGING'] as const) list = passGroup(list, group)
    expect(groupsDone(list)).toBe(4)
    expect(checklistComplete(list)).toBe(true)
    // The domain's own rule agrees: every check answered, a failed one with its note.
    expect(checklistProblems(list, { forDecision: true })).toEqual([])
    expect(checklistProblems(failItem(list, 'ZIPS', noteOf('Zip', 'ZIP-FAULT')), { forDecision: true })).toEqual([])
    expect(list.map((answer) => answer.code)).toEqual([...CHECKLIST_CODES])
  })

  it('a check before packing asks three groups: packaging is ticked where it is packed, and stays when it was answered', () => {
    const three = groupsAsked([], false)
    expect(three).toEqual(['LABELS', 'GARMENT', 'ARMOUR'])
    const list = three.reduce<Answer[]>((all, group) => passGroup(all, group), [])
    expect(checklistComplete(list, three)).toBe(true)
    expect(checklistComplete(list)).toBe(false)
    expect(groupsAsked([{ code: 'HANGTAGS', ok: true, note: null }], false)).toContain('PACKAGING')
  })

  it('passing a failed check again takes its defect back', () => {
    const reason = FAIL_REASONS.find((entry) => entry.code === 'ZIP-FAULT')!
    const lines = withDefect(withDefect([], reason, 13), reason, 13)
    expect(lines).toEqual([{ defectClass: 'MAJOR', code: 'ZIP-FAULT', quantity: 2 }])
    expect(withDefect([{ defectClass: 'MAJOR', code: 'ZIP-FAULT', quantity: 2 }], reason, 2)).toEqual([{ defectClass: 'MAJOR', code: 'ZIP-FAULT', quantity: 2 }])
    expect(withoutDefect(lines, reason)).toEqual([{ defectClass: 'MAJOR', code: 'ZIP-FAULT', quantity: 1 }])
    expect(withoutDefect(withoutDefect(lines, reason), reason)).toEqual([])
    expect(reasonOfNote(noteOf('La cerniera non funziona', 'ZIP-FAULT'))).toBe(reason)
    expect(reasonOfNote('written in the office')).toBeNull()
  })
})

describe('the bench plan: every garment of the lot (the AQL sample is W2b)', () => {
  it('takes the finished garments not yet released as the lot, the whole lot when it is small', () => {
    expect(suggestedLot({ finished: 48, released: 6, pieces: 50 })).toBe(42)
    // owr-ov-d1 (BLOCKS D1): a routing with no scanned operation counts the pieces as finished (before: a lot of 1, then refused).
    expect(suggestedLot({ finished: null, released: 0, pieces: 50 })).toBe(50)
    expect(suggestedLot({ finished: null, released: 8, pieces: 50 })).toBe(42)
    // No table is claimed in W1: the whole lot, no defect accepted, until the inspector states the customer's plan.
    expect(suggestedPlan(6)).toEqual({ lotSize: 6, sampleSize: 6, inspectionLevel: '100%', aqlMajor: '0', aqlMinor: '0', acceptMajor: 0, acceptMinor: 0 })
    expect(suggestedPlan(1000)).toMatchObject({ sampleSize: 1000, acceptMajor: 0, acceptMinor: 0 })
  })

  it('every plan passes the domain\'s plan rules; the sample follows the lot, the acceptance numbers stay within it', () => {
    for (const lot of [1, 2, 9, 30, 120, 600, 5000]) expect(planProblems(suggestedPlan(lot), { pieces: lot }), String(lot)).toEqual([])
    const plan = withPlanValue(withPlanValue(suggestedPlan(48), 'acceptMinor', 2), 'lotSize', 5)
    expect(plan).toMatchObject({ lotSize: 5, sampleSize: 5, acceptMinor: 2 })
    expect(withPlanValue(plan, 'acceptMajor', 9).acceptMajor).toBe(5)
    expect(withPlanValue(plan, 'lotSize', 1)).toMatchObject({ sampleSize: 1, acceptMinor: 1 })
  })
})

const check = (code: Check['code'], state: Check['state']): Check => ({ code, state, message: '', fix: null })

describe('what holds a release and what the bench does next (Q1 (a), QHS-051)', () => {
  it('holds Release for no right, a maker, an open check, nothing to release, then offline', () => {
    const green = [check('QUANTITY', 'OK'), check('LABELS', 'OK')]
    expect(releaseHeld({ online: true, mayRelease: false, made: false, checks: green, releasable: 4 })).toBe('noRight')
    expect(releaseHeld({ online: true, mayRelease: true, made: true, checks: green, releasable: 4 })).toBe('maker')
    expect(releaseHeld({ online: true, mayRelease: true, made: false, checks: [check('LABELS', 'OPEN')], releasable: 4 })).toBe('checks')
    expect(releaseHeld({ online: true, mayRelease: true, made: false, checks: [check('QUANTITY', 'OPEN')], releasable: 0 })).toBe('checks')
    expect(releaseHeld({ online: false, mayRelease: true, made: false, checks: green, releasable: 4 })).toBe('offline')
    expect(releaseHeld({ online: true, mayRelease: true, made: false, checks: green, releasable: 4 })).toBeNull()
  })

  it('offers the labels only to a person who may print them, when they hold the release', () => {
    expect(labelsToPrint([check('LABELS', 'OPEN')], true)).toBe(true)
    expect(labelsToPrint([check('LABELS', 'OPEN')], false)).toBe(false)
    expect(labelsToPrint([check('LABELS', 'OK')], true)).toBe(false)
  })

  it('continues my inspection, starts one, releases, and never lets a maker start or release', () => {
    const can = { record: true, release: true }
    expect(mainAction({ open: { yours: true }, passed: false, made: false }, can)).toBe('continue')
    expect(mainAction({ open: { yours: false }, passed: false, made: false }, can)).toBe('othersOpen')
    expect(mainAction({ open: null, passed: true, made: false }, can)).toBe('release')
    expect(mainAction({ open: null, passed: true, made: true }, can)).toBe('maker')
    expect(mainAction({ open: null, passed: false, made: false }, can)).toBe('start')
    expect(mainAction({ open: null, passed: false, made: false }, { record: false, release: false })).toBeNull()
  })
})

describe('the design cases', () => {
  it('has every state the step names', () => {
    const ids = designScreen.cases.map((item) => item.id)
    for (const id of ['pick', 'empty', 'gate-green', 'gate-red', 'checklist', 'failed-check', 'sign', 'pin-wrong', 'pin-locked', 'release', 'release-refused', 'maker', 'second-person', 'statement', 'labels', 'released', 'hold', 'offline', 'error', 'no-permission', 'view-only'])
      expect(ids).toContain(id)
  })
})

describe('Hold lot at the bench (B-W2a-75; design floor.final "Hold lot": a reason, and an NCR)', () => {
  it('is held for a role that does not record, a lot on hold already, then without the network', () => {
    expect(holdHeld({ online: true, mayRecord: true, holds: 0 })).toBeNull()
    expect(holdHeld({ online: true, mayRecord: false, holds: 0 })).toBe('noRight')
    expect(holdHeld({ online: false, mayRecord: true, holds: 1 })).toBe('already')
    expect(holdHeld({ online: false, mayRecord: true, holds: 0 })).toBe('offline')
  })

  it('holds the open inspection\'s lot, else the finished garments not yet released (at least one)', () => {
    expect(holdQuantity({ lotSize: 24 }, { finished: 48, released: 0, pieces: 48 })).toBe(24)
    expect(holdQuantity(null, { finished: 48, released: 12, pieces: 48 })).toBe(36)
    // owr-ov-d1 (BLOCKS D1): no scanned operation — the pieces count as finished.
    expect(holdQuantity(null, { finished: null, released: 0, pieces: 10 })).toBe(10)
  })
})

describe('B-W2b-17: the bench list says who the open inspection is assigned to', () => {
  it('mine, an office person by name, another bench inspector never named; none without an assignee', () => {
    expect(benchAssignee(null)).toBeNull()
    expect(benchAssignee(undefined)).toBeNull()
    expect(benchAssignee({ kind: 'WORKER', mine: true, name: null })).toEqual({ kind: 'MINE' })
    expect(benchAssignee({ kind: 'USER', mine: true, name: 'Bea Demo' })).toEqual({ kind: 'MINE' })
    expect(benchAssignee({ kind: 'USER', mine: false, name: 'Bea Demo' })).toEqual({ kind: 'OFFICE', name: 'Bea Demo' })
    // A worker's name never reaches a list, even if an answer carried one.
    expect(benchAssignee({ kind: 'WORKER', mine: false, name: 'Someone' })).toEqual({ kind: 'OTHER' })
    expect(assigneeKey({ kind: 'MINE' })).toEqual({ key: 'pick.assigned.mine' })
    expect(assigneeKey({ kind: 'OFFICE', name: 'Bea Demo' })).toEqual({ key: 'pick.assigned.office', params: { name: 'Bea Demo' } })
    expect(assigneeKey({ kind: 'OFFICE', name: null })).toEqual({ key: 'pick.assigned.officeUnnamed' })
    expect(assigneeKey({ kind: 'OTHER' })).toEqual({ key: 'pick.assigned.other' })
  })

  it('every assignee and due word is in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['floor-final']!
      for (const key of ['pick.assigned.mine', 'pick.assigned.office', 'pick.assigned.officeUnnamed', 'pick.assigned.other', 'pick.overdue', 'pick.inspectionDue', 'pick.inspectionOverdue']) expect(words[key], `${locale} ${key}`).toBeTruthy()
    }
  })
})

describe('which baskets an inspection looks at', () => {
  const row = { waiting: { baskets: [{ bundleId: 'a', code: 'B-1', garments: 10 }, { bundleId: 'b', code: 'B-2', garments: 12 }], past: 3 } }

  it('all that wait stand ready; one tap takes one off, and the lot is what is left; the last one stays', () => {
    const picks = lotPicksOf(row)
    expect(picks.map((pick) => [pick.id, pick.garments])).toEqual([['a', 10], ['b', 12], [PAST, 3]])
    const all = new Set(picks.map((pick) => pick.id))
    expect(lotOfPicks(picks, all)).toEqual({ lotSize: 25, basketIds: ['a', 'b'] })
    const one = pickTapped(pickTapped(all, PAST), 'a')
    expect(lotOfPicks(picks, one)).toEqual({ lotSize: 12, basketIds: ['b'] })
    expect(pickTapped(one, 'b')).toBe(one)
    expect(lotOfPicks(picks, pickTapped(one, 'a'))).toEqual({ lotSize: 22, basketIds: ['a', 'b'] })
  })

  it('a basket that another inspection looks at is not picked by itself; one tap takes it', () => {
    const picks = lotPicksOf({ waiting: { baskets: [{ bundleId: 'a', code: 'B-1', garments: 10, open: true }, { bundleId: 'b', code: 'B-2', garments: 12 }], past: 0 } })
    expect([...firstPicked(picks)]).toEqual(['b'])
    // Another inspection looks at the only one there: nothing is picked, and the page says so.
    expect([[...firstPicked(picks.slice(0, 1))], allTaken(picks.slice(0, 1)), allTaken(picks), allTaken([])]).toEqual([[], true, false, false])
  })

  it('nothing known of baskets (an older office, or none waits): the lot is a number, as before', () => {
    expect([lotPicksOf({}), lotPicksOf({ waiting: { baskets: [], past: 0 } })]).toEqual([[], []])
    // Garments that went on with no inspection are one choice, and the opening names the baskets they are in.
    const gone = lotPicksOf({ waiting: { baskets: [], past: 4, pastIds: ['g', 'h'] } })
    expect(lotOfPicks(gone, firstPicked(gone))).toEqual({ lotSize: 4, basketIds: ['g', 'h'] })
  })
})

describe('a release of garments that each have a number of their own', () => {
  const ready = [{ id: 'a', serial: 'SN-1' }, { id: 'b', serial: 'SN-2' }, { id: 'c', serial: 'SN-3' }]

  it('starts with every garment that can go, by its number; without numbers it goes by count', () => {
    expect(releaseStart({ releasable: 3, readySerials: ready })).toEqual({ quantity: 3, serials: ['a', 'b', 'c'] })
    // One of the three was scrapped after its number was printed, and nobody wrote which: a person reads the two that go.
    expect(releaseStart({ releasable: 2, readySerials: ready })).toEqual({ quantity: 0, serials: [] })
    expect(releaseStart({ releasable: 24, readySerials: [] })).toEqual({ quantity: 24, serials: [] })
    expect(releaseStart(undefined)).toEqual({ quantity: 1, serials: [] })
  })

  it('never picks by itself a garment nobody is sure of', () => {
    expect(releaseStart({ releasable: 1, readySerials: [{ id: 'a', serial: 'SN-1', looked: false }, { id: 'b', serial: 'SN-2', looked: true }] })).toEqual({ quantity: 1, serials: ['b'] })
    expect(releaseStart({ releasable: 1, readySerials: [{ id: 'a', serial: 'SN-1', looked: false }] })).toEqual({ quantity: 0, serials: [] })
  })

  it('one tap puts one in or out, and the count follows; one that is not ready any more goes', () => {
    expect(pickSerial(['a', 'b', 'c'], 'b', ready)).toEqual({ quantity: 2, serials: ['a', 'c'] })
    expect(pickSerial(['a', 'c'], 'b', ready)).toEqual({ quantity: 3, serials: ['a', 'b', 'c'] })
    expect(pickSerial(['a', 'b'], 'b', ready.slice(1))).toEqual({ quantity: 0, serials: [] })
  })

  it('says why the picked ones can not go', () => {
    expect(serialsHeld({ releasable: 2, serials: ready }, 0)).toBe('release.pickOne')
    expect(serialsHeld({ releasable: 2, serials: ready }, 3)).toBe('release.pickFewer')
    expect(serialsHeld({ releasable: 2, serials: ready }, 2)).toBeNull()
    expect(serialsHeld({ releasable: 24, serials: [] }, 0)).toBeNull()
  })
})
