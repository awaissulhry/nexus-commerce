import { describe, expect, it } from 'vitest'
import { askOf, emptyForm, formOf, heldWords, kindOf, someNames, withFacts, type PaperView } from './papersModel'

const paper: PaperView = { id: 'c1', kind: 'EN_17092', number: 'X-1', rule: 'EN 17092-3:2020', level: 'AA', givenBy: 'Testhaus', from: '2024-01-05', until: '2027-01-30', colours: [], sizes: [], notes: null, file: null, replaced: null, by: null, also: [] }
const facts = { kind: 'CE', number: '0000-PPE', rule: 'EN 17092-3:2020', level: 'AA', givenBy: null, from: null, until: '2032-01-04' }

describe('the form of a paper', () => {
  it('🔴 what a person typed stays when the PDF is read; a second PDF replaces what the first one filled', () => {
    const typed = { ...emptyForm('CE', 'c1'), number: 'my number' }, once = withFacts(typed, facts, null)
    expect(once).toMatchObject({ number: 'my number', rule: 'EN 17092-3:2020', until: '2032-01-04', from: '' })
    expect(withFacts(once, { ...facts, until: '2033-01-01' }, facts)).toMatchObject({ number: 'my number', until: '2033-01-01' })
  })
  it('🔴 an old paper keeps its file when only a word changes, and nothing is saved without a change', () => {
    const form = formOf(paper)
    expect([kindOf('EN_17092'), kindOf('ROHS')]).toEqual(['CE', 'OTHER'])
    expect('file' in askOf(form)).toBe(false)
    expect([heldWords(form, form), heldWords({ ...form, number: 'Y' }, form), heldWords({ ...form, until: '2020-01-01' }, form), heldWords(emptyForm('CE', null), null)]).toEqual(['Nothing changed.', null, '“Until” is before “From”.', 'Take the PDF of the paper, or type its number.'])
  })
  it('names a few products', () => expect(someNames([{ name: 'Vento, da donna' }, { name: 'Alpina' }, { name: 'Monza' }, { name: 'Apex' }])).toBe('Vento, Alpina, Monza and 1 more'))
})
