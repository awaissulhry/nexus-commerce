import { describe, expect, it } from 'vitest'
import { SCAN_REFUSALS } from '../scans/rules'
import { checklistHold, NO_PHOTO, noPhotoCheck, openSteps, photoNeededRefusal, standingTicks, stepMet, stepsOfInstructions } from './rules'

const INSTRUCTIONS = ['Sew the collar to the neck line.', '', '[ ] TRIM_THREADS Trim the threads', '  [o] POCKET_ZIP Close the pocket zip  ', '[ ] TRIM_THREADS Named twice', '[x] DONE_ALREADY Not a step', '[ ] lower Not a code', '[ ] NO_WORDS'].join('\n')

describe('the steps written in the instructions (MES-102)', () => {
  it('reads required and optional steps in their order; every other line is plain instructions', () => {
    expect(stepsOfInstructions(INSTRUCTIONS)).toEqual([
      { code: 'TRIM_THREADS', words: 'Trim the threads', required: true },
      { code: 'POCKET_ZIP', words: 'Close the pocket zip', required: false },
    ])
  })

  it('an operation with no such line has no checklist', () => {
    expect(stepsOfInstructions(null)).toEqual([])
    expect(stepsOfInstructions('Measure over a thin base layer, arms relaxed.')).toEqual([])
  })
})

describe('what stands and what holds Finish', () => {
  const steps = [
    { code: 'A', words: 'First', required: true },
    { code: 'B', words: 'Second', required: true },
    { code: 'C', words: 'Third', required: false },
    { code: 'D', words: 'Fourth', required: true },
    { code: 'E', words: 'Fifth', required: true },
  ]

  it('the latest tick of a step stands', () => {
    expect(standingTicks([{ stepCode: 'A', outcome: 'DONE' }, { stepCode: 'A', outcome: 'NOT_APPLICABLE' }]).get('A')?.outcome).toBe('NOT_APPLICABLE')
  })

  it('counts only the required steps with no tick; either outcome satisfies one', () => {
    expect(openSteps(steps, [{ stepCode: 'A' }, { stepCode: 'C' }]).map((step) => step.code)).toEqual(['B', 'D', 'E'])
    expect(openSteps(steps, ['A', 'B', 'D', 'E'].map((stepCode) => ({ stepCode })))).toEqual([])
  })

  it('holds Finish in words, not final (it passes once they are ticked)', () => {
    expect(checklistHold([], { bundleCode: 'B-1' })).toBeNull()
    expect(checklistHold(steps.slice(0, 1), { bundleCode: 'B-1' })).toMatchObject({ code: 'CHECKLIST_OPEN', final: false, message: 'Bundle B-1: one step is not ticked yet (First).' })
    expect(checklistHold(steps, { bundleCode: 'B-1' })?.message).toBe('Bundle B-1: 5 steps are not ticked yet (First, Second, Third and 2 more).')
  })
})

describe('a step proved by a photo (owb-fl-f1a: `[p] CODE words`)', () => {
  const steps = stepsOfInstructions(['Check the jacket.', '[ ] SEAMS Check the seams', '[p] PHOTO_FRONT Photo of the front', '[o] TAG Check the hang tag'].join('\n'))

  it('reads `[p]` as a required step with photo: true; `[ ]` and `[o]` carry no photo mark', () => {
    expect(steps).toEqual([
      { code: 'SEAMS', words: 'Check the seams', required: true },
      { code: 'PHOTO_FRONT', words: 'Photo of the front', required: true, photo: true },
      { code: 'TAG', words: 'Check the hang tag', required: false },
    ])
  })

  it('is met only by the standing tick WITH its photo: a plain tick (DONE or NOT_APPLICABLE) leaves it open', () => {
    expect(openSteps(steps, [{ stepCode: 'SEAMS' }, { stepCode: 'PHOTO_FRONT' }]).map((step) => step.code)).toEqual(['PHOTO_FRONT'])
    expect(openSteps(steps, [{ stepCode: 'SEAMS' }, { stepCode: 'PHOTO_FRONT', fileId: null }]).map((step) => step.code)).toEqual(['PHOTO_FRONT'])
    expect(openSteps(steps, [{ stepCode: 'SEAMS' }, { stepCode: 'PHOTO_FRONT', fileId: 'f-1' }])).toEqual([])
    // The latest tick stands: a plain one after the photo leaves the step open again.
    expect(openSteps(steps, [{ stepCode: 'SEAMS' }, { stepCode: 'PHOTO_FRONT', fileId: 'f-1' }, { stepCode: 'PHOTO_FRONT', fileId: null }]).map((step) => step.code)).toEqual(['PHOTO_FRONT'])
    // A plain step is met by any tick, a photo on it too.
    expect(stepMet(steps[0]!, { stepCode: 'SEAMS' })).toBe(true)
    expect(stepMet(steps[0]!, { stepCode: 'SEAMS', fileId: 'f-2' })).toBe(true)
    expect(stepMet(steps[1]!, undefined)).toBe(false)
  })

  it('holds Finish in words that name the photo; a plain tick on it is refused, final, with its own code', () => {
    expect(checklistHold(openSteps(steps, [{ stepCode: 'SEAMS' }]), { bundleCode: 'B-1' })).toMatchObject({
      code: 'CHECKLIST_OPEN',
      final: false,
      message: 'Bundle B-1: one step is not done yet (Photo of the front).',
      fix: 'Tick the steps and take the photos, then Finish.',
    })
    expect(photoNeededRefusal(steps[1]!)).toEqual({ code: 'CHECKLIST_PHOTO_NEEDED', message: 'Photo of the front: this step is proved by a photo, not a tick.', fix: 'Take its photo with the camera on the step.', final: true })
    expect(SCAN_REFUSALS).toContain('CHECKLIST_PHOTO_NEEDED')
  })
})

// owr-ov-c5 (BLOCKS.md C33): "No photo possible", the team leader's reason and PIN, passes a photo step.
describe('owr-ov-c5: "No photo possible" on a photo step (C33)', () => {
  const steps = stepsOfInstructions('[ ] SEAMS Check the seams\n[p] PHOTO_FRONT Photo of the front')

  it('a NOT_APPLICABLE tick on a photo step meets it (only the override writes one); a DONE tick without the photo still does not', () => {
    expect(openSteps(steps, [{ stepCode: 'SEAMS' }, { stepCode: 'PHOTO_FRONT', fileId: null, outcome: 'NOT_APPLICABLE' }])).toEqual([])
    expect(openSteps(steps, [{ stepCode: 'SEAMS' }, { stepCode: 'PHOTO_FRONT', fileId: null, outcome: 'DONE' }]).map((step) => step.code)).toEqual(['PHOTO_FRONT'])
    expect(stepMet(steps[1]!, { stepCode: 'PHOTO_FRONT', outcome: 'NOT_APPLICABLE' })).toBe(true)
    // A photo taken after the "No photo possible" meets it too (the latest tick stands).
    expect(openSteps(steps, [{ stepCode: 'SEAMS' }, { stepCode: 'PHOTO_FRONT', outcome: 'NOT_APPLICABLE' }, { stepCode: 'PHOTO_FRONT', fileId: 'f-1', outcome: 'DONE' }])).toEqual([])
  })

  it('is a warning the team leader passes with a reason (the kit: code NO_PHOTO, the step in its words)', () => {
    expect(noPhotoCheck(steps[1]!)).toEqual({ code: NO_PHOTO, words: 'Photo of the front: this step is proved by a photo. No photo possible? Say why; the team leader signs it.', said: { en: 'Photo of the front: this step is proved by a photo. No photo possible? Say why; the team leader signs it.', it: 'Photo of the front: questo passo si prova con una foto. La foto non è possibile? Di’ perché; firma il capo squadra.' }, overridable: true })
  })
})
