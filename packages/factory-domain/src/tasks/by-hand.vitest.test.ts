import { expect, it } from 'vitest'
import { TELL_BY_HAND, tellByHandWords } from './by-hand'

it('says who, about what and what to do, in the reader’s language', () => {
  for (const what of TELL_BY_HAND) for (const locale of ['en', 'it', null]) {
    const words = tellByHandWords(locale, what, { name: 'Prova S.r.l.', about: 'INV-1', why: 'refused' })
    expect(words.title, what).toContain('Prova S.r.l.')
    expect(words.description, what).toContain('INV-1')
    expect(words.description.includes('mark this done'), `${what} ${locale}`).toBe(locale === 'en')
  }
  expect(tellByHandWords('en', 'RECEIPT_NOT_SENT', { name: 'x'.repeat(400), about: 'y' }).title.length).toBeLessThanOrEqual(200)
})
