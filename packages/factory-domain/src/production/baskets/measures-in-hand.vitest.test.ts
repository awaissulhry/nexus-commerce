import { describe, expect, it } from 'vitest'
import { garmentMeasures, inHands, measuresStop, type MeasuresFacts } from './measures-in-hand'

const facts = (more: Partial<MeasuresFacts> = {}): MeasuresFacts => ({ toMeasure: true, stepKind: 'CUTTING', stepDepartmentId: 'pattern', hereDepartmentId: 'pattern', workOpen: true, startedByMe: true, skillMissing: false, hasRecord: true, ...more })

describe('the measures of the basket in my hands', () => {
  it('open for who has it started, in the department where it is laid out or cut', () => {
    expect(measuresStop(facts())).toBeNull()
  })

  it('stay closed in every other case, and say which', () => {
    expect(measuresStop(facts({ toMeasure: false }))).toBe('NOT_TO_MEASURE')
    expect(['SEWING', 'INSPECTION', 'PACKING', 'FINISHING', 'ASSEMBLY', null].map((stepKind) => measuresStop(facts({ stepKind })))).toEqual(Array(6).fill('OTHER_WORK'))
    expect(measuresStop(facts({ stepDepartmentId: null, hereDepartmentId: null }))).toBe('OTHER_WORK')
    expect(['cutting', null].map((hereDepartmentId) => measuresStop(facts({ hereDepartmentId })))).toEqual(['OTHER_DEPARTMENT', 'OTHER_DEPARTMENT'])
    expect(measuresStop(facts({ startedByMe: false }))).toBe('NOT_STARTED')
    expect(measuresStop(facts({ workOpen: false }))).toBe('NOT_OPEN')
    expect(measuresStop(facts({ skillMissing: true, hasRecord: false }))).toBe('NO_SKILL')
    expect(measuresStop(facts({ skillMissing: true, startedByMe: false }))).toBe('NO_SKILL')
    expect(measuresStop(facts({ hasRecord: false }))).toBe('ON_PAPER')
    // Who may not see them hears nothing of what the record holds.
    expect(measuresStop(facts({ startedByMe: false, hasRecord: false }))).toBe('NOT_STARTED')
  })
})

describe('in their hands', () => {
  const today = (at: Date) => at.toISOString().startsWith('2026-12-23')
  const paused = (at: string) => ({ open: 'PAUSED' as const, pauses: [{ at: new Date('2026-12-20T08:00:00.000Z'), to: new Date('2026-12-20T09:00:00.000Z') }, { at: new Date(at), to: null }] })

  it('while it runs, and while it is paused on the day of the pause; not a day later, and not once it is over', () => {
    expect(inHands({ open: 'RUNNING', pauses: [] }, today)).toBe(true)
    expect([inHands(paused('2026-12-23T10:00:00.000Z'), today), inHands(paused('2026-12-22T17:00:00.000Z'), today)]).toEqual([true, false])
    expect(inHands({ open: null, pauses: [] }, today)).toBe(false)
  })
})

describe('what the screen shows of a record', () => {
  const points = [{ code: 'CHEST', name: 'Chest' }, { code: 'WAIST', name: 'Waist' }, { code: 'PESO', name: 'Weight' }]
  const cm = (value: string) => ({ value, unit: 'cm' })

  it('the points that were measured, in the garment\'s order, then the height; never the weight, never what the garment does not ask', () => {
    const rows = garmentMeasures(points, { height: cm('181'), WAIST: cm('88.5'), CHEST: cm('104'), weight: { value: '82', unit: 'kg' }, PESO: { value: '82', unit: 'kg' }, SHOE: cm('28') })
    expect(rows).toEqual([{ code: 'CHEST', name: 'Chest', ...cm('104') }, { code: 'WAIST', name: 'Waist', ...cm('88.5') }, { code: 'height', name: null, ...cm('181') }])
  })

  it('a height that is a point of the garment stands once; nothing measured, nothing shown', () => {
    expect(garmentMeasures([{ code: 'height', name: 'Height' }], { height: cm('181') })).toEqual([{ code: 'height', name: null, ...cm('181') }])
    expect(garmentMeasures(points, {})).toEqual([])
  })
})
