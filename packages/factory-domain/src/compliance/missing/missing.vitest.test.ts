import { describe, expect, it } from 'vitest'
import { CERTIFICATES_MANAGE } from '../certificates/permissions'
import { DECLARATIONS_GENERATE } from '../declarations/permissions'
import { DECLARATIONS_MANAGE } from '../../product/compliance/permissions'
import { USER_INFORMATION_GENERATE } from '../user-information/permissions'
import { askWords, neededOn, paperActs, PAPERS, urgencyOf } from './rules'

const holding = (...held: string[]) => (permission: string) => held.includes(permission)

describe('what a person may do about a missing paper', () => {
  const base = { made: false, mayAsk: true, someoneKeeps: true }
  it('makes the declaration in one press, and puts the signed one here once it was made', () => {
    const may = holding(DECLARATIONS_MANAGE, DECLARATIONS_GENERATE)
    expect(paperActs({ ...base, paper: 'DECLARATION_OF_CONFORMITY', may })).toEqual(['MAKE', 'ADD_SIGNED'])
    expect(paperActs({ ...base, paper: 'DECLARATION_OF_CONFORMITY', may, made: true })).toEqual(['ADD_SIGNED'])
    expect(paperActs({ ...base, paper: 'USER_INFORMATION', may })).toEqual(['ADD_SIGNED'])
    expect(paperActs({ ...base, paper: 'USER_INFORMATION', may: holding(DECLARATIONS_MANAGE, USER_INFORMATION_GENERATE) })).toEqual(['MAKE', 'ADD_SIGNED'])
  })
  it('adds a certificate only with the right to keep certificates; everybody else asks', () => {
    expect(paperActs({ ...base, paper: 'CERTIFICATE', may: holding(CERTIFICATES_MANAGE) })).toEqual(['ADD'])
    for (const paper of PAPERS) expect(paperActs({ ...base, paper, may: holding() }), paper).toEqual(['ASK'])
    expect(paperActs({ ...base, paper: 'CERTIFICATE', may: holding(), someoneKeeps: false })).toEqual([])
    expect(paperActs({ ...base, paper: 'CERTIFICATE', may: holding(), mayAsk: false })).toEqual([])
  })
})

describe('when it is needed', () => {
  it('is the first day somebody waits, and never before today', () => {
    expect(neededOn([null, '2027-01-10', '2026-12-30'], '2026-12-22')).toBe('2026-12-30')
    expect(neededOn(['2026-12-01'], '2026-12-22')).toBe('2026-12-22')
    expect(neededOn([null], '2026-12-22')).toBeNull()
  })
  it('a paper that stops the start is needed now; one for the shipment by its day', () => {
    const at = (day: string | null, stops: string[], lacksToday = true) => urgencyOf({ stops, day, today: '2026-12-22', lacksToday })
    expect(at('2027-03-01', ['PRODUCTION', 'SHIPPING'])).toBe('NOW')
    // Good today, ended by the day of the goods: it stops nothing today.
    expect(at('2027-03-01', ['PRODUCTION', 'SHIPPING'], false)).toBe('LATER')
    expect(at('2026-12-23', ['SHIPPING'])).toBe('NOW')
    expect(at('2027-01-03', ['SHIPPING'])).toBe('SOON')
    expect(at(null, ['SHIPPING'])).toBe('LATER')
  })
})

it('the task speaks the language of who gets it', () => {
  expect(askWords({ paper: 'DECLARATION_OF_CONFORMITY', style: 'SEED-1', day: '2026-12-30', locale: 'en' }).title).toBe('Missing: the signed EU declaration for SEED-1')
  const italian = askWords({ paper: 'CERTIFICATE', style: 'SEED-1', day: '2026-12-30', locale: 'it' })
  expect(italian.title).toBe('Manca il certificato: SEED-1')
  expect(italian.description).toContain('30/12/2026')
})
