import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { amountMinor, businessDate, currency, instant, quantity, unitPrice } from '@nexus/factory-domain/core/contracts'
import { apiErrorFrom } from './errors'
import { isShapeSentence, plainShape } from './shape-sentence'

/** The sentence the server's checker writes for a value: the real checker, so a new version of it is seen here. */
const said = (schema: z.ZodType, value: unknown): string => schema.safeParse(value).error!.issues[0]!.message
const TECHNICAL = /pattern|regex|\\d|string|number to be|expected|received|array|undefined|characters|minor units|YYYY|<=|>=/i

const CASES: readonly (readonly [string, z.ZodType, unknown, RegExp, RegExp])[] = [
  ['a price of six digits', z.string().regex(/^\d{1,6}(\.\d{1,6})?$/), '1234567.50', /999,999 at most/, /massimo 999\.999/],
  ['a price', unitPrice(), '1234567890123', /999,999,999,999 at most/, /999\.999\.999\.999/],
  ['a quantity', quantity(), '1.23456', /4 decimals/, /4 decimali/],
  ['an amount', amountMinor(), 1.5, /An amount like/, /Un importo come/],
  ['a day', businessDate(), '31/12/2026', /not a day/, /non è un giorno/],
  ['a time with a zone', instant(), '31/12 at 9', /not a time/, /non è un’ora/],
  ['a currency', currency(), 'euro', /not a currency, like EUR or USD/, /come EUR o USD/],
  ['the most a column holds', z.number().max(2_147_483_647), 3_000_000_000, /^This is too big\.$/, /^Questo è troppo grande\.$/],
  ['whole digits', z.string().regex(/^\d{1,4}$/), 'x', /A whole number, 9,999 at most/, /intero, al massimo 9\.999/],
  ['too many letters', z.string().max(2000), 'x'.repeat(2001), /At most 2,000 letters/, /massimo 2\.000 lettere/],
  ['an empty text', z.string().min(1), '', /still empty/, /ancora vuoto/],
  ['too few letters', z.string().min(3), 'x', /At least 3 letters/, /Almeno 3 lettere/],
  ['too much', z.number().max(50000), 60000, /50,000 at most/, /massimo 50\.000/],
  ['too little', z.number().min(1), 0, /1 or more/, /1 o più/],
  ['not above 0', z.number().positive(), 0, /More than 0/, /Più di 0/],
  ['a list too long', z.array(z.string()).max(1), ['a', 'b'], /At most 1 at a time/, /massimo 1 alla volta/],
  ['nothing chosen', z.array(z.string()).min(1), [], /Choose at least one/, /almeno uno/],
  ['missing', z.string(), undefined, /still missing/, /manca ancora/],
  ['another kind', z.number(), 'ten', /not written the way/, /non lo prende/],
  ['a choice', z.enum(['A', 'B']), 'C', /not written the way/, /non lo prende/],
  ['a mail address', z.email(), 'x', /not a mail address/, /non è un indirizzo mail/],
  ['a key too many', z.strictObject({}), { a: 1 }, /not written the way/, /non lo prende/],
  // The names of a program's own choices and keys say nothing of what was typed.
  ['a choice called email', z.enum(['email', 'sms', 'currency']), 'C', /not written the way/, /non lo prende/],
  ['a key called currency', z.strictObject({}), { currency: 1 }, /not written the way/, /non lo prende/],
]

afterEach(() => void vi.unstubAllGlobals())

describe('what the checker of the server writes', () => {
  it.each(CASES)('%s: small words in both languages, nothing of a program', (_name, schema, value, en, it) => {
    const plain = plainShape(said(schema, value))
    expect(plain, said(schema, value)).not.toBeNull()
    expect(plain!.en).toMatch(en)
    expect(plain!.it).toMatch(it)
    for (const words of [plain!.en, plain!.it]) expect(words).not.toMatch(TECHNICAL)
  })

  it('a country, a language and a day of the week keep their example', () => {
    expect(plainShape('Expected an ISO 3166-1 country code (IT, DE, FR…).')).toEqual({ en: 'This is not a country, like IT or DE.', it: 'Questo non è un paese, come IT o DE.' })
    expect(plainShape('Expected an ISO 639-1 language code (it, en, de…).')?.en).toBe('This is not a language, like it or de.')
    expect(plainShape('Expected an ISO weekday: 1 (Monday) to 7 (Sunday).')?.en).toBe('A day of the week: 1 is Monday, 7 is Sunday.')
  })

  it('an amount travels in cents: its limit is said without a number, wherever the amount stands', () => {
    const answer = (path: string, schema: z.ZodType, value: unknown) => {
      const raw = said(schema, value)
      // A command names the sentence itself, the check of the body does not: both say the same.
      const own = apiErrorFrom(400, { error: { code: 'validation_failed', message: raw, issues: [{ path, message: raw }] } })
      const checked = apiErrorFrom(400, { error: { code: 'validation_failed', message: 'The request is not valid.', issues: [{ path, message: raw }] } })
      expect([own.message, checked.message]).toEqual([own.issues[0]!.message, own.issues[0]!.message])
      return own.message
    }
    for (const path of ['body/freightAmount', 'body/lines/0/amount', 'body.amount', 'body/transportPrice', 'body/unitCost', 'body/unpaidFee', 'body/freightCharge', 'body/freeFrom']) {
      expect(answer(path, z.number().max(2_147_483_647), 3_000_000_000)).toBe('This amount is too big.')
      expect(answer(path, z.number().max(100_000), 100_001)).toBe('This amount is too big.')
      expect(answer(path, z.number().min(1), 0)).toBe('Type an amount above 0.')
      expect(answer(path, z.number().positive(), 0)).toBe('Type an amount above 0.')
      expect(answer(path, z.number().min(0), -5)).toBe('An amount cannot be below 0.')
      expect(answer(path, z.number().min(5_000), 100)).toBe('This amount is too small.')
    }
    // Pieces and days are said with their number, and a price written as text with its own.
    expect(answer('body/quantity', z.number().max(50_000), 60_000)).toBe('50,000 at most.')
    expect(answer('body/unitPrice', z.string().regex(/^\d{1,6}(\.\d{1,6})?$/), 'x')).toContain('999,999 at most')
  })

  it('a sentence written for people is shown as it is', () => {
    for (const words of ['Expected minutes such as 12 or 12.5.', 'Expected a VAT rate in percent, e.g. 22 or 22.00.', 'No such customer.', 'Type the price first.', 'Too small.', 'The order is closed.']) {
      expect(isShapeSentence(words), words).toBe(false)
      expect(plainShape(words)).toBeNull()
    }
  })

  it('an answer of the server never carries one to a page: its issue and its sentence are the small words, in the language of the page', () => {
    const raw = said(z.string().regex(/^\d{1,6}(\.\d{1,6})?$/), '1234567.50')
    const body = { error: { code: 'validation_failed', message: 'The request is not valid.', requestId: 'r', issues: [{ path: 'body/lines/0/price', message: raw }] } }
    const en = apiErrorFrom(400, body)
    expect([en.message, en.issues[0]!.message]).toEqual([plainShape(raw)!.en, plainShape(raw)!.en])
    expect(en.issues[0]).toMatchObject({ path: 'body/lines/0/price', raw, words: plainShape(raw) })
    vi.stubGlobal('document', { documentElement: { lang: 'it' } })
    expect(apiErrorFrom(400, body).message).toBe(plainShape(raw)!.it)
  })

  it('what the server says itself stays, over the issues too', () => {
    const own = apiErrorFrom(400, { error: { code: 'validation_failed', message: 'The price list version is not valid.', issues: [{ path: 'body/validTo', message: 'The last day is on or after the first.' }] } })
    expect([own.message, own.issues[0]!.message, own.issues[0]!.raw]).toEqual(['The price list version is not valid.', 'The last day is on or after the first.', undefined])
    expect(apiErrorFrom(400, { error: { code: 'validation_failed', message: 'The request is not valid.' } }).message).toBe('The request is not valid.')
  })
})
