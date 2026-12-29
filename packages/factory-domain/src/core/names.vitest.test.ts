import { describe, expect, it } from 'vitest'
import { welcomeMessage } from '../auth/partners/welcome-message'
import { NOTICE_KINDS } from '../privacy/notices'
import { sampleTexts } from '../privacy/samples'
import { nameIn } from './names'

describe('a company whose name ends in a dot', () => {
  it('never leaves two dots at the end of a sentence; an ellipsis and a dot in the middle stay', () => {
    expect(nameIn('Invited by {company}. Welcome.', 'company', 'Made-up Works S.r.l.')).toBe('Invited by Made-up Works S.r.l. Welcome.')
    expect(nameIn('Invited by {company}. Welcome.', 'company', 'Made-up Works')).toBe('Invited by Made-up Works. Welcome.')
    expect(nameIn('{company} says … {company}...', 'company', 'A S.p.A.')).toBe('A S.p.A. says … A S.p.A....')
  })

  it('the rules a customer reads first and the message that brings them have one dot', () => {
    const texts = NOTICE_KINDS.flatMap((kind) => sampleTexts(kind, 'Made-up Works S.r.l.').map((text) => text.body))
    expect(texts.length).toBeGreaterThan(1)
    const message = (locale: 'it' | 'en', again: boolean, signIn: boolean) => welcomeMessage({ name: 'Marco Corsa', from: 'Olivia Owner', factory: 'Made-up Works S.r.l.', link: 'https://example.com/x', expiresAt: new Date('2027-01-05T12:00:00Z'), locale, again, signIn })
    for (const text of [...texts, message('it', false, false), message('en', false, false), message('it', true, false), message('en', false, true), message('it', false, true)]) expect(text).not.toMatch(/[^.]\.\.(?!\.)/)
  })
})
