import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { overrideWarningsOf } from '../../../lib/window-shell/override'
import { receiptWarningsInWords } from './model'

/**
 * owr-ov-fweb (design/finish-audit-2026-12-03 BLOCKS F14, F16, F39; the override kit): Post receipt answered 409 with stops the
 * person may pass opens "Do it anyway…" with them in the page's words, each code once; a hard stop stays a refusal.
 */
describe('Post receipt: the stops passed with a reason', () => {
  it('in the page\'s words, each code once (two ended lines are one warning); a code it does not know keeps the API\'s', () => {
    const refusal = new ApiError('conflict', 409, 'conflict', 'Order line 1 was cancelled.', 'req-1', [
      { path: 'override/RECEIVE_LINE_ENDED', message: 'Order line 1 was cancelled: it receives nothing more.' },
      { path: 'override/RECEIVE_LINE_ENDED', message: 'Order line 2 was closed short: it receives nothing more.' },
      { path: 'override/PPE_CERTIFICATE_NOT_BY_LOT', message: 'The certificate is suspended.' },
      { path: 'override/LOCATION_BLOCKED', message: 'Quarantine place A1-QUA is blocked already.' },
      { path: 'override/SOMETHING_NEW', message: 'As the API says.' },
    ])
    expect(receiptWarningsInWords(overrideWarningsOf(refusal)!, (key) => `[${key}]`)).toEqual([
      { code: 'RECEIVE_LINE_ENDED', words: '[rc.override.RECEIVE_LINE_ENDED]' },
      { code: 'PPE_CERTIFICATE_NOT_BY_LOT', words: '[rc.override.PPE_CERTIFICATE_NOT_BY_LOT]' },
      { code: 'LOCATION_BLOCKED', words: '[rc.override.LOCATION_BLOCKED]' },
      { code: 'SOMETHING_NEW', words: 'As the API says.' },
    ])
  })

  it('each order state the receipt may pass has its words', () => {
    const codes = ['RECEIVE_ORDER_CHANGES_PROPOSED', 'RECEIVE_ORDER_DECLINED', 'RECEIVE_ORDER_RECEIVED', 'RECEIVE_ORDER_CLOSED']
    expect(receiptWarningsInWords(codes.map((code) => ({ code, words: 'API' })), (key) => key).map((warning) => warning.words)).toEqual(codes.map((code) => `rc.override.${code}`))
  })

  it('a hard stop (a cancelled order) is no window: refused as today', () => {
    expect(overrideWarningsOf(new ApiError('conflict', 409, 'conflict', 'The order is cancelled.', 'req-1', [{ path: 'check/ORDER_NOT_RECEIVING', message: 'The order is cancelled.' }]))).toBeNull()
  })
})
