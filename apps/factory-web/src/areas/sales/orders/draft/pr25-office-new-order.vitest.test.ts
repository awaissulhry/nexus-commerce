import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator } from '../../../../lib/i18n/messages'
import { officeLineWarningsOf, type WordsKit } from '../../../../lib/order-draft/model'
import { DRAFT_NS, OFFICE_VOICE, draftWordsFor } from '../../../../lib/order-draft/words'

/**
 * PR-25 (faults found while filming, office side). Written, not run (Owner rule: the end check runs it).
 *  1. The office's New order: a product of our range that this customer's catalogue does not offer is TAKEN (the Owner's R3: a business
 *     check is a warning, never a stop) and said on its Product cell in the office's voice; the office's Confirm asks to go on anyway.
 *  2. "New row → pick the customer" said the draft is "the first order of the sheet", but the All tab keeps no draft: the words say
 *     where it is (under Drafts), in EN and IT.
 */
const kit = (locale: 'it' | 'en', door: 'portal' | 'office'): WordsKit => ({ t: draftWordsFor(createTranslator(locale, CATALOGUE[locale][DRAFT_NS] ?? {}), locale, door).t, price: () => null, locale })
const problem = (code: string, lineId: string | null) => ({ code, part: 'LINES', lineId, size: null, personId: null, words: { it: '', en: '' } })
const request = {
  problems: [problem('STYLE_NOT_SOLD', 'l1'), problem('SIZES_NOT_TOTAL', 'l2'), problem('DATE_PAST', null)],
  lines: [],
  customLines: [{ id: 'l1', style: { id: 's1', code: 'TEAM-HOOD', name: 'Team hoodie' }, colourway: null }],
} as unknown as Parameters<typeof officeLineWarningsOf>[0]

describe('PR-25 fault 1: a product of our range the customer is not offered — a warning on its Product cell, in the office’s voice', () => {
  it('only STYLE_NOT_SOLD is said in the office’s grid, on the line’s Product (model) cell, in the office’s words', () => {
    expect(officeLineWarningsOf(request, kit('en', 'office'))).toEqual([{ lineId: 'l1', field: 'model', words: 'TEAM-HOOD is not in this customer’s catalogue: at Confirm you can go on anyway.' }])
    expect(officeLineWarningsOf(request, kit('it', 'office'))[0]?.words).toBe('TEAM-HOOD non è nel catalogo di questo cliente: alla conferma puoi procedere comunque.')
    expect(officeLineWarningsOf(null, kit('en', 'office'))).toEqual([])
  })
  it('the customer’s own words stay the portal’s (the office voice is the office’s only), and every locale has the office key', () => {
    expect(OFFICE_VOICE.has('problem.STYLE_NOT_SOLD')).toBe(true)
    expect(kit('en', 'portal').t('problem.STYLE_NOT_SOLD', { style: 'TEAM-HOOD' })).not.toContain('this customer')
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale][DRAFT_NS]?.['office.problem.STYLE_NOT_SOLD'], `${locale} office.problem.STYLE_NOT_SOLD`).toMatch(/\{style\}/)
  })
  it('the office’s draft page gives its grid these warnings', () => {
    const page = readFileSync(new URL('./OfficeDraftPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('holds: saidMissing(officeLineWarningsOf(record?.request, { t, price: () => null, locale }), record?.request.missing ?? [],')
  })
})

describe('PR-25 fault 2: the New row’s pick says where the draft is', () => {
  const started = (locale: 'en' | 'it') => CATALOGUE[locale]['orders-sheet']?.['office.pick.started'] ?? ''
  it('names the Drafts tab (by its own label), never "the first order of the sheet" (the All tab keeps no draft)', () => {
    expect(started('en')).toBe('A draft for {customer} is made. It is under “Drafts”.')
    expect(started('it')).toBe('La bozza per {customer} è fatta. È sotto “Bozze”.')
    for (const locale of ['en', 'it'] as const) {
      expect(started(locale)).toContain(`“${CATALOGUE[locale]['orders-sheet']?.['office.filter.drafts']}”`) // the tab's own label (office-sheet map.ts)
      expect(started(locale)).not.toMatch(/first order|primo ordine/)
    }
  })
})
