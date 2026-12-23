import { describe, expect, it } from 'vitest'
import { TAKEN_BACK } from '../../../platform/print/rules'
import { notOnPaper } from './label-jobs'

/** A label of a box, printed so many seconds ago; the last print is the newest. */
const at = (seconds: number) => new Date(1_000_000 - seconds * 1_000)
const now = at(0)
const job = (seconds: number, status: string, lastError: string | null = null) => ({ recordId: 'box', status, createdAt: at(seconds), lastError })
const asked = (...jobs: ReturnType<typeof job>[]) => notOnPaper(jobs, { id: 'box', marksPrintedAt: jobs.length === 0 ? null : [...jobs].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]!.createdAt }, now)

describe('whether the last label of a box is on paper', () => {
  it('one just sent, one printed, or none at all is nobody’s question', () => {
    expect([asked(), asked(job(5, 'QUEUED')), asked(job(5, 'SENT')), asked(job(500, 'PRINTED'))]).toEqual([false, false, false, false])
  })
  it('one that failed, that waits for more than twenty seconds, or that the printer has for longer and never said "printed" of, is', () => {
    expect([asked(job(5, 'FAILED', 'paper out')), asked(job(21, 'QUEUED')), asked(job(21, 'SENT'))]).toEqual([true, true, true])
  })
  it('one sent again after a failed one is only when the printer says so', () => {
    expect([asked(job(40, 'FAILED', 'paper out'), job(5, 'QUEUED')), asked(job(40, 'FAILED', 'paper out'), job(5, 'SENT')), asked(job(40, 'FAILED', 'paper out'), job(5, 'PRINTED'))]).toEqual([true, true, false])
    // An old failure is over once a label came out after it.
    expect(asked(job(400, 'FAILED', 'paper out'), job(300, 'PRINTED'), job(5, 'QUEUED'))).toBe(false)
  })
  it('pressed again and again: the time runs from the first print nobody called printed, also when the printer took it and fell asleep', () => {
    expect(asked(job(120, 'FAILED', TAKEN_BACK), job(40, 'FAILED', TAKEN_BACK), job(5, 'QUEUED'))).toBe(true)
    expect([asked(job(120, 'SENT'), job(5, 'QUEUED')), asked(job(120, 'SENT'), job(5, 'PRINTED')), asked(job(120, 'PRINTED'), job(5, 'QUEUED'))]).toEqual([true, false, false])
    // Something on the label changed, and it was printed anew at once: that is no silent printer.
    expect(asked(job(8, 'QUEUED'), job(5, 'QUEUED'))).toBe(false)
  })
})
