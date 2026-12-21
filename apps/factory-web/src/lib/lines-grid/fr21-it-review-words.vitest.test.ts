import { describe, expect, it } from 'vitest'
import { catalogueFor } from '../i18n/messages'

/**
 * FR-7 (fix round 2026-12-21, R2 #19): a button that opens a window says the window's name, with "…". The office's Lines tab said
 * "Controlla e salva…" and opened "Rivedi e salva" (IT); the portal's said "Review and ask…" / "Controllate e chiedete…" and opened
 * "Review and ask the factory" / "Controllate e chiedete alla fabbrica". Each pair is read as its reader reads it: the office's from the
 * shared catalogues, the portal's with its own words over them (outside-words.json).
 */

const word = (locale: 'en' | 'it', namespace: string, key: string, reader: 'office' | 'outside'): string => {
  const text = catalogueFor(locale, namespace, reader)[key]
  if (typeof text !== 'string') throw new Error(`${locale} ${namespace}:${key} is missing`)
  return text
}
/** A button's words without the "…" that says a window opens. */
const named = (button: string): string => {
  expect(button.endsWith('…'), button).toBe(true)
  return button.slice(0, -1)
}

describe('each "Review and …" button says the name of the window it opens (FR-7, R2 #19)', () => {
  for (const locale of ['en', 'it'] as const) {
    it(`the office: "Review and save…" opens "Review and save", and the hints name it the same (${locale})`, () => {
      const heading = word(locale, 'orders', 'review.heading', 'office')
      expect(named(word(locale, 'lines-grid', 'changes.reviewSave', 'office'))).toBe(heading)
      // "Saved with “Review and save”." — the notes window and the factory price's tick say the button by its name.
      expect(word(locale, 'lines-grid', 'notes.how', 'office')).toContain(`“${heading}”`)
      expect(word(locale, 'lines-grid', 'keep.foot', 'office')).toContain(`“${heading}”`)
    })

    it(`the portal: "Review and ask…" opens "Review and ask" (${locale})`, () => {
      const heading = word(locale, 'portal-order-page', 'review.title', 'outside')
      expect(named(word(locale, 'lines-grid', 'changes.reviewAsk', 'outside'))).toBe(heading)
    })
  }

  it('Italian: the office says "Rivedi e salva" on both; the portal says "voi" on both', () => {
    expect(word('it', 'lines-grid', 'changes.reviewSave', 'office')).toBe('Rivedi e salva…')
    expect(word('it', 'portal-order-page', 'review.title', 'outside')).toBe('Controllate e chiedete')
    for (const text of [word('it', 'lines-grid', 'notes.how', 'office'), word('it', 'lines-grid', 'keep.foot', 'office')]) expect(text).not.toContain('Controlla e salva')
  })
})
