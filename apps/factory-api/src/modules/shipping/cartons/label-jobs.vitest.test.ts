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
  it('one that failed, that waits for more than a minute, or that the printer has for longer and never said "printed" of, is', () => {
    expect([asked(job(5, 'FAILED', 'paper out')), asked(job(70, 'QUEUED')), asked(job(70, 'SENT'))]).toEqual([true, true, true])
  })
  it('one sent again after a failed one is only when the printer says so', () => {
    expect([asked(job(40, 'FAILED', 'paper out'), job(5, 'QUEUED')), asked(job(40, 'FAILED', 'paper out'), job(5, 'SENT')), asked(job(40, 'FAILED', 'paper out'), job(5, 'PRINTED'))]).toEqual([true, true, false])
    // An old failure is over once a label came out after it.
    expect(asked(job(400, 'FAILED', 'paper out'), job(300, 'PRINTED'), job(5, 'QUEUED'))).toBe(false)
  })
  it('pressed every forty seconds at a dead printer: the wait is counted from the first press', () => {
    expect(asked(job(120, 'FAILED', TAKEN_BACK), job(80, 'FAILED', TAKEN_BACK), job(40, 'FAILED', TAKEN_BACK), job(5, 'QUEUED'))).toBe(true)
    expect(asked(job(20, 'FAILED', TAKEN_BACK), job(5, 'QUEUED'))).toBe(false)
  })
})
