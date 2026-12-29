import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { stillPastWords } from '../fittings/results'

/**
 * owr-s4-f7b (the lead's pick A, 2026-12-05) — ONE rule of "past" for a promise day: the promise command asks promiseDayChecksAt on its
 * own clock, and each caller asks the SAME function before it calls, so a caller never passes a day the command then refuses with the
 * kit's 409 PROMISE_DAY_PAST (a site west of Rome in its evening; a check just before midnight). The rule's cases: factory-domain
 * sales/orders/orders.vitest and planning/promise-keep/promise-keep.vitest.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s4-f7b: the callers of the promise command ask its own rule', () => {
  it('the command itself', () => {
    expect(read('./moves.ts')).toContain('await passChecks(tools, promiseDayChecksAt(tools.now, body.promiseDate, await companyZone(tx, order.companyId))')
  })
  it('fittings: before the command (the answer says why) and once more on the command\'s clock; never the old hand-made check', () => {
    const results = read('../fittings/results.ts')
    expect(results).toContain('(promiseDayChecksAt(now, to!, facts.zone).length > 0 ? stillPastWords(row.alterationDays, to!) : null)')
    expect(results).toContain('if (promise.moved && line && promiseDayChecksAt(tools.now, promise.to!, facts.zone).length > 0) promise = { ...promise, moved: false, why: stillPastWords(row.alterationDays, promise.to!) }')
    expect(results).not.toContain('to! < businessDate(now)')
    expect(stillPastWords(4, '2026-12-03')).toBe('Moved by 4 days the promise would still be past (2026-12-03): sales sets a new date.')
  })
  it('re-promise: the line date follows by lineDateFollows on the command\'s clock, never the site\'s day', () => {
    const repromise = read('../../planning/promise-keep/repromise.ts')
    expect(repromise).toContain('if (lineDate !== null && lineDateFollows({ lineDate, typed, status, now: tools.now, zone })) {')
    expect(repromise).not.toContain('lineDate >= today')
  })
})
