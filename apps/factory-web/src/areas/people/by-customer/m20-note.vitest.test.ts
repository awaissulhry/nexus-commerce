import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'

/**
 * owr-s2-10c (M-20, look round 2 Batch F; prototype chat.js:236-244 peoplePage) — People › People by customer: the note is ONE paragraph
 * (its first sentence bold, the rest on the same line), and the extra right's words are the design's own in both states ("Allow to pack and
 * send" while not given, "May pack and send shipments" with its check once given; the line under the name says which). The look copy's Sam
 * is not given it, so it reads the off words: data, not a difference. Written, not run.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('M-20: the note in one paragraph; the extra right in the design’s words', () => {
  it('the Banner’s title holds both sentences: the first bold, the rest in the body’s weight (no second line under a title)', () => {
    const page = read('./PeopleByCustomerPage.tsx')
    expect(page).toContain("<b>{t('intro.title')}</b> <span className=\"fw-pbc-note-rest\">{t('intro.body')}</span>")
    expect(page).not.toContain("title={t('intro.title')}>")
    expect(read('./people-by-customer.css')).toContain('.fw-pbc-note-rest {\n  font-weight: var(--nds-font-weight-normal);')
  })

  it('the words are the design’s, both states (chat.js:244)', () => {
    const en = CATALOGUE.en['people-by-customer'] as Record<string, string>
    expect(en['work.SALES.off']).toBe('Allow to pack and send')
    expect(en['work.SALES.on']).toBe('May pack and send shipments')
    expect(en['rights.line.pack']).toBe('Plans shipments, and also packs and sends them.')
    expect(en['rights.line.noPack']).toBe('Plans shipments only. The shipping person packs and sends them.')
    expect(en['intro.title']).toBe('You decide which factory people work for which customer.')
  })
})
