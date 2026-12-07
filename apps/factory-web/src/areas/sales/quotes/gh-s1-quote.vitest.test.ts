import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError, type ApiErrorKind } from '../../../lib/api/errors'
import { confirmProblemOf } from '../orders/draft/use-confirm-order'
import type { QuoteListRow } from './api'
import { rebaseTerms, quotesMoved, tileCount, type TermsDraft } from './model'
import { writeProblem } from './problems'

// gh-s1-quote (glitch hunt 12-07, lane S1): the quotes list counts real changes on its resync (D4), the confirmation is made in the
// order's language (D5), the Confirm window says a refusal in its own words and reads the draft again on a conflict (D6), the Accepted
// tile sums per currency (D8).
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const row = (id: string, version: number, extra: Partial<QuoteListRow> = {}) => ({ id, version, ...extra }) as QuoteListRow

describe('D4: the resync counts real changes only', () => {
  it('a new quote or another version counts; the same rows count nothing', () => {
    const shown = [row('a', 1), row('b', 3)]
    expect(quotesMoved(shown, [row('a', 1), row('b', 3)])).toBe(0)
    expect(quotesMoved(shown, [row('a', 2), row('b', 3)])).toBe(1)
    expect(quotesMoved(shown, [row('n', 1), row('a', 1), row('b', 4)])).toBe(2)
  })
  it('the list reads its first page again quietly on the resync, never one more "update" per poll', () => {
    const hook = read('./list/use-quotes-list.ts')
    expect(hook).toContain('const moved = quotesMoved(shown, page.quotes)')
    expect(hook).toContain('if (moved > 0) setUpdates((count) => Math.max(count, moved))')
    expect(hook).not.toContain('    onReconnect: () => {\n      setUpdates((count) => count + 1)')
  })
})

describe('D8: the Accepted tile sums per currency', () => {
  it('one sum per currency, in the order the rows name them; a held amount: none', () => {
    const accepted = [row('a', 1, { status: 'ACCEPTED', currency: 'EUR', netAmount: 100 }), row('b', 1, { status: 'ACCEPTED', currency: 'GBP', netAmount: 50 }), row('c', 1, { status: 'ACCEPTED', currency: 'EUR', netAmount: 25 })]
    expect(tileCount('accepted', accepted, false, '2026-12-07', 'me')).toEqual({ count: 3, more: false, values: [{ currency: 'EUR', amount: 125 }, { currency: 'GBP', amount: 50 }] })
    expect(tileCount('accepted', [row('a', 1, { status: 'ACCEPTED', currency: 'EUR' })], false, '2026-12-07', 'me').values).toBeNull()
  })
  it('the tile writes each sum in its own currency', () => {
    expect(read('./list/view/QuotesListView.tsx')).toContain('count.values.map((sum) => money(sum.amount, sum.currency, locale)).join(\' · \')')
  })
})

describe('D5: the confirmation in the order’s language', () => {
  it('the print page sends no language: the server takes the order’s (as the Agreement card)', () => {
    const page = read('../orders/confirmation/ConfirmationPdf.tsx')
    expect(page).toContain('makeConfirmation(api, orderId, undefined, keyRef.current)')
    expect(page).not.toContain('useLocale')
  })
})

describe('D6: the Confirm window’s refusals in its own words', () => {
  const refusal = (kind: ApiErrorKind) => new ApiError(kind, 409, kind, 'This order request changed since you read it (now version 7). Read it again.')
  it('each kind its key; never the API’s English', () => {
    expect(confirmProblemOf(refusal('conflict'))).toBe('cf.changed')
    expect(confirmProblemOf(refusal('forbidden'))).toBe('cf.forbidden')
    expect(confirmProblemOf(refusal('not_found'))).toBe('cf.gone')
    expect(confirmProblemOf(refusal('invalid'))).toBe('cf.invalid')
    expect(confirmProblemOf(refusal('unavailable'))).toBe('cf.failed')
    expect(confirmProblemOf(new Error('x'))).toBe('cf.failed')
  })
  it('a conflict reads the draft again (both hosts); the window says every cf.* key in words', () => {
    expect(read('../orders/draft/use-confirm-order.ts')).toContain("if (failed === 'cf.changed') latest.current.onReread?.()")
    expect(read('../orders/draft/ConfirmOrderWindow.tsx')).toContain('onReread: () => void port.read(requestId).then(setRecord).catch(() => undefined)')
    expect(read('../orders/draft/OfficeDraftPage.tsx')).toContain('    onReread: () => {\n      const id = recordRef.current?.request.id')
    expect(read('../orders/draft/view/ConfirmOrderWindowView.tsx')).toContain("title={confirm.failed.startsWith('cf.') ? f(confirm.failed) : confirm.failed}")
    for (const language of ['en', 'it']) {
      const words = read(`../../../../messages/${language}/order-record-flow.json`)
      for (const key of ['changed', 'forbidden', 'gone', 'invalid']) expect(words, `${language} cf.${key}`).toContain(`    "${key}": "`)
    }
  })
})

describe('D2: typed terms survive a re-read of the quote', () => {
  const terms = (over: Partial<TermsDraft> = {}): TermsDraft => ({ contactId: '', customerRef: '', billToAddressId: '', shipToAddressId: '', language: 'it', validUntil: '2026-12-31', firmOffer: false, promiseDate: '', paymentTerms: '30 days', paymentTermsId: '', depositPct: '30', depositKind: 'ACCONTO', changeNote: '', ...over })
  it('my changed fields stay; the others take the fresh quote (nobody else’s change is sent back)', () => {
    const shown = terms()
    const typed = terms({ validUntil: '2027-01-15', depositPct: '40' })
    const fresh = terms({ customerRef: 'PO-77', paymentTerms: '60 days' })
    expect(rebaseTerms(shown, typed, fresh)).toEqual(terms({ validUntil: '2027-01-15', depositPct: '40', customerRef: 'PO-77', paymentTerms: '60 days' }))
    expect(rebaseTerms(shown, shown, fresh)).toEqual(fresh)
  })
  it('the tab rebases instead of resetting, and its typed work counts as unsaved on the page', () => {
    const tab = read('./record/view/TermsTab.tsx')
    expect(tab).toContain('setDraft((typed) => rebaseTerms(old, typed, before))')
    expect(tab).not.toContain('useEffect(() => setDraft(before), [before])')
    expect(tab).toContain('onDirty?.(count > 0)')
    const page = read('./record/QuoteRecord.tsx')
    expect(page).toContain("const unsaved = Object.keys(drafts).length > 0 || Object.keys(prices).length > 0 || termsDirty")
    expect(page).toContain('onTermsDirty: setTermsDirty,')
  })
})

describe('D7: no order number series is said as such', () => {
  it('a conflict on numbering/SALES_ORDER is its own words, not "a state that does not allow this"', () => {
    const noSeries = new ApiError('conflict', 409, 'conflict', 'The company has no active SALES_ORDER number series: …', null, [{ path: 'numbering/SALES_ORDER', message: 'x' }])
    expect(writeProblem(noSeries)).toEqual({ key: 'problem.write.noSeries', reload: false })
    expect(writeProblem(new ApiError('conflict', 409, 'conflict', 'x')).key).toBe('problem.write.state')
    expect(read('../../../../messages/en/sales.json')).toContain('"noSeries": "No order can be made yet: this company has no number series for orders.')
    expect(read('../../../../messages/it/sales.json')).toContain('"noSeries": "Non si può ancora creare un ordine:')
  })
})
