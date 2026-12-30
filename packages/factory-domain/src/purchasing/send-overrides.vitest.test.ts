import { describe, expect, it } from 'vitest'
import { overrideOutcome } from '../core/overrides'
import type { SendCheck } from './orders'
import { MAIL_CHECKS, overridableSendCheck, SENT_OUTSIDE, SENT_OUTSIDE_WORDS, sendOverrides } from './send-overrides'

const stop = (code: SendCheck['code'], message: string, path = 'x'): SendCheck => ({ code, severity: 'BLOCKS', path, message })
const warning = (code: SendCheck['code'], message: string): SendCheck => ({ code, severity: 'WARNING', path: 'x', message })
const FACTS = { supplierOverride: true, supplierArchived: false, outside: false }

describe('owr-ov-f1: the send stops a person passes with a reason (BLOCKS F6–F9)', () => {
  it('no price and past dates may be passed; the letterhead, the address, a schedule that is not its line never', () => {
    for (const code of ['LINE_NOT_PRICED', 'REQUESTED_DATE_PAST', 'NEED_DATE_PAST', 'DELIVERY_DATE_PAST'] as const) expect(overridableSendCheck({ code, severity: 'BLOCKS' }, FACTS)).toBe(true)
    for (const code of ['COMPANY_LEGAL', 'NO_DELIVERY_ADDRESS', 'NO_LINES', 'NOT_DRAFT', 'NOT_A_SUPPLIER', 'SCHEDULE_NOT_THE_LINE', 'NO_RATE_AT_ORDER', 'NO_CONTACT_EMAIL'] as const) expect(overridableSendCheck({ code, severity: 'BLOCKS' }, FACTS)).toBe(false)
    // A warning is not a stop.
    expect(overridableSendCheck({ code: 'BELOW_MINIMUM', severity: 'WARNING' }, FACTS)).toBe(false)
  })

  it("the supplier's standing: only with purchasing.supplier.override, never an archived party", () => {
    const standing = { code: 'SUPPLIER_NOT_ACTIVE', severity: 'BLOCKS' } as const
    expect(overridableSendCheck(standing, FACTS)).toBe(true)
    expect(overridableSendCheck(standing, { ...FACTS, supplierOverride: false })).toBe(false)
    expect(overridableSendCheck(standing, { ...FACTS, supplierArchived: true })).toBe(false)
  })

  it('goods that are here already: no address is asked and a prospect stops nothing; one that somebody blocked is passed only by who may, and the letterhead stays', () => {
    const checks = [stop('NO_DELIVERY_ADDRESS', 'No address.'), stop('SUPPLIER_NOT_ACTIVE', 'Seed Hides is still a prospect.'), stop('NO_CONTACT', 'No contact.')]
    const buyer = { ...FACTS, supplierOverride: false, outside: true }
    const hard = (facts: Parameters<typeof sendOverrides>[1], more: SendCheck[] = []) => sendOverrides([...checks, ...more], facts).hard.map((check) => check.code)
    expect(hard({ ...buyer, here: true, prospect: true })).toEqual([])
    expect(sendOverrides(checks, { ...buyer, here: true, prospect: true }).warnings.map((entry) => entry.code)).toEqual([SENT_OUTSIDE, 'SUPPLIER_NOT_ACTIVE'])
    expect(hard({ ...buyer, here: true, prospect: false })).toEqual(['SUPPLIER_NOT_ACTIVE'])
    expect(hard({ ...buyer, here: true, prospect: true, supplierArchived: true })).toEqual(['SUPPLIER_NOT_ACTIVE'])
    expect(hard({ ...buyer, here: true, prospect: true }, [stop('COMPANY_LEGAL', 'The letterhead is incomplete.')])).toEqual(['COMPANY_LEGAL'])
    // An order for goods that still come asks both, ordered by phone too.
    expect(hard({ ...buyer, prospect: true })).toEqual(['NO_DELIVERY_ADDRESS', 'SUPPLIER_NOT_ACTIVE'])
  })

  it('marks each stop, keeps the hard ones apart, and makes one warning per code with its stops’ words', () => {
    const checks = [stop('LINE_NOT_PRICED', 'Line 10 has no price.'), stop('LINE_NOT_PRICED', 'Line 20 has no price.'), stop('COMPANY_LEGAL', 'The letterhead is incomplete.'), warning('BELOW_MINIMUM', 'Below the minimum.'), stop('NEED_DATE_PAST', 'Line 10 is past.')]
    const sorted = sendOverrides(checks, FACTS)
    expect(sorted.checks.map((check) => [check.code, check.overridable])).toEqual([
      ['LINE_NOT_PRICED', true],
      ['LINE_NOT_PRICED', true],
      ['COMPANY_LEGAL', false],
      ['BELOW_MINIMUM', undefined],
      ['NEED_DATE_PAST', true],
    ])
    expect(sorted.hard.map((check) => check.code)).toEqual(['COMPANY_LEGAL'])
    expect(sorted.warnings).toEqual([
      { code: 'LINE_NOT_PRICED', words: 'Line 10 has no price. Line 20 has no price.', said: { en: 'Line 10 has no price. Line 20 has no price.', it: 'Line 10 has no price. Line 20 has no price.' }, overridable: true },
      { code: 'NEED_DATE_PAST', words: 'Line 10 is past.', said: { en: 'Line 10 is past.', it: 'Line 10 is past.' }, overridable: true },
    ])
    // The kit: without a reason both refuse; with one naming both, nothing does.
    expect(overrideOutcome(sorted.warnings, null).refused).toHaveLength(2)
    expect(overrideOutcome(sorted.warnings, { reason: 'Price to follow', codes: ['LINE_NOT_PRICED', 'NEED_DATE_PAST'] }).refused).toEqual([])
  })

  it('Mark as sent (outside the app): the e-mail’s checks do not apply, and its own warning comes first', () => {
    const checks = [stop('NO_CONTACT', 'Choose the contact.'), stop('NO_CONTACT_EMAIL', 'No e-mail.'), stop('CONTACT_NOT_ORDERS', 'Not orders.'), stop('LINE_NOT_PRICED', 'Line 10 has no price.')]
    const outside = sendOverrides(checks, { ...FACTS, outside: true })
    expect(outside.checks.map((check) => check.code)).toEqual(['LINE_NOT_PRICED'])
    expect(outside.hard).toEqual([])
    expect(outside.warnings.map((entry) => entry.code)).toEqual([SENT_OUTSIDE, 'LINE_NOT_PRICED'])
    expect(outside.warnings[0]).toEqual({ code: SENT_OUTSIDE, words: SENT_OUTSIDE_WORDS, said: { en: SENT_OUTSIDE_WORDS, it: 'Da qui non parte niente per il fornitore: nessuna e-mail e nessun link di conferma. L’ordine è segnato come inviato, perché l’hai fatto fuori dall’app: scrivi nel motivo come (telefono, WhatsApp, il PDF del fornitore).' }, overridable: true })
    // By e-mail, the contact's checks stay hard.
    expect(sendOverrides(checks, FACTS).hard.map((check) => check.code)).toEqual(['NO_CONTACT', 'NO_CONTACT_EMAIL', 'CONTACT_NOT_ORDERS'])
    expect([...MAIL_CHECKS].sort()).toEqual(['CONTACT_NOT_ORDERS', 'NO_CONTACT', 'NO_CONTACT_EMAIL'])
  })
})
