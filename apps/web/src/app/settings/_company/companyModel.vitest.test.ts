import { expect, it } from 'vitest'
import { asksWords, COUNTRIES, countryLabel } from './companyModel'

it('says what a rule for purchase orders would have done', () => {
  const last = [310_000, 250_000, 250_001, null, 9_000]
  expect(asksWords(last, 'over', 250_000)).toBe('With this rule 3 of your last 5 orders ask first.')
  expect([asksWords(last, 'never', null), asksWords(last, 'always', null), asksWords(last, 'over', null), asksWords(null, 'over', 100), asksWords([200], 'over', 100)]).toEqual(['No order asks.', 'Every order asks first.', 'Type an amount.', 'Orders over this amount ask first.', 'With this rule your last order asks first.'])
})
it('countries stand by their names', () => { expect([countryLabel('IT'), COUNTRIES[0]]).toEqual(['Italy', 'AF']) })
