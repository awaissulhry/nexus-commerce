import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { overrideWarningsOf } from '../../../lib/window-shell/override'
import { BLOCKED_DRAFT, order } from './demo/fixtures'
import { changeWarningsInWords, confirmationBodyOf, confirmationDraftOf, nextStep, placedOutside, sendItems, sendWarningsInWords } from './model'
import { buyingCan } from '../../_shared/buying/model'
import type { PurchaseOrder } from './api'

/**
 * owr-ov-f1 (design/finish-audit-2026-12-03 BLOCKS F6–F9, F15; the override kit): a stop this person may pass does not hold
 * Send (it is a warning in the dialog; Send then opens "Do it anyway…"), and "Record the supplier's confirmation" sends what
 * the supplier said: every line as asked, or line by line where it said otherwise.
 */
const buyer = buyingCan(['purchasing.view', 'purchasing.manage', 'purchasing.send', 'money.cost'])

/** BLOCKED_DRAFT with its stops passable (no price, a past need date). */
const passable = (): PurchaseOrder => {
  const draft = BLOCKED_DRAFT()
  return { ...draft, send: { ready: false, checks: draft.send!.checks.map((check) => (check.severity === 'BLOCKS' ? { ...check, overridable: true } : check)) } }
}

describe('owr-ov-f1: stops passed with a reason', () => {
  it('a passable stop holds neither the band nor the dialog’s Send; a hard one still does', () => {
    expect(nextStep(passable(), buyer)).toEqual({ kind: 'send', held: null })
    expect(nextStep(BLOCKED_DRAFT(), buyer)).toEqual({ kind: 'send', held: { key: 'po.check.LINE_NOT_PRICED' } })
    const items = sendItems(passable().send!.checks, (key) => key, '/w/DEMO/purchasing/orders/x')
    expect(items.status === 'ready' && items.items.filter((item) => item.state === 'blocks')).toEqual([])
    expect(items.status === 'ready' && items.items.filter((item) => item.state === 'warning').map((item) => item.label)).toEqual(['po.check.LINE_NOT_PRICED', 'po.check.NEED_DATE_PAST', 'po.check.LATE_FOR_LEAD_TIME'])
  })

  it('the refusal opens the window only when every stop may be passed', () => {
    const passableRefusal = new ApiError('conflict', 409, 'conflict', 'Line 10 has no price.', 'req-1', [{ path: 'override/LINE_NOT_PRICED', message: 'Line 10 has no price.' }, { path: 'override/SENT_OUTSIDE', message: 'Nothing goes to the supplier.' }])
    expect(overrideWarningsOf(passableRefusal)).toEqual([
      { code: 'LINE_NOT_PRICED', words: 'Line 10 has no price.' },
      { code: 'SENT_OUTSIDE', words: 'Nothing goes to the supplier.' },
    ])
    // In the reader's language (the page's own words); a code it does not know keeps the API's.
    expect(sendWarningsInWords([...overrideWarningsOf(passableRefusal)!, { code: 'OTHER_STOP', words: 'As the API says.' }], (key) => `[${key}]`)).toEqual([
      { code: 'LINE_NOT_PRICED', words: '[po.override.LINE_NOT_PRICED]' },
      { code: 'SENT_OUTSIDE', words: '[po.override.SENT_OUTSIDE]' },
      { code: 'OTHER_STOP', words: 'As the API says.' },
    ])
    // Refused as today (a hard stop's path): no window.
    expect(overrideWarningsOf(new ApiError('conflict', 409, 'conflict', 'The order cannot be sent yet.', 'req-1', [{ path: 'siteId', message: 'No address.' }]))).toBeNull()
  })
})

describe("owr-ov-f1 (BLOCKS F15): Record the supplier's confirmation", () => {
  const sent = (): PurchaseOrder => order('SENT')

  it('starts with every open line as asked, and sends ALL_AS_ASKED while nothing changed', () => {
    const value = sent()
    const draft = confirmationDraftOf(value, true)
    expect(Object.keys(draft.lines)).toEqual(value.lines.filter((line) => !line.ended).map((line) => line.id))
    // As a person writes it: no zeros behind, the language's mark.
    const half = { ...value, lines: [{ ...value.lines[0]!, quantity: '16.5000' }] }
    expect(Object.values(confirmationDraftOf(half, true).lines)[0]!.quantity).toBe('16,5')
    expect(Object.values(confirmationDraftOf(half, false).lines)[0]!.quantity).toBe('16.5')
    expect(confirmationBodyOf(half, confirmationDraftOf(half, true)).mode).toBe('ALL_AS_ASKED')
    expect(confirmationBodyOf(value, { ...draft, byName: ' Mario Rossi ', supplierRef: 'OC-7', note: '' })).toEqual({ version: value.version, mode: 'ALL_AS_ASKED', byName: 'Mario Rossi', supplierRef: 'OC-7', note: null })
  })

  it('line by line where the supplier said otherwise: its date, its quantity (a comma as the decimal point)', () => {
    const value = sent()
    const [first, second] = value.lines
    const draft = confirmationDraftOf(value, true)
    const changed = { ...draft, lines: { ...draft.lines, [first!.id]: { quantity: first!.quantity, date: '2027-01-15' }, [second!.id]: { quantity: '10,5', date: second!.needDate } } }
    const body = confirmationBodyOf(value, changed)
    expect(body.mode).toBe('BY_LINE')
    expect(body.lines).toEqual([
      { lineId: first!.id, answer: 'OTHER', date: '2027-01-15' },
      { lineId: second!.id, answer: 'OTHER', quantity: '10.5' },
      ...value.lines.slice(2).filter((line) => !line.ended).map((line) => ({ lineId: line.id, answer: 'AS_ASKED' })),
    ])
  })
})

describe('owr-ov-f1 (BLOCKS F6): an order placed outside the app', () => {
  it('is one whose send made no confirm link (a mailed send makes it at the send’s own time)', () => {
    const sentAt = '2026-11-13T09:00:00.000Z'
    const link = { id: 'l1', email: 'ordini@example.com', state: 'LIVE' as const, expiresAt: '2026-11-20T09:00:00.000Z', uses: 0, maxUses: 5, lastUsedAt: null, revokedAt: null, createdAt: sentAt }
    expect(placedOutside(order('SENT', { sentAt, confirmLinks: [] }))).toBe(true)
    expect(placedOutside(order('SENT', { sentAt, confirmLinks: [link] }))).toBe(false)
    // An earlier revision's link (before this send) does not count; a confirmed order waits for nothing from the supplier.
    expect(placedOutside(order('SENT', { sentAt, confirmLinks: [{ ...link, state: 'REVOKED', createdAt: '2026-11-01T08:00:00.000Z', revokedAt: sentAt }] }))).toBe(true)
    expect(placedOutside(order('CONFIRMED', { sentAt, confirmLinks: [] }))).toBe(false)
  })
})

describe('owr-ov-fweb (BLOCKS F12): Change once goods came', () => {
  it('the API asks why (409 override/CHANGE_AFTER_GOODS): the window says it in the page\'s words; another code keeps the API\'s', () => {
    const refusal = new ApiError('conflict', 409, 'conflict', 'Goods were received against it.', 'req-1', [{ path: 'override/CHANGE_AFTER_GOODS', message: 'Goods were received against it.' }])
    expect(changeWarningsInWords([...overrideWarningsOf(refusal)!, { code: 'OTHER_STOP', words: 'As the API says.' }], (key) => `[${key}]`)).toEqual([
      { code: 'CHANGE_AFTER_GOODS', words: '[po.override.CHANGE_AFTER_GOODS]' },
      { code: 'OTHER_STOP', words: 'As the API says.' },
    ])
  })
})
