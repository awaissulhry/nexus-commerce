import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { passwordLine } from './words'

/** The own password in one line: a link the factory gave stays said after the person's own later change. */
describe('the password line', () => {
  const t = createTranslator('en', CATALOGUE.en['portal-account'] ?? {})
  const day = (iso: string) => iso.slice(0, 10)
  const helped = { by: 'Sam Sales', at: '2026-12-20T09:00:00.120Z' }
  it('none, since when, with a link, and a link before the last change', () => {
    expect(passwordLine({ changedAt: null, helped: null }, t, day)).toBe('None yet: you sign in with a code by e-mail.')
    expect(passwordLine({ changedAt: '2026-12-22T09:00:00.000Z', helped: null }, t, day)).toBe('Yours since 2026-12-22.')
    expect(passwordLine({ changedAt: '2026-12-20T09:00:00.000Z', helped }, t, day)).toBe('Changed on 2026-12-20 with a link from Sam Sales.')
    expect(passwordLine({ changedAt: '2026-12-22T09:00:00.000Z', helped }, t, day)).toBe('Changed on 2026-12-22. Before that, on 2026-12-20, it was set with a link from Sam Sales.')
  })
})
