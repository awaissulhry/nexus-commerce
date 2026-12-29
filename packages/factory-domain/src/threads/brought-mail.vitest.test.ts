import { describe, expect, it } from 'vitest'
import { BROUGHT_MAIL_REFUSALS, BROUGHT_MAIL_WORDS, broughtBodyOf, broughtTimeProblem } from './brought-mail'
import { MAX_BODY_LENGTH } from './rules'

describe('"They wrote a mail…"', () => {
  it('the subject stands first where it says something of its own; an answer’s subject says nothing new', () => {
    expect(broughtBodyOf({ subject: ' Order  PO-118 ', text: 'Please make 15 jackets.\r\nMarco ' })).toBe('Order PO-118\n\nPlease make 15 jackets.\nMarco')
    for (const subject of ['Re: Order PO-118', 'R: Ordine', 'AW: Bestellung', 'Fwd: Order', 'RE[2]: Order', '', null, undefined]) expect(broughtBodyOf({ subject, text: 'Yes.' })).toBe('Yes.')
    expect(broughtBodyOf({ subject: 'Order PO-118', text: 'order po-118, as agreed' })).toBe('order po-118, as agreed')
    expect(broughtBodyOf({ subject: 'Rider jackets', text: '' })).toBe('Rider jackets')
    expect(broughtBodyOf({ subject: 'Long', text: 'x'.repeat(MAX_BODY_LENGTH * 2) })).toHaveLength(MAX_BODY_LENGTH)
  })

  it('its time is not later than now and not older than two years; two clocks may differ by minutes', () => {
    const now = new Date('2026-12-29T12:00:00Z')
    expect(broughtTimeProblem(new Date('2026-12-29T12:04:00Z'), now)).toBeNull()
    expect(broughtTimeProblem(new Date('2026-12-29T12:10:00Z'), now)).toBe('FUTURE')
    expect(broughtTimeProblem(new Date('not a day'), now)).toBe('FUTURE')
    expect(broughtTimeProblem(new Date('2025-01-10T00:00:00Z'), now)).toBeNull()
    expect(broughtTimeProblem(new Date('2024-12-01T00:00:00Z'), now)).toBe('TOO_OLD')
  })

  it('every refusal has both languages and names nobody', () => {
    for (const code of BROUGHT_MAIL_REFUSALS) {
      expect(BROUGHT_MAIL_WORDS[code].en, code).toMatch(/\S/)
      expect(BROUGHT_MAIL_WORDS[code].it, code).toMatch(/\S/)
      expect(BROUGHT_MAIL_WORDS[code].it, code).not.toBe(BROUGHT_MAIL_WORDS[code].en)
      expect(BROUGHT_MAIL_WORDS[code].en, code).not.toMatch(/[{}]/)
    }
  })
})
