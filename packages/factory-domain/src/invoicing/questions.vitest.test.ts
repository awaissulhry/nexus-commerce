import { describe, expect, it } from 'vitest'
import { overrideIssues } from '../core/overrides'
import { VIES_STATES } from '../parties/vies'
import { ISSUE_WARNING_CODES, issueStops } from './checks'
import { ISSUE_QUESTIONS, ISSUE_STOPS, problemSaid, type Said } from './questions'

const SAID: readonly Said[] = [
  ISSUE_QUESTIONS.partyBlocked('Demo Moto', 'TD01'),
  ISSUE_QUESTIONS.partyBlocked('Demo Moto', 'TD17'),
  ISSUE_QUESTIONS.poToFollow('T-1'),
  ISSUE_QUESTIONS.priceZero({ line: { seq: 2, description: 'Demo glove' } }),
  ISSUE_QUESTIONS.priceZero({ count: 3 }),
  ISSUE_QUESTIONS.depositTwice,
  ISSUE_QUESTIONS.vatZeroHome(['T-D1', 'T-D2']),
  ISSUE_QUESTIONS.termsDiffer(['T-30', null]),
  ISSUE_QUESTIONS.depositWaits(124_050, 'EUR'),
  ISSUE_QUESTIONS.depositNotOff(['T-A1']),
  ISSUE_QUESTIONS.depositNotOff(['T-A1', 'T-A2']),
  ISSUE_QUESTIONS.bankMissing,
  ISSUE_QUESTIONS.noTaxNumber,
  ISSUE_STOPS.partyArchived('Demo Moto'),
  ...VIES_STATES.map((state) => ISSUE_STOPS.noViesProof({ state, message: 'Not checked.' })),
  ISSUE_STOPS.vatChanged('Demo Moto'),
  ISSUE_STOPS.noLines('TD04'),
  ISSUE_STOPS.totals('TD01', 10_000, 9_999, 'EUR'),
  ISSUE_STOPS.depositMissing,
  ISSUE_STOPS.depositState('CANCELLED'),
  ISSUE_STOPS.depositCurrency('EUR', 'USD'),
  ISSUE_STOPS.depositOver(10_000, 4_000, 'EUR', 7_000, 'EUR'),
  ISSUE_STOPS.depositZero,
]

describe('what an invoice asks is said in both languages', () => {
  it('no Italian sentence is the English one, is empty, or holds a code or a hole', () => {
    for (const { en, it: italian } of SAID) {
      expect(italian).not.toBe(en)
      for (const text of [en, italian]) {
        expect(text).toMatch(/^[^a-z].*[.?]$/)
        expect(text).not.toMatch(/undefined|null|\{|TD\d\d/)
      }
      // The database's own word for a state is for the English sentence only.
      expect(italian).not.toMatch(/CANCELLED|preventivo|revisione/)
    }
  })
  it('sums, names and numbers are the same in both; an Italian sum has its comma', () => {
    expect(ISSUE_QUESTIONS.depositWaits(124_050, 'EUR')).toEqual({ en: expect.stringContaining('1240.50 EUR'), it: expect.stringContaining('1240,50 EUR') })
    expect(ISSUE_QUESTIONS.termsDiffer(['T-30', null])).toEqual({ en: expect.stringContaining('(T-30, none)'), it: expect.stringContaining('(T-30, nessuno)') })
    expect(ISSUE_QUESTIONS.depositNotOff(['T-A1', 'T-A2']).it).toContain('Le fatture di acconto T-A1, T-A2 non sono tolte')
  })
  it('a VAT number nobody checked and one that is not valid are told apart, each with its own act', () => {
    const it_ = (state: (typeof VIES_STATES)[number]) => ISSUE_STOPS.noViesProof({ state, message: '' }).it
    expect(it_('UNCHECKED')).toMatch(/mai stata controllata: fai il controllo VIES/)
    expect(it_('INVALID')).toMatch(/non è valida: chiedi al cliente il numero giusto/)
    expect(new Set(VIES_STATES.map(it_)).size).toBe(VIES_STATES.length)
  })
  it('they reach the window with the refusal; a check that has only English goes on as before', () => {
    const { warnings, stops } = issueStops([problemSaid('NO_TAX_NUMBER', 'party/taxIdentity/vatNumber', ISSUE_QUESTIONS.noTaxNumber), { code: 'PRICE_ZERO', path: 'lines', message: 'only English' }])
    expect(stops).toEqual([])
    expect(overrideIssues(warnings)).toEqual([
      { path: 'override/NO_TAX_NUMBER', message: ISSUE_QUESTIONS.noTaxNumber.en, words: ISSUE_QUESTIONS.noTaxNumber },
      { path: 'override/PRICE_ZERO', message: 'only English' },
    ])
    expect(ISSUE_WARNING_CODES).toContain('NO_TAX_NUMBER')
  })
})
