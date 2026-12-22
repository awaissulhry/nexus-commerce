import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { writeProblem } from '../model'

// gh-s1-rest (glitch hunt 12-07, lane S1's open rows): S1-B2 the head's "Ask <customer> to accept" refused for its mail says why
// (the API now asks in ONE command: nothing written); S1-A14 a customer's new "I paid" shows without a reload; V03-P25#1 the price
// lists' "Customers" header whole.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (language: 'en' | 'it') => JSON.parse(read(`../../../../../messages/${language}/orders.json`)) as { problem: { write: Record<string, unknown> } }
const refusal = (code: string) => new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: `refusal/${code}` }])

describe('S1-B2: a mail refused for its address is said as such — nothing was written, nothing to read again', () => {
  it('SUPPRESSED (bounced, spam) and OTHER_PARTY (another customer\'s address): their own words, no reload', () => {
    expect(writeProblem(refusal('SUPPRESSED'))).toEqual({ key: 'problem.write.mailBlocked', reload: false })
    expect(writeProblem(refusal('OTHER_PARTY'))).toEqual({ key: 'problem.write.mailOtherParty', reload: false })
    // Another refusal code keeps the general words (unchanged).
    expect(writeProblem(refusal('SOMETHING_NEW'))).toEqual({ key: 'problem.write.state', reload: true })
  })
  it('the words in en and it, never "check the fields" nor "moved on"', () => {
    for (const language of ['en', 'it'] as const) {
      const write = words(language).problem.write
      for (const key of ['mailBlocked', 'mailOtherParty']) {
        expect(typeof write[key], `${language} ${key}`).toBe('string')
        expect(String(write[key]).length).toBeGreaterThan(40)
      }
    }
  })
})

describe('S1-A14: the customer\'s new "I paid" notices are read again without a reload', () => {
  const page = read('./OrderRecord.tsx')
  const flow = read('./band/use-order-flow.ts')
  it('the live payment_notice.sent naming this order reads the notices again, on any tab', () => {
    // N14 (owner round 2026-12-17, Session 3; pin moved): the same event reads what waits again too.
    expect(page).toContain("if (change.type === 'payment_notice.sent' && change.fields.salesOrderId === value.id) {\n        noticesRef.current()\n        rereadPage()")
    expect(page).toContain('noticesRef.current = flow.rereadNotices')
  })
  it('the resync at the same version reads them too (Changes reads them in flow.again)', () => {
    const body = page.slice(page.indexOf('  reconnectRef.current = () => {'), page.indexOf('\n  }\n', page.indexOf('  reconnectRef.current = () => {')))
    const same = body.slice(body.indexOf('const tab = tabRef.current'))
    expect(same).toContain("if (tab !== 'changes') flow.rereadNotices()")
    expect(same).toContain('flow.again()')
  })
  it('the flow hands out the re-read; a failed re-read keeps the notices shown for this order', () => {
    expect(flow).toContain('rereadNotices, // gh-s1-rest (S1-A14)')
    expect(flow).toContain('if (!signal?.aborted && noticesFor.current !== id) setNotices(null)')
  })
})

describe('V03-P25#1: the price lists\' "Customers" header is whole', () => {
  const view = read('../../pricelists/list/view/PriceListsView.tsx')
  const floor = (colId: string) => Number(new RegExp(`colId: '${colId}'[^}]*?minWidth: (\\d+)`).exec(view)?.[1])
  it('Customers 130 (its words and ⋮), the room from Kind and Version: the sum of the floors stays 1,262', () => {
    expect(floor('customers')).toBe(130)
    expect(floor('kind')).toBe(110)
    expect(floor('version')).toBe(140)
    // N12: the ⋯ is the design system's actionsColumn now (its width measured, no floor of its own): the data columns keep 1,190
    // (1,262 less the old 72 px ⋯ column).
    const all = ['name', 'kind', 'customers', 'currency', 'validity', 'styles', 'version', 'state'].map(floor)
    expect(all.every((width) => Number.isFinite(width))).toBe(true)
    expect(all.reduce((sum, width) => sum + width, 0)).toBe(1190)
    expect(view).toContain('actionsColumn<PriceListRow>({')
    expect(view).not.toContain("colId: 'more'")
  })
})
