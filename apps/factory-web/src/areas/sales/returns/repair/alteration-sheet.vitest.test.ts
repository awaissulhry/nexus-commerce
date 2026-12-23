import { describe, expect, it, vi } from 'vitest'
import type { ComponentType } from 'react'
import { renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import { designScreen } from '../record/fixtures'

vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** What a fitting found: read from the fitting by people who may read measures; the sheet for whoever sews starts without the fitter's notes. */

const view = designScreen.view as ComponentType<{ model: unknown }>
const intake = designScreen.cases.find((item) => item.id === 'repair-intake')!.model as unknown as { model: { repair: object } }
const FITTING = { profileId: 'p1', fittedAt: '2026-12-20T09:00:00.000Z', words: 'Chest +2.0 cm (a remark). Another remark.', points: [{ name: 'Chest', change: '+2.0 cm', noted: true }], notes: 'Chest: a remark\nAnother remark.', sheetLanguage: 'it' }
const draw = (fitting: object, dialog: object | null = null) => renderView(view, { ...intake, model: { ...intake.model, repair: { ...intake.model.repair, fitting }, dialog } }, 'en')

describe('an alteration that a fitting asked for', () => {
  it('the page shows what the fitting found, or says that it is not for the reader; only who reads it prints the sheet', () => {
    const own = textOf(draw(FITTING))
    expect(own).toContain('What the fitting of')
    expect(own).toContain('Chest +2.0 cm (a remark). Another remark.')
    expect(own).toContain('Alteration sheet…')
    const other = textOf(draw({ ...FITTING, words: null, points: [], notes: null }))
    expect(other).toContain('People who may read measures see it.')
    expect(other).not.toContain('Alteration sheet…')
  })

  it('the window: the points stand on the sheet, the fitter’s notes beside it with a press to take them; with no point the words are needed', () => {
    const html = draw(FITTING, { kind: 'sheet', words: '', language: 'it' })
    const text = textOf(html)
    expect(text).toContain('It is not on the sheet:')
    expect(text).toContain('Take these words')
    expect(text).toContain('the fitter noted something here')
    expect(draw(FITTING, { kind: 'sheet', words: 'x'.repeat(1001), language: 'it' })).toContain('At most 1000 characters')
    expect(html).toMatch(/<textarea[^>]*><\/textarea>/)
    expect(html).not.toContain('The fitting names no point: write what to do.')
    expect(draw({ ...FITTING, points: [] }, { kind: 'sheet', words: '', language: 'it' })).toContain('The fitting names no point: write what to do.')
    expect(draw({ ...FITTING, points: [] }, { kind: 'sheet', words: 'Shorten the lining.', language: 'it' })).not.toContain('The fitting names no point: write what to do.')
  })
})
