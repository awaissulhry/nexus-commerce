import { describe, expect, it } from 'vitest'
import { TAKEN_BACK } from '../../../platform/print/rules'
import { notOnPaper, oldLabelIsOn, saidPrinted, type LabelMade } from './label-jobs'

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

describe('thirty boxes sent with one press', () => {
  const one = (box: string, seconds: number, status: string, out: number | null = null) => ({ recordId: box, status, createdAt: at(seconds), lastError: null, printedAt: out === null ? null : at(out) })
  const last = (...jobs: ReturnType<typeof one>[]) => notOnPaper(jobs, { id: 'b30', marksPrintedAt: at(50) }, now)
  it('the last one waits for its turn: every label that comes out gives the next one its own seconds', () => {
    expect(last(one('b1', 50, 'PRINTED', 48), one('b29', 50, 'PRINTED', 2), one('b30', 50, 'SENT'))).toBe(false)
    // Nothing came for more than twenty seconds: the printer stopped before it.
    expect(last(one('b1', 50, 'PRINTED', 48), one('b29', 50, 'PRINTED', 25), one('b30', 50, 'SENT'))).toBe(true)
    // One that failed is asked about at once, whatever the others do.
    expect(last(one('b29', 50, 'PRINTED', 2), one('b30', 50, 'FAILED'))).toBe(true)
  })
})

describe('whether the label on the box may be an old one', () => {
  const label = (seconds: number, out: LabelMade['out'], zpl: string | null, mark: string | null = null, of: number | null = null): LabelMade => ({ at: at(seconds), out, zpl, says: mark === null ? null : { mark, of } })
  it('an old one came out, the new one is lost: yes, at once; came out too, or made as a PDF: no', () => {
    expect([oldLabelIsOn([label(90, 'YES', 'Milano'), label(1, 'NO', 'Roma')]), oldLabelIsOn([label(90, 'YES', 'Milano'), label(1, 'MAYBE', 'Roma')])]).toEqual([true, true])
    expect([oldLabelIsOn([label(90, 'YES', 'Milano'), label(1, 'YES', 'Roma')]), oldLabelIsOn([label(90, 'YES', 'Milano')]), oldLabelIsOn([])]).toEqual([false, false, false])
  })
  it('the same label printed once more is no old one; one that may have come out is', () => {
    expect([oldLabelIsOn([label(90, 'YES', 'Roma'), label(1, 'NO', 'Roma')]), oldLabelIsOn([label(90, 'MAYBE', 'Milano'), label(1, 'NO', 'Roma')]), oldLabelIsOn([label(90, 'NO', 'Milano'), label(1, 'NO', 'Roma')])]).toEqual([false, true, false])
    // What lies under the last one that came out counts no more.
    expect(oldLabelIsOn([label(99, 'YES', 'Milano'), label(50, 'YES', 'Roma'), label(1, 'NO', 'Roma')])).toBe(false)
  })
  it('a PDF is compared by the mark of what it says; one without a mark counts as another', () => {
    expect([oldLabelIsOn([label(90, 'YES', null, 'm1'), label(1, 'NO', 'Roma', 'm1')]), oldLabelIsOn([label(90, 'YES', null, 'm0'), label(1, 'NO', 'Roma', 'm1')]), oldLabelIsOn([label(90, 'YES', null), label(1, 'NO', 'Roma', 'm1')])]).toEqual([false, true, true])
  })
  it('"Box 1" and "Box 1 of 3" are the same label; "of 2" and "of 3" are not; two copies on another printer are', () => {
    const then = (before: number | null, now: number | null) => oldLabelIsOn([label(90, 'YES', 'one', 'm1', before), label(1, 'NO', 'other paper', 'm1', now)])
    expect([then(null, 3), then(3, 3), then(3, null), then(2, 3)]).toEqual([false, false, false, true])
  })
})

describe('whether the printer said "printed" of the label the box carries now', () => {
  const box = (seconds: number | null) => ({ id: 'box', marksPrintedAt: seconds === null ? null : at(seconds) })
  it('only then no paper brings it again', () => {
    expect(saidPrinted([job(40, 'PRINTED')], box(40))).toBe(true)
    expect(saidPrinted([job(90, 'FAILED', 'paper out'), job(40, 'PRINTED')], box(40))).toBe(true)
  })
  it('one only sent, one that failed, one of another box, one made as a PDF since, or a label that is due again is nobody’s word', () => {
    expect([[job(5, 'QUEUED')], [job(5, 'SENT')], [job(5, 'FAILED', 'paper out')], [job(40, 'PRINTED'), job(5, 'SENT')], []].map((jobs) => saidPrinted(jobs, box(40)))).toEqual([false, false, false, false, false])
    expect([saidPrinted([{ ...job(40, 'PRINTED'), recordId: 'other' }], box(40)), saidPrinted([job(40, 'PRINTED')], box(5)), saidPrinted([job(40, 'PRINTED')], box(null))]).toEqual([false, false, false])
  })
})
