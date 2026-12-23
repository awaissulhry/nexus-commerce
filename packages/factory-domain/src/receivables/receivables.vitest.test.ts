import { describe, expect, it } from 'vitest'
import type { CompanyLegal } from '../documents/model'
import { EVENT_CATALOGUE } from '../events/catalogue'
import { FACTORY_PERMISSIONS } from '../auth/permissions/catalogue'
import { templateOf } from '../auth/roles/templates'
import { letterDocument, movementLabel, statementDocument } from './documents'
import { effectiveSettings, interestProblems, ladderJson, ladderOf, ladderProblems, numberedLadder, READY_STEPS, stepWords, switchBlockers, switchWords, type LadderStep } from './ladder'
import { addToAgeing, bucketOf, emptyAgeing, firstOpenDueDate, instalmentsOf, openInstalments, statementOf, type Movement } from './ledger'
import { RECEIVABLES_PERMISSIONS } from './permissions'
import { halfYearStartOf, missingHalfYears, rateProblems, statutoryInterest, statutoryRateOf, statutoryRateWords, type ReferenceRate } from './interest'
import { agreedInterest, claimNow, coveredLevel, HELD_REASONS, instalmentCoveredLevel, mayLeave, planLadder, reachedStep, reminderByHand, WAIT_REASONS, type KnownReminder, type OpenInvoice, askedAlready, HEARD_REASON } from './reminders'
import { reminderLanguageOf, reminderText } from './wording'

const LADDER: LadderStep[] = [
  { level: 1, offsetDays: -3, action: 'EMAIL', template: 'BEFORE_DUE' },
  { level: 2, offsetDays: 7, action: 'EMAIL', template: 'LATE_7' },
  { level: 3, offsetDays: 30, action: 'LETTER', template: 'LATE_30' },
]

const invoice = (id: string, dueDate: string, open: number, extra: Partial<OpenInvoice> = {}): OpenInvoice => ({
  id,
  number: `FT-${id}`,
  issueDate: '2026-09-01',
  currency: 'EUR',
  dueDateKnown: true,
  instalments: [{ dueDate, amount: open, open }],
  ...extra,
})

const reminder = (id: string, level: number, status: KnownReminder['status'], invoiceIds: string[], amountDue: number, extra: Partial<KnownReminder> = {}): KnownReminder => ({
  id,
  level,
  status,
  invoiceIds,
  amountDue,
  currency: 'EUR',
  preparedOn: '2026-10-01',
  byHand: false,
  ...extra,
})

const NONE = { mode: 'NONE' as const, agreedPct: null }

describe('the ladder and the settings', () => {
  it('reads the stored ladder leniently and checks a typed one in words', () => {
    expect(ladderOf([{ level: 1, offsetDays: -3, action: 'EMAIL', template: 'BEFORE_DUE' }, { level: 2, offsetDays: 'x', action: 'EMAIL' }, null])).toEqual([{ level: 1, offsetDays: -3, action: 'EMAIL', template: 'BEFORE_DUE' }])
    expect(ladderProblems([{ offsetDays: 7, action: 'EMAIL' }, { offsetDays: 7, action: 'LETTER' }]).map((issue) => issue.path)).toEqual(['body/ladder/1/offsetDays'])
    expect(ladderProblems([{ offsetDays: -61, action: 'FAX' }]).map((issue) => issue.path)).toEqual(['body/ladder/0/offsetDays', 'body/ladder/0/action'])
    expect(ladderProblems([{ offsetDays: 1, action: 'EMAIL', template: 'late 7' }]).map((issue) => issue.path)).toEqual(['body/ladder/0/template'])
    expect(numberedLadder([{ offsetDays: -3, action: 'EMAIL' }, { offsetDays: 10, action: 'CALL', template: 'X' }])).toEqual([
      { level: 1, offsetDays: -3, action: 'EMAIL', template: null },
      { level: 2, offsetDays: 10, action: 'CALL', template: 'X' },
    ])
    expect([stepWords(-3), stepWords(0), stepWords(7, 'it'), stepWords(-1, 'it')]).toEqual(['3 days before the due date', 'on the due date', '7 giorni di ritardo', '1 giorno prima della scadenza'])
  })

  it("the company's row wins whole, else the tenant's, else nothing; the switch needs a ladder and a decided interest rule", () => {
    const row = (id: string, companyId: string | null, remindersEnabled = false) => ({ id, companyId, version: 1, remindersEnabled, ladder: LADDER, lateInterestMode: 'UNDECIDED' as const, lateInterestAgreedPct: null, recoveryChargeAmount: null, minimumAmount: 1000 })
    expect(effectiveSettings(row('c', 'c'), row('t', null, true))).toMatchObject({ source: 'COMPANY', id: 'c', remindersEnabled: false, minimumAmount: 1000 })
    expect(effectiveSettings(null, row('t', null, true))).toMatchObject({ source: 'TENANT', remindersEnabled: true })
    expect(effectiveSettings(null, null)).toMatchObject({ source: 'NONE', ladder: [] })
    expect(switchBlockers({ ladder: [], lateInterestMode: 'UNDECIDED' })).toEqual(['NO_LADDER', 'INTEREST_UNDECIDED'])
    expect(switchBlockers({ ladder: LADDER, lateInterestMode: 'NONE' })).toEqual([])
    expect(switchWords({ remindersEnabled: false, ladder: LADDER, lateInterestMode: 'UNDECIDED' })).toContain('accountant')
    expect(interestProblems('AGREED', null)).toHaveLength(1)
    expect(interestProblems('AGREED', '0')).toHaveLength(1)
    expect(interestProblems('AGREED', '8.5')).toEqual([])
    expect(interestProblems('NONE', '8')).toHaveLength(1)
  })
})

describe('instalments, ageing and the statement', () => {
  it('takes the instalments as they are when they add up, else one on the latest due date; nobody agreed on a day: 30 days after the invoice', () => {
    const terms = { condition: 'TP01', installments: [{ amount: 600, dueDate: '2026-12-31' }, { amount: 400, dueDate: '2026-11-30' }] }
    expect(instalmentsOf(terms, 1000, '2026-10-01')).toEqual({ instalments: [{ dueDate: '2026-11-30', amount: 400 }, { dueDate: '2026-12-31', amount: 600 }], dueDateKnown: true })
    expect(instalmentsOf(terms, 1200, '2026-10-01')).toEqual({ instalments: [{ dueDate: '2026-12-31', amount: 1200 }], dueDateKnown: true })
    expect(instalmentsOf(null, 500, '2026-10-01')).toEqual({ instalments: [{ dueDate: '2026-10-31', amount: 500 }], dueDateKnown: false })
    const open = openInstalments([{ dueDate: '2026-11-30', amount: 400 }, { dueDate: '2026-12-31', amount: 600 }], 500)
    expect(open.map((entry) => entry.open)).toEqual([0, 500])
    expect(firstOpenDueDate(open)).toBe('2026-12-31')
  })

  it('ages by days late: due today is not late; 1–30, 31–60, 61–90, over 90', () => {
    expect([bucketOf('2026-10-30', '2026-10-30'), bucketOf('2026-10-29', '2026-10-30'), bucketOf('2026-09-30', '2026-10-30'), bucketOf('2026-08-31', '2026-10-30'), bucketOf('2026-08-01', '2026-10-30'), bucketOf('2026-07-01', '2026-10-30')]).toEqual(['NOT_DUE', 'D1_30', 'D1_30', 'D31_60', 'D61_90', 'OVER_90'])
    const totals = addToAgeing(emptyAgeing(), [{ dueDate: '2026-11-15', amount: 100, open: 100 }, { dueDate: '2026-09-15', amount: 300, open: 250 }], '2026-10-30')
    expect(totals).toEqual({ open: 350, overdue: 250, buckets: { NOT_DUE: 100, D1_30: 0, D31_60: 250, D61_90: 0, OVER_90: 0 } })
  })

  it('the statement: opening balance + invoices − payments − credits = running balance', () => {
    const movement = (kind: Movement['kind'], date: string, amount: number, reference: string): Movement => ({ kind, date, amount, reference, recordType: kind === 'PAYMENT' ? 'Payment' : kind === 'REFUND' ? 'Refund' : 'Invoice', recordId: reference, docType: kind === 'CREDIT_NOTE' ? 'TD04' : kind === 'INVOICE' ? 'TD01' : null, dueDate: null })
    const statement = statementOf(
      [movement('PAYMENT', '2026-10-05', 200, 'CRO1'), movement('INVOICE', '2026-09-01', 1000, 'FT-1'), movement('INVOICE', '2026-10-01', 500, 'FT-2'), movement('CREDIT_NOTE', '2026-10-10', 100, 'NC-1'), movement('REFUND', '2026-10-20', 50, 'TRN1'), movement('INVOICE', '2026-11-01', 999, 'FT-3')],
      '2026-10-01',
      '2026-10-31',
    )
    expect(statement.opening).toBe(1000)
    expect(statement.lines.map((line) => [line.reference, line.debit, line.credit, line.balance])).toEqual([
      ['FT-2', 500, 0, 1500],
      ['CRO1', 0, 200, 1300],
      ['NC-1', 0, 100, 1200],
      ['TRN1', 50, 0, 1250],
    ])
    expect(statement.closing).toBe(1250)
    expect(statement.totals).toEqual({ invoiced: 500, credited: 100, paid: 200, refunded: 50 })
    expect(movementLabel({ kind: 'PAYMENT', docType: null, reference: 'CRO1' }, 'it')).toBe('Pagamento ricevuto (rif. CRO1)')
    expect(movementLabel({ kind: 'INVOICE', docType: 'TD24', reference: 'FT-9' }, 'en')).toBe('Deferred invoice FT-9')
  })
})

describe('the reminder ladder', () => {
  it('reaches the highest step whose day came; covers by any reminder but a cancelled one', () => {
    expect(reachedStep(LADDER, '2026-10-30', '2026-10-26')).toBeNull()
    expect(reachedStep(LADDER, '2026-10-30', '2026-10-27')?.level).toBe(1)
    expect(reachedStep(LADDER, '2026-10-01', '2026-11-05')?.level).toBe(3)
    const reminders = [reminder('r1', 1, 'SENT', ['a'], 1), reminder('r2', 2, 'CANCELLED', ['a'], 1), reminder('r3', 2, 'SKIPPED', ['b'], 1)]
    expect([coveredLevel('a', reminders), coveredLevel('b', reminders), coveredLevel('c', reminders)]).toEqual([1, 2, 0])
  })

  it('waits for the mail of the step before: not yet left, nothing; left late, the days between are kept; never heard, the same step again', () => {
    const passOn = (today: string, mail: Partial<KnownReminder>) => planLadder({ ladder: LADDER, today, invoices: [invoice('a', '2026-10-01', 400)], reminders: [{ ...reminder('r1', 2, 'SENT', ['a'], 400), ...mail }], minimumAmount: null, interest: NONE, prepare: true })
    const said = (plan: ReturnType<typeof planLadder>) => [plan.prepare.map((entry) => entry.level), plan.waiting.map((entry) => entry.reason)]
    // Level 2 is 7 days late, level 3 is 30 days late (31 Oct).
    expect(said(passOn('2026-10-31', {}))).toEqual([[3], []])
    expect(said(passOn('2026-10-31', { mail: 'WAITS' }))).toEqual([[], ['MAIL_WAITS']])
    expect(said(passOn('2026-10-31', { leftOn: '2026-10-20' }))).toEqual([[], ['MAIL_LATE']])
    expect(said(passOn('2026-11-12', { leftOn: '2026-10-20' }))).toEqual([[3], []])
    expect(said(passOn('2026-10-20', { mail: 'NOT_HEARD' }))).toEqual([[2], []])
    expect(coveredLevel('a', [{ ...reminder('r1', 2, 'SENT', ['a'], 400), mail: 'NOT_HEARD' }])).toBe(0)
  })

  it('takes back a prepared step whose earlier mail goes after all; one written by hand only when that mail left after it', () => {
    const said = (sent: Partial<KnownReminder>, open: Partial<KnownReminder> = {}, invoices = [invoice('a', '2026-10-01', 400)]) =>
      planLadder({ ladder: LADDER, today: '2026-10-20', invoices, reminders: [{ ...reminder('r1', 2, 'SENT', ['a'], 400), preparedOn: '2026-10-09', ...sent }, { ...reminder('r2', 2, 'PREPARED', invoices.map((row) => row.id), invoices.length * 400), preparedOn: '2026-10-12', ...open }], minimumAmount: null, interest: { mode: 'NONE', agreedPct: null }, prepare: false }).cancel.map((entry) => entry.reason)
    expect(said({ mail: 'NOT_HEARD' })).toEqual([])
    expect(said({ mail: 'WAITS' })).toEqual([HEARD_REASON])
    expect(said({})).toEqual([HEARD_REASON])
    // Another step, or an invoice the first one did not name: both have something to say.
    expect(said({ level: 1 })).toEqual([])
    expect(said({}, {}, [invoice('a', '2026-10-01', 400), invoice('b', '2026-10-01', 400)])).toEqual([])
    // A person wrote the second one: their word stands, unless the first one left after they wrote it.
    const written = { byHand: true, preparedOn: '2026-10-18' }
    expect(said({ sentOn: '2026-10-10' }, written)).toEqual([])
    expect(said({ sentOn: '2026-10-10', leftOn: '2026-10-19' }, written)).toEqual([HEARD_REASON])
    expect(said({ mail: 'WAITS' }, written)).toEqual([HEARD_REASON])
    // Its own mail failed and another one was pressed that day or later: sending the failed one again would be the second.
    const failed = { ...reminder('r2', 2, 'SENT', ['a'], 400), byHand: true, preparedOn: '2026-10-12', sentOn: '2026-10-13' }
    const other = (sentOn: string) => [{ ...reminder('r3', 2, 'SENT', ['a'], 400), byHand: true, preparedOn: '2026-10-12', sentOn }]
    const byId = new Map([['a', invoice('a', '2026-10-01', 400)]])
    expect(askedAlready(failed, other('2026-10-13'), byId, LADDER)).toBe(true)
    expect(askedAlready(failed, other('2026-10-11'), byId, LADDER)).toBe(false)
  })

  it('prepares one reminder per level due when a timer fires, jumping the levels passed; timers for what comes next', () => {
    const plan = planLadder({
      ladder: LADDER,
      today: '2026-10-30',
      invoices: [invoice('a', '2026-11-01', 400), invoice('b', '2026-10-20', 600), invoice('c', '2026-09-01', 900), invoice('d', '2026-12-31', 100)],
      reminders: [],
      minimumAmount: null,
      interest: NONE,
      prepare: true,
    })
    expect(plan.cancel).toEqual([])
    expect(plan.prepare.map((entry) => [entry.level, entry.action, entry.invoiceIds, entry.amountDue, entry.oldestDueDate])).toEqual([
      [1, 'EMAIL', ['a'], 400, '2026-11-01'],
      [2, 'EMAIL', ['b'], 600, '2026-10-20'],
      [3, 'LETTER', ['c'], 900, '2026-09-01'],
    ])
    // a waits for +7 (8 Nov), b for +30 (19 Nov), c has nothing left, d for −3 (28 Dec).
    expect(plan.timers.map((timer) => [timer.invoiceId, timer.level, timer.fireOn])).toEqual([
      ['a', 2, '2026-11-08'],
      ['b', 3, '2026-11-19'],
      ['d', 1, '2026-12-28'],
    ])
  })

  it('without a firing: a timer for today where a reminder is due, nothing prepared', () => {
    const plan = planLadder({ ladder: LADDER, today: '2026-10-30', invoices: [invoice('b', '2026-10-20', 600)], reminders: [], minimumAmount: null, interest: NONE, prepare: false })
    expect(plan.prepare).toEqual([])
    expect(plan.timers.map((timer) => [timer.level, timer.fireOn])).toEqual([
      [2, '2026-10-30'],
      [3, '2026-11-19'],
    ])
  })

  it('waits while a reminder of the level is open, or under the minimum; cancels one whose claim changed', () => {
    const waiting = planLadder({
      ladder: LADDER,
      today: '2026-10-30',
      invoices: [invoice('a', '2026-10-20', 600), invoice('b', '2026-10-21', 300)],
      reminders: [reminder('r1', 2, 'PREPARED', ['a'], 600, { preparedOn: '2026-10-28' })],
      minimumAmount: null,
      interest: NONE,
      prepare: true,
    })
    expect(waiting.cancel).toEqual([])
    expect(waiting.prepare).toEqual([])
    expect(waiting.waiting).toEqual([{ invoiceId: 'b', level: 2, reason: 'OPEN_REMINDER' }])
    const small = planLadder({ ladder: LADDER, today: '2026-10-30', invoices: [invoice('a', '2026-10-20', 600)], reminders: [], minimumAmount: 1000, interest: NONE, prepare: true })
    expect(small.waiting).toEqual([{ invoiceId: 'a', level: 2, reason: 'UNDER_MINIMUM' }])
    expect(small.timers.map((timer) => timer.level)).toEqual([3])
    // 200 was paid on a since r1 asked 600: r1 is cancelled and a new level-2 reminder asks 400.
    const changed = planLadder({ ladder: LADDER, today: '2026-10-30', invoices: [invoice('a', '2026-10-20', 400)], reminders: [reminder('r1', 2, 'APPROVED', ['a'], 600, { preparedOn: '2026-10-27' })], minimumAmount: null, interest: NONE, prepare: true })
    expect(changed.cancel.map((entry) => entry.reminderId)).toEqual(['r1'])
    expect(changed.prepare.map((entry) => [entry.level, entry.amountDue])).toEqual([[2, 400]])
    // Paid in full: cancelled, nothing prepared.
    const paid = planLadder({ ladder: LADDER, today: '2026-10-30', invoices: [], reminders: [reminder('r1', 2, 'PREPARED', ['a'], 600)], minimumAmount: null, interest: NONE, prepare: true })
    expect(paid.cancel[0]!.reason).toContain('nothing it names is open')
    expect(claimNow(reminder('r1', 2, 'PREPARED', ['a'], 600, { preparedOn: '2026-10-28' }), new Map([['a', invoice('a', '2026-10-20', 600)]]), LADDER)).toBe(600)
    // Prepared by hand: all that was late that day, whatever the step; nothing of what was not due.
    expect(claimNow(reminder('r2', 2, 'PREPARED', ['a'], 600, { byHand: true, preparedOn: '2026-10-28' }), new Map([['a', invoice('a', '2026-10-27', 600)]]), LADDER)).toBe(600)
    expect(claimNow(reminder('r2', 2, 'PREPARED', ['a'], 600, { byHand: true, preparedOn: '2026-10-28' }), new Map([['a', invoice('a', '2026-12-20', 600)]]), LADDER)).toBe(0)
    // A friendly note from before the day (they were written so once) still asks what it asked.
    expect(claimNow(reminder('r3', 1, 'PREPARED', ['a'], 600, { byHand: true, preparedOn: '2026-10-28', oldestDueDate: '2026-12-20' }), new Map([['a', invoice('a', '2026-12-20', 600)]]), LADDER)).toBe(600)
  })

  it('adds agreed late-payment interest per instalment late; none before the due date', () => {
    expect(agreedInterest(100_000, '8', 365)).toBe(8000)
    expect(agreedInterest(100_000, '8', 10)).toBe(219)
    expect(agreedInterest(100_000, '8', 0)).toBe(0)
    const plan = planLadder({ ladder: LADDER, today: '2026-10-30', invoices: [invoice('b', '2026-10-20', 100_000)], reminders: [], minimumAmount: null, interest: { mode: 'AGREED', agreedPct: '8' }, prepare: true })
    expect(plan.prepare[0]).toMatchObject({ amountDue: 100_000, interestAmount: 219 })
  })

  it('a reminder by hand: the next level of the chosen invoices, and only what is late on them', () => {
    const planned = reminderByHand(LADDER, [invoice('a', '2026-12-31', 300), invoice('b', '2026-10-20', 200)], [reminder('r1', 1, 'SENT', ['b'], 200)], '2026-10-30', NONE)
    expect(planned).toMatchObject({ level: 2, action: 'EMAIL', invoiceIds: ['b'], amountDue: 200, offsetDays: null })
    // 30 / 60 / 90 days: 100.00 of 300.00 is late, so 100.00 is asked, with the days of that part; the rest starts its own steps later.
    const parts = { ...invoice('c', '2026-09-28', 0), instalments: [{ dueDate: '2026-09-28', open: 10_000 }, { dueDate: '2026-10-30', open: 10_000 }, { dueDate: '2026-11-28', open: 10_000 }] } as never
    const late = reminderByHand(LADDER, [parts], [], '2026-10-30', NONE)!
    expect(late).toMatchObject({ amountDue: 10_000, oldestDueDate: '2026-09-28', lines: [expect.objectContaining({ claimed: 10_000, daysLate: 32 })] })
    const sent = { ...reminder('r2', late.level, 'SENT', ['c'], late.amountDue), byHand: true, preparedOn: '2026-10-30' }
    expect(claimNow(sent, new Map([['c', parts]]), LADDER)).toBe(10_000)
    expect([instalmentCoveredLevel('c', '2026-09-28', [sent], LADDER), instalmentCoveredLevel('c', '2026-10-30', [sent], LADDER)]).toEqual([late.level, 0])
    expect(reminderByHand(LADDER, [invoice('a', '2026-12-31', 300)], [], '2026-10-30', NONE)).toBeNull()
    // Without steps a person still reminds: a mail, the second time in the firmer words.
    expect(reminderByHand([], [invoice('a', '2026-10-20', 300)], [], '2026-10-30', NONE)).toMatchObject({ level: 1, action: 'EMAIL', template: null, amountDue: 300 })
    expect(reminderByHand([], [invoice('a', '2026-10-20', 300)], [reminder('r1', 1, 'SENT', ['a'], 300)], '2026-10-30', NONE)).toMatchObject({ level: 2, action: 'EMAIL', template: 'LATE_30' })
    expect(reminderByHand([], [], [], '2026-10-30', NONE)).toBeNull()
    expect(reminderByHand(LADDER, [invoice('a', '2026-10-20', 300)], [reminder('r1', 3, 'SENT', ['a'], 300)], '2026-10-30', NONE)?.level).toBe(3)
  })
})

describe('statutory interest from the half-year rates (B-W2b-21; D.Lgs. 231/2002 art. 5)', () => {
  const H1: ReferenceRate = { halfYearStart: '2026-01-01', referenceRatePct: '2.15', addedPointsPct: '8' }
  const H2: ReferenceRate = { halfYearStart: '2026-07-01', referenceRatePct: '2.4', addedPointsPct: '8' }

  it('splits the delay by half-year, each day at its half-year rate, simple interest, half up once', () => {
    expect([halfYearStartOf('2026-06-30'), halfYearStartOf('2026-07-01'), halfYearStartOf('2026-12-31')]).toEqual(['2026-01-01', '2026-07-01', '2026-07-01'])
    expect(statutoryRateOf(H1)).toBe('10.15')
    // 10 days at 10.15 % (21–30 June) + 10 days at 10.40 % (1–10 July) on 1,000.00: 563.01 → 563 cents.
    expect(statutoryInterest(100_000, '2026-06-20', '2026-07-10', [H1, H2])).toEqual({ amount: 563, missing: [], days: 20 })
    // Half up: 18.25 × 10 % × 1 day / 365 = 0.5 → 1.
    expect(statutoryInterest(1825, '2026-07-01', '2026-07-02', [{ halfYearStart: '2026-07-01', referenceRatePct: '2', addedPointsPct: '8' }]).amount).toBe(1)
    // Due today or later: no delay, nothing.
    expect(statutoryInterest(100_000, '2026-07-10', '2026-07-10', [])).toEqual({ amount: 0, missing: [], days: 0 })
    expect(statutoryInterest(100_000, '2026-08-01', '2026-07-10', []).amount).toBe(0)
  })

  it('a half-year of the delay without its rate: no amount at all, the half-year named; never an assumed rate', () => {
    expect(statutoryInterest(100_000, '2026-06-20', '2026-07-10', [H2])).toEqual({ amount: null, missing: ['2026-01-01'], days: 20 })
    expect(missingHalfYears([{ halfYearStart: '2025-07-01' }, H2], '2025-07-01', '2026-12-31')).toEqual(['2026-01-01'])
    expect(statutoryRateWords([{ ...H2, source: 'G.U. (placeholder)' }], '2026-10-30')).toContain('10.4 % a year')
    expect(statutoryRateWords([H2], '2027-01-05')).toContain('No reference rate is recorded for the half-year from 1 January 2027')
    expect(rateProblems({ halfYearStart: '2026-03-01', referenceRatePct: '-11', addedPointsPct: '101', source: ' ' }).map((issue) => issue.path)).toEqual(['body/halfYearStart', 'body/referenceRatePct', 'body/addedPointsPct', 'body/source'])
    expect(rateProblems({ halfYearStart: '2026-07-01', referenceRatePct: '-0.5', addedPointsPct: '8', source: 'G.U.' })).toEqual([])
  })

  it('a STATUTORY reminder carries the amount; without the half-year rate it says interest is due, without one', () => {
    const planned = (rates: ReferenceRate[]) => planLadder({ ladder: LADDER, today: '2026-10-30', invoices: [invoice('b', '2026-10-20', 100_000)], reminders: [], minimumAmount: null, interest: { mode: 'STATUTORY', agreedPct: null, rates }, prepare: true }).prepare[0]!
    // 10 days at 10.40 %: 284.93 → 285.
    expect(planned([H2])).toMatchObject({ level: 2, amountDue: 100_000, interestAmount: 285 })
    expect(planned([H1])).toMatchObject({ interestAmount: null, interestMissing: ['2026-07-01'] })
    const text = reminderText('LATE_7', { language: 'en', customerName: 'C', companyName: 'Co', currency: 'EUR', action: 'EMAIL', offsetDays: 7, lines: planned([]).lines, amountDue: 100_000, interestAmount: null, interestMode: 'STATUTORY', recoveryChargeAmount: null, iban: null })
    expect(text.body).toContain('Late-payment interest is due on the overdue amounts under D.Lgs. 231/2002.')
  })
})

describe('the ladder per instalment (B-W2b-21)', () => {
  // One invoice of 1,000.00 in two instalments: 500.00 due 30 Sep, 500.00 due 30 Nov.
  const twoInstalments = (firstOpen = 500) => invoice('x', '2026-09-30', 0, { instalments: [{ dueDate: '2026-09-30', amount: 500, open: firstOpen }, { dueDate: '2026-11-30', amount: 500, open: 500 }] })
  const first = reminder('r1', 1, 'SENT', ['x'], 500, { preparedOn: '2026-09-27' })
  const second = reminder('r2', 2, 'SENT', ['x'], 500, { preparedOn: '2026-10-08' })

  it('a reminder covers the instalments it claimed; the first instalment climbs to level 2 alone', () => {
    expect(instalmentCoveredLevel('x', '2026-09-30', [first], LADDER)).toBe(1)
    expect(instalmentCoveredLevel('x', '2026-11-30', [first, second], LADDER)).toBe(0)
    // By hand on 8 October: only the late one was asked, so the other starts its own steps on its own day.
    const hand = reminder('h', 2, 'SENT', ['x'], 500, { byHand: true, preparedOn: '2026-10-08' })
    expect([instalmentCoveredLevel('x', '2026-09-30', [hand], LADDER), instalmentCoveredLevel('x', '2026-11-30', [hand], LADDER)]).toEqual([2, 0])
    const plan = planLadder({ ladder: LADDER, today: '2026-10-08', invoices: [twoInstalments()], reminders: [first], minimumAmount: null, interest: NONE, prepare: true })
    expect(plan.prepare.map((entry) => [entry.level, entry.invoiceIds, entry.amountDue, entry.oldestDueDate])).toEqual([[2, ['x'], 500, '2026-09-30']])
  })

  it('the second instalment reaches its own level 1 while the first reaches level 3: two reminders, each claiming its instalment', () => {
    const plan = planLadder({ ladder: LADDER, today: '2026-11-28', invoices: [twoInstalments()], reminders: [first, second], minimumAmount: null, interest: NONE, prepare: true })
    expect(plan.prepare.map((entry) => [entry.level, entry.amountDue, entry.oldestDueDate])).toEqual([
      [1, 500, '2026-11-30'],
      [3, 500, '2026-09-30'],
    ])
    // Without a firing: a timer for today per level due, and the second instalment's next step (+7 on 7 Dec).
    const idle = planLadder({ ladder: LADDER, today: '2026-11-28', invoices: [twoInstalments()], reminders: [first, second], minimumAmount: null, interest: NONE, prepare: false })
    expect(idle.timers.map((timer) => [timer.level, timer.dueDate, timer.fireOn])).toEqual([
      [3, '2026-09-30', '2026-11-28'],
      [1, '2026-11-30', '2026-11-28'],
      [2, '2026-11-30', '2026-12-07'],
    ])
    // 100.00 paid (the oldest instalment first): the level-3 claim changed (cancelled), the level-1 one did not.
    const third = reminder('r3', 1, 'PREPARED', ['x'], 500, { preparedOn: '2026-11-28' })
    const fourth = reminder('r4', 3, 'PREPARED', ['x'], 500, { preparedOn: '2026-11-28' })
    const paid = planLadder({ ladder: LADDER, today: '2026-11-29', invoices: [twoInstalments(400)], reminders: [first, second, third, fourth], minimumAmount: null, interest: NONE, prepare: false })
    expect(paid.cancel.map((entry) => entry.reminderId)).toEqual(['r4'])
  })

  it('holds an invoice whose deposit without a deposit invoice is not carried onto it yet', () => {
    const plan = planLadder({ ladder: LADDER, today: '2026-10-30', invoices: [invoice('b', '2026-10-20', 600, { depositToCarry: true })], reminders: [], minimumAmount: null, interest: NONE, prepare: false })
    expect(plan.prepare).toEqual([])
    expect(plan.waiting).toEqual([{ invoiceId: 'b', level: 2, reason: 'DEPOSIT_TO_CARRY' }])
    expect(plan.timers.map((timer) => [timer.level, timer.fireOn])).toEqual([[3, '2026-11-19']])
    expect(WAIT_REASONS.DEPOSIT_TO_CARRY).toContain('carry the deposit')
    expect(HELD_REASONS.DEPOSIT_TO_CARRY).toContain('Payments')
  })
})

describe('the wording (placeholders to confirm with the accountant)', () => {
  const facts = {
    customerName: 'Cliente Uno S.r.l.',
    companyName: 'Fabbrica S.r.l.',
    currency: 'EUR',
    action: 'EMAIL' as const,
    lines: [{ number: 'FT-2026-00001', issueDate: '2026-10-01', dueDate: '2026-10-20', claimed: 41_000, daysLate: 10 }],
    amountDue: 41_000,
    interestAmount: 219,
    interestMode: 'AGREED' as const,
    recoveryChargeAmount: 4000,
    iban: 'IT60X0542811101000000123456',
  }
  it('an invoice that names no day to pay: the reminder names none, calls nothing late and claims nothing for being late', () => {
    const undated = { ...facts, offsetDays: 7, lines: [{ ...facts.lines[0]!, dueDateKnown: false }] }
    const en = reminderText('LATE_7', { ...undated, language: 'en' })
    expect(en.subject).toBe('Payment reminder: invoice FT-2026-00001 is still to pay')
    expect(en.body).toContain('- Invoice FT-2026-00001 of 1 Oct 2026: €410.00')
    expect(`${en.subject} ${en.body}`).not.toMatch(/due|late|20 Oct|interest|compensation/i)
    const it_ = reminderText('LATE_7', { ...undated, language: 'it' })
    expect(it_.subject).toBe('Sollecito di pagamento: fattura FT-2026-00001 ancora da pagare')
    expect(`${it_.subject} ${it_.body}`).not.toMatch(/scad|interessi|risarcimento/i)
    // With one that names its day, that one is said as before.
    expect(reminderText('LATE_7', { ...undated, language: 'en', lines: [...undated.lines, facts.lines[0]!] }).body).toContain('due 20 Oct 2026: €410.00 (10 days late)')
  })
  it('writes the customer language, the invoices, the total, interest and the recovery charge when late', () => {
    const it_ = reminderText('LATE_7', { ...facts, language: 'it', offsetDays: 7 })
    expect(it_.subject).toBe('Sollecito di pagamento: fattura FT-2026-00001 scaduta il 20/10/2026')
    expect(it_.body).toContain('- Fattura FT-2026-00001 del 01/10/2026, scadenza 20/10/2026: € 410,00 (scaduta da 10 giorni)')
    expect(it_.body).toContain('Totale: € 410,00')
    expect(it_.body).toContain('Interessi di mora (D.Lgs. 231/2002) maturati a oggi: € 2,19')
    expect(it_.body).toContain('(art. 6 D.Lgs. 231/2002): € 40,00 per fattura')
    expect(it_.body).toContain('IBAN IT60X0542811101000000123456')
    const en = reminderText('UNKNOWN_KEY', { ...facts, language: 'en', offsetDays: -3, interestAmount: null })
    expect(en.template).toBe('GENERIC')
    expect(en.subject).toBe('Reminder: invoice FT-2026-00001 is due on 20 Oct 2026')
    expect(en.body).not.toContain('interest')
    expect(reminderText('LATE_30', { ...facts, language: 'en', offsetDays: 30, interestAmount: null, interestMode: 'STATUTORY' }).body).toContain('Late-payment interest is due on the overdue amounts under D.Lgs. 231/2002.')
    expect([reminderLanguageOf('it'), reminderLanguageOf('de'), reminderLanguageOf(null)]).toEqual(['it', 'en', 'en'])
  })
})

describe('the printed documents', () => {
  const company: CompanyLegal = {
    legalName: 'Fabbrica Esempio S.r.l.',
    address: { line1: 'Via Esempio 1', postalCode: '20100', city: 'Milano', province: 'MI', country: 'IT' },
    vatNumber: 'IT00000000000',
    fiscalCode: '00000000000',
    reaOffice: 'MI',
    reaNumber: '000000',
    shareCapital: '10000.00',
    currency: 'EUR',
  }
  const customer = { name: 'Cliente Uno S.r.l.', code: 'C001', address: null, vatNumber: 'IT00000000001' }
  it('the statement and the letter carry the letterhead, the lines and the totals; an incomplete company is refused', () => {
    const statement = statementOf([{ kind: 'INVOICE', date: '2026-10-01', amount: 61000, reference: 'FT-1', recordType: 'Invoice', recordId: 'i', docType: 'TD01', dueDate: '2026-11-27' }], '2026-10-01', '2026-10-31')
    const doc = statementDocument({ language: 'it', company, customer, currency: 'EUR', statement, open: emptyAgeing(), printedOn: '2026-10-31' })
    expect(doc.layout).toBe('STATEMENT/1')
    expect(doc.title).toBe('Estratto conto')
    expect(doc.table.rows[0]).toEqual(['01/10/2026', 'Fattura FT-1', '27/11/2026', '€ 610,00', '', '€ 610,00'])
    expect(doc.totals.find((total) => total.label === 'Saldo finale')?.value).toBe('€ 610,00')
    const letter = letterDocument({ language: 'en', company, customer, currency: 'EUR', level: 3, action: 'LETTER', subject: 'Second reminder', body: 'Dear customer,…', lines: [{ number: 'FT-1', issueDate: '2026-10-01', dueDate: '2026-10-01', daysLate: 30, claimed: 61000 }], amountDue: 61000, interestAmount: null, printedOn: '2026-10-31' })
    expect(letter.layout).toBe('REMINDER_LETTER/1')
    expect(letter.notes?.value).toBe('Dear customer,…')
    expect(() => statementDocument({ language: 'it', company: { ...company, vatNumber: null, address: null }, customer, currency: 'EUR', statement, open: emptyAgeing(), printedOn: '2026-10-31' })).toThrow('cannot be printed')
  })
})

describe('catalogues', () => {
  it('declares the permissions and events; finance holds all but the Owner\'s switch', () => {
    for (const name of RECEIVABLES_PERMISSIONS) expect(FACTORY_PERMISSIONS.isDeclared(name)).toBe(true)
    expect(FACTORY_PERMISSIONS.get('receivables.reminders.switch')?.risk).toBe('stepUp')
    const finance = templateOf('finance')!.permissions
    expect(RECEIVABLES_PERMISSIONS.filter((name) => finance.includes(name))).toEqual(['receivables.view', 'receivables.reminders.manage', 'receivables.reminders.approve', 'receivables.statements.send', 'receivables.settings.manage'])
    expect(templateOf('owner')!.permissions).toEqual(expect.arrayContaining([...RECEIVABLES_PERMISSIONS]))
    expect(templateOf('read_only')!.permissions).toContain('receivables.view')
    expect(templateOf('read_only')!.permissions).not.toContain('receivables.reminders.approve')
    // B-W2a-81: sales reads what a customer owes (the customer's Overdue), never a reminder move.
    expect(RECEIVABLES_PERMISSIONS.filter((name) => templateOf('sales')!.permissions.includes(name))).toEqual(['receivables.view'])
    for (const type of ['payment_reminder.prepared', 'payment_reminder.approved', 'payment_reminder.sent', 'payment_reminder.skipped', 'payment_reminder.cancelled', 'payment_reminder.changed', 'receivables_settings.changed', 'customer_statement.sent', 'interest_rate.recorded', 'interest_rate.changed']) {
      expect(EVENT_CATALOGUE.find(type, 1)?.context).toBe('receivables')
    }
  })
})

describe('own words for a step, the ready steps, and who the switch holds back', () => {
  const facts = { customerName: 'Seed Customer', companyName: 'Seed Company', currency: 'EUR', action: 'EMAIL' as const, offsetDays: 7, lines: [{ number: 'FT-1', issueDate: '2026-10-01', dueDate: '2026-10-20', claimed: 200, daysLate: 10 }], amountDue: 200, interestAmount: null, interestMode: 'NONE' as const, recoveryChargeAmount: null, iban: null }

  it('the ready steps are a valid ladder: 7 and 21 days by mail, 45 days a call', () => {
    expect(ladderProblems(READY_STEPS)).toEqual([])
    expect(READY_STEPS.map((step) => [step.offsetDays, step.action])).toEqual([[7, 'EMAIL'], [21, 'EMAIL'], [45, 'CALL']])
    expect(switchBlockers({ ladder: numberedLadder(READY_STEPS), lateInterestMode: 'NONE' })).toEqual([])
  })

  it('own words take the place of the opening sentence in their own language only; the invoices, the sum and the names stay', () => {
    const own = reminderText('LATE_7', { ...facts, language: 'en', ownText: { en: 'Maybe you forgot it?', it: null } })
    expect(own.body).toContain('Dear Seed Customer,\n\nMaybe you forgot it?\n\n- Invoice FT-1')
    expect(own.body).not.toContain('according to our records')
    expect(own.body).toContain('Total:')
    expect(reminderText('LATE_7', { ...facts, language: 'it', ownText: { en: 'Maybe you forgot it?', it: null } }).body).toContain('dai nostri registri')
  })

  it('are kept with the step and read back; empty words are none; too long ones are refused with their place', () => {
    const stored = ladderJson(numberedLadder([{ offsetDays: 7, action: 'EMAIL', ownText: { en: '  Hello  ', it: ' ' } }, { offsetDays: 21, action: 'EMAIL', ownText: { en: '', it: null } }]))
    expect(stored).toEqual([{ level: 1, offsetDays: 7, action: 'EMAIL', ownText: { en: 'Hello', it: null } }, { level: 2, offsetDays: 21, action: 'EMAIL' }])
    expect(ladderOf(stored)[0]!.ownText).toEqual({ en: 'Hello', it: null })
    expect(ladderProblems([{ offsetDays: 7, action: 'EMAIL', ownText: { it: 'x'.repeat(1001) } }]).map((issue) => issue.path)).toEqual(['body/ladder/0/ownText/it'])
  })

  it('the ladder carries the own words of the step that is due', () => {
    const ladder = numberedLadder([{ offsetDays: 7, action: 'EMAIL', ownText: { en: 'Hello', it: null } }])
    const plan = planLadder({ ladder, today: '2026-10-30', invoices: [invoice('b', '2026-10-20', 200)], reminders: [], minimumAmount: null, interest: NONE, prepare: true })
    expect(plan.prepare[0]!.ownText).toEqual({ en: 'Hello', it: null })
  })

  it('the switch holds back the ladder, never what a person wrote by hand', () => {
    expect([mayLeave(false, false), mayLeave(false, true), mayLeave(true, false), mayLeave(true, true)]).toEqual([false, true, true, true])
  })
})
