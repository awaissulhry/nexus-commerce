import { describe, expect, it } from 'vitest'
import { CHECK_CODES, type StoredCheck } from '../checks'
import { openPoints, openPointsFile, openPointWords } from './open-points'

/** What is still open in a month, in the office's own words. Every company, number and word is made up. */

const failed = (code: StoredCheck['code'], count: number, explanation: string): StoredCheck => ({ code, passed: false, count, explanation })
const ONE = '2026-10-31T23:30:00.000Z'
const TWO = '2026-11-12T09:00:00.000Z'
const passed = (code: StoredCheck['code']): StoredCheck => ({ code, passed: true, count: 0 })

describe('what is still open in a month', () => {
  it('of each check the newest word counts: what passes since is closed, what a later export did not look at stays', () => {
    const first = { number: 'EXP-1', exportedAt: ONE, checks: [failed('PAYMENTS_PLACED', 2, 'Two payments wait for their invoice.'), failed('INTRASTAT_COMPLETE', 1, ' The weight comes on Monday. '), failed('SHIPMENTS_INVOICED', 1, 'Billed in November.')] }
    expect(openPoints([first], true).map((point) => point.code)).toEqual(['SHIPMENTS_INVOICED', 'PAYMENTS_PLACED', 'INTRASTAT_COMPLETE'])
    const second = { number: 'EXP-2', exportedAt: TWO, checks: [passed('SHIPMENTS_INVOICED'), failed('PAYMENTS_PLACED', 1, 'One is left.')] }
    expect(openPoints([first, second], true)).toEqual([
      { code: 'PAYMENTS_PLACED', count: 1, explanation: 'One is left.', number: 'EXP-2', writtenAt: TWO },
      { code: 'INTRASTAT_COMPLETE', count: 1, explanation: 'The weight comes on Monday.', number: 'EXP-1', writtenAt: ONE },
    ])
    expect(openPoints([], true)).toEqual([])
  })

  it('that the month was not over is said only while it runs', () => {
    const early = { number: 'EXP-1', exportedAt: ONE, checks: [failed('PERIOD_ENDED', 1, 'The rest comes in November.'), failed('PAYMENTS_PLACED', 1, 'One waits.')] }
    expect(openPoints([early], false).map((point) => point.code)).toEqual(['PERIOD_ENDED', 'PAYMENTS_PLACED'])
    expect(openPoints([early], true).map((point) => point.code)).toEqual(['PAYMENTS_PLACED'])
  })

  it('every check has its words, for one and for many, in both languages; without a count they stand alone', () => {
    for (const code of CHECK_CODES) {
      for (const language of ['en', 'it'] as const) {
        expect(openPointWords({ code, count: 1 }, language)).not.toContain('#')
        expect(openPointWords({ code, count: 0 }, language)).toMatch(/^[A-ZÀ-Ý]/)
      }
    }
    expect(openPointWords({ code: 'SHIPMENTS_INVOICED', count: 3 }, 'en')).toBe('3 deliveries without their invoice')
    expect(openPointWords({ code: 'SHIPMENTS_INVOICED', count: 1 }, 'it')).toBe('1 consegna senza la sua fattura')
    expect(openPointWords({ code: 'PAYMENTS_PLACED', count: 0 }, 'en')).toBe('Payments not matched to what they pay')
  })

  it('the text file of the zip says the month, the point and the words; none when nothing is open', () => {
    const points = openPoints([{ number: 'EXP-1', exportedAt: ONE, checks: [failed('PAYMENTS_PLACED', 2, 'Two wait.\nThey close in November.')] }], true)
    const file = openPointsFile([{ month: '2026-09', points: [] }, { month: '2026-10', points }], { company: 'Demo Maker', timeZone: 'Europe/Rome' }, 'en')!
    expect(file.name).toBe('what-was-open.txt')
    expect(file.text).toBe('\uFEFFWhat was open when it was handed over, in the words of Demo Maker\r\n\r\nOctober 2026\r\n- 2 payments not matched to what they pay (EXP-1, 01/11/2026)\r\n  Two wait.\r\n  They close in November.\r\n')
    expect(openPointsFile([{ month: '2026-10', points }], { company: 'Demo Maker', timeZone: 'Europe/Rome' }, 'it')!.text).toContain('ottobre 2026\r\n- 2 incassi non abbinati')
    expect(openPointsFile([{ month: '2026-09', points: [] }], { company: 'Demo Maker', timeZone: 'Europe/Rome' }, 'en')).toBeNull()
  })
})
