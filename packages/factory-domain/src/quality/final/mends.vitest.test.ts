import { describe, expect, it } from 'vitest'
import { READY_DEPARTMENTS } from '../../production/departments/ready'
import { mendStepOf } from './mends'
import { FAULT_WORDS } from './tiles'

const step = (id: string, departmentNumber: number | null) => ({ id, departmentNumber })
const WAY = [step('pattern', 1), step('cut', 2), step('print', 3), step('sew', 4)]

describe('who puts right what the final check found', () => {
  it('each fault goes to who does that work', () => {
    const to = Object.fromEntries(FAULT_WORDS.map(({ code }) => [code, mendStepOf(WAY, code)?.id]))
    expect(to).toEqual({ STITCH: 'sew', ZIPS: 'sew', LOGO: 'print', COLOUR: 'cut', SIZE: 'cut', DAMAGED: 'sew' })
  })

  it('a way without that department: the step right before the check; nothing before it: none', () => {
    expect(mendStepOf([step('sew', 4), step('own', 12)], 'LOGO')?.id).toBe('own')
    expect(mendStepOf([step('pattern', 1), step('sew', 4)], 'SIZE')?.id).toBe('pattern')
    expect(mendStepOf([], 'STITCH')).toBeNull()
  })

  it('passed twice: the last time', () => {
    expect(mendStepOf([step('print', 3), step('sew', 4), step('print again', 3)], 'LOGO')?.id).toBe('print again')
  })

  it('the numbers are the ready departments\' own', () => {
    const kind = (number: number) => READY_DEPARTMENTS.find((entry) => entry.number === number)?.kind
    expect([kind(2), kind(3), kind(4)]).toEqual(['CUTTING', 'FINISHING', 'SEWING'])
  })
})
