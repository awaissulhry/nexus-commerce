import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { canAs, EMPTY_LOG, RECUTS } from './demo/fixtures'
import { recutHeld } from './model'

/**
 * owr-s5-gh-walkfix (end-to-end walk on the look copy, 2026-12-07/08): three words the cutting room met on one real order.
 * E13: a recut of whole garments (no part) was held "No cut log entry has pieces of  for BLK 50 yet" — now its own words.
 * E12: the tablet's spread step said "Every ply is spread. Count both ends next." for rolls the office only planned, while Count was
 *      held "scan a roll first" — now the planned plies and "scan each as you spread it" until a roll is scanned.
 * E11: a lay's ticket showed the whole cut order's garments next to "Lay 1 of 2" — now the lay's own. Made-up data.
 */
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s5-gh-walkfix — the cutting room says what is true', () => {
  it('E13: a whole-garment recut with no cut entry is held in its own words', () => {
    const whole = { ...RECUTS[0]!, part: null }
    expect(recutHeld(whole, EMPTY_LOG, canAs('manager'), false)).toEqual({ key: 'held.recut.noEntryWhole', params: { cell: 'NER 50' } })
    const en = createTranslator('en', messagesFor('en', ['cutting']).cutting!)
    expect(en('held.recut.noEntryWhole', { cell: 'BLK 50' })).toBe('No cut log entry has pieces for BLK 50 yet: the cutting table cuts it first.')
    expect(createTranslator('it', messagesFor('it', ['cutting']).cutting!)('held.recut.noEntryWhole', { cell: 'BLK 50' })).toContain('per BLK 50')
  })

  it('E12: planned rolls are said as planned, in English and Italian', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = createTranslator(locale, messagesFor(locale, ['floor-fabriccut'])['floor-fabriccut']!)
      expect(t('spread.planned', { count: 1 })).toMatch(/1/)
      expect(t('spread.planned', { count: 2 })).toMatch(/2/)
      expect(t('spread.pliesPlanned')).not.toBe('spread.pliesPlanned')
    }
    const view = source('../../../floor/tasks/fabriccut/view/FabricCutView.tsx')
    expect(view).toContain("lay.lay.status === 'PLANNED' && lay.spread.plies > 0 ? t('spread.planned', { count: lay.rolls.length })")
    expect(source('../../../floor/tasks/fabriccut/view/parts.tsx')).toContain("t(lay.lay.status === 'PLANNED' ? 'spread.pliesPlanned' : 'spread.plies')")
  })

  it("E11: a lay's ticket shows the lay's garments", () => {
    expect(source('../../../floor/tasks/fabriccut/view/parts.tsx')).toContain('card.lay && card.cutOrder.plies ? Math.round((card.cutOrder.garments * card.lay.plies) / card.cutOrder.plies) : card.cutOrder.garments')
  })
})
