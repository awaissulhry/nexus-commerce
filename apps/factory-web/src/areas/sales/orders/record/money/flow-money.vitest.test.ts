import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { paymentNoticeSchema, type PaymentNotice } from '../band/api'
import { openNoticesOf, paidTooMuchOf } from '../band/model'
import { ORDER_FLOW_NS } from '../flow-words'
import { PaidTooMuch } from './view/FlowMoney'

/**
 * owb-of6 step 3 — the Money tab (design plan § 5m; R36, R37): the customer's "I paid" notices (a notice, never a payment) with
 * Recorded / Dismiss for payments.record; sales the same lines in words, no amount anywhere, no button; an open notice is a Waiting
 * entry; "Paid too much"; Undo after Take a payment out is NOT built (today's server cannot put a taken-out payment back). Written, not run.
 */

const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: {} }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const notice = (over: Partial<PaymentNotice> = {}): PaymentNotice => ({ id: 'n-1', version: 1, step: { id: 's-1', words: 'Deposit 30 %' }, paidOn: '2026-11-27', method: 'Bank transfer', note: null, fileId: null, currency: 'EUR', state: 'OPEN', at: '2026-11-27T10:00:00Z', ...over })

describe('owb-of6 step 3: the notice read', () => {
  // owr-s4-f9 (pins moved; OFFICE-ORDERS row 32): the notices are a group INSIDE Payments now (NoticesGroup: Record it… · Not found; no
  // amount and no button without the grain / payments.record) — its pins live in ../owr-s4-f9.vitest.test.ts.
  it('the read answers the amount only as an optional field (the price grain); the schema keeps it optional', () => {
    expect(paymentNoticeSchema.safeParse(notice()).success).toBe(true)
    expect(paymentNoticeSchema.safeParse({ ...notice(), amount: 100 }).success).toBe(true)
  })
})

describe('owb-of6 step 3: a notice → a Waiting entry; Paid too much', () => {
  // owr-s2-f3 (row 7; P rec.js:518): each open notice is a ROW of the waiting list ("The customer says it paid: check the bank and record
  // it" · Open Money, for who has the Money tab: never the designer) — counted on the card, the badge and Changes; the separate group went.
  it('open notices are counted (Money\'s count); in Waiting each is a row of the ONE list, the separate group went', () => {
    expect(openNoticesOf([notice(), notice({ id: 'n-2', state: 'DISMISSED' }), notice({ id: 'n-3' })])).toBe(2)
    expect(openNoticesOf(null)).toBe(0)
    const waiting = read('../changes/view/WaitingSection.tsx')
    expect(waiting).not.toContain('NoticesWaitingRow')
    expect(read('../overview/waits.ts')).toContain("if (notice.state === 'OPEN') add({ p: 7, kind: 'PAID_NOTICE'")
  })
  it('Paid too much only when the total went below what is paid (price grain)', () => {
    expect(paidTooMuchOf({ total: 100000, paid: 104000 })).toBe(4000)
    expect(paidTooMuchOf({ total: 100000, paid: 100000 })).toBeNull()
    expect(paidTooMuchOf({ total: undefined, paid: 1 })).toBeNull()
    expect(html(createElement(PaidTooMuch, { over: 4000, currency: 'EUR' }))).toContain('is paid too much')
    expect(read('./view/MoneyTab.tsx')).toContain('const over = model.can.price ? paidTooMuchOf(')
  })
  it('every new word in English and Italian', () => {
    // owr-s4-f9 (row 32): the notice words are P's now (NoticesGroup) — pinned in ../owr-s4-f9.vitest.test.ts.
    const keys = ['notices.failed', 'notices.busy', /* owr-s2-f3: notices.waiting_* went with the separate group */ 'money.paidTooMuch']
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
