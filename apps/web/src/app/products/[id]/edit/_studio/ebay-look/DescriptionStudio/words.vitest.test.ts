import { describe, expect, it } from 'vitest'
import { sayReason, sayWarning, warningIsSevere } from './words'

describe('the sentences about a description', () => {
  it('says why the text on eBay may be old, without "push", "stale" or "row"', () => {
    const said = [
      'no eBay listing row for this market — the description has never been pushed here',
      'never pushed since staleness tracking began — freshness unknown until the next push',
      'images changed since last push — the curated eBay gallery differs from what the live description was rendered with',
      'theme assignment changed since last push (now "Clean")', 'theme assignment changed since last push (now raw body — no theme)',
      'theme "Clean" edited since last push (v3 → v4)', 'curated image changes not yet published to eBay (DRAFT rows pending)',
      'No reviewed delivery is recorded for this account and listing',
    ].map(sayReason)
    for (const s of said) expect(s).not.toMatch(/push|stale|raw|DRAFT|delivery| row/i)
    expect(said[3]).toBe('It has another theme now: Clean.')
  })

  it('says what was changed while the description was built', () => {
    expect(sayWarning('unknown token {{prize}} removed')).toBe('{{prize}} is not a field that Nexus knows. It was left out.')
    expect(sayWarning('gallery capped at 36 images')).toBe('The photo gallery shows the first 36 photos.')
    expect(warningIsSevere('unknown token {{prize}} removed')).toBe(true)
    expect(warningIsSevere('gallery capped at 36 images')).toBe(false)
  })

  it('a sentence it does not know is shown as it came', () => {
    expect(sayWarning('something new happened')).toBe('Something new happened.')
    expect(sayReason('Eine neue Meldung!')).toBe('Eine neue Meldung!')
  })
})
