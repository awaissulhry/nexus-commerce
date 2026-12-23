import { describe, expect, it } from 'vitest'
import { TAKEN_BACK } from '../../../platform/print/rules'
import { labelWord, notOnPaper, oldLabelIsOn, type LabelMade, withoutMute } from './label-jobs'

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

describe('what the last label of a box says against now', () => {
  const says = { mark: 'now', of: 2 }
  const label = (seconds: number, more: Partial<LabelMade> = {}): LabelMade => ({ at: at(seconds), out: 'YES', says, zpl: null, ...more })
  it('the same, and the printer called it printed: no paper brings it again', () => {
    expect(labelWord([label(40)], says)).toBe('SAID')
    expect(labelWord([label(90, { out: 'NO' }), label(40), label(400, { says: { mark: 'before', of: 2 } })], says)).toBe('SAID')
    // "Box 1" is the same label when there are two.
    expect(labelWord([label(40, { says: { mark: 'now', of: null } })], says)).toBe('SAID')
  })
  it('only sent, failed, made as a PDF, or from before it was kept what one says: nobody can say', () => {
    expect([[label(5, { out: 'MAYBE' })], [label(5, { out: 'NO' })], [label(5, { pdf: true })], [label(40), label(5, { out: 'MAYBE' })], [label(40, { says: null })], []].map((labels) => labelWord(labels, says))).toEqual(['OPEN', 'OPEN', 'OPEN', 'OPEN', 'OPEN', 'OPEN'])
  })
  it('something on it changed since, also when the printer or a PDF brought it', () => {
    const before = { mark: 'before', of: 2 }
    expect([label(40, { says: before }), label(40, { says: before, pdf: true }), label(40, { says: before, out: 'MAYBE' }), label(40, { says: { mark: 'now', of: 3 } })].map((one) => labelWord([one], says))).toEqual(['OTHER', 'OTHER', 'OTHER', 'OTHER'])
  })
})

describe('a printer that never said "printed" of anything', () => {
  const sent = (seconds: number, status: string, printerId: string) => ({ ...job(seconds, status), printerId })
  const left = (...jobs: ReturnType<typeof sent>[]) => withoutMute(jobs, new Set(['speaks'])).map((one) => `${one.status} ${one.printerId}`)
  it('hides what it took, and the older prints of the same paper; one that came out stays, and so does a newer one', () => {
    expect(left(sent(40, 'SENT', 'mute'))).toEqual([])
    expect(left(sent(90, 'FAILED', 'speaks'), sent(40, 'SENT', 'mute'))).toEqual([])
    expect(left(sent(90, 'PRINTED', 'speaks'), sent(40, 'SENT', 'mute'), sent(5, 'FAILED', 'speaks'))).toEqual(['PRINTED speaks', 'FAILED speaks'])
    expect(left(sent(40, 'SENT', 'speaks'), sent(5, 'QUEUED', 'mute'))).toEqual(['SENT speaks', 'QUEUED mute'])
    expect(left({ ...sent(90, 'FAILED', 'speaks'), recordId: 'other' }, sent(40, 'SENT', 'mute'))).toEqual(['FAILED speaks'])
  })
})
