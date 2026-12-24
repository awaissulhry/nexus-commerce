import { describe, expect, it } from 'vitest'
import { filterQuery, gradesToSave, mailResult, moneyBadge, queueFilters, refundTone } from './returnsModel'

describe('returnsModel', () => {
  it('the export asks for the rows of the list: also with a queue', () => {
    expect(filterQuery({ tab: 'NON_FBA', status: 'ALL', queue: 'refund-failed', channel: 'EBAY', search: ' x ' }).toString()).toBe('queue=refund-failed&channel=EBAY&fbaOnly=false&q=x')
  })
  it('a press on a number drops the filters the number does not know; a second press closes it', () => {
    expect(queueFilters('inspecting', '')).toEqual({ queue: 'inspecting', status: null, channel: null, q: null, tab: null, page: '1' })
    expect(queueFilters('inspecting', 'inspecting')).toEqual({ queue: null, page: '1' })
  })
  it('🔴 only the grades a person set are sent: nobody\'s "Good" is made up', () => {
    expect(gradesToSave([{ id: 'a' }, { id: 'b' }], { b: 'DAMAGED' })).toEqual([{ itemId: 'b', conditionGrade: 'DAMAGED' }])
    expect(gradesToSave([{ id: 'a' }], {})).toEqual([])
    expect(gradesToSave([{ id: 'a' }], { a: '' })).toEqual([])
  })
  it('🔴 a mail counts as sent only when the server says so', () => {
    expect(mailResult(200, { sent: true })).toEqual({ ok: true, words: 'Mail sent.' })
    expect(mailResult(200, { sent: false, message: 'Not sent: test mode.' })).toEqual({ ok: false, words: 'Not sent: test mode.' })
    expect(mailResult(502, { sent: false, error: 'The mail was not sent: x' }).ok).toBe(false)
    expect(mailResult(409, { code: 'NO_TEXT_IN_LANGUAGE', error: 'No German text.' })).toEqual({ ok: false, words: 'No German text.', ask: true })
  })
  it('🔴 green only when the money is paid', () => {
    expect(['OK', 'CONFIRMED', 'SKIPPED', 'OK_MANUAL_REQUIRED', 'UNKNOWN', 'DRY_RUN', 'FAILED'].map(refundTone)).toEqual(['success', 'success', 'success', 'warning', 'warning', 'warning', 'danger'])
    expect([moneyBadge('to_be_paid'), moneyBadge('unknown'), moneyBadge('paid'), moneyBadge(undefined)]).toEqual(['To be paid', 'Refund: no answer', null, null])
  })
})
