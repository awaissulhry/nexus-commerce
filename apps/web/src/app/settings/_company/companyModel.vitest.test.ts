import { expect, it } from 'vitest'
import { asksWords, clockMoves, clockWords, COUNTRIES, countryLabel, zoneChoices } from './companyModel'

it('says what a rule for purchase orders would have done', () => {
  const last = [310_000, 250_000, 250_001, null, 9_000]
  expect(asksWords(last, 'over', 250_000)).toBe('With this rule 3 of your last 5 orders ask first.')
  expect([asksWords(last, 'never', null), asksWords(last, 'always', null), asksWords(last, 'over', null), asksWords(null, 'over', 100), asksWords([200], 'over', 100)]).toEqual(['No order asks.', 'Every order asks first.', 'Type an amount.', 'Orders over this amount ask first.', 'With this rule your last order asks first.'])
})
it('countries stand by their names', () => { expect([countryLabel('IT'), COUNTRIES[0]]).toEqual(['Italy', 'AF']) })

it('the clock: says which one counts and since when, and warns before a save that moves the days', () => {
  const now = new Date('2026-12-25T10:00:00Z')
  expect(clockWords({ timeZone: 'Europe/Rome', how: 'COUNTRY', since: null }, now)).toBe('The time of Rome counts. Nobody chose another one. Days, takings and reports go by it.')
  expect(clockWords({ timeZone: 'America/New_York', how: 'CHOSEN', since: '2026-12-25T08:00:00Z' }, now)).toMatch(/^The time of New York counts since .*09:00.*\. Days/)
  expect(zoneChoices('IT')[0]).toEqual({ value: '', label: 'The time of Italy (Rome)' })
  expect(zoneChoices('IT').some((z) => z.value === 'Europe/Rome')).toBe(false)
  const view = { clock: { timeZone: 'Europe/Rome', how: 'COUNTRY' as const, since: null }, values: { country: 'IT', timeZone: '' } as never }
  expect([clockMoves(view, { country: 'IT', timeZone: '' }), clockMoves(view, { country: 'IT', timeZone: 'Europe/Rome' })]).toEqual([null, null])
  expect(clockMoves(view, { country: 'DE', timeZone: '' })?.title).toBe('Your days move to the time of Berlin')
  expect(clockMoves(view, { country: 'IT', timeZone: 'America/New_York' })?.text).toMatch(/midnight in New York, not in Rome.*accountant.*ship-by times of parcels stay/)
})
