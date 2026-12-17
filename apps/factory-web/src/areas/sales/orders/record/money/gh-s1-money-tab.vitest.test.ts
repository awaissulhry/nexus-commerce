import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../../lib/api/errors'
import { writeProblem } from '../../model'
import { paidTooMuchOf } from '../band/model'
import { zipProblemOf } from '../band/use-order-flow'

// gh-s1-money-tab (glitch hunt 12-07, lane S1): the Money tab and Files say true things — a closed month (C2, C5), the zip and notice
// refusals in the reader's words (C6), the files the store could not give (C7), "paid too much" on the same parts as "still to pay"
// (C8), the take-out's Undo on every tab (C9).
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const conflict = (path: string) => new ApiError('conflict', 409, 'conflict', 'English for the logs.', null, [{ path, message: 'x' }])

describe('C2 · C5: a day in a soft-locked month', () => {
  it('is said as such, never "the order moved on meanwhile"; nothing is read again', () => {
    expect(writeProblem(conflict('period/SOFT_LOCKED'))).toEqual({ key: 'problem.write.softLocked', reload: false })
    for (const language of ['en', 'it']) expect(read(`../../../../../../messages/${language}/orders.json`), language).toContain('      "softLocked": "')
  })
  it('the payment whose take-out met the lock asks its reason when its window opens again', () => {
    const acts = read('../use-money-acts.ts')
    expect(acts).toContain('lockedPayment.current = paymentId')
    expect(acts).toContain("setLockAsked(next?.kind === 'undoPayment' && next.paymentId === lockedPayment.current) // C2")
    expect(acts).not.toContain('      setLockAsked(false)\n')
  })
})

describe('C6 · C7: the zip and the notices', () => {
  it('a zip refusal is a key of ours by its path; anything else the generic one', () => {
    expect(zipProblemOf(conflict('zip/EMPTY'))).toBe('zip.empty')
    expect(zipProblemOf(conflict('zip/TOO_BIG'))).toBe('zip.tooBig')
    expect(zipProblemOf(new ApiError('conflict', 409, 'conflict', 'These files are more than 200…'))).toBe('zip.failed')
    expect(zipProblemOf(new Error('x'))).toBe('zip.failed')
    expect(read('../view/FilesTab.tsx')).toContain('title={f(zip.problem) /* gh-s1-money-tab (C6): always a key of ours */}')
  })
  it('the files the store could not give are counted (x-missing) and said', () => {
    expect(read('../band/api.ts')).toContain("missing = countOf(headers.get('x-missing'))")
    expect(read('../view/FilesTab.tsx')).toContain("{zip?.missing ? <p className=\"fw-pt-quiet\">{f('zip.missing', { count: zip.missing })}</p> : null")
  })
  it('a notice refusal is a key: a conflict says it changed and reads the notices again', () => {
    const flow = read('../band/use-order-flow.ts')
    expect(flow).toContain("setNoticeAct({ busy: null, problem: changed ? 'notices.changed' : priced ? 'notices.priceWords' : 'notices.failed' })")
    expect(flow).toContain('if (changed) void readNotices(orderId)')
  })
  it('the words, en and it', () => {
    for (const language of ['en', 'it']) {
      const words = read(`../../../../../../messages/${language}/order-record-flow.json`)
      for (const key of ['"empty": "', '"tooBig": "', '"missing_one": "', '"missing_other": "', '"changed": "']) expect(words, `${language} ${key}`).toContain(key)
    }
  })
})

describe('C8: "paid too much" on the same parts as "still to pay"', () => {
  it('a 100 % paid order closed short: what is over is said', () => {
    expect(paidTooMuchOf({ total: 100000, paid: 100000, neverBilled: 20000 })).toBe(20000)
    expect(paidTooMuchOf({ total: 100000, paid: 90000, credited: 10000 })).toBeNull()
    expect(paidTooMuchOf({ total: 100000, paid: 95000, credited: 5000, writtenOff: 5000 })).toBe(5000)
    expect(paidTooMuchOf({ total: 100000, paid: 104000 })).toBe(4000)
  })
  it('How it adds up has the row, so the sum is true; the banner reads the same parts', () => {
    const totals = read('./totals.ts')
    expect(totals).toContain("...(over > 0 ? [{ words: word('moneyTab.totals.adds.paidTooMuch'), amount: over, sign: 'plus' as const }] : []),")
    expect(read('./view/MoneyTab.tsx')).toContain('paidTooMuchOf({ total: moneyTotalOf(order), paid: order.money?.paid, neverBilled: order.money?.neverBilled, credited: order.money?.credited, writtenOff: order.money?.writtenOff })')
  })
})

describe('C9: the take-out’s Undo on every tab', () => {
  it('drawn in the page’s notices, not in the Money tab', () => {
    expect(read('../view/OrderRecordView.tsx')).toContain('{model.takingOut ? <TakingOut onUndo={actions?.onTakeOutUndo} /> : null}')
    expect(read('./view/MoneyTab.tsx')).not.toContain('<TakingOut')
  })
})
